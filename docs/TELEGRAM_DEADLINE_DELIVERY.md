# Telegram deadline delivery — staged integration (#69)

This optional channel uses the existing versioned deadline obligations and in-app dispatcher. It never creates academic deadlines, changes roles, or sends marks, documents or project titles. Candidate 078 adds opt-in private chat linking with a short-lived hashed challenge and a separate confirmation code; 079 adds a delivery ledger. Neither migration is automatically applied.

## Verification before rollout

* Run the transport unit tests and the two isolated course tests `test_telegram_private_link_contract` and `test_telegram_delivery_contract`, each in its own fresh disposable database. The existing CI workflow invokes both explicitly.
* The workspace browser contract covers opt-in preferences and verifies no automatic Telegram request or persistent browser token. Browser network mocks supplement (not replace) the real isolated PostgreSQL/API tests.
* Preserve existing migration recovery gates; confirm a current durable recovery bundle and review exact source before applying 078/079 to reviewer. Do not apply to institutional production.

## Operator setup (only after verification and rollout approval)

Create a dedicated bot in Telegram via BotFather. Configure values in the existing service's secret environment, not in GitHub source, chat, or application records:

* SMARTPRO_TELEGRAM_BOT_USERNAME — public username, without @.
* SMARTPRO_TELEGRAM_BOT_TOKEN — secret BotFather token.
* SMARTPRO_TELEGRAM_WEBHOOK_SECRET — independent random 32–256 character URL-safe secret.
* SMARTPRO_TELEGRAM_APP_URL — configured HTTPS SmartPro origin, without query or fragment.
* SMARTPRO_TELEGRAM_ENABLED=YES — permits opt-in/link webhook only after migration and configuration.
* SMARTPRO_TELEGRAM_DELIVERY=YES — separate delivery switch; keep disabled until controlled live delivery is approved.

Register Telegram's webhook at the existing HTTPS origin + `/api/v1/telegram/webhook` with the matching secret token and message-only allowed updates. Never publish the bot token or webhook secret; use a private operator terminal/secret facility. Verify webhook registration and link an explicitly consenting staging account. Test opt-in and disconnect before any scheduled reminder is enabled.

## Scheduling and reliability

`python backend/manage.py telegram_deadlines --limit 5` is an explicit bounded command (use the actual deployed Django entrypoint if different). It performs one pass, not a continuously running timer. It is disabled unless both switches and the existing academic/course API are enabled. Review the actual app startup/management invocation before operational use.

Delivery is at-most-one attempt per claim, not exactly-once external delivery. A rate-limited provider rejection may be retried within bounds; unknown outcomes or expired claims never automatically replay. A disconnect or deadline change observed before payload revalidation suppresses the send; a change racing an already in-flight provider request cannot be recalled. An external scheduler is not yet configured. Render Free may sleep, so in-process scheduling cannot promise delivery while asleep. Do not use unrelated GitHub CI as an application cron or add a paid worker. Keep scheduled delivery disabled until an approved no-cost scheduler and its limitations have been verified.
