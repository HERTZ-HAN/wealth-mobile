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

sys.path.insert(0, str(COLLECTOR_DIR))
import refresh_v2_public as engine  # noqa: E402


def configure_paths() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    (CACHE_DIR / "fred").mkdir(parents=True, exist_ok=True)
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    engine.DATA = CACHE_DIR
    engine.SNAPSHOT = PUBLIC_DATA_DIR / "snapshot-public.js"
    engine.ARCHIVED_INDEX = COLLECTOR_DIR / "ndx_full.json"


def sanitize_public_snapshot(snapshot_path: Path) -> None:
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
        engine.PREFIX + json.dumps(data, ensure_ascii=False, allow_nan=False) + ";\n",
        encoding="utf-8",
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="采集并发布严格脱敏的公开市场快照")
    parser.add_argument("--force", action="store_true", help="忽略冷却期强制重抓估值与历史拟合")
    args = parser.parse_args()

    configure_paths()
    ok = engine.refresh_locked(force=args.force)
    if engine.SNAPSHOT.is_file():
        sanitize_public_snapshot(engine.SNAPSHOT)
    # 同步历史拟合公开数据（如本次重建有更新）
    generated_analogs = COLLECTOR_DIR / "v2-analogs-data.js"
    if generated_analogs.is_file():
        shutil.copyfile(generated_analogs, PUBLIC_DATA_DIR / "analogs-public.js")
    print(f"公开行情采集完成（ok={ok}） -> {engine.SNAPSHOT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
