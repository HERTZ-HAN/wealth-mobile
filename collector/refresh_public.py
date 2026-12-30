#!/usr/bin/env python3
"""Collect public mobile, desktop and standalone LEI data for Pages."""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

COLLECTOR_DIR = Path(__file__).resolve().parent
APP_ROOT = COLLECTOR_DIR.parent
PUBLIC_DATA_DIR = APP_ROOT / "public" / "data"
CACHE_DIR = COLLECTOR_DIR / ".cache"
SEED_FRED_DIR = COLLECTOR_DIR / "seed" / "fred"

# Legacy mobile modules import their siblings directly. All desktop imports
# are package-relative so the two entry points never alias.
sys.path.insert(0, str(COLLECTOR_DIR))
sys.path.insert(0, str(APP_ROOT))

from collector.snapshot_io import (
    ANALOGS_PREFIX, CORE_PREFIX, DOMAIN, GUIDE_PREFIX, REPLAY_PREFIX,
    parse_object, public_guide, read_object, utc_now, write_atomic, write_json,
)


def load_engine():
    import refresh_v2_public as engine  # noqa: E402
    return engine


def configure_paths(engine=None) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_fred = CACHE_DIR / "fred"
    cache_fred.mkdir(parents=True, exist_ok=True)
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    # 清理历史遗留被误写入公开目录的 fred 缓存
    legacy_public_fred = PUBLIC_DATA_DIR / "fred"
    if legacy_public_fred.exists():
        shutil.rmtree(legacy_public_fred, ignore_errors=True)
    # 若云端冷启动缓存为空，从公开历史基座种子预热（绝不覆盖更新的缓存）
    if SEED_FRED_DIR.is_dir():
        for src in SEED_FRED_DIR.glob("*.csv"):
            dst = cache_fred / src.name
            if not dst.is_file() or dst.stat().st_size == 0:
                shutil.copy2(src, dst)
    if engine is not None:
        engine.DATA = CACHE_DIR
        engine.SNAPSHOT = PUBLIC_DATA_DIR / "snapshot-public.js"
        engine.ARCHIVED_INDEX = COLLECTOR_DIR / "ndx_full.json"


def sanitize_public_snapshot(snapshot_path: Path, prefix: str = GUIDE_PREFIX) -> None:
    write_json(snapshot_path, public_guide(read_object(snapshot_path, prefix)), prefix)


def compute_ev_snapshot(margin: dict) -> dict:
    """Run the app's statistics on the public ledger before dropping daily marks."""
    app = APP_ROOT / "public" / "js" / "mobile-app-v2.js"
    script = """
        const {computeV32Stats} = require(process.argv[1]);
        const margin = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        process.stdout.write(JSON.stringify(computeV32Stats(margin)));
    """
    payload = {key: margin.get(key) for key in ("annual_rate", "price_basis", "extended_replay")}
    result = subprocess.run(
        ["node", "-e", script, str(app)], input=json.dumps(payload, allow_nan=False),
        stdout=subprocess.PIPE, text=True, check=True, timeout=30,
    )
    stats = json.loads(result.stdout)
    if stats.get("dataSource") != "snapshot" or stats.get("asOfDate") != margin["extended_replay"]["series"][-1][0]:
        raise ValueError("Cannot publish a deferred ledger with fallback or stale EV statistics")
    return stats


def normalize_quote_dates(snapshot: dict) -> None:
    """Upgrade recovered public packs using only their original dated quotes."""
    board = (snapshot.get("qqqm_system") or {}).get("cn_etfs") or {}
    items = board.get("items") or []
    funds = (snapshot.get("etfs") or {}).get("funds") or {}
    for row in [*items, *funds.values()]:
        if row.get("quote_date") or not row.get("quote_at") or not row.get("price"):
            continue
        try:
            at = datetime.fromisoformat(row["quote_at"])
            if at.tzinfo is None or at > datetime.fromisoformat(snapshot["checked"]):
                continue
            day = at.astimezone(timezone(timedelta(hours=8))).date().isoformat()
        except (KeyError, TypeError, ValueError):
            continue
        if not row.get("quote_day") or row["quote_day"] == day:
            row["quote_date"] = day
    if board.get("quote_day") and any(row.get("quote_date") == board["quote_day"] for row in items):
        board["quote_date"] = board["quote_day"]


