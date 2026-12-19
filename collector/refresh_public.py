#!/usr/bin/env python3
"""
财富手机APP · 云端与本机通用的纯公开行情采集入口
- 100% 基于 Python 3.12 标准库，零第三方依赖，可直接运行于 GitHub Actions (ubuntu-latest)
- 输出严格脱敏的 public/data/snapshot-public.js 与 public/data/analogs-public.js
- 严禁采集或写入任何个人持仓、个人成本预警或本机绝对路径
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import shutil
import sys

COLLECTOR_DIR = Path(__file__).resolve().parent
APP_ROOT = COLLECTOR_DIR.parent
PUBLIC_DATA_DIR = APP_ROOT / "public" / "data"
CACHE_DIR = COLLECTOR_DIR / ".cache"
SEED_FRED_DIR = COLLECTOR_DIR / "seed" / "fred"

sys.path.insert(0, str(COLLECTOR_DIR))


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


def sanitize_public_snapshot(snapshot_path: Path, prefix: str = "window.wealthGuideV2 = ") -> None:
    raw = snapshot_path.read_text(encoding="utf-8")
    idx = raw.find("{")
    end = raw.rfind("}")
    if idx < 0 or end <= idx:
        raise ValueError("公开快照 JSON 结构无效")
    data = json.loads(raw[idx : end + 1])
    if isinstance(data.get("semiconductor"), dict):
        data["semiconductor"].pop("alerts", None)
    data["public_mode"] = True
    data["sanitized_at"] = datetime.now(timezone.utc).isoformat()
    snapshot_path.write_text(
        prefix + json.dumps(data, ensure_ascii=False, allow_nan=False) + ";\n",
        encoding="utf-8",
    )
    snapshot_path.chmod(0o644)


def build_split_snapshots(snapshot_path: Path) -> tuple[Path, Path]:
    """从脱敏全量快照派生冷热分包，显著降低首屏冷启动载荷：
    - snapshot-core.js：剔除 3.6MB 级日频回测序列（replay/full_replay/extended_replay.series），
      保留首页、执行、行情与赔率所需的全部核心指标与 71 轮摘要；
    - snapshot-replay.js：仅包含 40 年日频回测净值序列，由「研究 → 历史回测」按需懒加载。
    """
    raw = snapshot_path.read_text(encoding="utf-8")
    idx = raw.find("{")
    end = raw.rfind("}")
    if idx < 0 or end <= idx:
        raise ValueError("公开快照 JSON 结构无效")
    full_data = json.loads(raw[idx : end + 1])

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
            core_margin["extended_replay"] = {
                "summary": core_margin["extended_replay"].get("summary"),
                "rounds": core_margin["extended_replay"].get("rounds"),
                "series_deferred": True,
            }
    core_data["split_mode"] = "core"

    core_path = PUBLIC_DATA_DIR / "snapshot-core.js"
    replay_path = PUBLIC_DATA_DIR / "snapshot-replay.js"
    core_path.write_text(
        "window.wealthGuideV2Core = " + json.dumps(core_data, ensure_ascii=False, allow_nan=False) + ";\n",
        encoding="utf-8",
    )
    replay_path.write_text(
        "window.wealthGuideV2Replay = " + json.dumps(replay_payload, ensure_ascii=False, allow_nan=False) + ";\n",
        encoding="utf-8",
    )
    core_path.chmod(0o644)
    replay_path.chmod(0o644)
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
    print("======================================")


def main() -> int:
    parser = argparse.ArgumentParser(description="采集并发布严格脱敏的公开市场快照")
    parser.add_argument("--force", action="store_true", help="忽略冷却期强制重抓估值与历史拟合")
    parser.add_argument("--split-only", action="store_true", help="仅基于现有 snapshot-public.js 派生冷热分包，不发起网络采集")
    args = parser.parse_args()

    if args.split_only:
        configure_paths()
        snap_path = PUBLIC_DATA_DIR / "snapshot-public.js"
        if not snap_path.is_file():
            raise FileNotFoundError(f"未找到现有快照: {snap_path}")
        core_path, replay_path = build_split_snapshots(snap_path)
        print(
            f"已派生冷热分包 -> core={core_path.stat().st_size / 1024:.1f} KB, "
            f"replay={replay_path.stat().st_size / 1024:.1f} KB"
        )
        return 0
    engine = load_engine()
    configure_paths(engine)
    ok = engine.refresh_locked(force=args.force)
    if engine.SNAPSHOT.is_file():
        sanitize_public_snapshot(engine.SNAPSHOT, getattr(engine, "PREFIX", "window.wealthGuideV2 = "))
        core_path, replay_path = build_split_snapshots(engine.SNAPSHOT)
        print(
            f"已派生冷热分包 -> core={core_path.stat().st_size / 1024:.1f} KB, "
            f"replay={replay_path.stat().st_size / 1024:.1f} KB"
        )
    # 同步历史拟合公开数据（如本次重建有更新）
    generated_analogs = COLLECTOR_DIR / "v2-analogs-data.js"
    if generated_analogs.is_file():
        shutil.copyfile(generated_analogs, PUBLIC_DATA_DIR / "analogs-public.js")
        print(f"已同步历史拟合数据 -> {PUBLIC_DATA_DIR / 'analogs-public.js'}")
    # 再次确认 public/data/fred 不存在
    legacy_public_fred = PUBLIC_DATA_DIR / "fred"
    if legacy_public_fred.exists():
        shutil.rmtree(legacy_public_fred, ignore_errors=True)
    if engine.SNAPSHOT.is_file():
        print_health_summary(engine.SNAPSHOT, bool(ok))
    print(f"公开行情采集完成（ok={ok}） -> {engine.SNAPSHOT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
