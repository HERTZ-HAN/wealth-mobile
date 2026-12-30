#!/usr/bin/env python3
"""Build the standalone public LEI board using completed sessions only."""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time as wall_time, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from typing import Any, Optional, Sequence
from zoneinfo import ZoneInfo

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    __package__ = "collector.lei"

from ..snapshot_io import DOMAIN, read_object, write_json
from . import lei_engine as engine

COLLECTOR = Path(__file__).resolve().parents[1]
CACHE = COLLECTOR / ".cache/lei_data_cache"
SNAPSHOT = COLLECTOR.parent / "public/data/lei-snapshot.json"
CADENCE = {'intraday_sec': 300, 'closed_sec': 1800, 'page_poll_sec': 60}
MAX_QUOTE_AGE = 7200
NY = ZoneInfo('America/New_York')
# Keep the standalone runtime in sync with guide_sessions.py for 2025-2030.
US_MARKET_HOLIDAYS = frozenset({
    '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18',
    '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
    '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
    '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
    '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
    '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
    '2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19',
    '2028-07-04', '2028-09-04', '2028-11-23', '2028-12-25',
    '2029-01-01', '2029-01-15', '2029-02-19', '2029-03-30', '2029-05-28',
    '2029-06-19', '2029-07-04', '2029-09-03', '2029-11-22', '2029-12-25',
    '2030-01-01', '2030-01-21', '2030-02-18', '2030-04-19', '2030-05-27',
    '2030-06-19', '2030-07-04', '2030-09-02', '2030-11-28', '2030-12-25',
})
# Preserve holiday-shortened weeks in the existing ten-year history.
HISTORICAL_FRIDAY_CLOSURES = frozenset({
    '2016-01-01', '2016-03-25', '2017-04-14', '2018-03-30', '2019-04-19',
    '2020-04-10', '2020-07-03', '2020-12-25', '2021-01-01', '2021-04-02',
    '2021-12-24', '2022-04-15', '2023-04-07', '2024-03-29',
})
FIELDS = ('open', 'high', 'low', 'close', 'volume')
DEFAULT = 'QQQ,QQQM,SPY,SMH,NVDA,TSLA,AAPL,MSFT,META,GOOGL,AMD,GLD,IBIT'
LRS_SYMBOLS = ('QQQ', 'SPY', '^NDX', '^GSPC')
MARKS = {'top': '顶部构造', 'bottom': '底部构造', 'top_2b': '顶部 2B', 'bottom_2b': '底部 2B'}
COLORS = {'绿': '多头协同', '黑': '空头协同', '灰': '关键波动'}
MACDS = [f'{a}/{b}' for a, b in engine.PRESETS]
BASE = ['date', *FIELDS, 'ma20', 'ema20', 'ma60', 'ema60', 'ma120', 'ema120', 'ma200',
        'color', 'is_key_fluctuation_event', 'bias120', 'ma_bias120', 'bw', 'volume_ratio']
COLUMNS = BASE + ['d20', 'd60', 'd120'] + MACDS
Bar = dict[str, Any]


def symbols(raw: str) -> list[str]:
    """规范代码、保序去重，拒绝路径和空代码。"""
    items = list(dict.fromkeys(s.strip().upper() for s in raw.split(',')))
    if not all(re.fullmatch(r'\^?[A-Z0-9][A-Z0-9.\-]{0,19}', x) and '..' not in x for x in items):
        raise ValueError('请输入逗号分隔的有效美股代码')
    return items


def _is_us_trading_day(day: date) -> bool:
    key = day.isoformat()
    return day.weekday() < 5 and key not in US_MARKET_HOLIDAYS and key not in HISTORICAL_FRIDAY_CLOSURES


def us_regular_close_time(day: date) -> wall_time:
    if day.weekday() < 5 and (
            (day.month == 11 and day.weekday() == 4 and 23 <= day.day <= 29)
            or (day.month == 12 and day.day == 24)
            or (day.month == 7 and day.day == 3 and day.weekday() <= 3)):
        return wall_time(13)
    return wall_time(16)


def us_week_lock_day(day: date) -> date:
    end = day + timedelta(days=4-day.weekday())
    while not _is_us_trading_day(end):
        end -= timedelta(days=1)
    return end


