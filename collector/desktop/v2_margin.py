"""Hypothetical QQQ margin-account comparison using completed US sessions."""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from calendar import monthrange
from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from math import isfinite, log, sqrt
from statistics import mean, stdev
from typing import NamedTuple

from .v2_candidate import Candidate, Week
from .v2_financing import ADD_TARGET, OPEN_TARGET, V3_NAME, V32_NAME, downside_reading
from .v2_lei_radar import valid_compression

START_NAV = 100.0
EPSILON = 1e-9
RETURN_EPSILON = 1e-12
ROLLING_EPS = 1e-7  # Percentage points.
ALWAYS_BENCHMARK_CAP = 0.65
OPEN_LOW_LIMIT = 1.15
CALL_LINE = 1.30
CALL_CURE = 1.40
RENEWAL_LINE = 1.50
TERM_DAYS = 180
TOPUP_BAND = 0.02
TRIM_TARGET = 0.50
TAKE_PROFIT = 0.08
PLAN_VERSION = "plan2_60_65_8trim50"
STRATEGY_LABEL = f"{V3_NAME}（60%起步 · 首检65% · 净赚8%降50%）"
V32_PLAN_VERSION = "v32_dual_light_relative_premium"
V32_STRATEGY_LABEL = f"{V32_NAME}（70%/60%无量纲压缩 · 75%修复 · 双灯降档 · 溢价护栏）"


def rounded(value):
    return None if value is None else round(value, 2) or 0.0


def ohlcv_fields(close, opening, high, low, volume):
    """Validate raw display quotes independently of the account's execution inputs."""
    def price(value):
        return value if type(value) in (int, float) and isfinite(value) and value > 0 else None

    opening, high, low = price(opening), price(high), price(low)
    top, bottom = max(opening or close, close), min(opening or close, close)
    if high is not None and high < top:
        high = top if top - high < 1e-6 else None
    if low is not None and low > bottom:
        low = bottom if low - bottom < 1e-6 else None
    valid_volume = type(volume) in (int, float) and isfinite(volume) and volume >= 0
    return {"open": rounded(opening) or None, "high": rounded(high) or None, "low": rounded(low) or None,
            "volume": int(round(volume)) if valid_volume else None}


def volatility20(prices):
    returns = [log(b / a) for a, b in zip(prices[-21:-1], prices[-20:])]
    return stdev(returns) * sqrt(252)


def candidate_reading(days, prices, signals):
    """Replay hypothetical targets using completed US week-end readings."""
    indices = {day.isoformat(): index for index, day in enumerate(days)}
    candidates = {cap: Candidate(cap, defense="confirmed", buffer=True) for cap in (0.50, 0.75)}
    targets = dict.fromkeys(candidates, 0.0)
    result = None
    for signal in signals:
        day = signal["date"]
        index = indices[day]
        if index < 219:
            continue
        price = prices[index]
        ma200 = mean(prices[index - 199:index + 1])
        ma200_prior = mean(prices[index - 219:index - 19])
        volatility = volatility20(prices[index - 20:index + 1])
        week = Week(price, ma200, ma200_prior, volatility, signal["start"], signal["keep"])
        week_key = date.fromisoformat(day).isocalendar()[:2]
        decisions = {}
        for cap, strategy in candidates.items():
            previous = targets[cap]
            decision = strategy.step(week_key, week, previous)
            targets[cap] = decision.target
            decisions[str(int(100 * cap))] = {
                "previous": previous, "target": decision.target, "reason": decision.reason, "paused": decision.paused,
            }
        result = {
            "date": day, "deviation": rounded(100 * (price / ma200 - 1)),
            "ma200_change": rounded(100 * (ma200 / ma200_prior - 1)),
            "volatility": rounded(100 * volatility), "targets": decisions,
            "can_open_27": signal["start"] and (volatility < 0.27 or signal["repair"]),
        }
    return result


@dataclass
class FinanceRound:
    opened_on: date
    starting_core_shares: float
    end: date
    cumulative_borrowed_principal: float
    stage: str = "first60"
    net_return: float = 0.0
    relative: float = 0.0
    peak: float = 0.0
    status: str = "active"

    def mark(self, day, price, account, *, closed=False):
        equity = account.value(price)
        if equity is None:
            self.status = "stopped"
            return
        self.end = day
        core_benchmark = self.starting_core_shares * price
        self.relative = 100 * (equity / core_benchmark - 1)
        self.peak = max(self.peak, self.relative)
        profit = equity - core_benchmark
        if closed:
            self.status = "closed"
            self.stage = "flat"
        else:
            # Only the sale needed to repay the debt would incur a selling fee.
            assets = (account.core + account.sleeve) * price
            gross_repayment_sale = min(assets, account.debt / (1 - account.fee))
            profit -= gross_repayment_sale * account.fee
        self.net_return = profit / self.cumulative_borrowed_principal

    def reading(self):
        return {
            "start_date": self.opened_on.isoformat(), "end_date": self.end.isoformat(), "status": self.status,
            "relative": rounded(self.relative), "peak": rounded(self.peak), "giveback": rounded(self.peak - self.relative),
            "cumulative_principal": rounded(self.cumulative_borrowed_principal),
            "net_return_pct": rounded(100 * self.net_return), "stage": self.stage,
        }


