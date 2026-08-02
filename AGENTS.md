# AGENTS.md

Guidance for AI coding agents working in this repository. Read
[docs/architecture.md](docs/architecture.md) for the full system overview and
[docs/code-map.md](docs/code-map.md) for the generated symbol/route index.

## What this is

`tidyitup-backend` — the Express + Prisma (SQLite) REST API for the Tidy It Up
household task-management PWA. The Next.js frontend lives in a separate repo
(`tidyitup-frontend`, runs on :3000).

## Commands

```bash
npm run dev              # tsx watch on port 4000
npm run build            # tsc -p tsconfig.json -> dist/
npm run seed             # load demo data
npm run prisma:migrate   # new migration (Prisma dev)
npm run test             # vitest run (tests/**/*.test.ts)
npm run test:watch       # vitest watch
npm run test:coverage    # vitest run --coverage (v8, thresholds in vitest.config.mts)
npm run code-map         # regenerate docs/code-map.md after export/route changes
```

- **Typecheck/build:** `npm run build` (there is no separate lint script).
- **Tests:** `npm run test` (route/service/middleware unit tests). Coverage
  thresholds: lines 80 / functions 70 / branches 60 / statements 80.
- **Test setup:** `tests/setup.ts` pins `JWT_SECRET=test-secret` before modules
  load; route tests sign tokens with the same secret. `src/lib/env.ts` and
  `src/lib/prisma.ts` are excluded from coverage and mocked per test.
- **Path convention:** Node requires the runtime; `npm`/`node`/`tsx` may need
  the nvm-managed Node 22 bin dir on PATH depending on the shell.

## Key facts (before you edit)

- Multi-tenant: every request is scoped to `req.member.houseId` (JWT payload).
  Never trust client-supplied ids for tenant checks.
- All routes parse `req.body` with zod first; return `400 { error }` on invalid
  input, wrap success data like `{ task }` / `{ tasks }`.
- Auth: `authRequired` / `adminRequired` in `src/middleware/auth.ts`.
- SQLite has no enums: `day`, `priority`, `status`, `role` are strings validated
  by zod.
- Env vars live in `src/lib/env.ts`; see `.env.example`. `.env` is git-ignored —
  never commit secrets.
- Push notifications: digest cron is **off** unless `ENABLE_DAILY_DIGEST=true`;
  VAPID keys must be present or senders no-op.

## Where things live

- `src/index.ts` — server bootstrap + route mounts + digest cron
- `src/routes/*.ts` — Express routers (one per resource)
- `src/services/notifications.ts` — web-push senders + digest builder
- `src/lib/` — `env.ts`, `prisma.ts` (client singleton)
- `tests/` — vitest unit tests: routes (supertest + mocked prisma), middleware, notifications
- `prisma/schema.prisma` + `prisma/migrations/` — data model

## When you change code

- Regenerate the map if you add/rename exports or routes: `npm run code-map`.
- Run `npm run build` to confirm it compiles, and `npm run test` (route/service
  changes should come with a matching test).
