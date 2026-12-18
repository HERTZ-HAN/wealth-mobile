"""Entry rules shared by the public weekly plan and the account replay."""

import math


DOWNSIDE_WINDOW = 20
DOWNSIDE_SHARE_LIMIT = .55
SHARE_EPSILON = 1e-12  # Absorb roundoff from logarithms at the inclusive boundary.
PLAN_NAME = "纳指周检分档融资"
V3_NAME = f"{PLAN_NAME} V3"
OPEN_TARGET = .60
ADD_TARGET = .65
V32_NAME = f"{PLAN_NAME} V3.2"
V32_TREND_CAP = .65
V32_REPAIR_CAP = .75
V32_RED_DISCOUNT = .20
V32_PREMIUM_WINDOW = 60
V32_PREMIUM_MIN_READINGS = 20
V32_PREMIUM_BUFFER = .03
V32_PREMIUM_MULTIPLIER = 3


def v32_entry(signal, light_state, premium=None):
    """Size a new borrowing only. A missing cap is distinct from a confirmed zero."""
    plan = {"cap": None, "kind": None, "status": "wait_signal", "reason": "周检信号待确认",
            "light_state": light_state, "base_cap": None, "discount": None}
    if signal is None or type(signal.get("start")) is not bool or type(signal.get("keep")) is not bool:
        return plan
    if not signal["keep"]:
        return dict(plan, cap=0.0, status="off", reason="V2 关闭", discount=0.0)
    if not signal["start"]:
        return dict(plan, cap=0.0, status="hold_only", reason="V2 仅持有", discount=0.0)

    repair = signal.get("repair") is True
    plan["kind"] = "repair" if repair else "trend"
    if light_state not in ("green", "red"):
        return dict(plan, status="wait_macro", reason="双灯待确认")
    base_cap = V32_REPAIR_CAP if repair else V32_TREND_CAP
    if light_state == "red":
        base_cap = round(base_cap - V32_RED_DISCOUNT, 2)
    plan["base_cap"] = base_cap
    label = "修复开仓" if repair else "正常开仓"
    light_label = "双灯红灯降档" if light_state == "red" else "双灯绿灯"
    reason = f"{label} {base_cap:.0%} · {light_label}"

    discount = 0.0
    if premium is not None:
        previous, median, count = premium.get("previous"), premium.get("median"), premium.get("count")
        if (type(count) is not int or count < V32_PREMIUM_MIN_READINGS
                or not all(type(value) in (int, float) and math.isfinite(value) for value in (previous, median))):
            return dict(plan, status="wait_premium", reason="相对溢价待确认")
        excess = previous - (median + V32_PREMIUM_BUFFER)
        discount = min(base_cap, round(V32_PREMIUM_MULTIPLIER * max(0.0, excess), 12))
        if discount:
            reason = f"{reason} · 相对溢价护栏扣 {100 * discount:.2f} 个百分点"
    cap = round(base_cap - discount, 12)
    return dict(plan, cap=cap, status="ready" if cap else "blocked_premium", reason=reason, discount=discount)


def downside_reading(prices, days, end_index):
    """Measure negative squared log returns over 20 completed sessions."""
    first = end_index - DOWNSIDE_WINDOW
    if first < 0:
        return None
    window = prices[first:end_index + 1]
    returns = [math.log(b / a) for a, b in zip(window, window[1:])]
    total = math.fsum(value * value for value in returns)
    negative = math.fsum(value * value for value in returns if value < 0)
    share = negative / total if total else None
    return {
        "date": days[end_index].isoformat(),
        "share": round(share * 100, 2) if share is not None else None,
        "annualized": round(math.sqrt(252 * negative / DOWNSIDE_WINDOW) * 100, 2),
        "within_limit": share <= DOWNSIDE_SHARE_LIMIT + SHARE_EPSILON if share is not None else None,
    }


def step_up_gate(can_open, downside):
    if not can_open:
        return "v2"
    passed = downside["within_limit"] if downside is not None else None
    if passed is None:
        return "missing"
    return "pass" if passed else "f1"


def weekly_plan(signal, downside):
    """Describe the public gates. The account supplies its own round profit and phase."""
    if signal is None:
        return None
    if downside is not None and downside["date"] != signal["date"]:
        downside = None
    return {
        "date": signal["date"],
        "keep": signal["keep"],
        "open_target": OPEN_TARGET if signal["start"] else 0,
        "step_up_target": ADD_TARGET,
        "step_up_gate": step_up_gate(signal["start"], downside),
    }
