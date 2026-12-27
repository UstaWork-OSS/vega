# Product name

A Next.js application on PostgreSQL. STARTER.md says how it is laid out and
how UstaWork runs it.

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

## Develop

```sh
npm ci
npm run dev        # needs DATABASE_URL and APP_URL in the environment
npm run lint
npm run typecheck
npm test           # unit tests
BASE_URL=http://localhost:3000 npm run test:e2e   # against a running app
```