@dataclass
class Account:
    core: float
    rate: float
    fee: float
    sleeve: float = 0.0
    principal: float = 0.0
    interest_due: float = 0.0
    interest: float = 0.0
    trade_fees: float = 0.0
    core_trim_value: float = 0.0
    core_trim_count: int = 0
    opens: int = 0
    closes: int = 0
    topups: int = 0
    rolls: int = 0
    margin_calls: int = 0
    due_date: date | None = None
    margin_call: bool = False
    min_collateral: float | None = None
    below240_days: int = 0
    below220_days: int = 0
    stopped: dict | None = None
    below230_days: int = 0

    @property
    def debt(self):
        return self.principal + self.interest_due

    def value(self, price):
        return None if self.stopped else (self.core + self.sleeve) * price - self.debt

    def accrue(self, elapsed):
        if not self.stopped:
            charge = self.principal * self.rate * elapsed / 360
            self.interest += charge
            self.interest_due += charge

    def ratio(self, price):
        return (self.core + self.sleeve) * price / self.debt if self.debt > EPSILON else None

    def record_collateral(self, at_open, intraday):
        low = min((ratio for ratio in (at_open, intraday) if ratio is not None), default=None)
        if low is not None:
            self.min_collateral = low if self.min_collateral is None else min(self.min_collateral, low)
            self.below240_days += low < 2.40
            self.below230_days += low < 2.30
            self.below220_days += low < 2.20
        return low

    def stop(self, day, reason, ratio):
        self.stopped = {
            "date": day.isoformat(), "reason": reason,
            "ratio": rounded(ratio * 100) if ratio is not None else None,
            "outstanding_debt": rounded(self.debt),
        }

    def risk(self, day, price, reason):
        if self.stopped or price is None:
            return
        ratio = self.ratio(price)
        if ratio is not None and ratio < OPEN_LOW_LIMIT:
            self.stop(day, reason, ratio)
        return ratio

    def sell(self, quantity, price, *, core=False):
        if quantity <= EPSILON:
            return 0.0
        gross = quantity * price
        charge = gross * self.fee
        self.trade_fees += charge
        if core:
            self.core -= quantity
            self.core_trim_count += 1
            self.core_trim_value += gross
        else:
            self.sleeve -= quantity
        return gross - charge

    def raise_cash(self, amount, price):
        """Raise up to amount, selling financed shares first and only enough core."""
        net_price = price * (1 - self.fee)
        proceeds = self.sell(min(self.sleeve, amount / net_price), price)
        remaining = max(amount - proceeds, 0.0)
        return proceeds + self.sell(min(self.core, remaining / net_price), price, core=True)

    def pay(self, proceeds):
        interest_paid = min(self.interest_due, proceeds)
        self.interest_due -= interest_paid
        self.principal = max(self.principal - (proceeds - interest_paid), 0.0)

    def repay(self, price, day):
        ratio = self.ratio(price)
        self.pay(self.raise_cash(self.debt, price))
        if self.debt > EPSILON:
            self.stop(day, "repayment_shortfall", ratio)
            return
        self.principal = self.interest_due = 0.0
        self.due_date, self.margin_call = None, False
        # Remaining shares are already QQQ. Reclassify them as core without a trade.
        self.core += self.sleeve
        self.sleeve = 0.0
        self.closes += 1

    def trim_to_50(self, price):
        # Solve for 50% of post-fee equity, then limit the sale to financed shares.
        fee_per_net = self.fee / (1 - self.fee)
        target = TRIM_TARGET * (self.value(price) - self.debt * fee_per_net) / (1 - TRIM_TARGET * fee_per_net)
        payment = self.interest_due + max(self.principal - max(target, 0.0), 0.0)
        quantity = min(self.sleeve, payment / (price * (1 - self.fee)))
        self.pay(self.sell(quantity, price))

    def borrow_to(self, day, price, target, *, band=0.0):
        """Target total debt as a fraction of equity before the buy fee."""
        equity = self.value(price)
        amount = target * equity - self.debt
        if amount <= max(band * equity, EPSILON):
            return 0.0
        self.principal += amount
        self.trade_fees += amount * self.fee
        self.sleeve += amount * (1 - self.fee) / price
        if self.due_date is not None:
            # The replay models one facility; additions share the original expiry.
            self.topups += 1
        else:
            self.opens += 1
            self.due_date = day + timedelta(days=TERM_DAYS)
        return amount

    def trade_always(self, day, price, target, annual_review):
        if self.stopped:
            return "stopped"
        if self.debt <= EPSILON:
            return "open" if self.borrow_to(day, price, target) else "cash"
        if annual_review and self.borrow_to(day, price, target, band=TOPUP_BAND):
            return "topup"
        return "hold"

    def settle_close(self, day, price):
        if self.stopped:
            return
        ratio = self.ratio(price)
        if ratio is None:
            self.margin_call = False
            return
        if self.margin_call and ratio < CALL_CURE:
            self.stop(day, "margin_call_liquidation", ratio)
            return
        self.margin_call = ratio < CALL_LINE
        self.margin_calls += self.margin_call
        if self.due_date is None or day < self.due_date:
            return
        if ratio < RENEWAL_LINE:
            self.stop(day, "maturity_not_renewed", ratio)
            return
        raised = self.raise_cash(self.interest_due, price)
        self.interest_due = max(self.interest_due - raised, 0.0)
        if self.interest_due > EPSILON:
            self.stop(day, "repayment_shortfall", ratio)
            return
        self.interest_due = 0.0
        self.due_date += timedelta(days=TERM_DAYS)
        self.rolls += 1

    def summary(self, marks, elapsed_days=0):
        metrics = _nav_metrics(marks, elapsed_days, start_nav=START_NAV)
        return {
            "final_value": rounded(marks[-1]), "total_return": rounded(marks[-1] - START_NAV if marks[-1] is not None else None),
            **metrics, "interest": rounded(self.interest),
            "trade_fees": rounded(self.trade_fees), "core_trim_value": rounded(self.core_trim_value),
            "core_trim_count": self.core_trim_count, "opens": self.opens, "closes": self.closes,
            "topups": self.topups, "rolls": self.rolls, "margin_calls": self.margin_calls,
            "min_collateral": rounded(self.min_collateral * 100) if self.min_collateral is not None else None,
            "below240_days": self.below240_days, "below230_days": self.below230_days, "below220_days": self.below220_days,
            "stopped": self.stopped,
        }


