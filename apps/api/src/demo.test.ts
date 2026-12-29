import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const database = vi.hoisted(() => {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    const target = new URL(url);
    if (!/^postgres(ql)?:$/.test(target.protocol) || !["127.0.0.1", "localhost"].includes(target.hostname)
      || !/^\/[a-z0-9_]+_test$/.test(target.pathname) ||
      (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === target.pathname)) throw Error("Expected separate local test database");
  }
  process.env.DATABASE_URL = url ?? "postgresql://localhost:1/unavailable_test";
  process.env.JWT_ACCESS_SECRET = "temporary-demo-test-secret";
  process.env.TEAMFLOW_MODE = "demo";
  process.env.DEMO_MAX_GUESTS = "2";
  process.env.WEB_ORIGIN = "https://example.test";
  return url;
});
vi.mock("./queue.js", () => ({ mailQueue: { add: vi.fn() } }));
vi.mock("./redis.js", () => ({ redis: { ping: vi.fn() } }));
import { httpServer, io } from "./server.js";
import { prisma } from "./db.js";
import { signAccessToken } from "./auth.js";
import { purgeGuests } from "./demo.js";

let base: string;
beforeAll(async () => {
  await new Promise<void>(resolve => httpServer.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + (httpServer.address() as AddressInfo).port;
});
afterAll(async () => {
  await io.close();
  await prisma.$disconnect();
});
function post(path: string, data = {}, headers = {}) {
  return fetch(base + "/api/" + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data) });
}
it("advertises demo mode and disables local accounts, invitations and administration", async () => {
  expect(await (await fetch(base + "/api/config")).json()).toEqual({ mode: "demo", mailEnabled: false });
  for (const path of ["auth/register", "auth/login", "auth/reset-password", "invites/accept", "workspaces", "workspaces/example/members"]) {
    expect((await post(path)).status).toBe(403);
  }
  expect((await post("auth/demo", {}, { "X-TeamFlow-Mode": "selfhost" })).status).toBe(409);
  expect((await post("auth/demo", {}, { Origin: "https://evil.test" })).status).toBe(403);
  expect((await post("auth/demo", { timeZone: "UTC" })).status).toBe(400);
});

it.skipIf(!database)("isolates guests, deduplicates retries, enforces capacity and purges only expired fixtures", async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  await prisma.user.updateMany({ where: { guestKey: { not: null } }, data: { guestExpiresAt: new Date(0) } });
  await purgeGuests();
  const start = (key = crypto.randomUUID()) => post("auth/demo", { timeZone: "Asia/Kolkata" }, { "Idempotency-Key": key });
  const key = crypto.randomUUID();
  const [first, retry] = await Promise.all([start(key), start(key)]);
  const a = await first.json();
  expect(a.user.id).toEqual((await retry.json()).user.id);
  const b = await (await start()).json();
  expect(b.user.id).not.toEqual(a.user.id);
  const full = await start();
  expect(full.status).toBe(429);
  expect(full.headers.has("Retry-After")).toBe(true);
  const headers = { Authorization: "Bearer " + a.accessToken };
  const task = await prisma.task.findFirstOrThrow({ where: { creatorId: b.user.id } });
  expect((await fetch(base + "/api/tasks/" + task.id, { headers })).ok).toBe(false);
  const normal = await prisma.user.create({ data: { name: "Local", email: crypto.randomUUID() + "@example.test", passwordHash: "!" } });
  const guest = await prisma.user.update({ where: { id: a.user.id }, data: { guestExpiresAt: new Date(0) } });
  expect((await fetch(base + "/api/me", { headers })).status).toBe(401);
  expect((await post("auth/refresh", { refreshToken: a.refreshToken })).status).toBe(401);
  expect((await start()).ok).toBe(true);
  await purgeGuests();
  expect(await prisma.workspace.findUnique({ where: { id: guest.guestWorkspaceId! } })).toBeNull();
  expect(await prisma.user.count({ where: { id: { in: [normal.id, b.user.id] } } })).toBe(2);
});

it("disconnects a live guest socket at expiry before database cleanup", async () => {
  const expiry = Date.now() + 1600;
  const user = {
    id: "guest", name: "Guest", email: "guest@example.invalid", guestExpiresAt: new Date(expiry),
    guestKey: "hash", guestWorkspaceId: "studio", memberships: [{ workspaceId: "studio" }],
    createdAt: new Date(), passwordHash: "!"
  };
  const lookup = vi.spyOn(prisma.user, "findUnique").mockResolvedValue(user);
  const token = signAccessToken(user);
  const socket = new WebSocket(base.replace("http:", "ws:") + "/socket.io/?EIO=4&transport=websocket");
  const messages: string[] = [];
  socket.onmessage = event => {
    const packet = String(event.data);
    if (packet.startsWith("0")) socket.send("40" + JSON.stringify({ token }));
    messages.push(packet.slice(0, 2));
  };
  try {
    await vi.waitFor(() => expect(messages).toContain("40"));
    await vi.waitFor(() => expect(messages).toContain("41"), { timeout: 4000 });
    expect(Date.now()).toBeGreaterThanOrEqual(expiry - 10);
    expect((await fetch(base + "/api/me", { headers: { Authorization: "Bearer " + token } })).status).toBe(401);
  } finally {
    lookup.mockRestore();
    socket.close();
  }
});
