"""Bounded Telegram delivery primitive. No scheduler, database access or implicit sends.

The caller must claim a durable delivery and recheck current obligation, private
chat binding and entitlement immediately before invoking send_deadline().
UNKNOWN must not be automatically replayed: Telegram may have accepted the POST.
"""
from dataclasses import dataclass
from datetime import datetime
from enum import Enum
import http.client
import json
import os
import re
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo


_MAX_RESPONSE = 65536
_TOKEN = re.compile(r"[0-9]+:[A-Za-z0-9_-]{20,128}\Z")
_MAX_CHAT_ID = (1 << 52) - 1


class Outcome(str, Enum):
    SENT = "SENT"
    RATE_LIMITED = "RATE_LIMITED"
    CHAT_UNAVAILABLE = "CHAT_UNAVAILABLE"
    CONFIGURATION_ERROR = "CONFIGURATION_ERROR"
    REJECTED = "REJECTED"
    UNKNOWN = "UNKNOWN"


@dataclass(frozen=True)
class DeliveryResult:
    outcome: Outcome
    message_id: int | None = None
    retry_after: int | None = None


def _short_text(value, limit):
    if not isinstance(value, str):
        raise ValueError("Invalid deadline metadata")
    clean = " ".join(value.split())
    if not clean or len(clean) > limit or any(not c.isprintable() for c in clean):
        raise ValueError("Invalid deadline metadata")
    return clean


def deadline_message(name: str, kind: str, due_at: datetime, app_url: str) -> str:
    """Only configured deadline metadata and a trusted sign-in URL; no project data."""
    if not isinstance(due_at, datetime) or due_at.utcoffset() is None:
        raise ValueError("An aware deadline timestamp is required")
    if not isinstance(app_url, str) or len(app_url) > 512 or any(
        not c.isprintable() or c.isspace() for c in app_url
    ):
        raise ValueError("A trusted HTTPS SmartPro URL is required")
    try:
        url = urlsplit(app_url)
        valid = (url.scheme == "https" and bool(url.hostname) and
                 not url.username and not url.password and not url.query and
                 not url.fragment and url.path in ("", "/") and
                 url.port in (None, 443))
    except ValueError:
        valid = False
    if not valid:
        raise ValueError("A trusted HTTPS SmartPro URL is required")
    due = due_at.astimezone(ZoneInfo("Asia/Kolkata")).strftime("%d %b %Y, %H:%M IST")
    return (
        f"SmartPro deadline reminder\n{_short_text(name, 160)} "
        f"({_short_text(kind, 48)})\nDue: {due}\n"
        f"Sign in to SmartPro to view your current task:\n{app_url}"
    )


def _classify(status: int, data) -> DeliveryResult:
    if not isinstance(data, dict):
        return DeliveryResult(Outcome.UNKNOWN)
    if status == 200 and data.get("ok") is True:
        result = data.get("result")
        message_id = result.get("message_id") if isinstance(result, dict) else None
        if type(message_id) is int and message_id > 0:
            return DeliveryResult(Outcome.SENT, message_id=message_id)
        return DeliveryResult(Outcome.UNKNOWN)
    # Only a coherent provider rejection proves that retrying a rate-limited
    # request will not duplicate a previously accepted delivery.
    if data.get("ok") is not False or data.get("error_code") != status:
        return DeliveryResult(Outcome.UNKNOWN)
    if status == 429:
        parameters = data.get("parameters")
        delay = parameters.get("retry_after") if isinstance(parameters, dict) else None
        if type(delay) is int and delay > 0:
            return DeliveryResult(Outcome.RATE_LIMITED, retry_after=delay)
        return DeliveryResult(Outcome.UNKNOWN)
    if status == 403:
        return DeliveryResult(Outcome.CHAT_UNAVAILABLE)
    if status in (401, 404):
        return DeliveryResult(Outcome.CONFIGURATION_ERROR)
    if status == 400:
        return DeliveryResult(Outcome.REJECTED)
    # A server failure, redirect or incomplete response is ambiguous. No replay.
    return DeliveryResult(Outcome.UNKNOWN)


class TelegramTransport:
    """Fixed TLS provider, no redirects, proxies, automatic retry or secret logging."""

    def __init__(self, token: str):
        if not isinstance(token, str) or not _TOKEN.fullmatch(token):
            raise ValueError("Invalid Telegram bot configuration")
        self._token = token

    @classmethod
    def from_environment(cls):
        if os.environ.get("SMARTPRO_TELEGRAM_ENABLED") != "YES":
            return None
        return cls(os.environ.get("SMARTPRO_TELEGRAM_BOT_TOKEN", ""))

    def send_deadline(self, *, chat_id: int, name: str, kind: str,
                      due_at: datetime, app_url: str) -> DeliveryResult:
        if type(chat_id) is not int or not 0 < chat_id <= _MAX_CHAT_ID:
            raise ValueError("An authorized private Telegram chat is required")
        text = deadline_message(name, kind, due_at, app_url)
        payload = json.dumps({
            "chat_id": chat_id,
            "text": text,
            "protect_content": True,
            "link_preview_options": {"is_disabled": True},
        }).encode("utf-8")
        connection = None
        try:
            connection = http.client.HTTPSConnection("api.telegram.org", timeout=10)
            connection.request(
                "POST", "/bot" + self._token + "/sendMessage", body=payload,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            with connection.getresponse() as response:
                raw = response.read(_MAX_RESPONSE + 1)
                if len(raw) > _MAX_RESPONSE:
                    return DeliveryResult(Outcome.UNKNOWN)
                return _classify(response.status, json.loads(raw))
        except (OSError, http.client.HTTPException, ValueError, UnicodeError):
            # Never propagate provider errors; they can contain the bot URL/token.
            return DeliveryResult(Outcome.UNKNOWN)
        finally:
            if connection is not None:
                try:
                    connection.close()
                except OSError:
                    pass