def weekly_action(signal, position, prices, days, index):
    can_open = signal is not None and signal["state"] == "可开"
    if position is None or position.status == "closed":
        return "open" if can_open else "cash"
    if position.status == "stopped":
        return "stopped"

    first_review = position.stage == "first60"
    if signal["state"] == "关":
        return "close"
    if position.stage == "trim50":
        return "hold"
    # The tolerance only absorbs floating-point error at inclusive return thresholds.
    if position.net_return >= TAKE_PROFIT - RETURN_EPSILON:
        return "trim"
    if first_review and can_open and position.net_return >= -RETURN_EPSILON:
        downside = downside_reading(prices, days, index)
        if downside is not None and downside["within_limit"] is True:
            return "topup"
    return "hold"


def execute_plan(account, position, action, day, price, *, entry_cap=None):
    if account.stopped:
        return "stopped", position
    if action == "open":
        core = account.core
        amount = account.borrow_to(day, price, OPEN_TARGET if entry_cap is None else entry_cap)
        if not amount:
            return "cash", position
        position = FinanceRound(day, core, day, amount)
        if entry_cap is not None:
            position.stage = f"hold{100 * entry_cap:.12g}"
    elif action == "close":
        account.repay(price, day)
        position.mark(day, price, account, closed=True)
    elif action == "trim":
        account.trim_to_50(price)
        position.stage = "trim50"
    elif action == "topup":
        amount = account.borrow_to(day, price, ADD_TARGET)
        if not amount:
            position.stage = "hold60"
            return "hold", position
        position.cumulative_borrowed_principal += amount
        position.stage = "hold65"
    return ("stopped" if account.stopped else action), position


def weekly_v32_action(signal, position, entry):
    if position and position.status == "stopped":
        return "stopped"
    if signal is None:
        return "cash"
    if position and position.status == "active":
        return "close" if not signal["keep"] else "hold"
    return "open" if signal["start"] and entry and (entry["cap"] or 0) > EPSILON else "cash"


def max_drawdown(marks):
    if marks[-1] is None:
        return None
    peak, drawdown = marks[0], 0.0
    for mark in marks[1:]:
        peak = max(peak, mark)
        drawdown = min(drawdown, mark / peak - 1)
    return rounded(drawdown * 100)


def _max_underwater_days(marks):
    """计算净值低于此前最高峰值的最长连续交易日数。"""
    if not marks or marks[-1] is None or marks[0] is None:
        return None
    peak = marks[0]
    underwater = longest = 0
    for mark in marks[1:]:
        if mark is None:
            return None
        if mark >= peak:
            peak = mark
            underwater = 0
        else:
            underwater += 1
            if underwater > longest:
                longest = underwater
    return longest


