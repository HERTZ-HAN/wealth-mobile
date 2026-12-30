"""Offline contracts for the public collector, its outputs and Pages recovery."""

from __future__ import annotations

from contextlib import ExitStack, redirect_stderr, redirect_stdout
from datetime import date, datetime, timedelta
from hashlib import sha256
from io import StringIO
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from collector import hydrate_public as recovery, refresh_public as public
from collector.desktop import refresh_desktop_public as guide, v2_execution_gate as gate
from collector.lei import refresh_lei_public as lei
from collector.snapshot_io import (
    ANALOGS_PREFIX, CORE_PREFIX, DOMAIN, GUIDE_PREFIX, REPLAY_PREFIX,
    parse_object, public_guide, read_object, write_json,
)

STAMP = "2026-12-26T08:00:00+00:00"
NOW = datetime.fromisoformat(STAMP)
DAY = "2026-12-24"


def example():
    qqq = dict(close=dict(date=DAY, price=100), weekly=[dict(date=DAY)],
               financing_plan=dict(version="V3.2", date=DAY),
               execution_gate=dict(status="core_stale", role="observe_only"))
    return dict(readings={"QQQ": qqq, "^GSPC": {"close": {"date": DAY}}},
                updated=STAMP, checked=STAMP, valid_until=guide.next_confirmation(date.fromisoformat(DAY)).isoformat(),
                valuation={"as_of": DAY, "markets": []}, forward_valuation={"as_of": DAY, "markets": []},
                etfs={"funds": {}}, premiums={}, vol_stress={"state": "stale"},
                semiconductor={"metrics": {"close": 100}}, qqqm_system={"qqqm": {"close": 90}},
                lei_radar={"as_of": DAY, "audit": {"ok": False}})


def lei_history(symbol: str) -> dict:
    bars = []
    day = date.fromisoformat(DAY)
    for i in range(100):
        d = day - timedelta(days=i)
        if lei._is_us_trading_day(d):
            bars.append(dict(date=str(d), close=101 + i / 100, open=100, high=103, low=98, volume=1234))
    return dict(symbol=symbol, bars=bars[::-1], source="yahoo_chart_v8_1d", fetched_at=STAMP)