def cutoff(now: datetime) -> date:
    """Latest closed US trading day at the supplied instant."""
    local = now.astimezone(NY)
    day = local.date()
    if local.time() < us_regular_close_time(day):
        day -= timedelta(days=1)
    while not _is_us_trading_day(day):
        day -= timedelta(days=1)
    return day


def positive(x: Any) -> bool:
    """拒绝空值、布尔值、无限值和非正数。"""
    return type(x) in (int, float) and 0 < x <= sys.float_info.max and math.isfinite(x)


def market_timestamp(meta: Bar) -> Optional[datetime]:
    stamp = meta.get('regularMarketTime') if isinstance(meta, dict) else None
    try:
        return datetime.fromtimestamp(stamp, NY) if positive(stamp) else None
    except (OSError, ValueError, OverflowError):
        return None


def clean_bars(rows: Sequence[Bar], through: date) -> list[Bar]:
    """按交易日期升序，每天保留最后一根完整、收盘且价格关系合法的日线。"""
    dates: dict[str, Bar] = {}
    for b in rows:
        if not isinstance(b, dict) or not all(positive(b.get(k)) for k in FIELDS):
            continue
        try:
            d = date.fromisoformat(b['date'])
        except (ValueError, TypeError, KeyError):
            continue
        if d > through or not _is_us_trading_day(d):
            continue
        if not b['low'] <= min(b['open'], b['close']) <= max(b['open'], b['close']) <= b['high']:
            continue
        row = {k:b[k] for k in FIELDS}
        row['date'] = d.isoformat()
        if 'adj_close' in b:
            row['adj_close'] = b['adj_close'] if positive(b['adj_close']) else None
        dates[row['date']] = row
    return [dates[k] for k in sorted(dates)]


def weekly_bars(bars: Sequence[Bar], through: date) -> list[Bar]:
    """Only publish weeks ending on their actual final session."""
    groups: dict[date, Bar] = {}
    for b in bars:
        d = date.fromisoformat(b['date'])
        if d > through or not _is_us_trading_day(d):
            continue
        end = us_week_lock_day(d)
        if end not in groups:
            groups[end] = {k:b[k] for k in ('date', *FIELDS)}
        else:
            g = groups[end]
            g.update(date=b['date'], high=max(g['high'],b['high']), low=min(g['low'],b['low']),
                     close=b['close'], volume=g['volume']+b['volume'])
    return [g for end, g in groups.items() if g['date'] == end.isoformat()]


def parse_yahoo(obj: Bar, now: datetime) -> list[Bar]:
    """将图表接口的并行字段按同一时间戳对齐，缺项不左移。"""
    market = market_timestamp(obj.get('meta'))
    if market is None:
        return []
    indicators = obj['indicators']
    quotes = indicators['quote'][0]
    adj = (indicators.get('adjclose') or [{}])[0].get('adjclose') or []
    rows = []
    for i, stamp in enumerate(obj['timestamp']):
        if not positive(stamp):
            continue
        day = datetime.fromtimestamp(stamp, NY).date().isoformat()
        try:
            item = {key:quotes[key][i] for key in FIELDS}
        except (IndexError, KeyError, TypeError):
            continue
        rows.append(dict(item, date=day, adj_close=adj[i] if i < len(adj) else None))
    return clean_bars(rows, min(cutoff(now), cutoff(market)))


def in_regular_hours(now: datetime) -> bool:
    local = now.astimezone(NY)
    return (_is_us_trading_day(local.date()) and
            wall_time(9, 30) <= local.time() < us_regular_close_time(local.date()))


def period_session(periods: Bar, now: datetime) -> str:
    local = now.astimezone(NY)
    if not _is_us_trading_day(local.date()):
        return 'closed'
    stamp = now.timestamp()
    for name in ('pre', 'regular', 'post'):
        part = periods.get(name)
        if isinstance(part, dict) and positive(part.get('start')) and positive(part.get('end')):
            if part['start'] <= stamp < part['end']:
                if name == 'regular' and not in_regular_hours(now):
                    return 'closed'
                if name == 'post' and not us_regular_close_time(local.date()) <= local.time() < wall_time(20):
                    return 'closed'
                return name
    return 'closed'


