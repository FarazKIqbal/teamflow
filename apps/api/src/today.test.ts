import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { calendarDate, classify } from "./today.js";
import { httpServer, io } from "./server.js";
import { signAccessToken } from "./auth.js";
import { prisma } from "./db.js";
import * as audit from "./audit.js";
import { HttpError } from "./errors.js";

describe("Today", () => {
  it.each([
    ["2026-01-01T06:00Z","America/Los_Angeles","2025-12-31"],
    ["2026-01-01T06:00Z","Asia/Kolkata","2026-01-01"],
    ["2026-03-08T07:59Z","America/Los_Angeles","2026-03-07"],
    ["2026-03-09T07:00Z","America/Los_Angeles","2026-03-09"],
    ["2026-11-02T07:30Z","America/Los_Angeles","2026-11-01"]
  ])("maps %s in %s to %s", (stamp, zone, day) => {
    expect(calendarDate(new Date(stamp), zone)).toBe(day);
  });

  it("groups a deadline once even with a carried plan or a matching plan", () => {
    const day = "2026-01-01", past = "2025-12-31";
    expect(classify(day, past, day, false, null)).toEqual({ group: "overdue", review: false });
    expect(classify(day, day, past, false, null)).toEqual({ group: "today", review: true });
    expect(classify(day, null, past, false, null)).toEqual({ group: "planned", review: true });
    expect(classify(day, day, day, true, day)).toEqual({ group: "completed", review: false });
    expect(classify(day, day, day, true, null)).toEqual({ group: null, review: false });
  });
});

const database = vi.hoisted(() => {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    const target = new URL(url);
    if (!/^postgres(ql)?:$/.test(target.protocol) || !["127.0.0.1", "localhost"].includes(target.hostname)
      || !/^\/[a-z0-9_]+_test$/.test(target.pathname)
      || (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === target.pathname))
      throw Error("Expected separate local test database");
  }
  process.env.DATABASE_URL = url ?? "postgresql://localhost:1/unavailable_test";
  process.env.JWT_ACCESS_SECRET = "temporary-today-test-secret";
  process.env.TEAMFLOW_MODE = "selfhost";
  return url;
});
vi.mock("./queue.js", () => ({ mailQueue: { add: vi.fn() } }));
vi.mock("./redis.js", () => ({ redis: { ping: vi.fn() } }));

