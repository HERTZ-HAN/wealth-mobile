"""Read public exchange quotes and published unit NAVs on independent clocks."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
import json
from math import isfinite
import ssl
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


SECIDS = {"513100": "1.513100", "159941": "0.159941", "159696": "0.159696", "513390": "1.513390"}
QUOTE_HOSTS = ("push2.eastmoney.com", "push2delay.eastmoney.com")
NAV_URL = "https://api.fund.eastmoney.com/f10/lsjz"
BEIJING = ZoneInfo("Asia/Shanghai")
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)
FEED_ERRORS = (OSError, HTTPException, AttributeError, KeyError, ValueError, TypeError, OverflowError)


def fetch_json(url, params, referer):
    request = Request(
        f"{url}?{urlencode(params)}",
        headers={"User-Agent": "Mozilla/5.0", "Referer": referer},
    )
    with urlopen(request, timeout=8, context=_SSL_CTX) as response:
        return json.load(response)


def positive_number(value):
    try:
        number = float(value)
    except (ValueError, TypeError):
        return None
    return number if not isinstance(value, bool) and isfinite(number) and number > 0 else None


def fetch_quotes(now):
    quotes = {}
    params = {"fltt": 2, "invt": 2, "secids": ",".join(SECIDS.values()), "fields": "f12,f2,f124"}
    for host in QUOTE_HOSTS:
        try:
            payload = fetch_json(
                f"https://{host}/api/qt/ulist.np/get", params, "https://quote.eastmoney.com/",
            )
            for row in (payload.get("data") or {}).get("diff") or []:
                code = row.get("f12")
                value = positive_number(row.get("f2"))
                stamp = positive_number(row.get("f124"))
                if code not in SECIDS or value is None or stamp is None:
                    continue
                at = datetime.fromtimestamp(stamp, timezone.utc)
                if at <= now:
                    quotes.setdefault(code, {"price": value, "quote_at": at.isoformat()})
        except FEED_ERRORS:
            continue
        if len(quotes) == len(SECIDS):
            break
    missing = [code for code in SECIDS if code not in quotes]
    if missing:
        quotes.update(fetch_tencent_quotes(missing, now))
    return quotes


def fetch_tencent_quotes(codes, now):
    symbols = ",".join(("sh" if SECIDS[code].startswith("1.") else "sz") + code for code in codes)
    request = Request(
        f"https://qt.gtimg.cn/q={symbols}",
        headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"},
    )
    try:
        with urlopen(request, timeout=8, context=_SSL_CTX) as response:
            lines = response.read().decode("gb18030").splitlines()
    except FEED_ERRORS:
        return {}
    quotes = {}
    for line in lines:
        fields = line.split("~")
        if len(fields) <= 30 or fields[2] not in codes:
            continue
        value = positive_number(fields[3])
        try:
            at = datetime.strptime(fields[30], "%Y%m%d%H%M%S").replace(tzinfo=BEIJING).astimezone(timezone.utc)
        except ValueError:
            continue
        if value is not None and at <= now:
            quotes[fields[2]] = {"price": value, "quote_at": at.isoformat()}
    return quotes


def fetch_nav(code, today):
    params = {"fundCode": code, "pageIndex": 1, "pageSize": 1}
    try:
        payload = fetch_json(NAV_URL, params, "https://fundf10.eastmoney.com/")
        rows = (payload.get("Data") or {}).get("LSJZList") or []
        if rows:
            nav = positive_number(rows[0].get("DWJZ"))
            as_of = date.fromisoformat(rows[0]["FSRQ"])
            if nav is not None and as_of <= today:
                return {"nav": nav, "nav_date": as_of.isoformat()}
    except FEED_ERRORS:
        pass
    return {}


def collect_etfs(previous, now):
    """Keep the previous dated values when either of the public feeds fails."""
    today = now.astimezone(BEIJING).date()
    with ThreadPoolExecutor(max_workers=len(SECIDS) + 1) as pool:
        quote_job = pool.submit(fetch_quotes, now)
        navs = dict(zip(SECIDS, pool.map(lambda code: fetch_nav(code, today), SECIDS), strict=True))
        quotes = quote_job.result()

    funds = {}
    previous_funds = (previous or {}).get("funds", {})
    for code in SECIDS:
        row = dict(previous_funds.get(code, {}))
        for source, field, incoming in (("quote", "quote_at", quotes.get(code, {})), ("nav", "nav_date", navs[code])):
            if incoming and incoming[field] >= (row.get(field) or ""):
                row.update(incoming)
                row.pop(f"{source}_error", None)
            else:
                row[f"{source}_error"] = True
        # Derive the trading date from the quote, never from a refresh or NAV date.
        try:
            at = datetime.fromisoformat(row.get("quote_at") or "")
            if at.tzinfo is None or at > now or not positive_number(row.get("price")):
                raise ValueError("Invalid quote")
            row["quote_date"] = at.astimezone(BEIJING).date().isoformat()
        except (TypeError, ValueError):
            row.pop("quote_date", None)
            row["quote_error"] = True
        funds[code] = row
    return {"checked": now.isoformat(), "funds": funds}