def quote_meta(meta: Bar) -> Bar:
    """Keep only finite quote fields, separate from all OHLCV arrays."""
    fields = ('regularMarketTime', 'regularMarketPrice', 'previousClose',
              'regularMarketDayHigh', 'regularMarketDayLow', 'regularMarketVolume')
    result = {k: meta[k] for k in fields if positive(meta.get(k))}
    periods = meta.get('currentTradingPeriod')
    if isinstance(periods, dict):
        result['currentTradingPeriod'] = {
            name: {k: part[k] for k in ('start', 'end') if positive(part.get(k))}
            for name, part in periods.items() if name in ('pre', 'regular', 'post') and isinstance(part, dict)}
    return result


def changed_basis(reference: Any, latest_price: float) -> bool:
    return (positive(reference) and positive(latest_price)
            and abs(reference - latest_price) > 0.02 * latest_price)


def quote_reference(meta: Bar, latest_price: float) -> Optional[float]:
    # If two comparable references conflict, either mismatch requires a rebuild.
    previous = meta.get('previousClose')
    chart = meta.get('chartPreviousClose')
    return previous if changed_basis(previous, latest_price) or not positive(chart) else chart


def quote_change(price: Any, prev: Any) -> tuple[Optional[float], Optional[float]]:
    if not positive(prev):
        return None, None
    if not positive(price):
        return prev, None
    change = (price / prev - 1) * 100
    return prev, change if math.isfinite(change) else None


def parse_intraday(obj: Bar, latest_close_date: str, latest_close_price: float,
                   now: datetime, prev_close_price: Optional[float] = None, *, online: bool = True,
                   quick: bool = False) -> Bar:
    """Read only chart metadata. Never construct a bar from a quote."""
    raw = obj['meta'] if isinstance(obj.get('meta'), dict) else {}
    meta = quote_meta(raw)
    market = market_timestamp(meta)
    trade_date = market.date().isoformat() if market else None
    newer = bool(trade_date and trade_date > str(latest_close_date))
    price = meta.get('regularMarketPrice')
    baseline = latest_close_price if newer else (meta.get('previousClose') or prev_close_price)
    prev, change = quote_change(price, baseline)
    periods = meta.get('currentTradingPeriod')
    if periods:
        session = period_session(periods, now)
    else:
        session = 'regular' if newer and in_regular_hours(now) else 'closed'
    valid_tick = bool(market and _is_us_trading_day(market.date()) and (
        wall_time(9, 30) <= market.time() <= us_regular_close_time(market.date())
        or period_session(periods or {}, market) == 'post'))
    fresh = bool(valid_tick and market.date() == now.astimezone(NY).date()
                 and 0 <= now.timestamp() - market.timestamp() <= MAX_QUOTE_AGE)
    reference = quote_reference(raw, latest_close_price)
    mismatch = newer and (changed_basis(reference, latest_close_price) or (quick and not positive(reference)))
    stale = not online or not valid_tick or mismatch or (newer and (not fresh or price is None))
    live = newer and not stale and session in ('regular', 'post')
    if mismatch or (newer and not valid_tick):
        prev, change = None, None
    quote = dict(price=price, prev_close=prev, change_pct=change,
                 day_high=meta.get('regularMarketDayHigh'), day_low=meta.get('regularMarketDayLow'),
                 day_volume=meta.get('regularMarketVolume'), market_time=market.isoformat() if market else None,
                 trade_date=trade_date, session=session, is_live=live, stale=stale, periods=periods)
    if mismatch:
        quote['fallback'] = True
    return quote


def years_before(day: date, years: int) -> date:
    """日历年回溯，闰日落到二月末。"""
    try:
        return day.replace(year=day.year-years)
    except ValueError:
        return day.replace(year=day.year-years, day=28)


def cache_through(record: Bar, today: date) -> date:
    """离线复算不能让旧缓存中尚未结束的周随着系统时间自动转为已完成周。"""
    try:
        stamp = datetime.fromisoformat(record['fetched_at'].replace('Z', '+00:00'))
        through = min(today, cutoff(stamp))
    except (ValueError, KeyError, AttributeError):
        through = min(today, date.fromisoformat(record['bars'][-1]['date']))
    market = market_timestamp(record.get('intraday_meta'))
    return min(through, cutoff(market)) if market else through