def build_split_snapshots(snapshot_path: Path, output_dir: Path | None = None) -> tuple[Path, Path]:
    """从脱敏全量快照派生冷热分包，显著降低首屏冷启动载荷：
    - snapshot-core.js：剔除 3.6MB 级日频回测序列（replay/full_replay/extended_replay.series），
      保留首页、执行、行情与赔率所需的全部核心指标与历轮摘要；
    - snapshot-replay.js：仅包含 40 年日频回测净值序列，由「研究 → 历史回测」按需懒加载。
    """
    full_data = read_object(snapshot_path, GUIDE_PREFIX)
    qqq_margin = ((full_data.get("readings") or {}).get("QQQ") or {}).get("margin") or {}
    ext_replay = qqq_margin.get("extended_replay")
    full_replay = qqq_margin.get("full_replay")
    replay_payload = {
        "updated": full_data.get("updated"),
        "checked": full_data.get("checked"),
        "public_mode": True,
        "extended_replay": ext_replay if isinstance(ext_replay, dict) else None,
        "full_replay": None if isinstance(ext_replay, dict) and ext_replay.get("series") else full_replay,
    }

    # 构造核心首屏包（浅复制 + 剥离超重回测序列与超出 1 年日线的冗余日频点）
    core_data = json.loads(json.dumps(full_data))
    normalize_quote_dates(core_data)
    core_readings = core_data.get("readings") or {}
    for sym in ("QQQ", "^GSPC"):
        mkt = core_readings.get(sym)
        if isinstance(mkt, dict) and isinstance(mkt.get("history"), list) and len(mkt["history"]) > 265:
            mkt["history"] = mkt["history"][-265:]
    core_margin = (core_readings.get("QQQ") or {}).get("margin")
    if isinstance(core_margin, dict):
        core_margin.pop("replay", None)
        core_margin.pop("full_replay", None)
        if isinstance(core_margin.get("extended_replay"), dict):
            keys = ("summary", "rounds", "price_basis", "macro_policy", "strategy_revision", "legacy_fallback_opens")
            summary = {key: ext_replay[key] for key in keys if key in ext_replay}
            if ext_replay.get("series"):
                summary.update(series_deferred=True, ev_snapshot=compute_ev_snapshot(qqq_margin))
            core_margin["extended_replay"] = summary
    # All calculations and audits use the full history. Keep only the chart
    # window consumed on mobile, and preserve its own contiguous warm-up.
    radar = core_data.get("lei_radar") or {}
    for series in (radar.get("chart") or {}).values():
        bars = series.get("bars") or []
        if len(bars) > 252:
            warmup = (series.get("warmup_closes") or []) + [bar[4] for bar in bars[:-252]]
            series.update(bars=bars[-252:], warmup_closes=warmup[-200:])
    system = core_data.get("qqqm_system") or {}
    if system.get("history_weekly_full"):
        system.pop("history_weekly", None)
    for node in (system, core_data.get("semiconductor") or {}):
        node.pop("ohlcv_daily", None)
        node.pop("ohlcv_weekly", None)
    gate = (core_readings.get("QQQ") or {}).get("execution_gate")
    if isinstance(gate, dict):
        fields = ("version", "role", "status", "reason", "signal_date", "checked_at",
                  "valid_until", "session", "us_phase", "qqq_close", "gap_warning", "implied_state")
        core_readings["QQQ"]["execution_gate"] = {k: gate[k] for k in fields if k in gate}
    core_data["split_mode"] = "core"

    directory = output_dir or PUBLIC_DATA_DIR
    core_path = directory / "snapshot-core.js"
    replay_path = directory / "snapshot-replay.js"
    for path, prefix, data in ((core_path, CORE_PREFIX, core_data), (replay_path, REPLAY_PREFIX, replay_payload)):
        body = prefix + json.dumps(data, ensure_ascii=False, allow_nan=False) + ";\n"
        write_atomic(path, body.encode("utf-8"))
    return core_path, replay_path


