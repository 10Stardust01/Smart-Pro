"""Offline Telegram transport contracts; no real chat, token or network."""
from datetime import datetime, timezone
import json
import os
import unittest
from unittest.mock import MagicMock, patch

from backend.smartpro.telegram_transport import (
    DeliveryResult, Outcome, TelegramTransport, deadline_message,
)


class TelegramTransportTests(unittest.TestCase):
    def setUp(self):
        self.token = "123456:synthetic_test_token_never_used"
        self.transport = TelegramTransport(self.token)
        self.arguments = dict(chat_id=123456789, name="Synopsis submission",
                              kind="DOCUMENT", due_at=datetime(2026, 12, 11, 12, tzinfo=timezone.utc),
                              app_url="https://smartpro.example.test/")

    def send(self, status, payload):
        with patch("backend.smartpro.telegram_transport.http.client.HTTPSConnection") as factory:
            connection = factory.return_value
            response = connection.getresponse.return_value.__enter__.return_value
            response.status = status
            response.read.return_value = json.dumps(payload).encode()
            result = self.transport.send_deadline(**self.arguments)
            factory.assert_called_once_with("api.telegram.org", timeout=10)
            connection.request.assert_called_once()
            connection.close.assert_called_once()
            self.assertEqual(connection.request.call_args.args[0], "POST")
            body = json.loads(connection.request.call_args.kwargs["body"])
            self.assertEqual(body["chat_id"], self.arguments["chat_id"])
            self.assertTrue(body["protect_content"])
            self.assertTrue(body["link_preview_options"]["is_disabled"])
            self.assertNotIn("parse_mode", body)
            self.assertNotIn("allow_paid_broadcast", body)
            self.assertNotIn(self.token, body["text"])
            self.assertIn("17:30 IST", body["text"])
            return result

    def test_success(self):
        self.assertEqual(self.send(200, {"ok": True, "result": {"message_id": 42}}),
                         DeliveryResult(Outcome.SENT, message_id=42))

    def test_rate_limit_honors_provider_delay(self):
        self.assertEqual(self.send(429, {"ok": False, "error_code": 429,
                                        "parameters": {"retry_after": 83}}),
                         DeliveryResult(Outcome.RATE_LIMITED, retry_after=83))

    def test_rejections_and_ambiguous_response(self):
        for status, payload, outcome in [
            (403, {"ok": False, "error_code": 403}, Outcome.CHAT_UNAVAILABLE),
            (401, {"ok": False, "error_code": 401}, Outcome.CONFIGURATION_ERROR),
            (400, {"ok": False, "error_code": 400}, Outcome.REJECTED),
            (500, {"ok": False, "error_code": 500}, Outcome.UNKNOWN),
            (302, {}, Outcome.UNKNOWN),
            (200, {"ok": True, "result": {}}, Outcome.UNKNOWN),
            (429, {"ok": False, "error_code": 429, "parameters": {"retry_after": True}}, Outcome.UNKNOWN),
            (429, {"ok": False, "error_code": 429}, Outcome.UNKNOWN),
        ]:
            with self.subTest(status=status, payload=payload):
                self.assertEqual(self.send(status, payload).outcome, outcome)

    def test_network_timeout_is_not_replayed(self):
        with patch("backend.smartpro.telegram_transport.http.client.HTTPSConnection") as factory:
            connection = factory.return_value
            connection.getresponse.side_effect = TimeoutError(self.token)
            self.assertEqual(self.transport.send_deadline(**self.arguments),
                             DeliveryResult(Outcome.UNKNOWN))
            connection.request.assert_called_once()
            connection.close.assert_called_once()

    def test_oversize_and_invalid_json(self):
        for body in (b"x" * 65537, b"not-json"):
            with self.subTest(size=len(body)), patch(
                "backend.smartpro.telegram_transport.http.client.HTTPSConnection"
            ) as factory:
                response = factory.return_value.getresponse.return_value.__enter__.return_value
                response.status = 200
                response.read.return_value = body
                self.assertEqual(self.transport.send_deadline(**self.arguments).outcome,
                                 Outcome.UNKNOWN)

    def test_config_disabled_and_missing_secret(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(TelegramTransport.from_environment())
        with patch.dict(os.environ, {"SMARTPRO_TELEGRAM_ENABLED": "YES"}, clear=True):
            with self.assertRaisesRegex(ValueError, "Invalid Telegram bot configuration"):
                TelegramTransport.from_environment()

    def test_invalid_chat_or_metadata_never_contacts_provider(self):
        cases = [{"chat_id": -100}, {"chat_id": True}, {"chat_id": 1 << 52},
                 {"due_at": datetime(2026, 12, 11)}, {"app_url": "http://example.test/"},
                 {"app_url": "https://example.test/?token=private"}, {"name": "a" * 161}]
        with patch("backend.smartpro.telegram_transport.http.client.HTTPSConnection") as factory:
            for override in cases:
                with self.subTest(override=override), self.assertRaises(ValueError):
                    self.transport.send_deadline(**(self.arguments | override))
            factory.assert_not_called()


if __name__ == "__main__":
    unittest.main()
