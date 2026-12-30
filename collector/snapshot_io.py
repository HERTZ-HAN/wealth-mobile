"""Strict, non-executing JSON reads and atomic public file writes."""

from __future__ import annotations

import json
import os
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

DOMAIN = "otterwealth.win"
GUIDE_PREFIX = "window.wealthGuideV2 = "
CORE_PREFIX = "window.wealthGuideV2Core = "
REPLAY_PREFIX = "window.wealthGuideV2Replay = "
ANALOGS_PREFIX = "window.wealthGuideAnalogs = "

# Project only known public fields. Local trackers, profiles and new private
# top-level fields cannot pass through a restored snapshot.
GUIDE_FIELDS = frozenset((
    "readings", "updated", "checked", "valid_until", "error", "stale",
    "valuation", "valuation_checked", "valuation_error", "forward_valuation",
    "forward_valuation_checked", "forward_valuation_error", "etfs", "premiums",
    "vol_stress", "analogs_checked", "semiconductor", "qqqm_system", "lei_radar",
))


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def public_guide(data: dict) -> dict:
    # Project the guide instead of copying local monitoring and account branches.
    snapshot = {key: value for key, value in data.items() if key in GUIDE_FIELDS}
    if isinstance(snapshot.get("semiconductor"), dict):
        snapshot["semiconductor"] = dict(snapshot["semiconductor"])
        snapshot["semiconductor"].pop("alerts", None)
    snapshot.update(public_mode=True, cloud_source=DOMAIN, sanitized_at=utc_now())
    return snapshot


def validate_desktop(snapshot: dict) -> None:
    """Use the same publication contract for generated and recovered guides."""
    required = ("updated", "checked", "valid_until", "valuation", "forward_valuation",
                "etfs", "vol_stress", "lei_radar", "semiconductor", "qqqm_system", "sanitized_at")
    if (snapshot.get("public_mode") is not True or snapshot.get("cloud_source") != DOMAIN
            or snapshot.get("error") or not all(snapshot.get(key) for key in required)
            or not isinstance(snapshot.get("premiums"), dict)
            or not snapshot["semiconductor"].get("metrics", {}).get("close")
            or "alerts" in snapshot["semiconductor"]
            or not snapshot["qqqm_system"].get("qqqm", {}).get("close")):
        raise ValueError("Desktop modules incomplete")
    if snapshot.keys() - GUIDE_FIELDS - {"public_mode", "cloud_source", "sanitized_at", "offline_baseline"}:
        raise ValueError("Unexpected desktop fields")
    qqq = snapshot["readings"]["QQQ"]
    gate = qqq.get("execution_gate")
    if not isinstance(gate, dict) or not gate.get("status") or gate.get("role") != "observe_only":
        raise ValueError("Missing desktop execution observer")
    close = date.fromisoformat(qqq["close"]["date"])
    if close.isoformat() != snapshot["readings"]["^GSPC"]["close"]["date"]:
        raise ValueError("Inconsistent guide close dates")


def invalid_constant(value):
    raise ValueError(f"Invalid JSON constant {value}")


def parse_object(raw: bytes, prefix: str = "") -> dict:
    text = raw.decode("utf-8").strip()
    if prefix == ANALOGS_PREFIX and text.startswith("//"):
        text = text.partition("\n")[2].lstrip()
    if prefix:
        if not text.startswith(prefix) or not text.endswith(";"):
            raise ValueError("Unexpected snapshot wrapper")
        text = text[len(prefix):-1]
    data = json.loads(text, parse_constant=invalid_constant)
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object")
    return data


def read_object(path: Path, prefix: str = "") -> dict:
    return parse_object(path.read_bytes(), prefix)


def write_atomic(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            temp.chmod(0o644)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def write_json(path: Path, data: dict, prefix: str = "") -> None:
    body = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    write_atomic(path, (prefix + body + (";\n" if prefix else "\n")).encode("utf-8"))
