# TeamFlow — Mini Project Management Platform

A Jira/Trello-inspired collaboration platform built with **Next.js App Router + TypeScript**, **Node.js/Express**, **PostgreSQL/Prisma**, **Redis**, **Socket.IO**, and **BullMQ**.

## Included capabilities

- Workspaces, projects, members, invitations and role-based permissions (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`)
- Tasks with status, priority, assignee, due date, labels and ordering
- Kanban board with drag-and-drop status changes
- Task comments, notifications and activity timeline
- Search and filters
- Workspace audit log
- Analytics endpoint and dashboard cards
- Socket.IO task events for real-time board refresh
- BullMQ email notification worker (SMTP is optional)
- OpenAPI 3.1 API documentation
- Docker Compose for PostgreSQL, Redis, API, worker and Next.js web app
- API unit tests and typed frontend API client

## Architecture

```text
Browser
  └── Next.js 15 / React 19 / TypeScript :3000
        └── REST + Socket.IO
              └── Express API :4000
                    ├── Prisma ── PostgreSQL
                    ├── Redis ── cache + BullMQ queue
                    ├── Socket.IO ── live task events
                    └── Worker ── email notifications
```

## Quick start with Docker

1. Copy environment settings:

   ```bash
   cp .env.example .env
   ```

2. Change `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and database credentials in `.env`.

3. Start the stack:

   ```bash
   docker compose up --build
   ```

4. Apply the Prisma schema and seed demo data:

   ```bash
   docker compose exec api npx prisma db push
   docker compose exec api npm run db:seed
   ```

5. Open:
   - Web app: http://localhost:3000
   - API health: http://localhost:4000/health
   - OpenAPI document: `docs/openapi.yaml`

Demo user after seeding: `demo@teamflow.local` / `DemoPass123!`

> The demo seed is for local development only. Do not expose the seeded account on a public deployment.

## Local development without Docker

Requirements: Node.js 20+, PostgreSQL 16+, Redis 7+.

```bash
# API
cd apps/api
cp ../../.env.example .env
npm install
npx prisma generate
npx prisma db push
npm run db:seed
npm run dev

# In another terminal, run the worker
cd apps/api
npm run worker

# In another terminal, run the web app
cd apps/web
npm install
npm run dev
```

Set `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `NEXT_PUBLIC_API_URL` in the relevant environment files.

## Main API routes

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create account |
| POST | `/api/auth/login` | Authenticate |
| GET | `/api/me` | Current user |
| POST | `/api/workspaces` | Create workspace |
| GET | `/api/workspaces` | List memberships |
| POST | `/api/workspaces/:workspaceId/members` | Add existing user |
| GET | `/api/workspaces/:workspaceId/projects` | List projects |
| POST | `/api/workspaces/:workspaceId/projects` | Create project |
| GET | `/api/projects/:projectId/tasks` | List/search/filter tasks |
| POST | `/api/projects/:projectId/tasks` | Create task |
| PATCH | `/api/tasks/:taskId` | Update task |
| GET | `/api/tasks/:taskId/comments` | List comments |
| POST | `/api/tasks/:taskId/comments` | Add comment |
| GET | `/api/workspaces/:workspaceId/notifications` | Notifications |
| GET | `/api/workspaces/:workspaceId/activity` | Activity history |
| GET | `/api/workspaces/:workspaceId/audit-logs` | Audit events |
| GET | `/api/workspaces/:workspaceId/analytics` | Project analytics |

See `docs/openapi.yaml` for request/response definitions.

## Roles and authorization

- **OWNER**: full workspace control, including workspace deletion and role changes.
- **ADMIN**: manage members and projects; manage all workspace tasks.
- **MEMBER**: create and update tasks, comment, and collaborate.
- **VIEWER**: read-only access.

Every workspace-scoped route checks membership on the server. Frontend visibility is not used as an authorization boundary.

## Real-time events

The API emits `task:created`, `task:updated`, and `task:deleted` to the `workspace:<id>` Socket.IO room. Clients join a room only after the server verifies workspace membership. The starter client refreshes task data after a task event.

## Email notifications

BullMQ queues notification email jobs. Configure SMTP variables in `.env` to send mail. Without SMTP configuration, jobs are logged by the worker and no email is sent.

## Testing

```bash
cd apps/api
npm test
```

The API tests cover health and core authorization helpers. Extend with integration tests against a disposable PostgreSQL/Redis environment before production deployment.

## Production hardening checklist

- Use a managed PostgreSQL and Redis service with TLS and backups.
- Use HTTPS, secure cookie-based refresh tokens, CSRF protections, and a managed secret store.
- Replace demo CORS origins and disable seed routes/accounts.
- Add rate limiting, password reset, email verification, MFA, and session revocation.
- Add database migrations (`prisma migrate deploy`) to CI/CD; `db push` is used only for the quick-start scaffold.
- Add structured logs, tracing, metrics, error reporting, retention policies and backup restore drills.
- Review workspace invitation flows, data export/deletion, privacy obligations, and audit retention.
- Run dependency, container, SAST and DAST scans.
- Add pagination and query indexes appropriate to production data volume.

This is a runnable-oriented starter scaffold, not a claim of independently load-tested or security-certified production software.
