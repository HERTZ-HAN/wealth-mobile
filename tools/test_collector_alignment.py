"""Offline market fixtures for the shared mobile and public desktop computations."""
from __future__ import annotations

import importlib
from contextlib import redirect_stderr
from datetime import date, datetime, timedelta
from io import BytesIO, StringIO
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from collector import refresh_public as public
from collector.desktop import refresh_desktop_public as desktop, v2_smh_view
from collector.snapshot_io import CORE_PREFIX, GUIDE_PREFIX, read_object, write_json

NOW = datetime.fromisoformat("2026-12-30T12:57:00+00:00")
DAY = "2026-12-29"


def engines(name):
    return [importlib.import_module(prefix + name) for prefix in ("", "collector.desktop.")]


class MarketAlignmentTests(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.directory = Path(work.name)

    def test_cn_board_atomic_close_prior_nav_and_stale_parent(self):
        outputs = []
        for engine in engines("v2_qqqm"):
            quote = {"price": 2.1, "quote_at": "2026-12-30T07:00:00+00:00", "suspended": False}
            bundle = {"cn_quotes": {"513390": quote}, "cn_nav_hist": {"513390": {DAY: 2, "2026-12-30": 18}},
                      "fx_recent": {DAY: 7, "2026-12-30": 60}}
            def board():
                return engine._collect_cn_etf_board(self.directory, {DAY: 100, "2026-12-30": 400},
                                                    bundle, {}, None, NOW)
            data = board()
            outputs.append(data)
            row = data["items"][0]
            self.assertTrue(row["tradable"])
            self.assertEqual(row["quote_day"], row["quote_date"])
            self.assertEqual(data["quote_date"], "2026-12-30")
            self.assertEqual({row[k] for k in ("nav_date", "same_us_date", "same_fx_date")}, {DAY})
            self.assertEqual(row["est_prem_pct"], 5.0)
            stale = engine.mark_qqqm_system_stale({"cn_etfs": data}, NOW, macro_state="stale", macro_stale=True)
            self.assertTrue(stale["cn_etfs"]["parent_stale"] and stale["cn_etfs"]["own_healthy"])
            self.assertFalse(stale["cn_etfs"]["healthy"])
            self.assertTrue(data["healthy"])
            for at in ["2026-12-30T06:59:59Z", "2026-12-30T13:00:00Z", "2026-12-30T15:00:00", None]:
                quote["quote_at"] = at
                self.assertFalse(board()["healthy"])
        self.assertEqual(*outputs)

    def test_etf_quote_date_cannot_be_inferred_from_nav_or_refresh(self):
        for engine in engines("v2_etfs"):
            quotes = {"513390": {"price": 2, "quote_at": "2026-12-30T07:10:00Z"}}
            with patch.object(engine, "fetch_quotes", return_value=quotes), \
                    patch.object(engine, "fetch_nav", return_value={"nav": 2, "nav_date": DAY}):
                funds = engine.collect_etfs({}, NOW)["funds"]
                self.assertEqual(funds["513390"]["quote_date"], "2026-12-30")
                self.assertTrue(funds["513100"]["quote_error"])
                self.assertNotIn("quote_date", funds["513100"])

    def test_malformed_api_falls_back_and_future_fred_rows_never_turn_a_light(self):
        data = b"DATE,BAA10Y\n2026-12-28,1\n2026-12-29,1.25\n2026-12-30,8\n"
        for engine in engines("v32_macro"):
            with patch.object(engine.os, "environ", {"FRED_API_KEY": "fixture"}), \
                    patch.object(engine, "_fetch_fred_via_api", return_value=b"<html>"), \
                    patch.object(engine, "urlopen", return_value=BytesIO(data)), redirect_stderr(StringIO()):
                self.assertEqual(engine.fetch_fred("BAA10Y"), data)
            feed = engine.FredFeed(engine.parse_fred(data, "BAA10Y"), True)
            spec = engine.FredSpec(1, 1, engine.Decimal("0.25"))
            light = engine.series_light(date(2026, 12, 31), spec, feed, date.fromisoformat(DAY))
            self.assertEqual((light["date"], light["state"]), (DAY, "red"))
            stale = engine.FredFeed(feed.series, False)
            self.assertEqual(engine.series_light(NOW.date(), spec, stale, NOW.date())["state"], "stale")

    def test_native_bars_weekly_lock_telemetry_and_precision(self):
        for engine in engines("v2_qqqm"):
            self.assertIsNone(engine._qqqm_ohlcv_bar(100, 101, 99, 98, 400))
            self.assertFalse(engine._qqqm_chart_session(date(2026, 12, 25)))
            with self.assertRaises(ValueError):
                engine.resolve_weekly_lock_state([DAY, "2026-12-31"], 1, NOW.date())
        outputs = []
        for engine in engines("v2_margin"):
            self.assertIsNone(engine.ohlcv_fields(99, 100, 98, 96, -1)["high"])
            t = {k: [] for k in ("price", "ma200", "vol20", "collateral_low", "collateral_close")}
            engine._append_telemetry(t, list(range(1, 203)), 199, 1.3, 1.5)
            self.assertEqual((t["ma200"], t["collateral_close"]), ([100.5], [150.0]))
            outputs.append(t)
        self.assertEqual(*outputs)

    def test_smh_credit_coverage_and_public_price_view(self):
        for engine in engines("v2_semi"):
            self.assertEqual(engine._score_ig(None, 0), (None, "unknown"))
            self.assertEqual(engine._score_ig(None, None, "red"), (35.0, "red"))
            self.assertEqual(engine._score_hy(None, 98), (None, "unknown"))
            self.assertEqual(engine._score_hy(-5, 98), (18.0, "red"))
            self.assertFalse(engine._covered(float("nan")))
        days = [NOW.date() - timedelta(days=i) for i in range(400, 0, -1)]
        days = [d for d in days if d.weekday() < 5]
        prices = [100 + i / 10 for i in range(len(days))]
        bars = [dict(date=str(d), low=p-1, high=p+1, open=p, close=p, volume=1000) for d, p in zip(days, prices)]
        view = v2_smh_view.build_smh_lei_view(days, prices, bars + [dict(bars[-1], date="2027-01-01")])
        self.assertTrue(view["available"])
        self.assertEqual(view["ohlcv_as_of"], DAY)
        self.assertTrue(view["vrvp"])

    def test_lei_excludes_future_rounds_and_does_not_round_compression_early(self):
        results = []
        for engine in engines("v2_lei_radar"):
            replay = dict(series=[[DAY, 1], ["2026-12-30", 2]], decisions=[],
                          rounds=[dict(open_signal_date=DAY, start_date="2026-12-30", end_date="2026-12-31")])
            self.assertEqual(engine._entry_rounds(replay, {}, DAY), ([], None))
            self.assertAlmostEqual(engine.DIM_Z_THRESHOLD, (20 / 252) ** .5)
            self.assertEqual((engine.V32_TREND_TIGHT_CAP, engine.V32_TREND_WIDE_CAP), (.7, .6))
            results.append(engine.compression_series([100 + (i % 13) * .1 for i in range(300)]))
        self.assertEqual(*results)

    def test_recovered_quotes_never_use_unconfirmed_days(self):
        rows = [{"price": 1, "quote_at": stamp} for stamp in
                ["2026-12-30T15:05:00+08:00", "2026-12-30T15:05:00", "2026-12-31T09:31:00+08:00"]]
        public.normalize_quote_dates({"checked": NOW.isoformat(), "qqqm_system": {"cn_etfs": {"items": rows}}})
        self.assertEqual([row.get("quote_date") for row in rows], ["2026-12-30", None, None])

    def test_volatility_rounding_does_not_cross_opening_threshold(self):
        for engine in (public.load_engine(), desktop):
            with patch.object(engine, "volatility20", return_value=.29999):
                reading = engine.v2([100] * 200, .30, 100)
                self.assertTrue(reading["vol_ok"])
                self.assertLess(reading["volatility"], 30)
            with patch.object(engine, "volatility20", return_value=.30):
                self.assertFalse(engine.v2([100] * 200, .30, 100)["vol_ok"])

    def test_weekday_workflow_has_no_75_minute_gap(self):
        workflow = (public.APP_ROOT / ".github/workflows/deploy-and-update.yml").read_text()
        points = []
        for minute, start, end in re.findall(r'cron: "(\d+) (\d+)(?:-(\d+))? \* \* 1-5"', workflow):
            points.extend(hour * 60 + int(minute) for hour in range(int(start), int(end or start) + 1))
        points.sort()
        self.assertGreater(len(points), 0)
        self.assertLess(max(b - a for a, b in zip(points, points[1:] + [points[0] + 1440])), 75)

    def test_mobile_split_keeps_gate_and_audit_but_never_the_full_observer(self):
        gate = dict(role="observe_only", version=1, status="market_closed", signal_date=DAY, raw="unused")
        series = {"bars": [[i, 1, 1, 1, i, 1] for i in range(300)], "warmup_closes": [1] * 200}
        data = dict(readings={"QQQ": dict(execution_gate=gate)}, public_mode=True,
                    lei_radar=dict(chart={"QQQ": series}, audit={"ok": True}), semiconductor={"ohlcv_daily": [1]})
        full = self.directory / "full.js"
        write_json(full, data, GUIDE_PREFIX)
        core, _ = public.build_split_snapshots(full, self.directory)
        snap = read_object(core, CORE_PREFIX)
        self.assertNotIn("raw", snap["readings"]["QQQ"]["execution_gate"])
        self.assertEqual(snap["readings"]["QQQ"]["execution_gate"]["role"], "observe_only")
        self.assertTrue(snap["lei_radar"]["audit"]["ok"])
        self.assertEqual(len(snap["lei_radar"]["chart"]["QQQ"]["bars"]), 252)
        self.assertEqual(snap["lei_radar"]["chart"]["QQQ"]["warmup_closes"][-1], 47)
        self.assertNotIn("ohlcv_daily", snap["semiconductor"])
        with patch.object(desktop, "publish_snapshot") as publish, patch.object(desktop, "refresh_locked") as refresh:
            public.refresh_target("desktop", shared=data)
            publish.assert_called_once_with(data)
            refresh.assert_not_called()
