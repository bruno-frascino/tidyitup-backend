# Architecture — tidyitup-backend

REST API for **Tidy It Up**, a household task-management PWA. Multi-tenant by
"house": every member belongs to exactly one house and only ever reads/writes
that house's data.

- Companion repo: `tidyitup-frontend` (Next.js PWA, runs on :3000).
- Interactive symbol index: see [code-map.md](./code-map.md) (regenerate with `npm run code-map`).

## Stack

| Layer      | Choice                                        |
| ---------- | --------------------------------------------- |
| Runtime    | Node.js 22                                    |
| Framework  | Express 4                                     |
| Language   | TypeScript (strict), CommonJS output          |
| ORM        | Prisma 5 with SQLite (`prisma/dev.db`)        |
| Validation | zod (schemas per route)                       |
| Auth       | JWT (Bearer) + bcryptjs password hashing      |
| Push       | `web-push` (VAPID)                            |
| Scheduling | `node-cron` (daily digest reminder)           |

## Commands

```bash
npm run dev                 # tsx watch src/index.ts (port 4000)
npm run build               # tsc -p tsconfig.json -> dist/
npm start                   # node dist/index.js
npm run seed                # tsx prisma/seed.ts (demo data)
npm run prisma:studio       # inspect DB
npm run prisma:migrate      # create + apply a migration
npm run prisma:generate     # regen Prisma client
npm run vapid:generate      # (re)generate VAPID keypair into .env
npm run code-map            # regenerate docs/code-map.md
```

No linter is configured for this repo, but there **is** a vitest unit-test suite
(`tests/`): `npm run test` (run) / `npm run test:watch` (watch) /
`npm run test:coverage` (v8 report; thresholds lines 80 / functions 70 /
branches 60 / statements 80, configured in `vitest.config.mts`). Route tests use
supertest against each router with the prisma client and `web-push` mocked;
`tests/setup.ts` pins `JWT_SECRET=test-secret` before modules load.

## Environment variables

Defined in `src/lib/env.ts`; template in `.env.example`. Copy `.env.example` to
`.env` and fill in secrets (`.env` is git-ignored).

| Variable             | Default                      | Purpose                                   |
| -------------------- | ---------------------------- | ----------------------------------------- |
| `PORT`               | `4000`                       | HTTP port                                 |
| `NODE_ENV`           | `development`                | Node environment                          |
| `JWT_SECRET`         | `dev-secret-change-me`       | JWT signing secret (must change in prod)  |
| `JWT_EXPIRES_IN`     | `7d`                         | Token lifetime                            |
| `DATABASE_URL`       | (required) `file:./dev.db`   | SQLite connection string                  |
| `CLIENT_ORIGIN`      | `http://localhost:3000`      | CORS origin for the frontend              |
| `VAPID_PUBLIC_KEY`   | —                            | Web Push public key                       |
| `VAPID_PRIVATE_KEY`  | —                            | Web Push private key                      |
| `VAPID_SUBJECT`      | `mailto:admin@tidyitup.app`  | Web Push contact                          |
| `DAILY_DIGEST_TIME`  | `07:30`                      | 24h local time for the digest cron        |
| `ENABLE_DAILY_DIGEST`| `false`                      | `true` turns on the scheduled digest cron |

## Data model (Prisma / SQLite)

See `prisma/schema.prisma` for the source of truth. Migrations in
`prisma/migrations/` (applied with `prisma migrate deploy` in prod).

- **House** — the tenant. Has members, tasks, templates, push subscriptions.
- **Member** — a user. `role: MEMBER | ADMIN`, avatar `color`, unique `email`.
  Relations: assigned tasks, created tasks, push subscriptions.
- **Task** — `title`, `description`, `duration` (min), `day` (`MONDAY..SUNDAY`),
  `priority` (`LOW|MEDIUM|HIGH`), `status` (`PENDING|DONE`), `sortOrder` (drag
  & drop ordering within a day), `completedAt` (set when marked DONE, used for
  stats), optional `dueDate`, `assigneeId`, `createdById`.
- **ChoreTemplate** — reusable task template (no day/assignee; instantiated
  into a Task).
