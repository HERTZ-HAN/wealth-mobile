"""Entry rules shared by the public weekly plan and the account replay."""

import math

from .v2_lei_radar import V32_TREND_TIGHT_CAP, V32_TREND_WIDE_CAP, shadow_cap, valid_compression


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
    """只定新开额度。未确认用空值，确认不能开才用零。"""
    plan = {"cap": None, "kind": None, "status": "wait_signal", "reason": "周检信号待确认",
            "light_state": light_state, "base_cap": None, "discount": None}
    if signal is None or type(signal.get("start")) is not bool or type(signal.get("keep")) is not bool:
        return plan
    repair = signal.get("repair") is True
    base_cap = V32_REPAIR_CAP if repair else V32_TREND_CAP
    label = "修复开仓" if repair else "正常开仓"
    comp = signal.get("compression")
    shadow = None
    if not repair and valid_compression(comp):
        tight = comp["state"] == "tight"
        base_cap = V32_TREND_TIGHT_CAP if tight else V32_TREND_WIDE_CAP
        label = "压缩蓄势开仓" if tight else "发散克制开仓"
        # 影子档优先使用按原始精度判定的值，绝不回写正式额度。
        alternate = comp.get("shadow_c_safe70_cap")
        width = comp.get("bw_min20")
        if alternate not in (.70, .60, .45):
            alternate = shadow_cap(width) if type(width) in (int, float) and math.isfinite(width) else None
        shadow = dict(role="observe_only", trend_cap=alternate, base_cap=None, discount=None, cap=None)
        plan.update(trend_sizing_mode="dim_two_tier", compression=comp, shadow_c_safe70=shadow)
    if not signal["keep"] or not signal["start"]:
        if shadow:
            shadow.update(cap=0.0, discount=0.0)
        status, reason = ("hold_only", "V2 仅持有") if signal["keep"] else ("off", "V2 关闭")
        return dict(plan, cap=0.0, status=status, reason=reason, discount=0.0)
    plan["kind"] = "repair" if repair else "trend"
    if light_state not in ("green", "red"):
        return dict(plan, status="wait_macro", reason="双灯待确认")
    reduction = V32_RED_DISCOUNT if light_state == "red" else 0
    base_cap = round(base_cap - reduction, 2)
    if shadow and shadow["trend_cap"] is not None:
        shadow["base_cap"] = round(shadow["trend_cap"] - reduction, 2)
    plan["base_cap"] = base_cap
    light_label = "双灯红灯降档" if light_state == "red" else "双灯绿灯"
    reason = f"{label} {base_cap:.0%} · {light_label}"

    deduction = 0.0
    if premium is not None:
        previous, median, count = premium.get("previous"), premium.get("median"), premium.get("count")
        if (type(count) is not int or count < V32_PREMIUM_MIN_READINGS
                or not all(type(value) in (int, float) and math.isfinite(value) for value in (previous, median))):
            return dict(plan, status="wait_premium", reason="相对溢价待确认")
        excess = previous - (median + V32_PREMIUM_BUFFER)
        deduction = round(V32_PREMIUM_MULTIPLIER * max(0.0, excess), 12)
    discount = min(base_cap, deduction)
    if discount:
        reason = f"{reason} · 相对溢价护栏扣 {100 * discount:.2f} 个百分点"
    if shadow and shadow["base_cap"] is not None:
        shadow["discount"] = min(shadow["base_cap"], deduction)
        shadow["cap"] = round(shadow["base_cap"] - shadow["discount"], 12)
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