def print_health_summary(snapshot_path: Path, ok: bool) -> None:
    try:
        raw = snapshot_path.read_text(encoding="utf-8")
        idx = raw.find("{")
        end = raw.rfind("}")
        data = json.loads(raw[idx : end + 1])
    except (OSError, ValueError) as exc:
        print(f"[健康度摘要] 无法读取快照: {exc}", file=sys.stderr)
        return
    qqq = (data.get("readings") or {}).get("QQQ") or {}
    spx = (data.get("readings") or {}).get("^GSPC") or {}
    macro = ((qqq.get("financing_plan") or {}).get("macro") or {})
    m_series = macro.get("series") or {}
    baa = m_series.get("BAA10Y") or {}
    nfci = m_series.get("NFCI") or {}
    vs = data.get("vol_stress") or {}
    semi = data.get("semiconductor") or {}
    qm = data.get("qqqm_system") or {}
    dh = qm.get("data_health") or {}
    cn = qm.get("cn_etfs") or {}
    print("========== 子模块健康度摘要 ==========")
    print(f"总体 ok={ok} | snapshot.error={bool(data.get('error'))}")
    print(f"核心 QQQ  : date={(qqq.get('close') or {}).get('date')} | price={(qqq.get('close') or {}).get('price')} | dev={((qqq.get('close') or {}).get('deviation'))}% | repair={((qqq.get('close') or {}).get('repair'))}")
    print(f"核心 SPX  : date={(spx.get('close') or {}).get('date')} | price={(spx.get('close') or {}).get('price')}")
    print(f"宏观双灯  : state={macro.get('state')} | BAA10Y={baa.get('value')} ({baa.get('date')}, {baa.get('state')}, reason={baa.get('reason')}) | NFCI={nfci.get('value')} ({nfci.get('date')}, {nfci.get('state')}, reason={nfci.get('reason')})")
    if baa.get("error_detail") or nfci.get("error_detail"):
        print(f"FRED 诊断 : BAA={baa.get('error_detail')} | NFCI={nfci.get('error_detail')}")
    print(f"期权波动  : state={vs.get('state')} | VIX={(vs.get('series') or {}).get('vix', {}).get('value')} | VIX3M={(vs.get('series') or {}).get('vix3m', {}).get('value')} | VVIX={(vs.get('series') or {}).get('vvix', {}).get('value')} | ratio={vs.get('ratio')}")
    print(f"半导体SMH : as_of={semi.get('as_of')} | error={bool(semi.get('error'))} | state={(semi.get('signal') or {}).get('state')} | macro={(semi.get('credit_ladder') or {}).get('macro_state')}")
    print(f"QQQM 建仓 : as_of={qm.get('as_of')} | data_health.ok={dh.get('ok')} | macro={dh.get('macro_state')} | price_stale={dh.get('price_stale')} | reason={dh.get('reason')}")
    print(f"国内纳指  : expected={cn.get('expected_day')} | quote_day={cn.get('quote_day')} | healthy={cn.get('healthy')} | own_healthy={cn.get('own_healthy')} | items={len(cn.get('items') or [])} | cheapest={cn.get('cheapest_code')}")
    lr = data.get("lei_radar") or {}
    lcomp = (lr.get("compression") or {}).get("weekly") or {}
    lter = lr.get("qqqm_terrain") or {}
    lmp = lr.get("macro_panel") or {}
    print(f"观察雷达  : as_of={lr.get('as_of')} | Z={lcomp.get('z_pct')}% ({lcomp.get('state')}) | terrain={lter.get('status')} | macro={lmp.get('status')} ({len(lmp.get('cards') or {})}/5)")
    print("======================================")