- **PushSubscription** — one per device (`endpoint` unique); VAPID keys for
  sending notifications.

> SQLite has no enums, so `day`/`priority`/`status`/`role` are stored as strings
> and validated with zod at the API boundary. `createdAt`/`updatedAt` are managed
> by Prisma.

## Request lifecycle & auth

1. Express JSON body + CORS (origin from `CLIENT_ORIGIN`).
2. `authRequired` middleware (`src/middleware/auth.ts`) verifies the
   `Authorization: Bearer <jwt>` header and attaches `req.member`
   (`{ id, houseId, role, name, email }`) — the JWT payload **is** the member.
3. All `/api/*` routes except `auth` + `/api/push/public-key` require a token.
4. Every query is scoped to `req.member.houseId`; direct-id lookups also verify
   `houseId` before returning.
5. `adminRequired` middleware gates member-create/delete.

## API surface (mounts in `src/index.ts`)

| Mount                  | File                       | Notes                                  |
| ---------------------- | -------------------------- | -------------------------------------- |
| `GET /health`          | `src/index.ts`             | liveness probe                         |
| `/api/auth`            | `src/routes/auth.ts`       | `POST /register`, `POST /login`, `GET /me` |
| `/api/tasks`           | `src/routes/tasks.ts`      | CRUD + `GET /summary`, `GET /stats`, `POST /reorder` |
| `/api/members`         | `src/routes/members.ts`    | list/create (admin), patch, delete (admin) |
| `/api/chore-templates` | `src/routes/choreTemplates.ts` | CRUD + `POST /:id/instantiate` |
| `/api/push`            | `src/routes/push.ts`       | `GET /public-key`, `POST|DELETE /subscribe`, `POST /send-digest` |

The authoritative per-route list (with line numbers) is generated in
`docs/code-map.md`.

## Notable flows

### Task ordering (`sortOrder`)
- New tasks are appended with `sortOrder = count of existing tasks that day`.
- `POST /api/tasks/reorder` bulk-updates `{ id, day, sortOrder }` in a
  transaction; the frontend sends this after every drag & drop (including
  cross-day moves).
- Reads order by `day asc, sortOrder asc, priority desc, createdAt asc`.

### Completion tracking (`completedAt`)
- `PATCH /api/tasks/:id` sets `completedAt = now()` when transitioning to
  `DONE`, clears it when reverting to `PENDING`. Powers the `/stats` endpoint.

### Stats (`GET /api/tasks/stats`)
Aggregates the house's tasks in memory: counts, pending minutes per day, per
member breakdown, completions per weekday, and completed-per-week for the last
8 Monday-based weeks.

### Push notifications
- Frontend fetches `GET /api/push/public-key`, requests permission, subscribes
  via the browser `PushManager`, and stores the subscription with
  `POST /api/push/subscribe` (upsert on `endpoint`).
- Two senders in `src/services/notifications.ts`:
  - `sendTaskAssignedNotification` — fired from task create/update when the
    assignee changes (fire-and-forget).
  - `sendDailyDigestToHouse` — builds a "today's chores" digest and pushes to
    every subscribed device in the house. **Only triggered by the node-cron job
    in `src/index.ts`, which is OFF unless `ENABLE_DAILY_DIGEST=true`**, or
    manually via `POST /api/push/send-digest`.
- `webpush.sendNotification` failures with 404/410 prune dead subscriptions.
- `configureWebPush()` returns false (and senders no-op) if VAPID keys are
  missing.

## Conventions & gotchas

- **zod first**: parse `req.body` with a schema before touching the DB; return
  `400 { error: flatten() }` on failure. Success bodies wrap data in an object
  key (e.g. `{ task }`, `{ tasks }`).
- **Never trust the client** for tenant identity — always use `req.member.houseId`.
- Timestamps: store UTC in SQLite; the digest uses `getUTCDay()` to compute the
  weekday.
- Prisma client is instantiated once in `src/lib/prisma.ts` and imported
  everywhere (no `new PrismaClient()` per request).
- `tsx` (not ts-node) is the dev runner; build uses plain `tsc`.
- If you add a new route module, register its mount in `src/index.ts`.
