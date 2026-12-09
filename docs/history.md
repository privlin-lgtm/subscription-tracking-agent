# Development history

How the app was built, phase by phase: the decisions taken and the reviews run at each stage.
The [README](../README.md) describes the product as it is now; this file is the record of how
it got there. The prompts that drove each phase are in
[process/subscription-tracking-agent-prompts.md](process/subscription-tracking-agent-prompts.md).

Status at the end of the phases below: Gmail integration (read-only OAuth with PKCE and signed
state, encrypted refresh tokens, incremental `historyId` sync, rate-limit retries,
metadata-first filtering) and subscription detection (calibrated confidence, vendor
normalization with a fuzzy-match safety net, duplicate/renewal/price-change matching with a
hard currency-mismatch guard, cancellation detection) are designed, implemented and validated.

## Phase 3 decisions

- **Pending review workflow**: low-confidence items become `PENDING_REVIEW` subscriptions. Users confirm or dismiss them from `/reviews` (`POST /api/reviews/:id/confirm|dismiss`). Confirm may include edits. Dismiss is terminal (`DISMISSED`).
- **Monthly spend total**: the dashboard and `GET /api/reports/spend` show what you pay per month (`period: "monthly"`). Annual prices are divided by 12 and weekly prices multiplied by 52/12, each rounded half-up to a whole minor unit before adding. Subscriptions with a custom or unknown billing cycle are left out of the total and counted in `excludedCount`. Stored prices are not changed. See [technical-design.md](technical-design.md), "Monthly spend total".
- **Vendor names keep their casing**: a vendor that is not in the catalogue is shown as typed ("XPlace", not "Xplace"); only names written all in capitals or all in lower case are title-cased. Duplicate detection ignores casing. `npm run vendors:recase -- --dry-run` (then `-- --apply`) fixes names saved before this rule. See [technical-design.md](technical-design.md), "Vendor name casing".
- **Mixed-currency reporting**: spend totals are grouped by ISO 4217 code and native amounts are never summed across currencies. When more than one currency is present, the dashboard and `GET /api/reports/spend` add an approximate total in the user's display currency (default ILS, changeable in Settings), marked "≈" with the rate date. Rates come from [Frankfurter](https://frankfurter.dev/) (free, no key), fetched once a day by the worker and stored; only a currency code is ever sent. If a rate is missing or more than `FX_MAX_RATE_AGE_DAYS` old, no combined total is shown and the response keeps `MIXED_CURRENCY_NO_FX`. See [technical-design.md](technical-design.md), "Currency conversion for the spend total".
- **Email snapshots**: truncated source text is stored with `expiresAt` (default 30 days) and purged by the worker. Full-account deletion cascades via Prisma.
- **Gmail/LLM**: Gmail OAuth is read-only (`gmail.readonly`) with PKCE, HMAC-signed state, AES-GCM refresh-token storage, incremental history sync, and exponential backoff on 429s.

## Phase 5 decisions

- **Extraction contract**: the LLM returns `is_subscription`, `is_cancellation`, vendor, price, billing cycle, renewal date, and confidence as strict JSON; a malformed response gets one repair retry before failing safe into `PENDING_REVIEW`.
- **Confidence is never trusted raw**: known-billing-domain and exact-vendor-match signals boost it; invalid currency, missing/invalid price, implausible renewal date, or unknown billing cycle cap it below the auto-apply threshold (skipped for cancellations, which legitimately omit those fields).
- **Vendor safety net**: exact alias match is trusted; a fuzzy match (Dice coefficient ≥ 0.88) is never auto-applied, always routed to review, so near-miss vendor names are never silently merged.
- **Cancellation handling**: a detected cancellation auto-cancels the matching `ACTIVE` subscription only when confidence clears the auto-apply threshold and the vendor match is exact; otherwise the existing subscription is flagged `PENDING_REVIEW` (`possible_cancellation_low_confidence`) rather than silently left `ACTIVE` or duplicated.
- **Known gaps** (see [phase5-extraction-validation.md](phase5-extraction-validation.md)): confirmed vendor reviews don't yet feed back into the alias table. The prefilter keyword list was widened once Phase 7 adversarial testing surfaced a real gap (`"trial ends"` → `"trial"`) — see [phase7-data-quality-validation.md](phase7-data-quality-validation.md).

## Phase 6 decisions

