# Architecture notes

## Trust boundaries
- Browser requests use short-lived bearer tokens and rotating HttpOnly, SameSite=Strict refresh cookies. The API checks browser origins. Local accounts store access tokens in local storage. Demo tabs keep access tokens in memory and use separate refresh cookies via the Next.js auth rewrite.
- Express authenticates requests before protected `/api` routes.
- Workspace membership is checked server-side before exposing workspace resources.
- Role checks are applied to member management, audit access, task creation/update and deletion.
- Socket.IO clients authenticate during handshake and can join only rooms for workspaces where they have a membership.

## Data model
`User -> Membership <- Workspace -> Project -> Task -> Comment` is the core collaboration graph. Notifications, Activity and AuditLog are separate records to keep user-facing feed events distinct from security-relevant audit events.

## Caching and asynchronous work
Redis is used as the BullMQ transport. The worker sends email when SMTP is configured; otherwise it records a development log. Redis can also be used for response caching and distributed rate limiting as the system grows. The current API intentionally avoids caching authorization-sensitive workspace responses until cache invalidation rules are implemented.

## Scaling path
- Add cursor pagination for tasks, comments, activities and audit logs.
- Add composite indexes based on observed query plans.
- Move Socket.IO to a Redis adapter when running multiple API replicas.
- Add an outbox pattern so database writes and queued notification events cannot diverge.
- Add idempotency keys to mutation endpoints and optimistic concurrency/version fields to tasks.
- Use Prisma migrations in deployment pipelines.

## Daily planning

A private PersonalTask has one owner. A Task always has a project. DailyPlan references exactly one of those two through database constraints, with uniqueness per planner and task. GET /api/today reads both lists under one snapshot. Only current assignments and memberships qualify. Dates on deadlines are calendar values. Completions are instants grouped in the browser's IANA time zone. Reassignment or loss of membership clears the old private plan.

Moving a private task is a single transaction. It locks the source, compares its updatedAt with the version previewed by the user and checks project write access. The transaction assigns the new shared task to the owner, moves their private plan and removes the personal row. Only the resulting shared task is broadcast. A conflict requires a fresh preview.

## Public demo deployment

Use a separate database and secrets. Never point demo mode at a personal installation. Check provider terms, billing limits and free capacity first. The [live demo](https://teamflow-faraz.vercel.app/) uses two Vercel Hobby projects and a dedicated Neon Free PostgreSQL database. No hosted deployment is required for local use.

1. Use a separate PostgreSQL database and an Express project on Vercel with Fluid compute. Set TEAMFLOW_MODE=demo, WEB_ORIGIN (exact HTTPS frontend origin) and TRUST_PROXY for the verified proxy chain. Store DATABASE_URL and JWT_ACCESS_SECRET as sensitive production variables on the API project only. Build with Node 22 using `npm ci` and `npm run build` in apps/api. Stage the compiled dist/src JavaScript files under src alongside package.json, package-lock.json and prisma/schema.prisma and prisma/migrations. Exclude tests, local secrets and TypeScript sources from that staging directory. Use `npm run db:migrate && npm run prisma:generate` as the Vercel build command. Check /health/ready and /api/config before starting a guest.
2. Build apps/web with NEXT_PUBLIC_TEAMFLOW_MODE=demo and NEXT_PUBLIC_API_URL set to the HTTPS API origin. Leave TEAMFLOW_INTERNAL_API_URL unset outside Docker. The landing page works without API data. On Try demo the browser requests config directly before calling the same-origin session endpoint. WebSockets connect directly to the backend.
3. Confirm two browsers can edit independently, refresh, expire and recover from an outage. Check that private edits never reach workspace events. Inspect network requests for origin errors. Measure startup after an idle interval. Keep the setup link available if the backend sleeps.
4. Default demo limits are 20 active guests, 50 tasks and 100 comments per guest. Guest access ends after 24 hours, including connected sockets. Cleanup removes up to 20 expired guests on each guest start. Docker also runs cleanup at startup and hourly. Vercel functions can scale to separate processes. Rate counters and socket broadcasts are local to each process. The database enforces the global guest cap. The demo has no email worker. Monitor provider usage and API failures without logging credentials or task bodies. Set DEMO_MAX_GUESTS=0 to suspend new guest creation. Revert to the prior compatible deployment if needed. Test migrations against a backup before changing the schema.

The initial release used manual deployments of the committed application files. Pushing to GitHub alone does not update these deployments. Run the public demo checks from apps/web with DEMO_URL set to the site origin and `npm run test:e2e -- --grep "public demo|guest moves|guest can"`.

## Release checklist

Confirm the license with the owner, check the published revision for credentials, try the quickstart from an anonymous clone, and verify the live demo on desktop and mobile. Never advertise an unverified hosted URL. SMTP delivery requires separate testing with an actual mailbox.