SNAPSHOTS = {
    "mobile": ("snapshot-core.js", CORE_PREFIX),
    "desktop": ("desktop-snapshot.js", GUIDE_PREFIX),
    "lei": ("lei-snapshot.json", ""),
}
MOBILE_PARTS = {
    "full": "snapshot-public.js",
    "replay": "snapshot-replay.js",
    "analogs": "analogs-public.js",
}
PART_PREFIXES = {"full": GUIDE_PREFIX, "replay": REPLAY_PREFIX, "analogs": ANALOGS_PREFIX}


def manifest_entry(directory: Path, target: str) -> dict:
    filename, prefix = SNAPSHOTS[target]
    entry = {"path": f"/data/{filename}", "available": False}
    if target == "mobile":
        entry.update({part + "_path": "/data/" + name for part, name in MOBILE_PARTS.items()})
    if target == "desktop":
        entry["analogs_path"] = "/data/" + MOBILE_PARTS["analogs"]
    path = directory / filename
    if not path.is_file():
        return entry
    raw = path.read_bytes()
    obj = parse_object(raw, prefix)
    digest = sha256(raw).hexdigest()
    entry.update(available=True, sha256=digest, version=digest[:24], bytes=len(raw))
    # Report the actual file, including a missing observer or failed symbols.
    # Generation and recovery enforce the stricter publication contracts.
    if target == "lei":
        if not isinstance(obj["symbols"], dict) or not isinstance(obj["failed"], list):
            raise ValueError("Invalid LEI summary")
        entry.update(generated_at=obj.get("generated_at"), checked_at=obj.get("checked_at"),
                     market_session=obj.get("market_session"), symbol_count=len(obj["symbols"]),
                     failed_count=len(obj["failed"]))
        return entry
    qqq = obj["readings"]["QQQ"]
    entry.update(updated=obj.get("updated"), checked=obj.get("checked"),
                 valid_until=obj.get("valid_until"), qqq_date=qqq["close"]["date"])
    if target == "desktop":
        entry["has_execution_gate"] = isinstance(qqq.get("execution_gate"), dict)
    else:
        # The version covers all four mobile resources. The primary hash and
        # byte count still describe exactly the file at "path".
        if obj.get("public_mode") is not True or not entry["updated"] or not entry["qqq_date"]:
            raise ValueError("Missing public core metadata")
        hashes = [digest]
        for part, name in MOBILE_PARTS.items():
            asset = directory / name
            if not asset.is_file():
                return {"available": False, **{k: v for k, v in entry.items() if k.endswith("path")}}
            payload = asset.read_bytes()
            sibling = parse_object(payload, PART_PREFIXES[part])
            if part == "analogs":
                if not sibling.get("assets"):
                    raise ValueError("Missing analogs")
            elif (sibling.get("public_mode") is not True or sibling.get("updated") != entry["updated"]
                  or sibling.get("checked") != entry["checked"]):
                raise ValueError("Inconsistent mobile generations")
            value = sha256(payload).hexdigest()
            entry[part + "_sha256"] = value
            hashes.append(value)
        entry["version"] = sha256("".join(hashes).encode("ascii")).hexdigest()[:24]
    return entry


def write_manifest(data_dir: Path | None = None) -> dict:
    directory = data_dir or PUBLIC_DATA_DIR
    manifest = dict(schema_version=1, domain=DOMAIN, generated_at=utc_now())
    for target in SNAPSHOTS:
        try:
            manifest[target] = manifest_entry(directory, target)
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            print(f"[manifest] Invalid {target} ({type(exc).__name__}).", file=sys.stderr)
            manifest[target] = {"path": "/data/" + SNAPSHOTS[target][0], "available": False}
    write_json(directory / "manifest.json", manifest)
    return manifest


