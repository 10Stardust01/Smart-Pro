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


## Optional scheduler HTTP boundary (not provisioned)

The existing command can also be invoked by an authenticated POST at
`/api/v1/telegram/scheduled-delivery`. It accepts only an empty body or
`{}`, runs a fixed batch of at most twenty claims with a 35-second soft work budget, and returns a generic
success or failure without chat IDs, tokens or provider data. It is separately
disabled by default. Only after authorization, configure
`SMARTPRO_TELEGRAM_SCHEDULER_ENABLED=YES` and an independent
`SMARTPRO_TELEGRAM_SCHEDULER_SECRET` in secret storage; the caller must supply
that value as the `X-SmartPro-Scheduler-Secret` request header. Do not put the
secret in the URL. The bot webhook secret is not the scheduler secret.

Render Free idles after 15 minutes and its documented wake-up can take about
a minute. cron-job.org's free default timeout is 30 seconds, making it a poor
fit for cold-start execution. A possible alternative, requiring explicit owner
approval for a new provider account, is Upstash QStash Free (documented 1,000
messages/day, 15-minute response window and scheduled POST delivery). Start
with a genuine half-hourly or hourly notification pass, not artificial
keep-alives. Verify quota and cold-start behavior and measure actual backlog
before changing cadence. Candidate 080 prevents resending SENT/UNKNOWN notifications after relinking, coalesces identical Telegram messages per recipient, deadline version and reminder bucket across projects/roles, and pages current obligations. In-app obligations remain distinct and auditable. The scheduler permits up to twenty claims per pass, but stops claiming after 35 seconds; throughput remains dependent on provider and database latency, not a campus-wide SLA. No scheduler has been registered.
Existing operator-run cron on an always-on authorized computer is another
option without a new cloud account. Neither option establishes an SLA.

## Backlog-driven continuation (optional)

Keep the single existing QStash half-hourly schedule. Do not change it to minute polling: Neon can stay awake and exhaust free compute. Set SMARTPRO_QSTASH_URL=https://qstash-eu-central-1.upstash.io (or the matching supported regional base), SMARTPRO_QSTASH_TOKEN to the existing QStash publish token in Render secret environment, and SMARTPRO_TELEGRAM_BACKLOG_CONTINUATION=YES only after tests pass. The scheduler body remains exactly empty or {}. No new endpoint or DB migration. After a productive full/soft-budget pass, publish one same-endpoint continuation for the next UTC minute, only in minute slots 1–14 of each half hour. Provider deduplication uses origin and absolute slot, and no continuation retries are requested. An exact final full batch may cause one extra empty pass. Stop on empty, ambiguous delivery, provider throttling, or configuration error. A failed/ambiguous publish is not retried locally; the baseline schedule remains fallback.

At most 672 distinct continuation delivery slots/day + 48 base executions (864 total assuming three baseline retries per trigger). This is a slot bound, not an account-wide usage guarantee: other schedules, manual invocations and provider usage must be monitored. Real throughput and Neon compute depend on traffic. The feature is off by default and must be enabled by the operator. Do not paste the QStash token into chat or GitHub. Disable the continuation flag to fall back immediately.

### Optional expiring live transport diagnostic

Set SMARTPRO_QSTASH_PROBE_MINUTE to the Unix epoch minute of one upcoming UTC half-hour (divisible by 30). The existing authorized schedule may request a single deduplicated probe in its first three minutes. The callback authenticates the same scheduler secret, requires the exact selected minute and expires after five minutes. It returns without dispatching or claiming any reminders and cannot enqueue itself. Watch Render for the non-secret markers `Telegram QStash probe publish: QUEUED` and `Telegram QStash probe callback verified`. Remove the expired variable or leave it inert; never use a repeating probe. The ordinary scheduled pass still executes normally. Provider HTTP errors are reported by status only. No DB migration or real chat required.
