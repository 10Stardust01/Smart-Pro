"""Opt-in linking only; Telegram does not convey academic authority."""
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
from time import time

from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError

from .staff import _execute, StaffUnavailable
from .student_views import private_response
from .telegram_transport import TelegramTransport
from .telegram_continuation import configured_probe_minute, request_continuation


_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}\Z")
_PROOF = re.compile(r"[A-Za-z0-9_-]{22}\Z")
_USERNAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{4,31}\Z")
_SECRET = re.compile(r"[A-Za-z0-9_-]{32,256}\Z")


def digest(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def configuration():
    if os.getenv("SMARTPRO_TELEGRAM_ENABLED") != "YES":
        return None
    username = os.getenv("SMARTPRO_TELEGRAM_BOT_USERNAME", "")
    secret = os.getenv("SMARTPRO_TELEGRAM_WEBHOOK_SECRET", "")
    if not _USERNAME.fullmatch(username) or not username.lower().endswith("bot") or not _SECRET.fullmatch(secret):
        return None
    try:
        TelegramTransport.from_environment()
    except ValueError:
        return None
    return username, secret


def installed():
    return _execute("SELECT to_regprocedure('public.smartpro_telegram_link_start(uuid,text)') IS NOT NULL", ())


@api_view(["GET", "POST", "DELETE"])
def preferences(request):
    actor = request.user.id
    config = configuration()
    if not installed():
        if request.method == "GET":
            return private_response({"available": False, "linked": False, "pending": False})
        raise StaffUnavailable("Telegram linking is not installed")
    if request.method == "DELETE":
        return private_response(_execute("SELECT public.smartpro_telegram_unlink(%s)", (actor,)))
    if request.method == "GET":
        result = _execute("SELECT public.smartpro_telegram_link_status(%s)", (actor,))
        return private_response(dict(result, available=config is not None))
    if config is None:
        raise StaffUnavailable("Telegram linking is disabled")
    if not isinstance(request.data, dict):
        raise ValidationError("Link action required")
    if request.data == {"action": "START"}:
        token = secrets.token_urlsafe(32)
        result = _execute("SELECT public.smartpro_telegram_link_start(%s,%s)", (actor, digest(token)))
        if result.get("started"):
            result = dict(result, url=f"https://t.me/{config[0]}?start={token}")
        return private_response(result)
    if set(request.data) == {"action", "code"} and request.data.get("action") == "CONFIRM":
        code = request.data["code"]
        if not isinstance(code, str) or not _PROOF.fullmatch(code):
            raise ValidationError("Invalid confirmation code")
        return private_response(_execute("SELECT public.smartpro_telegram_link_confirm(%s,%s)", (actor, digest(code))))
    raise ValidationError("Supported link action required")


def webhook_reply(data=None, status=200):
    response = JsonResponse(data or {"ok": True}, status=status)
    response["Cache-Control"] = "no-store"
    return response


@csrf_exempt
@require_POST
def webhook(request):
    config = configuration()
    supplied = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
    if config is None or not _SECRET.fullmatch(supplied) or not hmac.compare_digest(supplied, config[1]):
        return webhook_reply({"ok": False}, 403)
    try:
        if int(request.META.get("CONTENT_LENGTH") or 0) > 16384:
            return webhook_reply({"ok": False}, 413)
        raw = request.body
        if len(raw) > 16384:
            return webhook_reply({"ok": False}, 413)
        update = json.loads(raw)
    except (ValueError, UnicodeError):
        return webhook_reply({"ok": False}, 400)
    if not isinstance(update, dict) or type(update.get("update_id")) is not int:
        return webhook_reply()
    message = update.get("message")
    if not isinstance(message, dict):
        return webhook_reply()
    chat, sender, text = message.get("chat"), message.get("from"), message.get("text")
    if not isinstance(chat, dict) or not isinstance(sender, dict) or not isinstance(text, str):
        return webhook_reply()
    chat_id = chat.get("id")
    if (chat.get("type") != "private" or sender.get("is_bot") is not False
            or type(chat_id) is not int or not 0 < chat_id < 1 << 52
            or type(sender.get("id")) is not int or sender["id"] != chat_id):
        return webhook_reply()
    prefix = "/start "
    if not text.startswith(prefix) or not _TOKEN.fullmatch(text[len(prefix):]):
        return webhook_reply()
    if not installed():
        return webhook_reply({"ok": False}, 503)
    code = secrets.token_urlsafe(16)
    claim = _execute("SELECT public.smartpro_telegram_link_claim(%s,%s,%s)",
                     (digest(text[len(prefix):]), chat_id, digest(code)))
    if not claim.get("claimed"):
        # Replayed updates, expired tokens and already linked chats disclose nothing.
        return webhook_reply()
    # Telegram executes this method as the webhook response. No retry on
    # ambiguous delivery. The user can restart linking if the code is lost.
    return webhook_reply({"method": "sendMessage", "chat_id": chat_id,
                          "text": "SmartPro confirmation code: " + code +
                                  "\nReturn to the signed-in SmartPro page and confirm this code. Do not share it.",
                          "protect_content": False,
                          "reply_markup": {"inline_keyboard": [[{
                              "text": "Copy code", "copy_text": {"text": code},
                          }]]}})


@csrf_exempt
@require_POST
def scheduled_delivery(request):
    """Optional machine-only endpoint; never accepts recipient or deadline inputs."""
    if os.getenv("SMARTPRO_TELEGRAM_SCHEDULER_ENABLED") != "YES":
        return webhook_reply({"ok": False}, 503)
    secret = os.getenv("SMARTPRO_TELEGRAM_SCHEDULER_SECRET", "")
    supplied = request.headers.get("X-SmartPro-Scheduler-Secret", "")
    if (not _SECRET.fullmatch(secret) or not _SECRET.fullmatch(supplied)
            or not hmac.compare_digest(secret, supplied)):
        return webhook_reply({"ok": False}, 403)
    if request.body not in (b"", b"{}"):
        return webhook_reply({"ok": False}, 400)
    # An authenticated diagnostic callback must never dispatch or claim reminders.
    # The selected half-hour expires automatically; a probe cannot chain itself.
    probe_header = request.headers.get("X-SmartPro-Continuation-Probe")
    if probe_header is not None:
        expected = configured_probe_minute(time(), callback=True)
        if expected is None or probe_header != str(expected):
            return webhook_reply({"ok": False}, 403)
        logging.getLogger(__name__).warning("Telegram QStash probe callback verified")
        return webhook_reply()
    probe = configured_probe_minute(time())
    if probe is not None:
        outcome = request_continuation(os.getenv("SMARTPRO_TELEGRAM_APP_URL", ""), probe_minute=probe)
        logging.getLogger(__name__).warning("Telegram QStash probe publish: %s", outcome)
    from io import StringIO
    from django.core.management import call_command, CommandError
    try:
        # Bounded batch and time budget; callers cannot increase either.
        # Claim ownership and outcome reconciliation remain in the ledger.
        call_command("telegram_deadlines", limit=20, continue_backlog=True, stdout=StringIO())
    except CommandError:
        return webhook_reply({"ok": False}, 503)
    return webhook_reply()