- **Writes are transactional**: create, update, and cancel persist the subscription row, append-only events, optional price-change row, and audit log in one `prisma.$transaction`.
- **History is queryable**: each subscription exposes event history and price-change history; users can add and edit subscriptions manually, and those edits emit `CREATED`, `UPDATED`, `RENEWED`, `PRICE_CHANGED`, or `CANCELED`.
- **Renewals and audit have first-class reads**: upcoming renewals are queried by `nextRenewalDate` window, and the audit log is listed per user.
- **Database review, all findings fixed** (see [phase6-database-review.md](phase6-database-review.md)): the Gmail-driven pipeline's writes (and `ReviewService.confirm`/`dismiss`, found while fixing this) now go through the same transactional `applyWrite` helper as the manual CRUD path, so a mid-sequence crash can no longer silently lose event/price-change history. `AlertJobs` issues one batched query across all connected users instead of one per user. `NotificationRepository.createIfAbsent` now rethrows anything that isn't a genuine duplicate. `AuditLog` gets a configurable retention purge (`AUDIT_LOG_RETENTION_DAYS`, default 180) — `SubscriptionEvent`/`PriceChange` are kept forever by design. `listByUser` accepts a status set so spend reporting queries only what it needs. History reads (`listEvents`/`listPriceChanges`) are `userId`-scoped at the query level, not just by caller convention.

## Phase 7 decisions