def fetch_chart(symbol: str, query: Bar, now: datetime, opener: Any) -> Bar:
    """Always parse complete daily responses with a frozen close cutoff."""
    tail = urllib.parse.quote(symbol, safe='') + '?' + urllib.parse.urlencode(query)
    reason = '行情接口不可用'
    for attempt in range(4):
        if attempt:
            time.sleep(2**(attempt-1))
        host = ('query1','query2')[attempt % 2]
        req = urllib.request.Request(f'https://{host}.finance.yahoo.com/v8/finance/chart/{tail}',
                                     headers={'User-Agent': 'Mozilla/5.0'})
        try:
            with opener.open(req, timeout=18) as response:
                obj = json.load(response)['chart']['result'][0]
            meta = obj['meta']
            if not isinstance(meta, dict) or str(meta.get('symbol', symbol)).upper() != symbol:
                raise ValueError('行情代码不匹配')
            rows = parse_yahoo(obj, now)
            if not rows:
                raise ValueError('行情缺失')
            return dict(symbol=symbol, currency=meta.get('currency'), exchange=meta.get('exchangeName'),
                        exchange_timezone=meta.get('exchangeTimezoneName'), instrument_type=meta.get('instrumentType'),
                        long_name=meta.get('longName') or meta.get('shortName') or symbol,
                        fetched_at=now.astimezone(timezone.utc).isoformat(), source='yahoo_chart_v8_1d',
                        bars=rows, intraday_meta=quote_meta(meta))
        except urllib.error.HTTPError as exc:
            reason = f'接口状态码 {exc.code}'
        except (OSError, HTTPException):
            reason = '网络或代理连接失败'
        except (ValueError, TypeError, IndexError, KeyError, OverflowError, AttributeError):
            reason = '行情响应缺失或无效'
    raise ValueError(reason)


def download(symbol: str, years: int, now: datetime, opener: Any) -> Bar:
    query = {'range':f'{years}y', 'interval':'1d'}
    if years not in (1,2,5,10):
        first = datetime.combine(years_before(now.date(),years), datetime.min.time(), NY)
        query = {'period1':str(int(first.timestamp())), 'period2':str(int(now.timestamp())), 'interval':'1d'}
    return fetch_chart(symbol, query, now, opener)


def load_history(symbol: str, years: int, now: datetime, opener: Any = None) -> Bar:
    """离线完全不访问网络。短窗口只截取计算输入，避免覆盖已有长缓存。"""
    path = CACHE / (symbol+'.json')
    record = None
    through = cutoff(now)
    if path.is_file():
        try:
            record = json.loads(path.read_text(encoding='utf-8'))
            if record['symbol'] != symbol:
                raise ValueError('缓存代码不匹配')
            record['bars'] = clean_bars(record['bars'], through)
            if not record['bars']:
                record = None
        except (KeyError, TypeError, ValueError):
            record = None
    mode = '离线缓存'
    if opener is not None:
        try:
            # 刷新已有十年缓存时保留历史长度，避免拆股前后的旧数据与新数据混接。
            request_years = years
            if record:
                start = date.fromisoformat(record['bars'][0]['date'])
                request_years = max(years, min(50,round((through-start).days/365.25)))
            fresh = download(symbol, request_years, now, opener)
            first = years_before(through, request_years)
            if record and (fresh['bars'][-1]['date'] < record['bars'][-1]['date'] or
                           len(fresh['bars']) < .98*sum(b['date'] >= str(first) for b in record['bars'])):
                raise ValueError('接口返回历史过短或过旧')
            write_json(path, fresh)
            record, mode = fresh, '在线更新'
        except ValueError as exc:
            if not record:
                raise
            mode = '回退缓存'
            print(f'{symbol} {exc}，已回退到本地缓存。', file=sys.stderr)
    if not record:
        raise ValueError('没有有效日线缓存，请在联网环境刷新')
    as_of = cache_through(record,through)
    floor = str(years_before(as_of,years))
    selected = [b for b in record['bars'] if floor <= b['date'] <= str(as_of)]
    if not selected:
        raise ValueError('指定时段内没有有效日线')
    return dict(record, bars=selected, mode=mode)


