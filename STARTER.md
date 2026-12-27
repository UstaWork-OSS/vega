---
starter: nextjs-postgres
version: 9
profile: base
---

# Starter: Next.js and PostgreSQL

This application was set up from UstaWork's starter `nextjs-postgres`. Read
this file before you change it.

## What it gives

- Next.js (App Router, TypeScript) in standalone output, in `Dockerfile`.
- PostgreSQL 18 in `docker-compose.yml` (`public.ecr.aws/l5b2e6x0/postgres:18-alpine`,
  UstaWork's platform-maintained mirror of official PostgreSQL 18 Alpine,
  pinned by multi-arch digest), with a health check and a volume.
- `ustawork.yaml`: how UstaWork runs the application in a preview and on the
  live site, its values, its lifecycle commands and what it needs.
- Migrations in `db/migrations` with `scripts/migrate.mjs`, demo data in
  `scripts/demo-data.mjs` with `scripts/demo.mjs`.
- A public page, a not-found page, an error state and a loading state.
- A plain icon in `src/app/icon.svg`, so the browser tab is never blank.
  Replace it with the product's own.
- Components for empty and error states and accessible form fields.
- `/api/health`: 200 once the database answers, else 503.
- Baseline security headers on every route (`next.config.mjs`).
- Unit tests (`npm test`, vitest) and end-to-end tests (`npm run test:e2e`,
  Playwright) including an accessibility check of every page at 375x812 and
  1440x900.

## Where things go

- Pages: `src/app/<path>/page.tsx`. Shared parts: `src/components`.
- Every word a person reads: `src/lib/copy.ts`, in the product's language.
- A new table or a change to one: a new file `db/migrations/NNNN_name.sql`
  with the next number. Never edit a migration that was applied.
- Demo data for previews: `scripts/demo-data.mjs` only. It must be idempotent
  and must not fail when there is nothing to add.
- Database access: `db()` from `src/lib/db.ts`, with parameters (`$1`), never
  a value pasted into SQL.
- Values the application reads: `requireEnv()` from `src/lib/env.ts`.
- A key the code needs to encrypt or sign (stored secrets, signed links,
  tokens): `appKey('<purpose>')` from `src/lib/secret.ts`, derived from
  `APP_SECRET` with a name of its own for each purpose. Never read another
  secret from the environment, and never make starting or `/api/health`
  depend on a value this file does not list under Values.
- `.usta/`, where UstaWork lays one, holds a blueprint's rules and examples:
  read them, but they are not the application's code. ESLint, TypeScript, the
  image and the standalone build leave the folder out.

## Lifecycle commands

UstaWork runs them in `web`'s image, with `web`'s environment
(`ustawork.yaml` `lifecycle`). That image runs `node` only (no npm, npx or
yarn), so a lifecycle command is `node <script>`:

- `migrate` (`node scripts/migrate.mjs`): every environment, every start and
  release, before the application starts.
- `demo` (`node scripts/demo.mjs`): previews only, after migrate, and again
  when a preview's data is reset. A live site never runs it.

Both must be idempotent: a second run changes nothing and exits 0.

## The application never asks which environment it is in

There is no preview flag, no live switch and no preview-only route or page.
What differs between a preview and the live site comes in through values
(`ustawork.yaml` `variables`) and through the lifecycle commands, never
through code that branches on where it runs.

## Values

| Name | What it is | Where UstaWork gives it |
| --- | --- | --- |
| `DATABASE_URL` | The least-privilege runtime database connection (`app_runtime`, `NOSUPERUSER NOBYPASSRLS`) | Composed in `docker-compose.yml` from `POSTGRES_PASSWORD` |
| `MIGRATION_DATABASE_URL` | The owner database connection (`app`) used by `scripts/migrate.mjs` and `scripts/demo.mjs` | Composed in `docker-compose.yml` from `POSTGRES_PASSWORD` |
| `POSTGRES_PASSWORD` | The database password | `ustawork.yaml` `variables`: generated (`${generate}`) |
| `APP_URL` | The application's public address | `ustawork.yaml` `variables`: `${site.url}` |
| `APP_SECRET` | The application's own secret (at least 32 characters, validated by `/api/health` and `appKey`) | `ustawork.yaml` `variables`: generated (`${generate}`) |
| `TRUSTED_PROXY_HOPS` | Number of trusted reverse-proxy hops (`0` by default in code/compose; `"1"` in `ustawork.yaml`) | `ustawork.yaml` `variables` |
| `NODE_ENV` | `production` | `ustawork.yaml` `variables` |

A core value is written `${NAME:?}` in `docker-compose.yml`: it is required,
never empty. README.md says how to run it locally.

## Adding an outside service

Add it under `needs` in `ustawork.yaml`. Email:

```yaml
needs:
  email:
    kind: smtp
    preview: platform      # the preview's own mailbox; nothing leaves it
    production: person     # the person's mail server, asked when they publish
    gives: {host: SMTP_HOST, port: SMTP_PORT, user: SMTP_USER, password: SMTP_PASSWORD, from: SMTP_FROM}
```

An outside sign-in provider:

```yaml
needs:
  auth: {kind: auth, preview: compose, production: person, service: web}
```

Read its values with `${NAME:-}` in `docker-compose.yml`, and use the
application's own sign-in when they are empty, so the preview works without
the provider.

## Security

- The running application connects as `app_runtime` (`NOSUPERUSER`,
  `NOBYPASSRLS`, non-owner of tables) provisioned idempotently by
  `scripts/migrate.mjs` using `MIGRATION_DATABASE_URL`, so PostgreSQL
  Row-Level Security (RLS) policies are enforced automatically on tenant
  tables. Always pair `ENABLE ROW LEVEL SECURITY` with
  `FORCE ROW LEVEL SECURITY` on tenant tables and verify RLS tests as
  `app_runtime`.
- Never auto-accept an organization or team invitation by matching email alone
  on sign-up: require an unguessable invite token/code or verified email
  ownership, and let Owners revoke pending invitations.
- Every query takes parameters. Every form posts to a route handler that
  checks its input.
- `next.config.mjs` sets the baseline headers. A script policy
  (`Content-Security-Policy` `script-src`) needs per-request nonces with
  Next.js: add it with `proxy.ts` and `headers()` when the product needs one.
