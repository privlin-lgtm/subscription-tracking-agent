# AGENTS.md

Subscription Tracking Agent: a Next.js 16 + PostgreSQL (Prisma 7) app that finds subscriptions in a user's Gmail (read-only), then tracks renewals, price changes and monthly spend.
What it is for is in `INTENT.md`; setup is in `README.md`; design docs and the security review are in `docs/`.

## Commands and their healthy output

Node 22. `npm run build` needs `DATABASE_URL` and `AUTH_SECRET` set; dummy values are fine.

| Step | Command | Healthy output |
|---|---|---|
| Install | `npm ci` | `added 715 packages`, then `prisma generate` runs (postinstall), exit 0 |
| Lint | `npm run lint` | prints `eslint .` and nothing else, exit 0 |
| Typecheck | `npx tsc --noEmit` | prints nothing, exit 0 |
| Test | `npm run test:coverage` | `Test Files  43 passed \| 1 skipped (44)`, `Tests  405 passed \| 7 skipped (412)`, about 97% lines, no threshold error |
| Build | `npm run build` | `✓ Compiled successfully`, then the route table, exit 0 |
| Audit | `npm audit --audit-level=critical` | exit 0; `8 moderate severity vulnerabilities` is the known state, 0 high, 0 critical |

The skipped test file is the Postgres-backed rate limiter test. It runs when `TEST_DATABASE_URL` points at a migrated scratch database (CI provides one), and then all 44 files and 412 tests pass. Counts grow as tests are added; a lower number needs an explanation.

CI (`.github/workflows/ci.yml`) runs all of these plus `npx prisma validate` and `npx prisma migrate deploy` on every push and pull request.

## Folder layout and boundaries

```text
src/
  domain/          value objects, errors, ports (ports.ts, repositories.ts)
  application/     use cases (sync, extract, match, review, report, alerts, auth)
  infrastructure/  implementations of the ports: Prisma, Gmail, LLM, crypto, Auth.js, jobs
  app/             Next.js pages and HTTP routes
  shared/          config and reference data
prisma/            schema, migrations, vendor alias seed
scripts/           database backup/restore, Windows start/stop helpers
docs/              design docs, reviews, development history
```

- `domain/` imports no framework, database or network code.
- `application/` depends on domain ports only, never on `infrastructure/`. It is tested with in-memory implementations.
- `infrastructure/` implements the ports and is wired together in `composition.ts`.
- `app/` routes are thin: parse and validate the request, call an application service, map errors with `jsonError`.
- A new outside dependency goes behind a port in `src/domain/ports.ts` with its implementation in `src/infrastructure/`.
- A schema change needs a new migration under `prisma/migrations/`; never edit an applied one.

## Rules

- Tests first: write the failing test, run it and see it fail, then write the fix.
- Fix the code, not the test.
- Keep the 90% coverage gate (thresholds in `vitest.config.ts`).
- Validate at the edges (HTTP routes, LLM output, Gmail data, config) and never swallow exceptions.
- Never read `.env` files or commit secrets. `.env.example` lists the variable names.
- One branch per change, with a PR into `master`.
- Merge commits only. Never squash or rebase.
- Never merge your own PR.
