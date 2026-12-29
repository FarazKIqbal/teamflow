import { execSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Only a dedicated test database may be migrated or truncated.
const databaseUrl = vi.hoisted(() => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.warn("TEST_DATABASE_URL is not set, skipping database tests");
    return;
  }
  const target = new URL(url);
  if (!/^postgres(ql)?:$/.test(target.protocol) || !/^\/[a-z0-9_]+_test$/.test(target.pathname)
      || (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === target.pathname)) {
    throw new Error("Use a separate PostgreSQL database ending in _test");
  }
  process.env.DATABASE_URL = url;
  return url;
});
// Mail jobs are captured instead of queued, and Redis is replaced, so only PostgreSQL has to be running
vi.mock("./queue.js", () => ({ mailQueue: { add: vi.fn(async () => undefined) } }));
vi.mock("./redis.js", () => ({ redis: { ping: async () => "PONG" } }));

import { httpServer, io } from "./server.js";
import { prisma } from "./db.js";
import { mailQueue } from "./queue.js";

let base = "";
async function call(method: string, path: string, body?: Record<string, unknown>, token?: string) {
  const response = await fetch(base + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : undefined) as any };
}
const PASSWORD = "correct horse battery";
type Account = { user: { id: string; name: string; email: string }; accessToken: string; refreshToken: string };
async function register(name: string, email: string, password = PASSWORD): Promise<Account> {
  const res = await call("POST", "/api/auth/register", { name, email, password });
  expect(res.status).toBe(201);
  return res.body;
}
const login = (email: string, password = PASSWORD) => call("POST", "/api/auth/login", { email, password });
const lastMail = () => vi.mocked(mailQueue.add).mock.calls.at(-1)![1] as { to: string; subject: string; text: string };
const linkToken = (text: string) => text.match(/token=([0-9a-f]{64})/)![1];

// An owner with an admin, a member, a viewer and an outsider who belongs to nothing
async function team() {
  const [owner, admin, member, viewer, outsider] = await Promise.all([
    register("Owner", "owner@example.com"), register("Admin", "admin@example.com"), register("Member", "member@example.com"),
    register("Viewer", "viewer@example.com"), register("Outsider", "outsider@example.com")
  ]);
  const workspaceId: string = (await call("POST", "/api/workspaces", { name: "Product", slug: "product" }, owner.accessToken)).body.id;
  for (const [account, role] of [[admin, "ADMIN"], [member, "MEMBER"], [viewer, "VIEWER"]] as const) {
    expect((await call("POST", `/api/workspaces/${workspaceId}/members`, { email: account.user.email, role }, owner.accessToken)).status).toBe(201);
  }
  return { workspaceId, owner, admin, member, viewer, outsider };
}
async function membersOf(workspaceId: string, token: string) {
  return (await call("GET", `/api/workspaces/${workspaceId}/members`, undefined, token)).body as { id: string; userId: string; role: string }[];
}

beforeAll(async () => {
  if (!databaseUrl) return;
  // The suite owns a database of its own, so it never touches development data
  const assertTarget = async () => {
    const [row] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (row?.name !== new URL(databaseUrl).pathname.slice(1)) throw new Error("Unexpected database");
  };
  const admin = new PrismaClient({ datasourceUrl: databaseUrl.replace(/\/[^/?]+(\?.*)?$/, "/postgres") });
  await admin.$executeRawUnsafe(`CREATE DATABASE "${new URL(databaseUrl).pathname.slice(1)}"`).catch(() => undefined);
  await admin.$disconnect();
  await assertTarget();
  execSync("npx prisma migrate deploy", { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, DATABASE_URL: databaseUrl } });
  await new Promise<void>(resolve => httpServer.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  if (!databaseUrl) return;
  vi.mocked(mailQueue.add).mockClear();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "User", "Workspace" CASCADE');
});
afterAll(async () => {
  if (!databaseUrl) return;
  await prisma.$disconnect();
  await new Promise<void>(resolve => io.close(() => resolve()));
});