def frame(bars: list[Bar], symbol: str, monitor: int, window: int, weekly: bool) -> Optional[Bar]:
    """预热用全量历史，图表用紧凑序列，路标按确认日期另存。"""
    if not bars:
        return None
    span, keep = (260,260) if weekly else (252,756)
    rows = engine.analyze(bars, symbol, monitor, window, weekly)
    points = []
    for r in rows[-keep:]:
        point = [r[k] for k in BASE] + [r['deductions'][str(n)]['today'] for n in engine.PERIODS]
        point.extend([[r['macd'][key][k] for k in ('diff','signal','hist')] for key in MACDS])
        # 仅渲染序列保留六位小数，全部状态判定与最新诊断用原精度。
        points.append([[round(v,6) if v is not None else None for v in x] if isinstance(x,list)
                       else round(x,6) if isinstance(x,float) else x for x in point])
    events = [dict(r['structure'][key], date=r['date'], kind=key, label=desc)
              for r in rows[-keep:] for key,desc in MARKS.items() if r['structure'][key]]
    spikes = [dict(r['spike'], ratio=r['volume_ratio']) for r in rows[-keep:] if r['spike']]
    out = dict(count=len(rows), latest=rows[-1], rows=points, vrvp=engine.vrvp(bars,span),
               spikes=spikes, events=events)
    if not weekly:
        out['edge'] = engine.signal_edge(bars, rows, monitor=monitor, window=window)
    return out


def scan(record: Bar, through: date, monitor: int, window: int) -> Bar:
    """同一批收盘日线计算日周状态和两种滞后口径。"""
    symbol, bars = record['symbol'], record['bars']
    public = ('symbol', 'currency', 'exchange', 'exchange_timezone', 'instrument_type',
              'long_name', 'fetched_at', 'source', 'mode')
    result = {key: record[key] for key in public if key in record}
    result['daily'] = frame(bars, symbol, monitor, window, False)
    result['weekly'] = frame(weekly_bars(bars,cache_through(record,through)), symbol, monitor, window, True)
    if symbol in LRS_SYMBOLS:
        result['lrs'] = {f'lag{lag}':engine.lrs(bars, lag) for lag in (1,0)}
    return result


def ny_now() -> datetime:
    return datetime.now(NY)


def local_iso(now: datetime) -> str:
    return now.astimezone(timezone.utc).isoformat(timespec='seconds')


def age(value: Any, now: datetime) -> float:
    try:
        stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
        elapsed = now.timestamp() - stamp.timestamp()
        return elapsed if elapsed >= 0 and stamp.tzinfo else math.inf
    except (AttributeError, ValueError, TypeError, OverflowError, OSError):
        return math.inf


def complete(snap: Bar, now: datetime) -> bool:
    try:
        if (snap['version'] != 1 or not snap['symbols'] or not set(COLUMNS).issubset(snap['columns'])
                or snap['monitor'] not in engine.PERIODS or not 1 <= snap['window'] <= 20):
            return False
        through = cutoff(now)
        for sym, item in snap['symbols'].items():
            daily = item['daily']
            latest = daily['latest']
            day = date.fromisoformat(latest['date'])
            if (symbols(sym) != [sym] or item['symbol'] != sym or not positive(latest['close'])
                    or day > through or not _is_us_trading_day(day) or latest['date'] != daily['rows'][-1][0]
                    or (sym in LRS_SYMBOLS and not item.get('lrs'))):
                return False
            if item['weekly']:
                last = date.fromisoformat(item['weekly']['latest']['date'])
                if last > day or last != us_week_lock_day(last):
                    return False
        return True
    except (KeyError, IndexError, TypeError, ValueError, AttributeError):
        return False


def market_session(snap: Bar, now: datetime) -> str:
    """Re-evaluate the exchange clock on wake, including across trading days."""
    sessions = set()
    local = now.astimezone(NY)
    opening = local.replace(hour=9, minute=30, second=0, microsecond=0)
    checked_today = age(snap.get('checked_at'), now) <= (local-opening).total_seconds()
    for item in snap.get('symbols', {}).values():
        quote = item.get('intraday') or {}
        periods = quote.get('periods') or {}
        session = period_session(periods, now)
        start = (periods.get('regular') or {}).get('start')
        if session != 'closed' or (periods and checked_today) or (
                positive(start) and start < 253402300800 and datetime.fromtimestamp(start, NY).date() == local.date()):
            sessions.add(session)
        elif not periods and checked_today and in_regular_hours(now) and quote.get('trade_date'):
            sessions.add('regular' if quote['trade_date'] > item['daily']['latest']['date'] else 'closed')
    if sessions:
        return next(name for name in ('regular', 'post', 'pre', 'closed') if name in sessions)
    return 'regular' if in_regular_hours(now) else 'closed'



