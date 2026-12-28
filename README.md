# UstaWork Vega

A QR menu, table ordering and kitchen display for one restaurant, built with
Next.js on PostgreSQL. STARTER.md says how it is laid out and how UstaWork runs
it.

## Run it locally

You need Docker with Compose.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export APP_URL=http://localhost:3000
export APP_SECRET="$(openssl rand -hex 32)"
export NODE_ENV=production

docker compose build
docker compose up -d db
docker compose run --rm --no-deps web node scripts/migrate.mjs
docker compose run --rm --no-deps web node scripts/demo.mjs
docker compose up -d web
```

Open http://localhost:3000. `docker compose down -v` removes it and its data.

Compose does not pass the owner setup code or the demo staff values below yet.
Until it does, an install started this way shows the menu, but has no staff
account and refuses to create one.

## The first owner

`/signup` creates the first administrator, only while the install has no staff
account at all, and only with the code the operator supplied:

| Name | What it is |
| --- | --- |
| `OWNER_SETUP_CODE` | At least 16 characters, chosen by the operator, for example `openssl rand -hex 16`. Without it, or with a shorter one, setup answers 503 and creates nothing. |

The application never makes a code up and never logs it. Hand it to the owner
yourself. Once the first account exists, setup stays closed.

## Demo staff

`scripts/demo.mjs` fills a preview with a menu, tables and sample orders. It
adds staff only when you name them; there are no default emails or passwords:

| Name | Account |
| --- | --- |
| `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` | An administrator |
| `DEMO_KITCHEN_EMAIL`, `DEMO_KITCHEN_PASSWORD` | A kitchen account |

- It only inserts a user that is missing. It never changes the password or role
  of an existing user, and never switches one on again.
- A migration disabled the demo accounts of earlier versions and ended their
  sessions. Seeding does not revive them, so use a new email.
- Those disabled accounts still count as staff accounts, so first-owner setup
  stays closed on an install that has them.

## Visits at a table

Anyone can read the menu at `/t/<table code>`. Ordering and calling a waiter
need a visit:

1. An administrator opens the table on the Tables page and gets a short code.
   It works for 10 minutes; a new code replaces the previous one.
2. The guest enters it once. That browser may then order, follow its orders and
   call a waiter at that table for 4 hours.
3. Setting the table to available, or switching it off, releases it. That ends
   its code and every guest's access at once, including reading and resending
   earlier orders.

## Develop

```sh
npm ci
npm run dev        # needs DATABASE_URL, APP_URL and APP_SECRET
npm run lint
npm run typecheck
npm test           # unit tests; the PostgreSQL suites are skipped
```

### PostgreSQL suites

They run when `TEST_DATABASE_URL` names a database whose user may create
schemas. Each suite works in a schema of its own and drops it at the end. Use a
throwaway server, never a live one:

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker run -d --rm --name vega-test-db -p 127.0.0.1:55432:5432 \
  -e POSTGRES_USER=app -e POSTGRES_DB=app -e POSTGRES_PASSWORD postgres:18-alpine

TEST_DATABASE_URL="postgres://app:$POSTGRES_PASSWORD@127.0.0.1:55432/app" npm test
```

Check that the summary reports no skipped tests.

### Browser checks

`npm run test:e2e` runs against the application at `BASE_URL`. The accessibility
checks of the public pages need nothing else. The journey through setup, tables,
ordering and the kitchen changes the install, so it is skipped unless all of
these are set:

| Name | What it is |
| --- | --- |
| `OWNER_SETUP_CODE` | The code the application was started with |
| `E2E_STAFF_EMAIL`, `E2E_STAFF_PASSWORD` | The owner account the journey creates |
| `E2E_DATABASE_URL` | The install's own database, to add more orders than the rate limits let through |

The install must have no staff account, so give every run a fresh database.
Compose does not pass the setup code, so run it outside Compose, with the
database server started above:

```sh
npm ci
npx playwright install chromium

export MIGRATION_DATABASE_URL="postgres://app:$POSTGRES_PASSWORD@127.0.0.1:55432/app"
export DATABASE_URL="postgres://app_runtime:$POSTGRES_PASSWORD@127.0.0.1:55432/app"
export APP_URL=http://127.0.0.1:3100
export APP_SECRET="$(openssl rand -hex 32)"
export OWNER_SETUP_CODE="$(openssl rand -hex 16)"
npm run build
node scripts/migrate.mjs

cp -r public .next/standalone/
cp -r .next/static .next/standalone/.next/
NODE_ENV=production HOSTNAME=127.0.0.1 PORT=3100 node .next/standalone/server.js &

export BASE_URL="$APP_URL"
export E2E_DATABASE_URL="$MIGRATION_DATABASE_URL"
export E2E_STAFF_EMAIL=owner@vega.example
export E2E_STAFF_PASSWORD="$(openssl rand -hex 16)"
npm run test:e2e

kill %1
docker stop vega-test-db    # removes the database as well
```