let base: string;
beforeAll(async () => {
  await new Promise<void>(resolve => httpServer.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + (httpServer.address() as AddressInfo).port;
});
afterAll(async () => {
  await io.close();
  await prisma.$disconnect();
});

it("requires authentication before moving an inbox task", async () => {
  expect((await fetch(base + "/api/inbox/example/move", { method: "POST" })).status).toBe(401);
});

describe.skipIf(!database)("private planning and sharing", () => {
  beforeAll(async () => {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  });

  async function fixture() {
    const account = () => prisma.user.create({ data: {
      email: crypto.randomUUID() + "@example.test", passwordHash: "!", name: "Planner"
    } });
    const [me, viewer] = await Promise.all([account(), account()]);
    const workspace = (name: string) => prisma.workspace.create({ data: {
      name, slug: crypto.randomUUID(),
      members: { create: [{ userId: me.id, role: "MEMBER" }, { userId: viewer.id, role: "VIEWER" }] },
      projects: { create: { name, key: "P" } }
    }, include: { projects: true } });
    const [one, two] = await Promise.all([workspace("One"), workspace("Two")]);
    const call = async (path: string, method = "GET", body?: object, user = me) => {
      const response = await fetch(base + "/api/" + path, {
        method, body: JSON.stringify(body),
        headers: { Authorization: "Bearer " + signAccessToken(user), "Content-Type": "application/json" }
      });
      return { status: response.status, data: await response.json(), cache: response.headers.get("cache-control") };
    };
    return { me, viewer, one, two, call };
  }

  it("keeps private deadlines and reviews apart from assigned work as access changes", async () => {
    const { me, viewer, one, two, call } = await fixture();
    const day = calendarDate(new Date(), "UTC");
    const target = { dueDate: day, plannedFor: day, title: "Private" };
    const privateTask = (await call("inbox", "POST", target)).data;
    expect((await call("inbox", "GET", undefined, viewer)).data).toEqual([]);
    expect((await call("inbox/" + privateTask.id, "PATCH", { completed: true }, viewer)).status).toBe(404);
    const shared = await Promise.all([one, two].map(ws => prisma.task.create({ data: {
      title: ws.name, projectId: ws.projects[0].id, creatorId: me.id, assigneeId: me.id, dueDate: new Date(day)
    } })));
    for (const task of shared) {
      const path = "me/plans/task/" + task.id;
      expect((await call(path, "PUT", { plannedFor: day }, viewer)).status).toBe(404);
      expect((await call(path, "PUT", { plannedFor: "2026-02-30" })).status).toBe(400);
      await call(path, "PUT", { plannedFor: day });
      await call(path, "PUT", { plannedFor: "2000-01-01" });
    }
    const today = () => call("today?timeZone=UTC");
    const list = await today();
    expect(list.cache).toContain("no-store");
    expect(list.data.items).toHaveLength(3);
    for (const task of shared) expect(list.data.items).toContainEqual(expect.objectContaining({
      id: task.id, dueDate: day, group: "today", review: true
    }));
    await prisma.membership.delete({ where: { userId_workspaceId: { userId: me.id, workspaceId: one.id } } });
    await prisma.task.update({ where: { id: shared[1].id }, data: { assigneeId: viewer.id } });
    expect(await prisma.dailyPlan.count({ where: { userId: me.id, taskId: { not: null } } })).toBe(0);
    expect((await today()).data.items).toHaveLength(1);
    for (const completed of [true, false]) {
      await call("inbox/" + privateTask.id, "PATCH", { completed });
      expect((await today()).data.items[0].group).toBe(completed ? "completed" : "today");
    }
  });

  it("never shares changes made after preview without a fresh confirmation", async () => {
    const { one, call } = await fixture();
    const projectId = one.projects[0].id;
    const { id } = (await call("inbox", "POST", { title: "Preview" })).data;
    const preview = (await call("today?timeZone=UTC")).data.items[0];
    const move = (version?: string) => call("inbox/" + id + "/move", "POST", { projectId, version });
    expect((await move()).status).toBe(400);
    const edit = await call("inbox/" + id, "PATCH", { description: "Confidential" });
    expect((await move(preview.version)).status).toBe(409);
    expect(await prisma.task.count({ where: { projectId } })).toBe(0);
    expect((await call("inbox")).data[0].description).toBe("Confidential");
    expect((await move(edit.data.updatedAt)).status).toBe(201);
  });

  it("rolls back the task, plan and activity together without broadcasting on failure", async () => {
    const { one, call } = await fixture();
    const projectId = one.projects[0].id;
    const { id, updatedAt: version } = (await call("inbox", "POST", { title: "Private", plannedFor: "2026-03-08" })).data;
    const record = vi.spyOn(audit, "recordAudit").mockRejectedValueOnce(new HttpError(409, "Simulated conflict"));
    const broadcast = vi.spyOn(io, "to");
    try {
      expect((await call("inbox/" + id + "/move", "POST", { projectId, version })).status).toBe(409);
      expect(record).toHaveBeenCalledOnce();
      expect(broadcast).not.toHaveBeenCalled();
      expect(await prisma.activity.count({ where: { workspaceId: one.id } })).toBe(0);
      expect(await prisma.task.count({ where: { projectId } })).toBe(0);
      expect(await prisma.dailyPlan.count({ where: { personalTaskId: id } })).toBe(1);
      expect((await call("inbox")).data[0].id).toBe(id);
    } finally {
      record.mockRestore();
      broadcast.mockRestore();
    }
  });

  it("preserves the original on viewer denial and lost membership, and commits only one concurrent move", async () => {
    const { me, viewer, one, two, call } = await fixture();
    const task = { title: "Ready to share", dueDate: "2026-03-08", completed: true, plannedFor: "2026-04-01" };
    const { id, completedAt, updatedAt: version } = (await call("inbox", "POST", task)).data;
    const viewing = (await call("inbox", "POST", task, viewer)).data;
    const destination = { projectId: one.projects[0].id };
    expect((await call("inbox/" + viewing.id + "/move", "POST", { ...destination, version: viewing.updatedAt }, viewer)).status).toBe(403);
    await prisma.membership.delete({ where: { userId_workspaceId: { userId: me.id, workspaceId: two.id } } });
    const move = (projectId = destination.projectId) => call("inbox/" + id + "/move", "POST", { projectId, version });
    expect((await move(two.projects[0].id)).status).toBe(403);
    expect((await call("inbox")).data[0].id).toBe(id);
    expect(await prisma.dailyPlan.count({ where: { personalTaskId: id } })).toBe(1);
    const results = await Promise.all([move(), move()]);
    expect(results.map(r => r.status).sort()).toEqual([201, 404]);
    const moved = results.find(r => r.status === 201)!.data;
    expect(moved).toMatchObject({ ...destination, status: "DONE", completedAt, assigneeId: me.id, dueDate: "2026-03-08T00:00:00.000Z" });
    expect(moved).not.toHaveProperty("plans");
    expect(await prisma.dailyPlan.count({ where: { taskId: moved.id, userId: me.id } })).toBe(1);
    expect(await prisma.task.count({ where: destination })).toBe(1);
    const history = await prisma.activity.findMany({ where: { workspaceId: one.id } });
    expect(history.map(event => event.summary)).toEqual(['Created task "Ready to share"']);
    expect(await prisma.auditLog.findFirst({ where: { entityId: moved.id } })).toMatchObject({ action: "task.created", metadata: null });
    expect((await call("inbox")).data).toEqual([]);
    const board = await call("projects/" + destination.projectId + "/tasks", "GET", undefined, viewer);
    expect(board.data.tasks[0].id).toBe(moved.id);
    expect(JSON.stringify(board.data)).not.toContain("plannedFor");
  });
});

it("rejects a move without a project before starting a transaction", async () => {
  const user = { id: "planner", email: "planner@example.test", name: "Planner", guestExpiresAt: null, guestKey: null, guestWorkspaceId: null };
  const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce({ ...user, passwordHash: "!", createdAt: new Date() });
  try {
    const response = await fetch(base + "/api/inbox/task/move", {
      method: "POST", headers: { Authorization: "Bearer " + signAccessToken(user), "Content-Type": "application/json" }, body: "{}"
    });
    expect(response.status).toBe(400);
  } finally {
    lookup.mockRestore();
  }
});