def fetch_symbols(pool: Sequence[str], now: datetime, years: int, *, offline: bool = False):
    """Fetch independently and deliver results in watchlist order."""
    def fetch(sym):
        try:
            opener = None if offline else urllib.request.build_opener()
            return sym, load_history(sym, years, now, opener), None
        except (OSError, ValueError) as exc:
            return sym, None, exc

    with ThreadPoolExecutor(max_workers=3) as executor:
        yield from executor.map(fetch, pool)


def validate_board(snap: Bar) -> None:
    """A cache hit must be as complete as a freshly generated 13-symbol board."""
    checked = datetime.fromisoformat(snap["checked_at"].replace("Z", "+00:00"))
    if (not checked.tzinfo or snap.get("cloud_source") != DOMAIN or snap["failed"] != []
            or set(snap["symbols"]) != set(symbols(DEFAULT))
            or not snap["years"] or not snap["full_updated_at"] or not snap["generated_at"]
            or not snap["market_session"] or not snap["refresh_cadence"] or "intraday_updated_at" not in snap
            or not complete(snap, checked)
            or any(not row.get("weekly") or not row.get("intraday") for row in snap["symbols"].values())):
        raise ValueError("Incomplete LEI board or inconsistent market dates")


def refresh_locked(*, offline=False, now=None, years=10, monitor=20, window=10) -> Bar:
    """The scan and the exchange cutoff refer to the same point in time."""
    start = now or ny_now()
    metadata, previous_closes = {}, {}
    items, errors = {}, []
    for sym, record, error in fetch_symbols(symbols(DEFAULT), start, years, offline=offline):
        if not error:
            try:
                items[sym] = scan(record, cutoff(start), monitor, window)
            except (OSError, ValueError) as exc:
                error = exc
        if error:
            print(f"LEI {sym} failed ({type(error).__name__})", file=sys.stderr)
            errors.append(sym)
            continue
        metadata[sym] = {'meta': record.get('intraday_meta')}
        if len(record['bars']) >= 2:
            previous_closes[sym] = record['bars'][-2]['close']
    if errors:
        raise ValueError(f"Incomplete LEI board ({len(errors)} missing symbols)")
    finish = now or ny_now()
    timestamp = local_iso(finish)
    snap = dict(version=1, years=years, monitor=monitor, window=window, columns=COLUMNS,
                symbols=items, failed=errors, full_updated_at=timestamp, cloud_source=DOMAIN)
    updated = False
    for sym, item in items.items():
        latest = item['daily']['latest']
        online = item.get('mode') == '在线更新'
        quote = parse_intraday(metadata[sym], latest['date'], latest['close'], finish,
                               prev_close_price=previous_closes.get(sym), online=online)
        if online and not quote['stale'] and quote['price'] and quote['market_time']:
            updated = True
        item['intraday'] = quote
    snap.update(generated_at=timestamp, checked_at=timestamp,
                intraday_updated_at=timestamp if updated else None, refresh_cadence=CADENCE)
    snap['market_session'] = market_session(snap, finish)
    validate_board(snap)
    if SNAPSHOT.is_file():
        try:
            previous = read_object(SNAPSHOT)
        except (ValueError, OSError) as exc:
            print(f"LEI baseline unreadable ({type(exc).__name__}).", file=sys.stderr)
            previous = {}
        if complete(previous, finish):
            for sym, prior in previous['symbols'].items():
                if sym not in items or items[sym]['daily']['latest']['date'] < prior['daily']['latest']['date']:
                    raise ValueError(f"Refusing to drop or regress LEI {sym}")
            if not offline and all(item['mode'] == '回退缓存' for item in items.values()):
                raise ValueError("All LEI feeds fell back to cache")
    write_json(SNAPSHOT, snap)
    return snap


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use only cached public bars")
    result = refresh_locked(offline=parser.parse_args().offline)
    print(f"LEI symbols={len(result['symbols'])}, failed={len(result['failed'])}")
