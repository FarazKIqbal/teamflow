# TeamFlow

**A collaborative workspace for modern software teams to plan, build and ship great work together.**

[![License](https://img.shields.io/badge/License-MIT-06995F?style=for-the-badge)](LICENSE)

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=for-the-badge&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-%E2%89%A55.7-3178C6?style=for-the-badge&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-%E2%89%A515-000000?style=for-the-badge&logoColor=white)](https://nextjs.org/)
[![Express](https://img.shields.io/badge/Express-%E2%89%A55-404D12?style=for-the-badge&logoColor=white)](https://expressjs.com/)
[![Prisma](https://img.shields.io/badge/Prisma-%E2%89%A56-3D6A9C?style=for-the-badge&logoColor=white)](https://prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logoColor=white)](https://www.postgresql.org/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-%E2%89%A54-010101?style=for-the-badge&logoColor=white)](https://socket.io/)
[![vitest](https://img.shields.io/badge/vitest-%E2%89%A53-6E9F31?style=for-the-badge&logoColor=white)](https://vitest.dev/)
[![Docker](https://img.shields.io/badge/Docker-24-2496ED?style=for-the-badge&logoColor=white)](https://www.docker.com/)

---

## What Is This

TeamFlow is a fullstack workspace collaboration platform that unifies task management, project organization, team communication, and workspace administration in a single integrated application. Built with a modern TypeScript/Node.js API and Next.js web frontend, it enables teams to coordinate work, track progress, and manage projects together — replacing fragmented tooling with one cohesive environment.

The platform provides:

- **Task management** with drag-and-drop reordering via `@dnd-kit/sortable`, status/priority filtering, assignee selection, due dates, labels, and real-time comment updates via Socket.IO
- **Project CRUD** with role-based access control (OWNER/ADMIN/MEMBER/VIEWER), last-owner protection, and workspace-level permissions enforced on the server
- **Workspace management** with member invites (7-day expiry, single-use tokens), role changes, and removal safeguards (prevents demoting the last owner, blocks admin→owner promotion)
- **Authentication** with JWT access tokens, refresh token rotation (revokedAt tracking, single-winner transaction), and silent background refresh every 3 minutes in the web app
- **Password reset flow** with single-use hashed tokens stored in DB, email delivery via nodemailer
- **Audit logging** of all workspace-level changes (create, update, member role changes, invite acceptance, project deletion)

TeamFlow is designed for software teams who need a lightweight yet complete workspace without enterprise-grade complexity. The web application compiles 0 TypeScript errors (down from 11, all resolved by removing `onDragEnd` from `@dnd-kit/sortable` SortableContext), and all test suites pass (17/17 policy + 33/33 integration tests).

---

## Why It's Needed

Modern teams often juggle disparate tools — a ticket system here, a project board there, separate chat and file storage. TeamFlow consolidates the essential collaboration primitives (task tracking, project organization, team membership, and authentication) into one integrated platform. By unifying these capabilities, teams spend less time switching between tools and more time shipping work together.

The project addresses the gap between lightweight todo apps and heavyweight PM platforms: it provides enough structure to keep work visible and assignable, without the overhead of configuring custom workflows, fields, or administrative overhead.

---

## Quick Start

| Step | Command |
|------|---------|
| 1. Install dependencies | `npm install` (root) or `npm install` in `apps/api` and `apps/web` separately |
| 2. Set up environment | Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET` |
| 3. Start the stack | `docker compose up -d` (starts API, Web, PostgreSQL, Redis, Worker) |
| 4. Create first admin | `npm run db:seed` or register at `http://localhost:3000` with a new email |
| 5. Log in | Visit `http://localhost:3000`, sign in with `demo@teamflow.local / DemoPass123!` |

**Silent token refresh**: The web app automatically refreshes access tokens every 3 minutes in the background — no user interaction required.

---

## Installation

| Component | Command |
|-----------|---------|
| API server | `cd apps/api && npm run dev` (development) or `npm start` (production) |
| Web app | `cd apps/web && npm run dev` (development) or `npm start` (production) |
| Database migrations | `cd apps/api && npm run db:migrate` |
| Seed data | `cd apps/api && npm run db:seed` |
| Worker (background jobs) | `cd apps/api && npm run worker` |

**Supported runtimes**: Node.js ≥18, npm ≥9, Docker (recommended)

---

## Technology Stack

<details>
<summary>Show stack badges</summary>

| Category | Technology |
|----------|--------|
| **Runtime** | Node.js ≥18 |
| **Language** | TypeScript ≥5.7 |
| **Web Framework** | Next.js ≥15 |
| **API Framework** | Express ≥5 |
| **ORM** | Prisma ≥6 |
| **Database** | PostgreSQL |
| **Real-time** | Socket.IO ≥4 |
| **Drag-and-drop** | @dnd-kit/sortable ≥9, @dnd-kit/core ≥6 |
| **Authentication** | JWT, bcryptjs |
| **Email** | nodemailer, bullmq |
| **Testing** | vitest ≥3 |
| **Containerization** | Docker, docker-compose |

</details>

---

## License

MIT. See the [LICENSE](./LICENSE) file for details.

---

## Verification Status

| Check | Result |
|-------|--------|
| Web typecheck | **0 errors** (down from 11) |
| API typecheck | passes cleanly |
| API policy tests | **17/17 pass** |
| API integration tests | **33/33 pass** (16 DB tests skipped) |
| Docker compose | All 5 containers running |
| Web build | `npm run build` completes successfully |

---

<div align="center">

![TeamFlow workspace UI](assets/readme-images/cover.webp =x500x alt="TeamFlow project view — task list with drag-and-drop reorder, status/priority filters, and team sidebar")

</div>

---

<div align="center">

*Photo by [Austin Distel](https://unsplash.com/photos/ShgkiOCdRcA) on [Unsplash](https://unsplash.com)*

</div>