class CollectorTests(unittest.TestCase):
    def setUp(self):
        # Keep test writes inside the project and outside the Pages artifact.
        tmp = TemporaryDirectory(dir=ROOT / "collector")
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.desktop = self.directory / "desktop-snapshot.js"
        self.lei_file = self.directory / "lei-snapshot.json"

    def mobile(self):
        data = public_guide(example())
        for part, prefix in (("core", CORE_PREFIX), ("replay", REPLAY_PREFIX), ("public", GUIDE_PREFIX)):
            write_json(self.directory / f"snapshot-{part}.js", data, prefix)
        write_json(self.directory / "analogs-public.js", {"assets": {"NDX": {}}}, ANALOGS_PREFIX)

    def board(self):
        cache = self.directory / "cache"
        for sym in lei.symbols(lei.DEFAULT):
            write_json(cache / f"{sym}.json", lei_history(sym))
        with patch.object(lei, "CACHE", cache), patch.object(lei, "SNAPSHOT", self.lei_file), \
                patch.object(lei, "download", side_effect=AssertionError("unexpected network")):
            return lei.refresh_locked(offline=True, now=NOW)

    def test_missing_and_corrupt_targets(self):
        with redirect_stderr(StringIO()) as logs:
            self.desktop.write_bytes(b"<html>404</html>")
            manifest = public.write_manifest(self.directory)
        self.assertIn("desktop", logs.getvalue())
        self.assertEqual((manifest["schema_version"], manifest["domain"]), (1, DOMAIN))
        self.assertEqual(datetime.fromisoformat(manifest["generated_at"]).utcoffset(), timedelta(0))
        for name in public.SNAPSHOTS:
            self.assertFalse(manifest[name]["available"])
        self.assertEqual(read_object(self.directory / "manifest.json"), manifest)

    def test_manifest_hashes_and_sibling_versions(self):
        self.mobile()
        write_json(self.desktop, public_guide(example()), GUIDE_PREFIX)
        self.board()
        manifest = public.write_manifest(self.directory)
        for key in public.SNAPSHOTS:
            entry = manifest[key]
            self.assertTrue(entry["available"])
            raw = (self.directory / Path(entry["path"]).name).read_bytes()
            self.assertEqual(entry["bytes"], len(raw))
            self.assertEqual(entry["sha256"], sha256(raw).hexdigest())
            self.assertEqual(entry, public.write_manifest(self.directory)[key])
        m = manifest["mobile"]
        self.assertEqual(m["qqq_date"], DAY)
        for part in public.MOBILE_PARTS:
            raw = (self.directory / Path(m[part + "_path"]).name).read_bytes()
            self.assertEqual(m[part + "_sha256"], sha256(raw).hexdigest())
        self.assertTrue(manifest["desktop"]["has_execution_gate"])
        self.assertEqual(manifest["desktop"]["analogs_path"], m["analogs_path"])
        self.assertEqual(manifest["lei"]["symbol_count"], 13)
        self.assertEqual(manifest["lei"]["failed_count"], 0)
        write_json(self.directory / "analogs-public.js", {"assets": {"NDX": {"new": True}}}, ANALOGS_PREFIX)
        changed = public.write_manifest(self.directory)["mobile"]
        self.assertEqual(m["sha256"], changed["sha256"])
        self.assertNotEqual(m["version"], changed["version"])

    def test_manifest_reports_unavailable_or_mixed_mobile_splits(self):
        self.mobile()
        replay = self.directory / "snapshot-replay.js"
        replay.unlink()
        self.assertFalse(public.write_manifest(self.directory)["mobile"]["available"])
        data = public_guide(example())
        data["checked"] = (NOW - timedelta(minutes=1)).isoformat()
        write_json(replay, data, REPLAY_PREFIX)
        with redirect_stderr(StringIO()) as logs:
            self.assertFalse(public.write_manifest(self.directory)["mobile"]["available"])
        self.assertIn("Invalid mobile", logs.getvalue())

    def test_manifest_reports_missing_observer_and_partial_board_but_recovery_rejects_them(self):
        data = public_guide(example())
        del data["readings"]["QQQ"]["execution_gate"]
        write_json(self.desktop, data, GUIDE_PREFIX)
        board = self.board()
        del board["symbols"]["IBIT"]
        board["failed"] = ["IBIT"]
        write_json(self.lei_file, board)
        manifest = public.write_manifest(self.directory)
        self.assertFalse(manifest["desktop"]["has_execution_gate"])
        self.assertEqual((manifest["lei"]["symbol_count"], manifest["lei"]["failed_count"]), (12, 1))
        for name, file in (("desktop", self.desktop), ("lei", self.lei_file)):
            with self.assertRaises(ValueError):
                recovery.validate_snapshot(name, file.read_bytes(), manifest[name])

    def test_desktop_allowlist_gate_and_atomic_fallback(self):
        data = example()
        data["wide_tracker"] = {"armed_rules": ["SELL_APPROACH_COST"]}
        data["semiconductor"]["alerts"] = {"private": True}
        data["local_profile"] = {"private": True}
        with patch.object(guide, "SNAPSHOT", self.desktop):
            guide.publish_snapshot(data)
            body = self.desktop.read_bytes()
            clean = parse_object(body, GUIDE_PREFIX)
            self.assertTrue(clean["public_mode"])
            self.assertEqual(clean["cloud_source"], DOMAIN)
            self.assertTrue(datetime.fromisoformat(clean["sanitized_at"]).tzinfo)
            self.assertNotIn("alerts", clean["semiconductor"])
            self.assertNotIn("wide_tracker", clean)
            self.assertNotIn("local_profile", clean)
            self.assertEqual(clean["readings"], data["readings"])
            for problem in ({"semiconductor": {"error": True}}, {"error": True}, {"valuation": {"pe": float("nan")}}):
                with self.assertRaises(ValueError):
                    guide.publish_snapshot(dict(data, **problem))
                self.assertEqual(self.desktop.read_bytes(), body)
            self.assertEqual(gate.build_execution_gate(clean, None, NOW)["status"], "core_stale")
            with self.assertRaises(ValueError):
                parse_object(body + b'alert(1);', GUIDE_PREFIX)

    def test_desktop_pipeline_retains_failed_audit_and_observer(self):
        data = example()
        data["readings"]["QQQ"].pop("execution_gate")

        class Frozen(datetime):
            @classmethod
            def now(cls, tz=None):
                return NOW.astimezone(tz)

        with ExitStack() as stack:
            stack.enter_context(patch.object(guide, "SNAPSHOT", self.desktop))
            stack.enter_context(patch.object(guide, "datetime", Frozen))
            for function, value in (("collect_etfs", data["etfs"]), ("collect_premiums", {}),
                                    ("collect_fred", {}), ("collect", data["readings"]),
                                    ("fetch_valuation", data["valuation"]),
                                    ("fetch_forward_valuation", data["forward_valuation"]),
                                    ("collect_vol_stress", data["vol_stress"]),
                                    ("collect_semiconductor", data["semiconductor"]),
                                    ("collect_qqqm_system", data["qqqm_system"])):
                stack.enter_context(patch.object(guide, function, return_value=value))
            builder = stack.enter_context(patch.object(guide.lei, "build_lei_snapshot", return_value={"as_of": DAY}))
            stack.enter_context(redirect_stderr(StringIO()))
            self.assertFalse(guide.refresh_locked())
            result = read_object(self.desktop, GUIDE_PREFIX)
            self.assertEqual(builder.call_args.args[3], public.CACHE_DIR / "lei_macro")
            self.assertFalse(result["lei_radar"]["audit"]["ok"])
            self.assertEqual(result["readings"]["QQQ"]["execution_gate"]["status"], "core_stale")
            self.assertEqual(result["valid_until"], data["valid_until"])

    def test_strategy_contract_and_market_cutoff(self):
        self.assertEqual(round(guide.lei.DIM_Z_THRESHOLD * 100, 2), 28.17)
        for state, cap in (("tight", .70), ("wide", .60)):
            signal = dict(start=True, keep=True, repair=False, compression=dict(state=state, z=.25))
            self.assertEqual(guide.v32_entry(signal, "green")["cap"], cap)
            self.assertIsNone(guide.v32_entry(signal, "stale")["cap"])
            self.assertIsNone(guide.v32_entry(signal, "green", {})["cap"])
        early = datetime(2026, 12, 24, 13, tzinfo=guide.NY)
        self.assertEqual(guide.expected_close(early).isoformat(), "2026-12-23")
        self.assertEqual(guide.expected_close(early + guide.GRACE).isoformat(), DAY)
        self.assertEqual(guide.ARCHIVED_INDEX, ROOT / "collector/ndx_full.json")
        self.assertEqual(guide.DATA, public.CACHE_DIR)
        self.assertEqual(lei.CACHE, public.CACHE_DIR / "lei_data_cache")
        self.assertTrue(callable(guide.lei.build_conditional_forecast))

    def test_lei_complete_daily_weekly_and_no_premature_close(self):
        result = self.board()
        self.assertEqual(result, read_object(self.lei_file))
        self.assertEqual(set(result), set("version years monitor window columns symbols failed full_updated_at "
                                          "generated_at checked_at intraday_updated_at refresh_cadence "
                                          "market_session cloud_source".split()))
        self.assertEqual(list(result["symbols"]), "QQQ QQQM SPY SMH NVDA TSLA AAPL MSFT META GOOGL AMD GLD IBIT".split())
        self.assertEqual(result["cloud_source"], DOMAIN)
        self.assertEqual(result["failed"], [])
        for row in result["symbols"].values():
            self.assertEqual(row["daily"]["latest"]["date"], DAY)
            self.assertEqual(row["weekly"]["latest"]["date"], DAY)
            self.assertTrue(row["intraday"]["stale"])
            self.assertFalse(row["intraday"]["is_live"])
        market = datetime(2026, 12, 28, 11, tzinfo=lei.NY)
        chart = dict(meta={"regularMarketTime": market.timestamp()},
                     timestamp=[datetime(2026, 12, 24, 10, tzinfo=lei.NY).timestamp(), market.timestamp()],
                     indicators={"quote": [dict(open=[10, 20], high=[13, 23], low=[9, 18],
                                                close=[12, 22], volume=[500, 700])]})
        self.assertEqual([r["date"] for r in lei.parse_yahoo(chart, market)], [DAY])
        before = self.lei_file.read_bytes()
        with patch.object(lei, "SNAPSHOT", self.lei_file), redirect_stderr(StringIO()), \
                patch.object(lei, "fetch_symbols", return_value=[("IBIT", None, OSError())]):
            with self.assertRaises(ValueError):
                lei.refresh_locked(now=NOW)
        self.assertEqual(self.lei_file.read_bytes(), before)

    def test_recovery_uses_fixed_paths_and_checks_digests(self):
        write_json(self.desktop, public_guide(example()), GUIDE_PREFIX)
        self.board()
        public.write_manifest(self.directory)
        payloads = {p.name: p.read_bytes() for p in self.directory.iterdir() if p.is_file()}
        for name in payloads:
            (self.directory / name).unlink()
        with patch.object(recovery, "download", side_effect=payloads.__getitem__), redirect_stderr(StringIO()):
            self.assertTrue(recovery.hydrate(self.directory))
        self.assertEqual(self.desktop.read_bytes(), payloads[self.desktop.name])
        previous = self.lei_file.read_bytes()
        self.desktop.unlink()
        payloads[self.desktop.name] += b" "
        with patch.object(recovery, "download", side_effect=payloads.__getitem__), redirect_stderr(StringIO()):
            self.assertFalse(recovery.hydrate(self.directory))
        self.assertFalse(self.desktop.exists())
        self.assertEqual(previous, self.lei_file.read_bytes())
        self.assertFalse(read_object(self.directory / "manifest.json")["desktop"]["available"])

    def test_failed_recovery_never_erases_published_assets(self):
        write_json(self.desktop, public_guide(example()), GUIDE_PREFIX)
        public.write_manifest(self.directory)
        self.desktop.unlink()

        def unavailable(name):
            if name == "manifest.json":
                raise OSError("offline")
            raise HTTPError(name, 404, "missing", {}, None)

        with patch.object(recovery, "download", side_effect=unavailable), redirect_stderr(StringIO()):
            self.assertFalse(recovery.hydrate(self.directory))
            self.assertFalse(read_object(self.directory / "manifest.json")["desktop"]["available"])

    def test_push_replaces_old_cache_without_trusting_remote_paths(self):
        self.mobile()
        self.board()
        data = public_guide(example())
        write_json(self.desktop, data, GUIDE_PREFIX)
        current = self.desktop.read_bytes()
        metadata = public.write_manifest(self.directory)
        metadata["desktop"]["path"] = "https://example.invalid/stray.js"
        write_json(self.directory / "manifest.json", metadata)
        write_json(self.desktop, dict(data, checked="2026-12-25T08:00:00+00:00"), GUIDE_PREFIX)
        remote = {"manifest.json": (self.directory / "manifest.json").read_bytes(), self.desktop.name: current}
        with patch.object(recovery, "download", side_effect=remote.__getitem__) as get, redirect_stderr(StringIO()):
            self.assertTrue(recovery.hydrate(self.directory))
            self.assertEqual([call.args[0] for call in get.call_args_list], ["manifest.json", self.desktop.name])
        self.assertEqual(self.desktop.read_bytes(), current)
        rebuilt = read_object(self.directory / "manifest.json")
        self.assertEqual(rebuilt["desktop"]["path"], "/data/desktop-snapshot.js")
        self.assertEqual(rebuilt["mobile"], metadata["mobile"])
        with self.assertRaises(ValueError):
            recovery.download("../unrelated")

    def test_first_push_builds_a_mobile_manifest_when_no_large_assets_were_published(self):
        self.mobile()
        missing = HTTPError("asset", 404, "missing", {}, None)
        with patch.object(recovery, "download", side_effect=missing), redirect_stderr(StringIO()):
            self.assertTrue(recovery.hydrate(self.directory))
        result = read_object(self.directory / "manifest.json")
        self.assertTrue(result["mobile"]["available"])
        self.assertFalse(result["desktop"]["available"])
        self.assertFalse(result["lei"]["available"])

    def test_all_continues_after_one_optional_failure(self):
        self.mobile()
        write_json(self.desktop, public_guide(example()), GUIDE_PREFIX)
        before = self.desktop.read_bytes()
        calls = []

        def run(target, **options):
            calls.append(target)
            if target == "desktop":
                raise ValueError("unavailable")
            if target == "lei":
                self.board()

        with patch.object(public, "PUBLIC_DATA_DIR", self.directory), patch.object(public, "configure_paths"), \
                patch.object(public, "refresh_target", side_effect=run), patch.object(sys, "argv", ["collect"]), \
                redirect_stderr(StringIO()) as logs, redirect_stdout(StringIO()):
            self.assertEqual(public.main(), 0)
        self.assertEqual(calls, ["mobile", "desktop", "lei"])
        self.assertIn("desktop", logs.getvalue())
        self.assertEqual(self.desktop.read_bytes(), before)
        self.assertEqual(read_object(self.directory / "manifest.json")["lei"]["symbol_count"], 13)

    def test_privacy_gate_rejects_each_public_artifact(self):
        for directory in ("tools", "public/data", "cloud/src", "collector/desktop", "collector/lei"):
            (self.directory / directory).mkdir(parents=True, exist_ok=True)
        audit = self.directory / "tools/audit_privacy.mjs"
        shutil.copyfile(ROOT / "tools" / audit.name, audit)
        (self.directory / "cloud/wrangler.toml").touch()
        data = self.directory / "public/data"
        write_json(data / self.desktop.name, dict(public_guide(example()), wide_tracker={}), GUIDE_PREFIX)
        write_json(data / self.lei_file.name, {"cloud_source": DOMAIN, "armed_rules": ["SELL_APPROACH_COST"]})
        (data / "manifest.json").write_text(r'{"path":"\u002fUsers\u002fhertz"}')
        result = subprocess.run(["node", str(audit)], capture_output=True, text=True, timeout=15)
        self.assertNotEqual(result.returncode, 0)
        for name in (self.desktop.name, self.lei_file.name, "manifest.json"):
            self.assertIn(name, result.stderr)
        self.assertIn("NO_HOME_PATH", result.stderr)
        self.assertIn("NO_PRIVATE_CONFIG", result.stderr)
        write_json(data / self.desktop.name, public_guide(example()), GUIDE_PREFIX)
        write_json(data / self.lei_file.name, {"cloud_source": DOMAIN, "confirmed_idx": 620})
        write_json(data / "manifest.json", {"note": "ok"})
        subprocess.run(["node", str(audit)], check=True, capture_output=True, timeout=15)
        write_json(data / "manifest.json", {"account": {"amount": 620}})
        result = subprocess.run(["node", str(audit)], capture_output=True, text=True, timeout=15)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("manifest.json", result.stderr)


if __name__ == "__main__":
    unittest.main()