def _nav_metrics(marks, elapsed_days, *, start_nav):
    """统一计算净值序列的年化复合收益、波动率、夏普、索提诺、卡玛与水下天数。"""
    final = marks[-1] if marks else None
    mdd = max_drawdown(marks) if marks else None
    max_uw = _max_underwater_days(marks)
    cagr = volatility = sharpe = sortino = calmar = None
    if final is not None and elapsed_days > 0 and start_nav is not None and start_nav > 0:
        returns = [
            after / before - 1
            for before, after in zip(marks, marks[1:])
            if before is not None and after is not None and before > 0
        ]
        if len(returns) > 1 and len(returns) == len(marks) - 1:
            cagr = rounded(100 * ((final / start_nav) ** (365.25 / elapsed_days) - 1))
            daily_vol = stdev(returns)
            volatility = rounded(daily_vol * sqrt(252) * 100)
            avg_ret = mean(returns)
            if daily_vol > RETURN_EPSILON:
                sharpe = round(sqrt(252) * avg_ret / daily_vol, 3)
            downside_dev = sqrt(sum(min(r, 0.0) ** 2 for r in returns) / len(returns))
            if downside_dev > RETURN_EPSILON:
                sortino = round(sqrt(252) * avg_ret / downside_dev, 3)
            if cagr is not None and mdd is not None and abs(mdd) > EPSILON:
                calmar = round(cagr / abs(mdd), 3)
        elif len(marks) > 1:
            # 只有 2 个数据点（1 个收益间隔）时保留 cagr，风险比率保持 None
            cagr = rounded(100 * ((final / start_nav) ** (365.25 / elapsed_days) - 1))
    return {
        "cagr": cagr,
        "volatility": volatility,
        "sharpe": sharpe,
        "sortino": sortino,
        "calmar": calmar,
        "max_drawdown": mdd,
        "max_underwater_days": max_uw,
    }


def _shift_years(day, years_delta):
    """按日历年份平移日期，2 月 29 日统一映射为 2 月 28 日。"""
    target_year = day.year + years_delta
    if day.month == 2 and day.day == 29:
        return date(target_year, 2, 28)
    return date(target_year, day.month, day.day)


def series_metrics(rows, start_iso, end_iso):
    """截取连续账本子区间并计算 V3.2 与一直持有的全套年化与风险调整指标。"""
    window = [row for row in rows if start_iso <= row[0] <= end_iso]
    if len(window) < 2:
        return None
    v2_marks = [row[1] for row in window]
    base_marks = [row[2] for row in window]
    if any(v is None or v <= 0 for v in v2_marks) or any(b is None or b <= 0 for b in base_marks):
        return None
    elapsed_days = (date.fromisoformat(window[-1][0]) - date.fromisoformat(window[0][0])).days
    if elapsed_days <= 0:
        return None
    v2_m = _nav_metrics(v2_marks, elapsed_days, start_nav=v2_marks[0])
    base_m = _nav_metrics(base_marks, elapsed_days, start_nav=base_marks[0])
    v2_m["total_return"] = rounded(percent_change(v2_marks[0], v2_marks[-1]))
    base_m["total_return"] = rounded(percent_change(base_marks[0], base_marks[-1]))
    levered = sum(1 for row in window[1:] if row[3] != "flat")
    return {
        "v2": v2_m,
        "base": base_m,
        "excess_cagr": difference(v2_m["cagr"], base_m["cagr"]),
        "time_levered_pct": rounded(100 * levered / (len(window) - 1)),
    }


def rolling_excess(rows, years=(1, 3, 5, 10), step=5):
    """基于连续账本净值序列计算多期限滚动窗口的年化超额分布及最新位置。"""
    if not rows:
        return []
    dates = [date.fromisoformat(row[0]) for row in rows]
    v2_navs = [row[1] for row in rows]
    base_navs = [row[2] for row in rows]
    # A close-to-close window includes the financing sessions after its first mark.
    levered_prefix = [0]
    for row in rows[1:]:
        levered_prefix.append(levered_prefix[-1] + (row[3] not in ("flat", "stopped")))

    def excess(i, j, n_years):
        vi, vj = v2_navs[i], v2_navs[j]
        bi, bj = base_navs[i], base_navs[j]
        if any(nav is None or nav <= 0 for nav in (vi, vj, bi, bj)):
            return None
        if levered_prefix[j] == levered_prefix[i]:
            return 0.0
        return ((vj / vi) ** (1.0 / n_years) - (bj / bi) ** (1.0 / n_years)) * 100.0

    results = []
    for n_years in years:
        excess_list = []
        for i in range(0, len(rows), step):
            target = _shift_years(dates[i], n_years)
            j = bisect_left(dates, target)
            if j >= len(rows):
                break
            diff = excess(i, j, n_years)
            if diff is not None:
                excess_list.append(diff)

        latest = latest_rank = latest_start = None
        target_start = _shift_years(dates[-1], -n_years)
        idx_start = bisect_right(dates, target_start) - 1
        if idx_start >= 0:
            latest_raw = excess(idx_start, -1, n_years)
            if latest_raw is not None:
                latest = rounded(latest_raw)
                latest_start = rows[idx_start][0]
                if excess_list:
                    latest_rank = rounded(100.0 * sum(1 for x in excess_list if x <= latest_raw) / len(excess_list))

        if not excess_list:
            results.append({
                "years": n_years, "samples": 0, "win_rate": None,
                "p10": None, "p25": None, "median": None, "p75": None, "p90": None,
                "latest": latest, "latest_rank": latest_rank, "latest_start": latest_start,
            })
            continue

        sorted_ex = sorted(excess_list)
        count = len(sorted_ex)
        pct = lambda p: rounded(sorted_ex[int(p * (count - 1))])
        results.append({
            "years": n_years,
            "samples": count,
            "win_rate": rounded(100.0 * sum(1 for x in sorted_ex if x > ROLLING_EPS) / count),
            "p10": pct(0.10),
            "p25": pct(0.25),
            "median": pct(0.50),
            "p75": pct(0.75),
            "p90": pct(0.90),
            "latest": latest,
            "latest_rank": latest_rank,
            "latest_start": latest_start,
        })
    return results


