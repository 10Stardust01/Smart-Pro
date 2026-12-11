"""Offline QStash continuation boundary contracts."""
import os
import unittest
from unittest.mock import patch
from backend.smartpro.telegram_continuation import continuation_slot, configured_probe_minute, request_continuation


class ContinuationTests(unittest.TestCase):
    config = {"SMARTPRO_TELEGRAM_BACKLOG_CONTINUATION": "YES",
              "SMARTPRO_QSTASH_TOKEN": "synthetic.qstash.token.never.used",
              "SMARTPRO_TELEGRAM_SCHEDULER_SECRET": "s"*43,
              "SMARTPRO_QSTASH_URL": "https://qstash-eu-central-1.upstash.io"}

    def test_slots_bound_daily_budget(self):
        slots = {continuation_slot(now) for now in range(0, 86400, 10)}
        slots.discard(None)
        self.assertEqual(len(slots), 672)
        self.assertLessEqual(len(slots) + 48*4, 1000)
        self.assertEqual(continuation_slot(25), 1)
        self.assertIsNone(continuation_slot(14*60))
        self.assertIsNone(continuation_slot(29*60))

    def test_fixed_destination_and_deduplication(self):
        with patch.dict(os.environ, self.config, clear=True), patch(
                "backend.smartpro.telegram_continuation.time", return_value=25), patch(
                "backend.smartpro.telegram_continuation.http.client.HTTPSConnection") as factory:
            conn = factory.return_value
            conn.getresponse.return_value.__enter__.return_value.status = 200
            url = "https://smartpro.example.test/"
            self.assertEqual(request_continuation(url), "QUEUED")
            self.assertEqual(request_continuation(url), "QUEUED")
            factory.assert_called_with("qstash-eu-central-1.upstash.io", timeout=5)
            calls = conn.request.call_args_list
            self.assertEqual(calls[0], calls[1])
            args, kwargs = calls[0]
            self.assertEqual(args, ("POST", "/v2/publish/https://smartpro.example.test/api/v1/telegram/scheduled-delivery"))
            self.assertEqual(kwargs["body"], b"{}")
            self.assertEqual(kwargs["headers"]["Upstash-Retries"], "0")
            self.assertEqual(kwargs["headers"]["Upstash-Not-Before"], "60")
            self.assertEqual(kwargs["headers"]["Upstash-Redact-Fields"], "headers")
            self.assertEqual(kwargs["headers"]["Upstash-Forward-X-SmartPro-Scheduler-Secret"], "s"*43)
            self.assertNotIn(self.config["SMARTPRO_QSTASH_TOKEN"], args[1])

    def test_no_traffic_when_disabled_closed_or_invalid(self):
        with patch.dict(os.environ, self.config, clear=True), patch(
                "backend.smartpro.telegram_continuation.http.client.HTTPSConnection") as factory:
            with patch.dict(os.environ, {"SMARTPRO_TELEGRAM_BACKLOG_CONTINUATION": "NO"}):
                self.assertEqual(request_continuation("https://smartpro.example.test"), "DISABLED")
            with patch.dict(os.environ, {"SMARTPRO_QSTASH_URL": "https://untrusted.example.test"}):
                self.assertEqual(request_continuation("https://smartpro.example.test"), "CONFIGURATION_ERROR_QSTASH_URL")
            self.assertEqual(request_continuation("https://user:pass@smartpro.example.test"), "CONFIGURATION_ERROR_APP_URL")
            with patch("backend.smartpro.telegram_continuation.time", return_value=14*60):
                self.assertEqual(request_continuation("https://smartpro.example.test"), "WINDOW_CLOSED")
            factory.assert_not_called()

    def test_network_failure_never_retries_or_leaks(self):
        with patch.dict(os.environ, self.config, clear=True), patch(
                "backend.smartpro.telegram_continuation.time", return_value=25), patch(
                "backend.smartpro.telegram_continuation.http.client.HTTPSConnection") as factory:
            conn = factory.return_value
            conn.request.side_effect = OSError(self.config["SMARTPRO_QSTASH_TOKEN"])
            self.assertEqual(request_continuation("https://smartpro.example.test"), "NOT_CONFIRMED")
            conn.request.assert_called_once()
            conn.close.assert_called_once()

    def test_expiring_probe_and_stable_deduplication(self):
        config = dict(self.config, SMARTPRO_QSTASH_PROBE_MINUTE="30")
        with patch.dict(os.environ, config, clear=True), patch(
                "backend.smartpro.telegram_continuation.http.client.HTTPSConnection") as factory:
            self.assertIsNone(configured_probe_minute(1799))
            self.assertEqual(configured_probe_minute(1800), 30)
            self.assertIsNone(configured_probe_minute(1980))
            self.assertEqual(configured_probe_minute(1980, callback=True), 30)
            self.assertIsNone(configured_probe_minute(2100, callback=True))
            conn = factory.return_value
            conn.getresponse.return_value.__enter__.return_value.status = 200
            url = "https://smartpro.example.test/"
            with patch("backend.smartpro.telegram_continuation.time", return_value=1801):
                self.assertEqual(request_continuation(url, probe_minute=30), "QUEUED")
            with patch("backend.smartpro.telegram_continuation.time", return_value=1861):
                self.assertEqual(request_continuation(url, probe_minute=30), "QUEUED")
            first, second = [call.kwargs["headers"] for call in conn.request.call_args_list]
            self.assertEqual(first["Upstash-Deduplication-Id"], second["Upstash-Deduplication-Id"])
            self.assertEqual(first["Upstash-Forward-X-SmartPro-Continuation-Probe"], "30")
            self.assertEqual(first["Upstash-Label"], "smartpro-deadline-probe")
            with patch("backend.smartpro.telegram_continuation.time", return_value=1980):
                self.assertEqual(request_continuation(url, probe_minute=30), "PROBE_CLOSED")
            self.assertEqual(conn.request.call_count, 2)

    def test_standard_bearer_alphabet_and_safe_configuration_diagnostics(self):
        with patch.dict(os.environ, self.config, clear=True), patch(
                "backend.smartpro.telegram_continuation.time", return_value=25), patch(
                "backend.smartpro.telegram_continuation.http.client.HTTPSConnection") as factory:
            url = "https://smartpro.example.test"
            conn = factory.return_value
            conn.getresponse.return_value.__enter__.return_value.status = 200
            for invalid in ("short", "synthetic token with spaces", "synthetic.token\r\nX-Header: injected", "synthetic=middle=padding"):
                with patch.dict(os.environ, {"SMARTPRO_QSTASH_TOKEN": invalid}):
                    self.assertEqual(request_continuation(url), "CONFIGURATION_ERROR_TOKEN")
            with patch.dict(os.environ, {"SMARTPRO_TELEGRAM_SCHEDULER_SECRET": "invalid"}):
                self.assertEqual(request_continuation(url), "CONFIGURATION_ERROR_SCHEDULER_SECRET")
            factory.assert_not_called()
            token = "synthetic+standard/base64=="
            with patch.dict(os.environ, {"SMARTPRO_QSTASH_TOKEN": token}):
                self.assertEqual(request_continuation(url), "QUEUED")
            self.assertEqual(conn.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + token)