def refresh_mobile(force: bool, split_only: bool = False) -> dict | None:
    # Derive and validate every split before changing any live mobile file.
    full = PUBLIC_DATA_DIR / MOBILE_PARTS["full"]
    with TemporaryDirectory(dir=CACHE_DIR) as temp:
        stage = Path(temp)
        candidate = stage / full.name
        if full.is_file():
            shutil.copyfile(full, candidate)
        if not split_only:
            engine = load_engine()
            configure_paths(engine)
            prior = engine.SNAPSHOT
            try:
                engine.SNAPSHOT = candidate
                ok = engine.refresh_locked(force=force)
            finally:
                engine.SNAPSHOT = prior
            sanitize_public_snapshot(candidate, engine.PREFIX)
            data = read_object(candidate, engine.PREFIX)
            if not data.get("readings", {}).get("QQQ", {}).get("close"):
                raise ValueError("Mobile baseline missing")
            print_health_summary(candidate, bool(ok))
            if not ok:
                print("[mobile] Degraded inputs. Preserving error flags and close dates.", file=sys.stderr)
        core, replay = build_split_snapshots(candidate, stage)
        if not split_only:
            generated = COLLECTOR_DIR / "v2-analogs-data.js"
            analogs = PUBLIC_DATA_DIR / MOBILE_PARTS["analogs"]
            if generated.is_file():
                try:
                    raw = generated.read_bytes()
                    latest = parse_object(raw, ANALOGS_PREFIX)
                    current = read_object(analogs, ANALOGS_PREFIX) if analogs.is_file() else {}
                    if latest["generated_at"] >= current.get("generated_at", "") and latest.get("assets"):
                        write_atomic(analogs, raw)
                    else:
                        print("[analogs] Retaining newer or more complete file.", file=sys.stderr)
                except (ValueError, KeyError, OSError, TypeError) as exc:
                    print(f"[analogs] {type(exc).__name__}. Retaining previous file.", file=sys.stderr)
            candidate.replace(full)
        core.replace(PUBLIC_DATA_DIR / core.name)
        replay.replace(PUBLIC_DATA_DIR / replay.name)
    print("[mobile] Core and deferred replay built.")
    return None if split_only else data


def refresh_target(target: str, force: bool = False, split_only: bool = False, shared=None) -> dict | None:
    if target == "mobile":
        return refresh_mobile(force, split_only)
    elif target == "desktop":
        from collector.desktop import refresh_desktop_public as desktop
        # In an all-target run, both clients must see the same dated inputs.
        # Only reuse the sanitized full snapshot produced in this very run.
        if shared is not None:
            desktop.publish_snapshot(shared)
        elif not desktop.refresh_locked(force=force):
            print("[desktop] Degraded inputs. Check data_health and macro state.", file=sys.stderr)
    elif target == "lei":
        from collector.lei import refresh_lei_public as lei
        snap = lei.refresh_locked()
        print(f"[lei] symbols={len(snap['symbols'])} failed={len(snap['failed'])}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=("all", *SNAPSHOTS, "manifest"), default="all")
    parser.add_argument("--force", action="store_true", help="Bypass collection cooldowns")
    parser.add_argument("--split-only", action="store_true", help="Rebuild mobile splits without the network")
    args = parser.parse_args()
    if args.split_only and args.target not in ("all", "mobile"):
        parser.error("--split-only applies to mobile only")
    target = "mobile" if args.split_only else args.target
    failed = set()
    if target != "manifest":
        configure_paths()
        shared = None
        for name in (SNAPSHOTS if target == "all" else [target]):
            try:
                result = refresh_target(name, force=args.force, split_only=args.split_only,
                                        shared=shared if name == "desktop" else None)
                if name == "mobile":
                    shared = result
            except Exception as exc:
                failed.add(name)
                print(f"[{name}] Collection failed ({type(exc).__name__}). Retaining previous output if present.",
                      file=sys.stderr)
    manifest = write_manifest()
    for name in SNAPSHOTS:
        item = manifest[name]
        print(f"[manifest] {name}: {item.get('version', 'unavailable')}")
    # A broken core build blocks publication. An isolated optional failure
    # does not prevent the other collectors from producing their files.
    required = "mobile" if target == "all" else target
    return int(required in failed or (required != "manifest" and not manifest[required]["available"]))


if __name__ == "__main__":
    raise SystemExit(main())