def percent_change(before, after):
    return (after / before - 1) * 100 if before is not None and after is not None else None


def difference(left, right):
    return rounded(left - right) if left is not None and right is not None else None


def calendar_start(day, months):
    year, month_index = divmod(day.year * 12 + day.month - 1 - months, 12)
    month = month_index + 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))


class AccountMark(NamedTuple):
    day: date
    raw_price: float
    v2_equity: float | None
    always_equity: float | None
    base_equity: float


def finance_stage(account, position):
    if account.stopped:
        return "stopped"
    return position.stage if position else "flat"


def decision_outcome(excess, complete):
    if not complete or excess is None:
        return None
    return "win" if excess > 0 else "loss" if excess < 0 else "tie"


def count_outcomes(outcomes):
    counts = Counter(outcomes)
    wins, losses, ties = counts["win"], counts["loss"], counts["tie"]
    return {
        "completed_windows": wins + losses + ties, "win_count": wins, "loss_count": losses, "tie_count": ties,
        "win_rate": rounded(100 * wins / (wins + losses)) if wins + losses else None,
    }


def window_rows(events, end_point):
    rows = []
    for index, event in enumerate(events):
        complete = index < len(events) - 1
        start = event["point"]
        end = events[index + 1]["point"] if complete else end_point
        v2 = percent_change(start.v2_equity, end.v2_equity)
        always = percent_change(start.always_equity, end.always_equity)
        base = percent_change(start.base_equity, end.base_equity)
        excess = difference(v2, always)
        excess_base = difference(v2, base)
        row = {key: value for key, value in event.items() if key != "point"}
        row.update(
            start_date=start.day.isoformat(), end_date=end.day.isoformat(), complete=complete,
            execution_price=rounded(start.raw_price), end_price=rounded(end.raw_price),
            v2_return=rounded(v2), always_return=rounded(always), base_return=rounded(base),
            excess_vs_always=excess, excess_vs_base=excess_base,
            outcome=decision_outcome(excess, complete), base_outcome=decision_outcome(excess_base, complete),
        )
        rows.append(row)
    return rows


def financing_round_row(position, opening_event, end, *, end_session="close", closing_signal=None):
    start = opening_event["point"]
    strategy = percent_change(start.v2_equity, end.v2_equity)
    base = percent_change(start.base_equity, end.base_equity)
    return {
        "status": position.status,
        "start_date": start.day.isoformat(),
        "end_date": end.day.isoformat(),
        "end_session": end_session,
        "open_signal_date": opening_event["signal_date"],
        "close_signal_date": closing_signal,
        "open_price": rounded(start.raw_price),
        "end_price": rounded(end.raw_price),
        "strategy_return": rounded(strategy),
        "base_return": rounded(base),
        "excess_vs_base": difference(strategy, base),
        "cumulative_principal": rounded(position.cumulative_borrowed_principal),
        "net_return_pct": rounded(100 * position.net_return) if position.status == "closed" else None,
    }


def v32_decision_fields(action, entry):
    entry = entry or {}
    light = entry.get("light_state")
    fields = {"v2_light_state": light if light in ("green", "red") else None}
    if action == "open":
        fields.update(
            v2_entry_cap=entry["cap"], v2_entry_reason=entry["reason"],
            v2_entry_kind=entry.get("kind"), v2_compression_state=(entry.get("compression") or {}).get("state"),
            v2_base_cap=entry.get("base_cap"), v2_discount=entry.get("discount"),
        )
    return fields


def v32_audit(decisions):
    return {
        "macro_policy": "production_fred_full_history",
        "strategy_revision": "v32_dim_two_tier_20261225",
        "legacy_fallback_opens": sum(
            row["v2_action"] == "open" and row.get("v2_entry_kind") == "trend"
            and row.get("v2_compression_state") not in ("tight", "wide")
            for row in decisions
        ),
    }


def _append_telemetry(telemetry, prices, index, collateral_low=None, collateral_close=None):
    """Use raw closes for market windows and settled account ratios for the close."""
    ma200 = mean(prices[index - 199:index + 1]) if index >= 199 else None
    vol20 = None
    if index >= 20:
        window = prices[index - 20:index + 1]
        if min(window) > 0:
            vol20 = volatility20(window) * 100
    telemetry["price"].append(rounded(prices[index]))
    telemetry["ma200"].append(rounded(ma200))
    telemetry["vol20"].append(rounded(vol20))
    telemetry["collateral_low"].append(rounded(collateral_low * 100) if collateral_low is not None else None)
    telemetry["collateral_close"].append(rounded(collateral_close * 100) if collateral_close is not None else None)


