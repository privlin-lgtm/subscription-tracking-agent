# Subscription Tracking Agent

[![CI](https://github.com/privlin-lgtm/subscription-tracking-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/privlin-lgtm/subscription-tracking-agent/actions/workflows/ci.yml)

Finds the subscriptions you pay for by reading invoices and receipts in your Gmail (read-only), then tracks renewals, price changes and what you spend per month.

## What it does

- **Finds subscriptions in Gmail.** Read-only access (`gmail.readonly`). Only messages that look like billing mail are fetched in full; an LLM extracts vendor, price, billing cycle and renewal date as strict JSON.
- **Asks when it is not sure.** Low-confidence or near-match results go to a review queue (`/reviews`) instead of being applied. A cancellation is only applied automatically when the sender is a known billing domain.
- **Tracks changes over time.** Renewals, price changes and cancellations are kept as history per subscription, and you can add or edit subscriptions by hand.
- **Shows what you pay per month.** Totals are kept per currency and never added across currencies; with more than one currency an approximate total in your display currency is shown, marked "≈" with the rate date ([Frankfurter](https://frankfurter.dev/) daily rates).
- **Renewal calendar and export.** A month view of upcoming renewals (`/calendar`), an iCalendar download (`GET /api/export/renewals.ics`, next 90 days, `?days=1..365`) and a CSV of all subscriptions (`GET /api/export/subscriptions.csv`).
- **Alerts.** Renewal reminders, price-increase notices and a flag on subscriptions that have gone quiet.
- **Account deletion.** Deleting the account from Settings removes all of its data.

How each of these works in detail is in [docs/technical-design.md](docs/technical-design.md).

## Stack

- Next.js 16 (App Router) and TypeScript
- PostgreSQL and Prisma 7
- Auth.js: email and password, or Google Sign-In
- Gmail API (`gmail.readonly`)
- Any OpenAI-compatible LLM endpoint (`LLM_BASE_URL`, `LLM_MODEL`)
- A `node-cron` worker with PostgreSQL advisory locks
- Sentry for error tracking (web app and worker), off unless a DSN is set

## Layout

```text
src/
  app/                         Next.js UI + HTTP adapters
  domain/                      entities, value objects, ports
  application/                 use cases (sync, extract, match, review, report, alerts, auth)
  infrastructure/              Prisma, Gmail, LLM, crypto, jobs, Auth.js
  shared/                      config and reference data
prisma/                        schema, migrations, vendor alias seed
scripts/                       database backup/restore, Windows start/stop helpers
docs/                          design docs, reviews and development history
```

## Local setup

1. Copy `.env.example` to `.env` and set `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, and Google OAuth client credentials.
2. On the Google Cloud OAuth client, add `{AUTH_URL}/api/auth/callback/google` (sign-in) and `{AUTH_URL}/api/gmail/callback` (inbox connect).
3. Start PostgreSQL: `docker compose up -d` (published on `127.0.0.1:5432` only).
4. Install and migrate:

```bash
npm install
npx prisma migrate deploy
npm run db:seed
npm test
npm run dev
```

Optional worker (renewal reminders, inactivity scan, snapshot purge, periodic Gmail sync, daily exchange rates). Without it, the web app still fetches exchange rates by itself (shortly after it starts, then about once a day; turn off with `FX_AUTO_REFRESH="false"`), and `npm run fx:refresh` fetches them by hand:

```bash
npm run worker
```

On Windows, `scripts\start-app.bat` does steps 3 and 4 (database, migrations, seed, exchange rates, dev server) and opens the app; `scripts\stop-app.bat` stops the database. If anything is already listening on port 5432, such as an installed PostgreSQL, the script uses that database and does not start Docker. It stops with a message when an installed PostgreSQL is not running, or when it and the Docker database are both on port 5432.

### Error tracking (Sentry)

Errors from the web app and the worker report to Sentry when `NEXT_PUBLIC_SENTRY_DSN` is set; leave it blank to run with Sentry disabled. Create a Next.js project at [sentry.io](https://sentry.io) and set `NEXT_PUBLIC_SENTRY_DSN` in `.env`. `SENTRY_ORG`, `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN` are optional and only needed to upload source maps on build.

## Checks

```bash
npm run lint
npx tsc --noEmit
npm run test:coverage   # fails under 90% lines/functions/statements or 80% branches
npm run build
npm audit --audit-level=critical
```

CI (`.github/workflows/ci.yml`) runs all of these on every pull request and every push to `master`, applies the migrations to a fresh PostgreSQL, checks that the schema matches them, and runs the database-backed tests against it. Coverage is measured on the application, domain and shared code and the Gmail parsing helpers, not on Next.js routes or the Google SDK client.

To run the database-backed tests locally, point `TEST_DATABASE_URL` at a migrated scratch database (the tests empty its `RateLimitBucket` table and add and remove one user).

## Security and privacy

- Gmail access is read-only, with PKCE and signed, expiring state on the OAuth flow. Refresh tokens are encrypted at rest (AES-256-GCM) under their own key.
- Every query is scoped to the signed-in user.
- Email bodies are treated as untrusted data: the model gets no tools and can take no actions, and cancelling an existing subscription needs both model confidence and a known sender domain.
- Password sign-in is limited to 5 attempts per email and 20 per IP address per 15 minutes; registration to 5 per IP address per hour. Set `TRUSTED_PROXY_HOPS` to the number of reverse proxies in front of the app (default 1, 0 for none) so the IP address is read from the right place.
- Stored email snapshots and audit logs expire (30 and 180 days by default).

The full risk matrix, including what was accepted and why, is in [docs/phase8-security-review.md](docs/phase8-security-review.md). A draft privacy policy, not yet legally reviewed, is in [docs/privacy-policy.md](docs/privacy-policy.md).

## Documentation

- [docs/architecture.md](docs/architecture.md): architecture and its review.
- [docs/technical-design.md](docs/technical-design.md): database schema, Gmail workflow, extraction pipeline, lifecycle, alerts, spend totals and currency conversion.
- [docs/phase5-extraction-design.md](docs/phase5-extraction-design.md) and [docs/phase5-extraction-validation.md](docs/phase5-extraction-validation.md): the extraction contract and its QA review.
- [docs/phase8-security-review.md](docs/phase8-security-review.md) and [docs/phase8-prompt-injection-testing.md](docs/phase8-prompt-injection-testing.md): security review and malicious-email tests.
- [docs/backup-and-disaster-recovery.md](docs/backup-and-disaster-recovery.md) and [docs/gmail-quota-strategy.md](docs/gmail-quota-strategy.md): operations.
- [docs/history.md](docs/history.md): how the app was built phase by phase, with the other review documents (database, data quality, engineering, scalability, pre-release audit) and the prompts used.

## Licence

Proprietary. See [LICENSE](LICENSE).

<!-- yanshuf-secrets -->
## Local secrets

These files are gitignored and exist in no clone. Fetch them before running this project:

- `.env`

**Where:** `G:\My Drive\Secrets Vault (ENCRYPTED)\` - take the most recent
`yanshuf-secrets-YYYY-MM-DD.7z`. AES-256 with encrypted headers; the password is in
my password manager. There is no recovery path without it.

A second copy lives at `C:\Users\privlin\secrets-backup\` on the primary machine.

Extract over the repo root preserving paths. `_RESTORE-README.txt` inside the archive
lists every file it holds with SHA256s, so you can confirm what you restored.