describe.skipIf(!databaseUrl)("API", () => {
  describe("accounts", () => {
    it("normalizes registration and rejects a differently cased duplicate", async () => {
      const account = await register("Alex","Alex@Example.COM");
      expect(account.user.email).toBe("alex@example.com");
      expect((await login("ALEx@example.com")).status).toBe(200);
      expect((await call("POST","/api/auth/register",{name:"Alex",email:"alex@example.com",password:PASSWORD})).status).toBe(409);
    });
    it("registers, signs in and rotates refresh tokens", async () => {
      const ada = await register("Ada Lovelace", "ada@example.com");
      expect(ada.user).toMatchObject({ name: "Ada Lovelace", email: "ada@example.com" });
      expect((await call("GET", "/api/me", undefined, ada.accessToken)).body.email).toBe("ada@example.com");
      expect((await login("  ADA@example.com")).status).toBe(200);
      expect((await login("ada@example.com", "wrong password")).status).toBe(401);

      const second = await call("POST", "/api/auth/refresh", { refreshToken: ada.refreshToken });
      expect(second.status).toBe(200);
      const third = await call("POST", "/api/auth/refresh", { refreshToken: second.body.refreshToken });
      expect(third.status).toBe(200);
      // Replaying a token straight after it rotated is a concurrent request, not theft: its successor keeps working
      expect((await call("POST", "/api/auth/refresh", { refreshToken: ada.refreshToken })).status).toBe(401);
      expect((await call("POST", "/api/auth/refresh", { refreshToken: third.body.refreshToken })).status).toBe(200);

      // The same replay well after rotation is treated as a leak: every session of the account ends
      await prisma.refreshToken.updateMany({ where: { revokedAt: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
      expect((await call("POST", "/api/auth/refresh", { refreshToken: ada.refreshToken })).status).toBe(401);
      const latest = (await login("ada@example.com")).body.refreshToken;
      await prisma.refreshToken.updateMany({ where: { revokedAt: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
      await call("POST", "/api/auth/refresh", { refreshToken: ada.refreshToken });
      expect((await call("POST", "/api/auth/refresh", { refreshToken: latest })).status).toBe(401);

      const session = await login("ada@example.com");
      expect((await call("POST", "/api/auth/logout", { refreshToken: session.body.refreshToken })).status).toBe(204);
      expect((await call("POST", "/api/auth/refresh", { refreshToken: session.body.refreshToken })).status).toBe(401);
    });
    it("rejects bad credentials, bad tokens and duplicate accounts", async () => {
      expect((await call("GET", "/api/me")).status).toBe(401);
      expect((await call("GET", "/api/me", undefined, "not-a-token")).status).toBe(401);
      expect((await call("POST", "/api/auth/refresh", { refreshToken: "00" })).status).toBe(401);
      expect((await call("POST", "/api/auth/refresh", {})).status).toBe(400);
      expect((await call("POST", "/api/auth/register", { name: "x", email: "nope", password: "short" })).status).toBe(400);
      await register("Ada Lovelace", "ada@example.com");
      expect((await call("POST", "/api/auth/register", { name: "Ada Again", email: "ada@example.com", password: PASSWORD })).status).toBe(409);
      expect((await call("GET", "/api/nothing", undefined, (await login("ada@example.com")).body.accessToken)).status).toBe(404);
    });
    it("answers malformed JSON with a 400", async () => {
      const response = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Request body must be valid JSON" });
    });
    it("resets a password with a single-use token and no account probing", async () => {
      await register("Ada Lovelace", "ada@example.com");
      const unknown = await call("POST", "/api/auth/reset-password", { email: "nobody@example.com" });
      await call("POST", "/api/auth/reset-password", { email:"ada@example.com" });
      const older = linkToken(lastMail().text);
      const known = await call("POST", "/api/auth/reset-password", { email: "ada@example.com" });
      expect(known.body.message).toBe(unknown.body.message);
      expect(lastMail().to).toBe("ada@example.com");
      const token = linkToken(lastMail().text);
      expect((await call("POST", "/api/auth/reset-password-confirm", { token: "00", password: "a brand new secret" })).status).toBe(400);
      expect((await call("POST", "/api/auth/reset-password-confirm", { token, password: "a brand new secret" })).status).toBe(200);
      expect((await call("POST","/api/auth/reset-password-confirm",{token:older,password:PASSWORD})).status).toBe(400);
      expect((await login("ada@example.com")).status).toBe(401);
      expect((await login("ada@example.com", "a brand new secret")).status).toBe(200);
      expect((await call("POST", "/api/auth/reset-password-confirm", { token, password: "yet another secret" })).status).toBe(400);
    });
  });

  describe("workspaces", () => {
    it("hides a workspace from non-members and keeps viewers read-only", async () => {
      const { workspaceId, owner, viewer, outsider } = await team();
      expect((await call("GET", `/api/workspaces/${workspaceId}`, undefined, outsider.accessToken)).status).toBe(403);
      expect((await call("GET", `/api/workspaces/${workspaceId}/members`, undefined, outsider.accessToken)).status).toBe(403);
      expect((await call("POST", `/api/workspaces/${workspaceId}/projects`, { name: "Site", key: "WEB" }, viewer.accessToken)).status).toBe(403);
      expect((await call("GET", `/api/workspaces/${workspaceId}/audit-logs`, undefined, viewer.accessToken)).status).toBe(403);
      expect((await call("GET", `/api/workspaces/${workspaceId}`, undefined, viewer.accessToken)).body.name).toBe("Product");
      expect((await call("GET", `/api/workspaces/${workspaceId}/audit-logs`, undefined, owner.accessToken)).status).toBe(200);
    });
    it("lets admins manage members but never admins or owners", async () => {
      const { workspaceId, owner, admin, member, viewer } = await team();
      const row = async (account: Account) => (await membersOf(workspaceId, owner.accessToken)).find(m => m.userId === account.user.id)!.id;
      const [ownerRow, adminRow, memberRow, viewerRow] = await Promise.all([row(owner), row(admin), row(member), row(viewer)]);
      const setRole = (actor: Account, target: string, role: string) =>
        call("PATCH", `/api/workspaces/${workspaceId}/members/${target}`, { role }, actor.accessToken).then(r => r.status);
      const remove = (actor: Account, target: string) =>
        call("DELETE", `/api/workspaces/${workspaceId}/members/${target}`, undefined, actor.accessToken).then(r => r.status);
      expect(await setRole(admin, viewerRow, "MEMBER")).toBe(200);
      expect(await setRole(admin, memberRow, "ADMIN")).toBe(403);
      expect(await setRole(admin, memberRow, "OWNER")).toBe(403);
      expect(await setRole(admin, ownerRow, "MEMBER")).toBe(403);
      expect(await setRole(admin, adminRow, "MEMBER")).toBe(403);
      expect(await remove(admin, ownerRow)).toBe(403);
      expect(await setRole(owner, memberRow, "ADMIN")).toBe(200);
      expect(await remove(owner, adminRow)).toBe(204);
      expect((await membersOf(workspaceId, owner.accessToken)).map(m => m.role).sort()).toEqual(["ADMIN", "MEMBER", "OWNER"]);
    });
    it("never leaves a workspace without an owner", async () => {
      const { workspaceId, owner } = await team();
      const ownerRow = (await membersOf(workspaceId, owner.accessToken)).find(m => m.role === "OWNER")!;
      const adminRow = (await membersOf(workspaceId, owner.accessToken)).find(m => m.role === "ADMIN")!;
      expect((await call("PATCH", `/api/workspaces/${workspaceId}/members/${ownerRow.id}`, { role: "ADMIN" }, owner.accessToken)).body.error).toBe("Cannot demote the last owner");
      expect((await call("DELETE", `/api/workspaces/${workspaceId}/members/${ownerRow.id}`, undefined, owner.accessToken)).body.error).toBe("Cannot remove the last owner");
      // With a second owner in place the first one may step down
      expect((await call("PATCH", `/api/workspaces/${workspaceId}/members/${adminRow.id}`, { role: "OWNER" }, owner.accessToken)).status).toBe(200);
      expect((await call("PATCH", `/api/workspaces/${workspaceId}/members/${ownerRow.id}`, { role: "ADMIN" }, owner.accessToken)).status).toBe(200);
      expect(await prisma.membership.count({ where: { workspaceId, role: "OWNER" } })).toBe(1);
    });
    it("refuses to touch a membership through another workspace's URL", async () => {
      const { workspaceId, owner, admin } = await team();
      const adminRow = (await membersOf(workspaceId, owner.accessToken)).find(m => m.role === "ADMIN")!;
      const other = (await call("POST", "/api/workspaces", { name: "Other", slug: "other" }, owner.accessToken)).body.id;
      expect((await call("PATCH", `/api/workspaces/${other}/members/${adminRow.id}`, { role: "MEMBER" }, owner.accessToken)).status).toBe(404);
      expect((await call("DELETE", `/api/workspaces/${other}/members/${adminRow.id}`, undefined, owner.accessToken)).status).toBe(404);
    });
  });

  describe("invites", () => {
    it("signs a new person up through the invite link", async () => {
      const { workspaceId, owner } = await team();
      const created = await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "New.Person@Example.com" }, owner.accessToken);
      expect(created.status).toBe(201);
      expect(lastMail().to).toBe("new.person@example.com");
      const token = linkToken(lastMail().text);
      expect((await call("GET", `/api/invites/preview?token=${token}`)).body).toMatchObject({ email: "new.person@example.com", role: "MEMBER", workspaceName: "Product", hasAccount: false });
      expect((await call("GET", `/api/workspaces/${workspaceId}/invites`, undefined, owner.accessToken)).body).toHaveLength(1);
      // A link alone cannot create an account without a name and password
      expect((await call("POST", "/api/invites/accept", { token })).status).toBe(400);
      const accepted = await call("POST", "/api/invites/accept", { token, name: "New Person", password: PASSWORD });
      expect(accepted.status).toBe(200);
      expect(accepted.body.user.email).toBe("new.person@example.com");
      const members = (await call("GET", `/api/workspaces/${workspaceId}/members`, undefined, accepted.body.accessToken)).body;
      expect(members.map((m: any) => [m.user.email, m.role])).toContainEqual(["new.person@example.com", "MEMBER"]);
      expect((await login("new.person@example.com")).status).toBe(200);
      expect((await call("POST", "/api/invites/accept", { token, name: "New Person", password: PASSWORD })).status).toBe(409);
      expect((await call("GET", `/api/workspaces/${workspaceId}/invites`, undefined, owner.accessToken)).body).toHaveLength(0);
    });
    it("makes an existing account sign in before joining", async () => {
      const { workspaceId, owner, outsider } = await team();
      await register("Guest", "guest@example.com");
      await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "guest@example.com" }, owner.accessToken);
      const token = linkToken(lastMail().text);
      expect((await call("GET", `/api/invites/preview?token=${token}`)).body.hasAccount).toBe(true);
      expect((await call("POST", "/api/invites/accept", { token })).status).toBe(401);
      expect((await call("POST", "/api/invites/accept", { token }, outsider.accessToken)).status).toBe(403);
      const guest = await login("guest@example.com");
      expect((await call("POST", "/api/invites/accept", { token }, guest.body.accessToken)).status).toBe(200);
      expect((await login("guest@example.com")).status).toBe(200);
    });
    it("creates just one invitation under concurrent sends", async () => {
      const {workspaceId,owner} = await team();
      const send = () => call("POST","/api/workspaces/"+workspaceId+"/invites",{email:"guest@example.com"},owner.accessToken);
      expect((await Promise.all([send(),send()])).map(r=>r.status).sort()).toEqual([201,409]);
    });
    it("invalidates the old link on resend and on revoke", async () => {
      const { workspaceId, owner } = await team();
      const invite = (await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "a@example.com" }, owner.accessToken)).body;
      const first = linkToken(lastMail().text);
      const other = (await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "b@example.com" }, owner.accessToken)).body;
      const second = linkToken(lastMail().text);
      expect((await call("POST", `/api/workspaces/${workspaceId}/invites/${invite.id}/resend`, undefined, owner.accessToken)).status).toBe(200);
      expect((await call("GET", `/api/invites/preview?token=${first}`)).status).toBe(404);
      expect((await call("GET", `/api/invites/preview?token=${linkToken(lastMail().text)}`)).status).toBe(200);
      expect((await call("DELETE", `/api/workspaces/${workspaceId}/invites/${other.id}`, undefined, owner.accessToken)).status).toBe(204);
      expect((await call("GET", `/api/workspaces/${workspaceId}/invites`, undefined, owner.accessToken)).body.map((i: any) => i.id)).toEqual([invite.id]);
      expect((await call("GET", `/api/invites/preview?token=${second}`)).status).toBe(404);
      expect((await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "c@example.com", role: "ADMIN" }, owner.accessToken)).status).toBe(201);
    });
    it("refuses invites for existing members, duplicates and admins invited by admins", async () => {
      const { workspaceId, admin, member } = await team();
      expect((await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: member.user.email }, admin.accessToken)).status).toBe(409);
      expect((await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "new@example.com" }, admin.accessToken)).status).toBe(201);
      expect((await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "new@example.com" }, admin.accessToken)).status).toBe(409);
      expect((await call("POST", `/api/workspaces/${workspaceId}/invites`, { email: "boss@example.com", role: "ADMIN" }, admin.accessToken)).status).toBe(403);
    });
  });

  describe("tasks", () => {
    async function board() {
      const accounts = await team();
      const project = (await call("POST", `/api/workspaces/${accounts.workspaceId}/projects`, { name: "Site", key: "WEB" }, accounts.owner.accessToken)).body;
      const create = (title: string, actor = accounts.owner) => call("POST", `/api/projects/${project.id}/tasks`, { title }, actor.accessToken);
      for (const title of ["One", "Two", "Three"]) expect((await create(title)).status).toBe(201);
      return { ...accounts, project, create };
    }
    const titles = async (projectId: string, token: string, query = "") =>
      (await call("GET", `/api/projects/${projectId}/tasks?limit=10${query}`, undefined, token)).body.tasks.map((t: any) => t.title);

    it("keeps positions contiguous under concurrent creates, moves and a delete", async () => {
      const { create, owner, project } = await board();
      const added = await Promise.all(["Four","Five","Six"].map(title => create(title)));
      expect(added.map(r => r.body.order).sort()).toEqual([3,4,5]);
      const changes = await Promise.all(added.map(({body},i) => call(
        "PATCH", "/api/tasks/" + body.id, { status: i === 0 ? "DONE" : "TODO", order: 0 }, owner.accessToken
      )));
      expect(changes.map(r => r.status)).toEqual([200,200,200]);
      expect((await call("DELETE","/api/tasks/" + added[1].body.id,undefined,owner.accessToken)).status).toBe(204);
      const tasks = await prisma.task.findMany({where:{projectId:project.id,status:"TODO"},orderBy:{order:"asc"}});
      expect(tasks.map(t=>t.order)).toEqual([0,1,2,3]);
    });

    it("rolls back task and activity writes if the audit insert fails", async () => {
      const { create, project } = await board();
      const before = await prisma.activity.count();
      // The constraint exists only in the isolated test database during this test.
      await prisma.$executeRaw`ALTER TABLE "AuditLog" ADD CONSTRAINT reject_new CHECK (false) NOT VALID`;
      const log = vi.spyOn(console,"error").mockImplementation(() => {});
      try {
        expect((await create("Must roll back")).status).toBe(500);
        expect(await prisma.task.count({where:{projectId:project.id}})).toBe(3);
        expect(await prisma.activity.count()).toBe(before);
      } finally {
        log.mockRestore();
        await prisma.$executeRaw`ALTER TABLE "AuditLog" DROP CONSTRAINT reject_new`;
      }
    });

    it("returns only my assignments across projects and keeps today on time", async () => {
      const {owner,workspaceId,member,project} = await board();
      const base = "/api/workspaces/"+workspaceId;
      const other = (await call("POST",base+"/projects",{name:"Other",key:"OT"},owner.accessToken)).body;
      for (const id of [project.id,other.id]) {
        await call("POST","/api/projects/"+id+"/tasks",{title:"Assigned",assigneeId:member.user.id,dueDate:new Date().toISOString().slice(0,10)+"T00:00:00.000Z"},owner.accessToken);
      }
      expect((await call("GET",base+"/my-tasks",undefined,member.accessToken)).body.total).toBe(2);
      expect((await call("GET",base+"/my-tasks",undefined,owner.accessToken)).body.total).toBe(0);
      expect((await call("GET",base+"/analytics",undefined,owner.accessToken)).body.overdueTasks).toBe(0);
    });
    it("lists with pagination and rejects bad parameters", async () => {
      const { project, owner } = await board();
      const tasks = `/api/projects/${project.id}/tasks`;
      const first = await call("GET", `${tasks}?limit=2`, undefined, owner.accessToken);
      expect(first.body).toMatchObject({ total: 3, page: 1, limit: 2, totalPages: 2 });
      expect(first.body.tasks.map((t: any) => t.title)).toEqual(["One", "Two"]);
      expect((await call("GET", `${tasks}?limit=2&page=2`, undefined, owner.accessToken)).body.tasks.map((t: any) => t.title)).toEqual(["Three"]);
      for (const query of ["page=0", "page=abc", "limit=0", "limit=201", "status=NOPE", "priority=WHATEVER"]) {
        expect((await call("GET", `${tasks}?${query}`, undefined, owner.accessToken)).status, query).toBe(400);
      }
      expect((await call("GET", `${tasks}?status=TODO`, undefined, owner.accessToken)).body.total).toBe(3);
      expect((await call("GET", `${tasks}?status=DONE`, undefined, owner.accessToken)).body.total).toBe(0);
      expect((await call("GET", `${tasks}?q=ON&priority=MEDIUM`, undefined, owner.accessToken)).body.total).toBe(1);
    });
    it("reorders inside a column and moves a task to another one", async () => {
      const { project, owner } = await board();
      const [one, , three] = (await call("GET", `/api/projects/${project.id}/tasks?limit=10`, undefined, owner.accessToken)).body.tasks;
      const patch = (id: string, body: Record<string, unknown>) => call("PATCH", `/api/tasks/${id}`, body, owner.accessToken);
      expect((await patch(three.id, { order: 0 })).status).toBe(200);
      expect(await titles(project.id, owner.accessToken)).toEqual(["Three", "One", "Two"]);
      await patch(one.id, { status: "DONE" });
      expect(await titles(project.id, owner.accessToken, "&status=DONE")).toEqual(["One"]);
      expect(await titles(project.id, owner.accessToken, "&status=TODO")).toEqual(["Three", "Two"]);
      // A repeated status is not a move, and a task moved to a column it names lands at the given position
      await patch(one.id, { status: "DONE" });
      expect(await titles(project.id, owner.accessToken, "&status=DONE")).toEqual(["One"]);
      await patch(three.id, { status: "DONE", order: 0 });
      expect(await titles(project.id, owner.accessToken, "&status=DONE")).toEqual(["Three", "One"]);
      // PostgreSQL orders an enum by declaration, so the rows are compared per column
      const positions = await prisma.task.findMany({ where: { projectId: project.id, status: "DONE" }, orderBy: { order: "asc" }, select: { title: true, order: true } });
      expect(positions).toEqual([{ title: "Three", order: 0 }, { title: "One", order: 1 }]);
      expect((await patch(one.id, { order: 99 })).body.order).toBe(1);
      expect((await call("GET", `/api/workspaces/${(await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).workspaceId}/activity`, undefined, owner.accessToken)).body.total).toBeGreaterThan(0);
    });
    it("keeps viewers read-only and outsiders out", async () => {
      const { project, member, viewer, outsider, create } = await board();
      expect((await create("By viewer", viewer)).status).toBe(403);
      expect((await call("GET", `/api/projects/${project.id}/tasks`, undefined, outsider.accessToken)).status).toBe(403);
      expect((await call("PATCH", `/api/tasks/${(await create("One more")).body.id}`, { title: "Renamed" }, outsider.accessToken)).status).toBe(403);
      const created = await create("By member", member);
      expect(created.status).toBe(201);
      expect(created.body.order).toBe(4);
      expect((await call("PATCH", `/api/tasks/${created.body.id}`, { title: "Renamed" }, viewer.accessToken)).status).toBe(403);
      expect((await call("DELETE", `/api/tasks/${created.body.id}`, undefined, member.accessToken)).status).toBe(403);
      expect((await call("POST", `/api/tasks/${created.body.id}/comments`, { body: "Hello" }, viewer.accessToken)).status).toBe(403);
      expect((await call("POST", `/api/tasks/${created.body.id}/comments`, { body: "Hello" }, member.accessToken)).status).toBe(201);
      const detail = await call("GET", `/api/tasks/${created.body.id}`, undefined, viewer.accessToken);
      expect(detail.body.comments).toHaveLength(1);
      expect(detail.body.workspaceMembers).toHaveLength(4);
      expect((await call("DELETE", `/api/tasks/${created.body.id}`, undefined, outsider.accessToken)).status).toBe(403);
    });
  });

  it("reports readiness", async () => {
    expect((await call("GET", "/health/ready")).body).toEqual({ status: "ok", database: true, redis: true });
  });
});