def simulate_horizon(days, prices, opens, lows, signals, start, *, annual_rate, trade_cost, loan_fraction,
                     adjustment_factors=None, record_series=False, opening_plans=None, record_always_navs=False,
                     record_telemetry=False, highs=None, volumes=None):
    """Replay from the first close. Opening plans opt in to the entry-only V3.2 rules."""
    first_day = days[start]
    first_factor = adjustment_factors[first_day] if adjustment_factors else 1.0
    base_shares = START_NAV / (prices[start] * first_factor)
    v2 = Account(base_shares, annual_rate, trade_cost)
    v32 = opening_plans is not None
    always = None if v32 else Account(base_shares, annual_rate, trade_cost)
    accounts = (v2,) if always is None else (v2, always)
    v2_marks, always_marks, base_marks = [START_NAV], [START_NAV], [START_NAV]
    v2_debt_ratio_sum: float | None = 0.0
    levered_sessions = 0
    stages = ["flat"] if record_series else None
    rounds = [] if record_series else None
    telemetry = None
    if record_series and record_telemetry:
        telemetry = {"price": [], "ma200": [], "vol20": [], "collateral_low": [], "collateral_close": [],
                     "open": [], "high": [], "low": [], "volume": []}
        highs, volumes = highs or {}, volumes or {}
        for i in range(start, len(days)):
            day = days[i]
            fields = ohlcv_fields(prices[i], opens.get(day), highs.get(day), lows.get(day), volumes.get(day))
            for key, value in fields.items():
                telemetry[key].append(value)
        _append_telemetry(telemetry, prices, start)
    round_opening = None
    events = []
    pending = signals.get(first_day)
    entry = opening_plans.get(first_day) if v32 else None
    pending_action = (
        weekly_v32_action(pending, None, entry) if v32 else weekly_action(pending, None, prices, days, start)
    )
    queued = True
    review_year = checked_year = first_day.year
    delayed = False
    previous_day = first_day
    latest_round = None

    for index in range(start + 1, len(days)):
        day = days[index]
        factor = adjustment_factors[day] if adjustment_factors else 1.0
        raw_open, raw_low = opens.get(day), lows.get(day)
        close = prices[index] * factor
        opening = raw_open * factor if raw_open is not None else None
        low = raw_low * factor if raw_low is not None else None
        opening_ratios = []
        for account in accounts:
            account.accrue((day - previous_day).days)
            opening_ratios.append(account.risk(day, opening, "open_liquidation"))

        if queued and opening is not None:
            point = AccountMark(
                day, raw_open, v2.value(opening), always.value(opening) if always else None, base_shares * opening,
            )
            core_before = v2.core_trim_value
            annual_review = review_year > checked_year
            checked_year = review_year
            stage_before = finance_stage(v2, latest_round)
            entry_cap = entry["cap"] if entry and pending_action == "open" else None
            v2_action, latest_round = execute_plan(v2, latest_round, pending_action, day, opening, entry_cap=entry_cap)
            if always:
                always_core_before = always.core_trim_value
                always_action = always.trade_always(day, opening, loan_fraction, annual_review)
                always_trim = always.core_trim_value - always_core_before
            else:
                always_action = always_trim = None
            v2_trim = v2.core_trim_value - core_before
            events.append({
                "point": point, "execution_date": day.isoformat(), "signal_date": pending["date"] if pending else None,
                "signal_state": pending["state"] if pending else None, "delayed": delayed,
                "v2_action": v2_action, "always_action": always_action,
                "v2_stage_before": stage_before, "v2_stage_after": finance_stage(v2, latest_round),
                "v2_loan": rounded(v2.debt) if not v2.stopped else None,
                "always_loan": rounded(always.debt) if always and not always.stopped else None,
                "v2_core_trim": rounded(v2_trim), "always_core_trim": rounded(always_trim),
                "v2_core_trim_pct": rounded(100 * v2_trim / point.v2_equity)
                if point.v2_equity and point.v2_equity > 0 else None,
                "always_core_trim_pct": rounded(100 * always_trim / point.always_equity)
                if point.always_equity and point.always_equity > 0 else None,
            })
            if v32 and pending:
                events[-1].update(v32_decision_fields(v2_action, entry))
            if v2_action == "trim":
                events[-1]["v2_trim_target_reached"] = v2.debt <= TRIM_TARGET * v2.value(opening) + EPSILON
            if rounds is not None:
                if v2_action == "open":
                    round_opening = events[-1]
                elif v2_action == "close" and round_opening is not None:
                    end = point._replace(v2_equity=v2.value(opening))
                    rounds.append(financing_round_row(
                        latest_round, round_opening, end, end_session="open", closing_signal=events[-1]["signal_date"],
                    ))
                    round_opening = None
            queued, pending, delayed = False, None, False
        elif queued:
            delayed = True

        stopped_at_open = v2.stopped is not None
        intraday = min(low, close) if low is not None else close
        for account, at_open in zip(accounts, opening_ratios, strict=True):
            session_low = account.risk(day, intraday, "intraday_liquidation")
            collateral_low = account.record_collateral(at_open, session_low)
            account.settle_close(day, close)
            if telemetry is not None and account is v2:
                collateral_close = None if v2.stopped else v2.ratio(close)
                _append_telemetry(telemetry, prices, index, collateral_low, collateral_close)
        v2_equity = v2.value(close)
        v2_marks.append(v2_equity)
        if v2_equity is None or v2_equity <= 0.0:
            v2_debt_ratio_sum = None
        elif v2_debt_ratio_sum is not None:
            v2_debt_ratio_sum += v2.debt / v2_equity
        if not v2.stopped and v2.debt > EPSILON:
            levered_sessions += 1
        always_marks.append(always.value(close) if always else None)
        base_marks.append(base_shares * close)
        if latest_round and latest_round.status == "active":
            latest_round.mark(day, close, v2)
        if stages is not None:
            stages.append(finance_stage(v2, latest_round))
        if round_opening is not None and v2.stopped:
            if stopped_at_open:
                raw_exit, exit_price, session = raw_open, opening, "open"
            elif v2.stopped["reason"] == "intraday_liquidation" and low is not None and low < close:
                raw_exit, exit_price, session = raw_low, low, "intraday"
            else:
                raw_exit, exit_price, session = prices[index], close, "close"
            end = AccountMark(day, raw_exit, None, None, base_shares * exit_price)
            rounds.append(financing_round_row(latest_round, round_opening, end, end_session=session))
            round_opening = None
        previous_day = day
        if day in signals:
            review_year = day.year
            signal = signals[day]
            if queued and (pending_action == "close" or (pending_action == "trim" and signal["state"] != "关")):
                continue
            if queued and pending_action == "topup" and latest_round.status == "active":
                # An unfilled increase expires with its first-review week.
                latest_round.stage = "hold60"
            entry = opening_plans.get(day) if v32 else None
            action = (
                weekly_v32_action(signal, latest_round, entry)
                if v32 else weekly_action(signal, latest_round, prices, days, index)
            )
            if action == "hold" and latest_round.stage == "first60":
                latest_round.stage = "hold60"
            queued, pending, delayed = True, signal, False
            pending_action = action

    last_mark = AccountMark(days[-1], prices[-1], v2_marks[-1], always_marks[-1], base_marks[-1])
    windows = window_rows(events, last_mark)
    elapsed_days = (days[-1] - first_day).days
    v2_summary = v2.summary(v2_marks, elapsed_days)
    always_summary = always.summary(always_marks, elapsed_days) if always else None
    v2_summary["average_debt"] = (
        v2_debt_ratio_sum / (len(v2_marks) - 1) if v2_debt_ratio_sum is not None and len(v2_marks) > 1 else None
    )
    v2_summary["time_levered_pct"] = (
        rounded(100 * levered_sessions / (len(v2_marks) - 1)) if len(v2_marks) > 1 else None
    )
    base_summary = Account(base_shares, annual_rate, trade_cost).summary(base_marks, elapsed_days)
    result = {
        "start_date": first_day.isoformat(), "end_date": days[-1].isoformat(),
        "v2": v2_summary, "always": always_summary, "base": base_summary,
        "excess_vs_always": difference(v2_marks[-1], always_marks[-1]),
        "excess_vs_base": difference(v2_marks[-1], base_marks[-1]),
        "excess_cagr": difference(v2_summary["cagr"], base_summary["cagr"]),
        **count_outcomes(row["outcome"] for row in windows),
        "against_base": count_outcomes(row["base_outcome"] for row in windows if row["signal_date"]),
        "missing_lows": sum(day not in lows for day in days[start + 1:]),
        "missing_opens": sum(day not in opens for day in days[start + 1:]),
        "latest_round": latest_round.reading() if latest_round else None,
    }
    if stages is not None:
        result["series"] = [
            (day.isoformat(), round(nav, 8) if nav is not None else None, round(base, 8), stage)
            for day, nav, base, stage in zip(days[start:], v2_marks, base_marks, stages, strict=True)
        ]
        if record_always_navs and always is not None:
            result["always_navs"] = [round(nav, 8) if nav is not None else None for nav in always_marks]
        if telemetry is not None:
            result["telemetry"] = telemetry
        if round_opening is not None:
            rounds.append(financing_round_row(latest_round, round_opening, last_mark))
        result["rounds"] = rounds
    return result, windows, pending


