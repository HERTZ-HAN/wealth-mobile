"""One regular-session calendar for the guide, entry system and SMH."""
from datetime import date, datetime, time, timedelta
import math
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
GRACE = timedelta(minutes=30)
US_MARKET_HOLIDAYS: frozenset[str] = frozenset({
    "2025-01-01", "2025-01-09", "2025-01-20", "2025-02-17", "2025-04-18",
    "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25",
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
    "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
    "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
    "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19",
    "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25",
    "2029-01-01", "2029-01-15", "2029-02-19", "2029-03-30", "2029-05-28",
    "2029-06-19", "2029-07-04", "2029-09-03", "2029-11-22", "2029-12-25",
    "2030-01-01", "2030-01-21", "2030-02-18", "2030-04-19", "2030-05-27",
    "2030-06-19", "2030-07-04", "2030-09-02", "2030-11-28", "2030-12-25",
})


def _is_us_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d.isoformat() not in US_MARKET_HOLIDAYS


def require_recent_sessions(days, count):
    """Check interior gaps only where the exchange calendar is known."""
    recent = days[-count:]
    if not recent:
        return
    observed = set(recent)
    day = max(recent[0], date(2025, 1, 1))
    end = min(recent[-1], date(2030, 12, 31))
    while day <= end:
        if _is_us_trading_day(day) and day not in observed:
            raise ValueError(f"Missing US trading session {day} in last {count} closes")
        day += timedelta(days=1)


def us_week_lock_day(d: date) -> date:
    """Use the final trading session of the ISO week."""
    fri = d + timedelta(days=4 - d.weekday())
    cur = fri
    for _ in range(5):
        if _is_us_trading_day(cur):
            return cur
        cur -= timedelta(days=1)
    return fri


def us_regular_close_time(day):
    """Return the regular-session close, Eastern time."""
    if day.weekday() >= 5:
        return time(16)
    if day.month == 11 and day.weekday() == 4 and 23 <= day.day <= 29:
        return time(13)
    if day.month == 12 and day.day == 24:
        return time(13)
    if day.month == 7 and day.day == 3 and day.weekday() <= 3:
        return time(13)
    return time(16)


def expected_close(now: datetime) -> date:
    local = now.astimezone(NY)
    day = local.date()
    if local < datetime.combine(day, us_regular_close_time(day), NY) + GRACE:
        day -= timedelta(days=1)
    while not _is_us_trading_day(day):
        day -= timedelta(days=1)
    return day


def last_source_close(meta: dict) -> date:
    """Limit bars by the vendor timestamp, separately from local confirmation time."""
    stamp = meta.get("regularMarketTime")
    if not isinstance(stamp, (int, float)):
        raise ValueError("Missing regular market timestamp")
    return expected_close(datetime.fromtimestamp(stamp, NY) + GRACE)


def next_confirmation(close_day: date) -> datetime:
    """A cached close expires when the next regular session should be final."""
    day = close_day + timedelta(days=1)
    while not _is_us_trading_day(day):
        day += timedelta(days=1)
    return datetime.combine(day, us_regular_close_time(day), NY) + GRACE


def closing_tick(stamp: datetime) -> bool:
    local = stamp.astimezone(NY)
    day = local.date()
    cutoff = datetime.combine(day, us_regular_close_time(day), NY)
    return _is_us_trading_day(day) and cutoff <= local <= cutoff + timedelta(seconds=1)


def confirmed_close_from_meta(
    meta: dict,
    bars: dict,
    *,
    opens=None,
    bar_days=None,
    max_delay_seconds: int = 1,
):
    """Safely confirm a lagging daily close from Yahoo meta without accepting intraday/after-hours prints."""
    if not isinstance(meta, dict):
        return None
    stamp = meta.get("regularMarketTime")
    close_quote = meta.get("regularMarketPrice")
    if type(stamp) not in (int, float) or not math.isfinite(stamp):
        return None
    if type(close_quote) not in (int, float) or not math.isfinite(close_quote) or close_quote <= 0:
        return None
    quote_at = datetime.fromtimestamp(stamp, NY)
    quote_day = quote_at.date()
    if not _is_us_trading_day(quote_day) or quote_day in bars:
        return None
    end_at = datetime.combine(quote_day, us_regular_close_time(quote_day), NY)
    if not (end_at <= quote_at <= end_at + timedelta(seconds=max_delay_seconds)):
        return None
    if opens is not None and quote_day not in opens:
        return None
    if bar_days is not None and quote_day not in bar_days:
        return None
    return quote_day, float(close_quote)
