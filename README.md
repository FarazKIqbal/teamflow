# TeamFlow

**[Try the live demo](https://teamflow-faraz.vercel.app/)** · [Run it yourself](#quickstart)

Choose **Try demo** to open an isolated sample workspace. No signup is required. Use sample data only. Guest access expires after 24 hours.

Plan your day across software projects and keep personal reminders private. **Today** collects overdue work, deadlines and tasks you choose to work on. Move a reminder into a project when you want everyone in its workspace to see it.

![TeamFlow Daily list in a temporary workspace](docs/today.png)

## Quickstart

Install Git and Docker Desktop or Docker Engine with Compose v2.24.4 or newer. Start Docker and open a terminal.

```sh
git clone https://github.com/FarazKIqbal/teamflow.git
cd teamflow
```

Run **one** setup command in that folder.

| Platform | Command |
| --- | --- |
| Windows PowerShell | `.\scripts\setup.ps1` |
| Linux or macOS | `sh scripts/setup.sh` |

Setup creates local secrets on the first run and leaves an existing `.env` untouched. Keep this file private. Then run

```sh
docker compose up --build -d --wait
```

Open [localhost:3000](http://localhost:3000). Create an account, name a workspace and give your first project a short key such as UI. Assign yourself a task due today. Capture a private reminder in **Personal inbox**. In **Today**, plan it, complete it or move it to a project. Planning a shared task never changes its deadline.

No cloud account, seed data or mail service is needed. Use a unique password and keep it safe. Invitations and password resets require SMTP in production. Set the SMTP fields in `.env` and recreate the API and worker to enable delivery. Never expose this local configuration to the internet.

## Try the temporary demo locally

From a fresh installation with setup complete, run `docker compose -f compose.demo.yaml up --build -d --wait`. Open [localhost:53001](http://localhost:53001) and click **Try demo**. The independent demo database holds sample projects and guest edits for up to 24 hours of access. Physical cleanup can occur later while services are asleep. Use sample data only. Run `docker compose -f compose.demo.yaml down` to stop the demo.

## Operate a personal installation

- Use `docker compose ps` and `docker compose logs --tail 60 api web` to diagnose startup. Check ports 3000 and 4000 are free and Docker has enough disk space. Keep the original project directory name and database password when reusing a volume.
- Stop with `docker compose down`. Start with `docker compose up -d --wait`. Never add `-v` unless you intend to erase the volumes.
- Before an upgrade, save a backup outside the repository. Keep the old revision and settings for recovery. Fetch the new release and run `docker compose up --build -d --wait`. Migrations run on API startup.
- To back up PostgreSQL, run the following from the project root. Protect the dump like a password.

```sh
docker compose exec -T postgres pg_dump -U teamflow -Fc -f /tmp/teamflow.dump teamflow
docker compose cp postgres:/tmp/teamflow.dump ../teamflow.dump
```

Restore into a separate, empty installation with the same application revision. Run these commands before starting its API. Stop any existing services using the same ports first.

```sh
docker compose up -d --wait postgres
docker compose cp ../teamflow.dump postgres:/tmp/teamflow.dump
docker compose exec -T postgres pg_restore --exit-on-error -U teamflow -d teamflow /tmp/teamflow.dump
docker compose up --build -d --wait
```

Confirm you can sign in and that your tasks, plans and boards are intact before retiring the previous installation.

## Development

See [architecture and deployment](docs/architecture.md), [API reference](docs/openapi.yaml) and [verification workflow](.github/workflows/verify.yml). Use Node.js 22 for local commands. Run `npm ci` in each app. The browser tests use two isolated Compose projects. Never point integration tests at real data.

## Installation

| Component | Command |
|-----------|---------|
| API server | `cd apps/api && npm run dev` (development) or `npm start` (production) |
| Web app | `cd apps/web && npm run dev` (development) or `npm start` (production) |
| Database migrations | `cd apps/api && npm run db:migrate` |
| Seed data | `cd apps/api && npm run db:seed` |
| Worker (background jobs) | `cd apps/api && npm run worker` |

**Supported runtimes**: Node.js 22, npm ≥9, Docker (recommended)

---

## Technology Stack

<details>
<summary>Show stack badges</summary>

| Category | Technology |
|----------|--------|
| **Runtime** | Node.js 22 |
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

## Account and task behavior

New users can create their first workspace after registration. Owners and admins can edit the name and slug under Team. My tasks shows assignments across the selected workspace. Today uses the local calendar day. Analytics defaults to UTC unless a time zone is supplied.

The email migration stops if existing accounts share a lowercase email. Resolve those records before retrying the migration. The app never merges accounts automatically.

## Verification

Install dependencies with `npm ci` in each app directory. The browser suite uses local Chrome and Docker Compose 2.24.4 or newer. Run the following from the repository root in PowerShell. The separate verification stack binds to localhost, uses its own volumes and captures mail in worker logs. Only use synthetic accounts here.

```powershell
docker compose --env-file .env.example -p teamflowverify -f docker-compose.yml -f compose.verify.yaml up -d --build --wait
# Run createdb once on a new verification volume.
docker compose --env-file .env.example -p teamflowverify -f docker-compose.yml -f compose.verify.yaml exec -T postgres createdb -U teamflow teamflow_test
docker compose -f compose.demo.yaml up -d --build --wait
$env:DEMO_URL = 'http://localhost:53001'
Set-Location apps/api
$env:TEST_DATABASE_URL = 'postgresql://teamflow:teamflow_dev@127.0.0.1:55432/teamflow_test'
$env:JWT_ACCESS_SECRET = 'verification-only-access-key'
npm run prisma:generate
npm run typecheck
npm test
Set-Location ../web
npm run lint
npm run test:e2e
Set-Location ../..
docker compose --env-file .env.example -p teamflowverify -f docker-compose.yml -f compose.verify.yaml down
```

The API tests migrate and clear the database named by `TEST_DATABASE_URL`. Its name must end in `_test` and differ from the application database. Without it, the database suite is skipped.

---