def replay_rows(summary, windows):
    rows = {
        "series": summary.pop("series"), "rounds": summary.pop("rounds"),
        "decisions": [row for row in windows if row["signal_date"]],
    }
    if "telemetry" in summary:
        rows["telemetry"] = summary.pop("telemetry")
    return rows


def continuous_replay(days, prices, opens, lows, ordered_signals, start, **simulation):
    summary, windows, _ = simulate_horizon(
        days, prices, opens, lows, ordered_signals, start, record_series=True, record_telemetry=True, **simulation,
    )
    summary.pop("latest_round")
    return {**replay_rows(summary, windows), "summary": summary}


def v32_comparisons(days, prices, opens, lows, ordered_signals, start, *, record_series, **simulation):
    always_simulation = {**simulation, "loan_fraction": ALWAYS_BENCHMARK_CAP, "record_telemetry": False}
    summary, _, _ = simulate_horizon(
        days, prices, opens, lows, ordered_signals, start,
        opening_plans=None, record_series=record_series, record_always_navs=record_series, **always_simulation,
    )
    always55 = {"summary": summary["always"], "target_cap": ALWAYS_BENCHMARK_CAP}
    v31 = {"summary": summary["v2"]}
    if record_series:
        always55["navs"] = summary.pop("always_navs")
        v31["navs"] = [row[1] for row in summary["series"]]
    return {"always55": always55, "v31": v31}