- **Unit coverage target is scoped**: `npm run test:coverage` measures application, domain, shared, and Gmail parse/retry helpers (not Next.js routes, Prisma, or the Google SDK client) and fails under 90% lines, functions and statements or 80% branches (thresholds in `vitest.config.ts`; CI runs it on every pull request and every push to `master`).
- **Integration tests drive the real sync → pipeline → alert path** against in-memory repositories and a fake inbox, using the same fixtures as extraction.
- **End-to-end scenarios** cover new subscription, renewal, cancellation, trial upgrade, price increase, duplicate receipt, a receipt lookalike, and Gmail auth failure.
- **Adversarial testing + data-quality validation, both fixed** (see [phase7-data-quality-validation.md](phase7-data-quality-validation.md)): 100 hand-annotated adversarial emails across ambiguous invoices, trial subscriptions, international currencies, mixed languages, changed pricing models, and partial renewal notices, run through the real pipeline. Found and fixed a high-severity bug (a monthly→annual price change updated the price but silently left the old `billingCycle` on the record forever) and a medium-severity one (the prefilter's `"trial ends"` keyword missed most real trial-lifecycle phrasing, silently dropping those emails before the LLM ever saw them — widened to `"trial"`). All 100 cases pass after the fixes.

## Phase 8 decisions

- **Security review + prompt injection testing, High/Medium findings fixed** (see [phase8-security-review.md](phase8-security-review.md) and [phase8-prompt-injection-testing.md](phase8-prompt-injection-testing.md)): found and closed the concrete version of "prompt injection risk" for this product — cancellation auto-apply trusted vendor name and confidence alone with no sender check, so a spoofed or lookalike-domain email claiming to be a real vendor's cancellation notice could silently stop tracking a real, paid subscription. Auto-cancel now also requires the sender to be on the known-billing-domain allowlist (`isKnownBillingSender`); renewal/price-change auto-apply is deliberately left ungated (lower-consequence, self-correcting, and gating it would push most legitimate lesser-known vendors into permanent manual review) — tracked as a documented residual risk with a recommended future fix (per-subscription learned sender trust, not a bigger global allowlist).
- **Also fixed**: the catch-all API error logger printed the raw error object, which for Gmail API failures (Gaxios-style errors) risked writing OAuth tokens into server logs — now logs only the message. The token encryptor silently fell back to reusing the session-signing secret when `TOKEN_ENCRYPTION_KEY` was unset — that fallback is removed, so a missing key now fails clearly instead of silently weakening credential separation.
- **Reviewed, no issues found**: OAuth (PKCE, signed/expiring/user-bound state, cookie flags), credential storage (bcrypt, AES-256-GCM), data retention, and the rendering layer (no `dangerouslySetInnerHTML`/`eval` anywhere, so a malicious vendor name can't become executing script or markup).

## Phase 9 decisions

- **Engineering review, no critical/major issues found** (see [phase9-engineering-review.md](phase9-engineering-review.md)): an independent pass beyond Phases 5/6/8's narrower lenses found and fixed three minor issues — a dead unreachable branch in `matchSubscription` (now an explicit assertion instead of a silent guess), a currency-conversion helper (`minorToMajorUnits`) that existed but was unused while two call sites duplicated the same math incorrectly for non-2-decimal currencies (closes [Phase 5 finding V4](phase5-extraction-validation.md)), and two untested defensive error branches. Coverage at the time: 97.78% lines, 88.59% branches, 93.47% functions (run `npm run test:coverage` for today's numbers).

## Phase 10 decisions

- **Scalability review (10,000-user assumption), two code-fixable blockers fixed** (see [phase10-scalability-review.md](phase10-scalability-review.md)): the Postgres advisory lock's acquire/release could run on different pooled connections, making the unlock a silent no-op and leaking the lock until that connection cycled — silently disabling Gmail sync for that user. Live-verified against a real Postgres instance under concurrent load: the old implementation failed to reacquire the lock 49/50 times; the fix (pinning both calls to one connection via `prisma.$transaction`) failed 0/50. The Gmail-sync worker loop was fully serial across users (~2.8 hours for 10k users at 1s/user, far longer than its own 15-minute schedule) — now runs with configurable bounded concurrency (`GMAIL_SYNC_CONCURRENCY`, default 10) via a new `runWithConcurrency` helper. Scheduled jobs also gained an overlap guard (skip a tick if the previous run is still in progress).
- **Not code-fixable**: a single Google Cloud project's Gmail API quota is shared across every user — back-of-envelope, 10k users on a 15-minute poll is ~960k API calls/day minimum, plausibly enough to hit quota well before 10k users. Needs a quota increase, sharding across projects, or a move to Gmail push notifications (`users.watch`) — an infrastructure/ops decision, not a code change.
- **Documented, not fixed**: the worker is a single process with no distributed-scheduling story if ever run as multiple replicas (the per-user Gmail sync lock already handles that case; the alert/purge jobs don't yet). Not needed at one replica, flagged as a known ceiling rather than a surprise.

## Phase 11 decisions

- **Pre-release audit: Conditional Go** (see [phase11-pre-release-audit.md](phase11-pre-release-audit.md)): synthesizes Phases 1–10 and adds independent coverage of monitoring, alerting, and disaster recovery — none of which existed in this repo at the time of the audit (error tracking with Sentry and a documented backup/restore procedure were added afterwards, see "Post-Phase-11 operational decisions" below; operational alerting is still open) and all three are correctly infrastructure/vendor decisions this review can flag but not make. This phase also found and fixed its own High-severity gap: **no user-facing account deletion existed at all** — the database cascade was correct (verified in Phase 6) but nothing could trigger it, leaving GDPR Article 17 (right to erasure) with no working path. Added `UserRepository.deleteAccount`, a `DELETE /api/account` route, and a confirm-then-delete Settings UI that signs the user out on success — **live-verified**: registered a real account against an isolated Postgres instance, deleted it through the actual UI, and confirmed a subsequent login with the same credentials correctly fails.
- **Remaining launch items are all decisions, not defects**: choose monitoring/alerting tooling, document and test a backup/restore procedure, decide the Gmail API quota strategy (Phase 10, L4), and get a legal review of privacy/terms language (a first engineering draft now exists at [privacy-policy.md](privacy-policy.md)). Every code-fixable blocker found across all eleven phases has been fixed.

## Post-Phase-11 operational decisions

Working through the four remaining Phase 11 launch items in order, as decisions get made (no production environment exists yet — this is building the pieces so they're ready the moment one does):

- **Backups: decided.** Self-managed Postgres, daily `pg_dump --format=custom` shipped to S3-compatible object storage, 24-hour RPO. `scripts/backup-db.sh` / `scripts/restore-db.sh`, documented in [backup-and-disaster-recovery.md](backup-and-disaster-recovery.md) (setup, cron schedule, and how to actually test a restore rather than just trust one).
- **Monitoring/alerting: decided (Sentry), wired in.** The web app (`src/instrumentation.ts`, `src/instrumentation-client.ts`, `src/sentry.*.config.ts`, `src/app/global-error.tsx`), the API error handler and the worker report to Sentry when `NEXT_PUBLIC_SENTRY_DSN` is set. Alert rules in Sentry itself are still to be set up once a production project exists.
- **Gmail API quota strategy: decided** — request a quota increase near-term (an ops action, not yet executable since no production GCP project exists), migrate from polling to Gmail push notifications (`users.watch` + Pub/Sub) before scaling meaningfully toward 10,000 users. Scoped design, deliberately not implemented yet — no production traffic exists to justify the added infrastructure and complexity today. See [gmail-quota-strategy.md](gmail-quota-strategy.md).
- **Legal/privacy review: draft exists** ([privacy-policy.md](privacy-policy.md)), engineering-authored and code-accurate, explicitly not published until a qualified legal reviewer signs off.

## Later changes

- **2026-11**: renewal calendar and `.ics`/CSV export, currency conversion for the spend total, monthly spend total, vendor name casing. See the README and [technical-design.md](technical-design.md).
- **2026-12-08**: fixes from the 6 December code-health review: sign-in and registration attempt limits ([phase8-security-review.md](phase8-security-review.md), S10), the old currency on price-change history, CI, dependency advisories, and this split of the README.

## Roadmap (all done)

1. [x] Define requirements and system architecture.
2. [x] Design the data model and processing workflows.
3. [x] Scaffold the application and infrastructure.
4. [x] Implement secure Gmail synchronization.
5. [x] Build and validate the subscription extraction pipeline.
6. [x] Add persistence, history, renewals, and audit logging.
7. [x] Create unit, integration, end-to-end, and adversarial tests.
8. [x] Complete security, engineering, scalability, and release reviews.
