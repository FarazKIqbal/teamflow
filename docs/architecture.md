# Architecture notes

## Trust boundaries
- Browser access tokens are short-lived JWT bearer tokens in this starter. For a public production service, prefer secure, HttpOnly refresh-token cookies and add CSRF protection.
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