def v32_replay(days, prices, opens, lows, ordered_signals, start, *, opening_plans, **simulation):
    """Replay all three financing policies on the same market dates and costs."""
    inputs = (days, prices, opens, lows, ordered_signals, start)
    replay = continuous_replay(*inputs, opening_plans=opening_plans, **simulation)
    replay.update(v32_audit(replay["decisions"]))
    replay["comparisons"] = v32_comparisons(*inputs, record_series=True, **simulation)
    return replay


def margin_reading(days, prices, opens, lows, signals, *, horizons, annual_rate=0.028,
                   trade_cost=0.0005, loan_fraction=0.50, adjustment_factors=None, full_start=None, opening_plans=None,
                   highs=None, volumes=None):
    """Compare independent QQQ cohorts under the selected financing policy."""
    ordered_signals = {date.fromisoformat(row["date"]): row for row in sorted(signals, key=lambda row: row["date"])}
    ranges = {}
    recent = []
    pending = None
    latest_round = None
    replay = full_replay = None
    v32 = opening_plans is not None
    simulation = dict(annual_rate=annual_rate, trade_cost=trade_cost, loan_fraction=loan_fraction,
                      adjustment_factors=adjustment_factors, highs=highs, volumes=volumes)
    starts = {key: bisect_right(days, calendar_start(days[-1], months)) - 1 for key, months in horizons.items()}
    longest = max((key for key, start in starts.items() if start >= 0), key=horizons.__getitem__, default=None)
    for key, start in starts.items():
        ranges[key] = None
        if start < 0:
            continue
        inputs = (days, prices, opens, lows, ordered_signals, start)
        ranges[key], windows, waiting = simulate_horizon(
            *inputs, opening_plans=opening_plans, record_series=key == longest, record_telemetry=key == longest,
            **simulation,
        )
        if v32:
            comparisons = v32_comparisons(*inputs, record_series=key == longest, **simulation)
            ranges[key].update({name: data["summary"] for name, data in comparisons.items()})
        round_reading = ranges[key].pop("latest_round")
        if key == longest:
            recent = windows[-7:][::-1]
            pending = {"date": waiting["date"], "state": waiting["state"]} if waiting else None
            latest_round = round_reading
            replay = {"horizon": key, **replay_rows(ranges[key], windows)}
            if v32:
                replay["comparisons"] = comparisons
    if full_start in days:
        inputs = (days, prices, opens, lows, ordered_signals, days.index(full_start))
        full_replay = (v32_replay(*inputs, opening_plans=opening_plans, **simulation) if v32
                       else continuous_replay(*inputs, **simulation))
    segs = []
    if replay and ranges.get("10y") and ranges.get("5y") and ranges.get("3y"):
        end_iso = days[-1].isoformat()
        segment_specs = [
            ("10 年前段", ranges["10y"]["start_date"], ranges["5y"]["start_date"]),
            ("近 5 年", ranges["5y"]["start_date"], end_iso),
            ("5 年窗口前 2 年", ranges["5y"]["start_date"], ranges["3y"]["start_date"]),
            ("近 3 年", ranges["3y"]["start_date"], end_iso),
        ]
        for label, seg_start, seg_end in segment_specs:
            metrics = series_metrics(replay["series"], seg_start, seg_end)
            if metrics is not None:
                segs.append({"label": label, "start_date": seg_start, "end_date": seg_end, **metrics})
    return {
        "as_of": days[-1].isoformat(), "starting_nav": START_NAV,
        "annual_rate": annual_rate, "trade_cost": trade_cost, "loan_fraction": loan_fraction,
        "plan_version": V32_PLAN_VERSION if v32 else PLAN_VERSION,
        "strategy_version": "V3.2" if v32 else "V3",
        **(v32_audit((full_replay or replay or {}).get("decisions", [])) if v32 else {}),
        **({"trend_sizing_mode": "dim_two_tier"} if v32 and any(
            valid_compression(row.get("compression")) for row in ordered_signals.values()) else {}),
        "strategy_name": V32_NAME if v32 else V3_NAME,
        "strategy_label": V32_STRATEGY_LABEL if v32 else STRATEGY_LABEL,
        "price_basis": "dividend_adjusted" if adjustment_factors else "price_only",
        "horizons": ranges, "recent": recent, "pending_signal": pending, "latest_round": latest_round,
        "replay": replay,
        "full_replay": full_replay,
        "diagnostics": {"segments": segs},
        "candidate": None if v32 else candidate_reading(days, prices, ordered_signals.values()),
    }
