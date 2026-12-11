"""Optional backlog-driven QStash continuation. No timer or perpetual worker.

Only a trusted server-side configuration can publish to the existing scheduler.
An absolute minute slot deduplicates competing continuation requests. Restrict
slots to the first 14 minutes of each half-hour; at most 672 extra deliveries/day
before any baseline schedule retries. Uncertain publish outcomes are not replayed.
"""
import hashlib
import http.client
import os
import re
from time import time
from urllib.parse import urlsplit

_TOKEN = re.compile(r"[A-Za-z0-9._~-]{16,4096}\Z")
_SECRET = re.compile(r"[A-Za-z0-9_-]{32,256}\Z")
_HOSTS = {"https://qstash-eu-central-1.upstash.io": "qstash-eu-central-1.upstash.io",
          "https://qstash.upstash.io": "qstash.upstash.io"}


def continuation_slot(now):
    slot = int(now) // 60 + 1
    return slot if 1 <= slot % 30 <= 14 else None


def request_continuation(app_url):
    """Returns an intentionally non-sensitive outcome; baseline remains fallback."""
    if os.getenv("SMARTPRO_TELEGRAM_BACKLOG_CONTINUATION") != "YES":
        return "DISABLED"
    token = os.getenv("SMARTPRO_QSTASH_TOKEN", "")
    secret = os.getenv("SMARTPRO_TELEGRAM_SCHEDULER_SECRET", "")
    host = _HOSTS.get(os.getenv("SMARTPRO_QSTASH_URL", "https://qstash-eu-central-1.upstash.io"))
    try:
        target = urlsplit(app_url)
        valid = (target.scheme == "https" and bool(target.hostname)
                 and not target.username and not target.password and not target.query
                 and not target.fragment and target.path in ("", "/") and target.port in (None, 443)
                 and all(c.isascii() and c.isprintable() and not c.isspace() for c in app_url))
    except (ValueError, TypeError):
        valid = False
    if not valid or not host or not _TOKEN.fullmatch(token) or not _SECRET.fullmatch(secret):
        return "CONFIGURATION_ERROR"
    slot = continuation_slot(time())
    if slot is None:
        return "WINDOW_CLOSED"
    origin = app_url.rstrip("/")
    scope = hashlib.sha256(origin.encode("ascii")).hexdigest()[:16]
    destination = origin + "/api/v1/telegram/scheduled-delivery"
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
               "Upstash-Method": "POST", "Upstash-Retries": "0",
               "Upstash-Not-Before": str(slot * 60), "Upstash-Timeout": "2m",
               "Upstash-Deduplication-Id": f"smartpro-deadline-{scope}-{slot}",
               "Upstash-Forward-X-SmartPro-Scheduler-Secret": secret,
               "Upstash-Redact-Fields": "headers", "Upstash-Label": "smartpro-deadline-continuation"}
    connection = http.client.HTTPSConnection(host, timeout=5)
    try:
        connection.request("POST", "/v2/publish/" + destination, body=b"{}", headers=headers)
        with connection.getresponse() as response:
            # No response body or credentials are ever included in app logs.
            return "QUEUED" if 200 <= response.status < 300 else "NOT_CONFIRMED"
    except (OSError, http.client.HTTPException, ValueError):
        return "NOT_CONFIRMED"
    finally:
        connection.close()
