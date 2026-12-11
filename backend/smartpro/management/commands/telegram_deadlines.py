"""Explicit bounded pass; never start a perpetual worker inside Render Free."""
from collections import Counter
from datetime import datetime, timezone
import os
from time import monotonic

from django.core.management.base import BaseCommand, CommandError
from django.db import DatabaseError, connection

from ...staff import _execute
from ...telegram_transport import TelegramTransport, Outcome, DeliveryResult, deadline_message
from ...telegram_views import configuration
from ...telegram_continuation import request_continuation


class Command(BaseCommand):
    help = "Run one explicitly enabled bounded Telegram deadline delivery pass"

    def add_arguments(self, parser):
        parser.add_argument("--limit", type=int, default=5)
        parser.add_argument("--continue-backlog", action="store_true", help="Allow bounded QStash continuation after a productive pass")

    def handle(self, *args, **options):
        if os.getenv("SMARTPRO_TELEGRAM_DELIVERY") != "YES" or configuration() is None:
            raise CommandError("Telegram delivery is disabled")
        if any(os.getenv(gate) != "YES" for gate in ("SMARTPRO_COURSE_API", "SMARTPRO_ACADEMIC_API")):
            raise CommandError("Course notifications are disabled")
        limit = options["limit"]
        if not 1 <= limit <= 20:
            raise CommandError("Use a delivery limit of 1–20")
        app_url = os.getenv("SMARTPRO_TELEGRAM_APP_URL", "")
        try:
            deadline_message("Validation", "DOCUMENT", datetime.now(timezone.utc), app_url)
            transport = TelegramTransport.from_environment()
        except ValueError:
            raise CommandError("Invalid Telegram delivery configuration") from None
        counts = Counter()
        started = monotonic()
        may_continue = False
        try:
            if not _execute("SELECT to_regprocedure('public.smartpro_telegram_claim_delivery()') IS NOT NULL", ()):
                raise CommandError("Telegram delivery candidate is not installed")
            _execute("SELECT public.smartpro_dispatch_course_notifications()", ())
            for _ in range(limit):
                # Bound work on the shared web process; finish any claimed send.
                if monotonic() - started >= 35:
                    may_continue = bool(sum(counts.values()))
                    break
                claim = _execute("SELECT public.smartpro_telegram_claim_delivery()", ())
                if claim is None:
                    break
                receipt = claim["claimId"]
                payload = _execute("SELECT public.smartpro_telegram_delivery_payload(%s)", (receipt,))
                if payload is None:
                    counts["SUPPRESSED"] += 1
                    continue
                try:
                    result = transport.send_deadline(
                        chat_id=payload["chatId"], name=payload["name"], kind=payload["kind"],
                        due_at=datetime.fromisoformat(payload["dueAt"]), app_url=app_url)
                except (ValueError, TypeError):
                    result = DeliveryResult(Outcome.REJECTED)
                # Very large retry hints must never overflow the database type;
                # the ledger treats delays beyond a day as terminal, not early retry.
                delay = min(result.retry_after, 86401) if result.retry_after is not None else None
                recorded = _execute("SELECT public.smartpro_telegram_finish_delivery(%s,%s,%s,%s)",
                                    (receipt, result.outcome.value, result.message_id, delay))
                if not recorded:
                    raise CommandError("Delivery receipt could not be recorded; do not replay")
                counts[result.outcome.value] += 1
                if result.outcome in (Outcome.RATE_LIMITED, Outcome.CONFIGURATION_ERROR, Outcome.UNKNOWN):
                    break
            else:
                may_continue = True
        except DatabaseError:
            raise CommandError("Delivery pass interrupted; outstanding claims are not replayed") from None
        finally:
            connection.close()
        self.stdout.write("Telegram delivery counts: " + str(dict(counts)))
        # Only continue when the pass hit its work limit and made successful progress.
        # A full final batch may cause one harmless empty follow-up, which stops.
        if options.get("continue_backlog") and may_continue and counts["SENT"]:
            result = request_continuation(app_url)
            self.stdout.write("Telegram backlog continuation: " + result)
            if result not in ("DISABLED", "WINDOW_CLOSED"):
                import logging
                logging.getLogger(__name__).warning("Telegram backlog continuation: %s", result)
