import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { Prisma, TaskPriority, TaskStatus, WorkspaceRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./db.js";
import { isDemo, sessionUser } from "./auth.js";
import { hashPassword, verifyPassword, signAccessToken, verifyAccessToken, requireAuth, optionalAuth, newToken, hashToken, refreshExpiry, publicUser } from "./auth.js";
import { workspaceMembership, requireRole, lockOwners, roleChangeError, memberRemovalError } from "./permissions.js";
import { recordActivity, recordAudit } from "./audit.js";
import { assertGuestCapacity, purgeGuests, startGuest } from "./demo.js";
import { calendarDate, todayRouter } from "./today.js";
import { pageParams, paged } from "./pagination.js";
import { HttpError } from "./errors.js";

// Fail at startup, not on the first request that needs a missing setting
const env = z.object({
  TEAMFLOW_MODE: z.enum(["selfhost", "demo"]).default("selfhost"),
  DEMO_MAX_GUESTS: z.coerce.number().int().min(0).default(20),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  JWT_ACCESS_SECRET: z.string().min(16, "JWT_ACCESS_SECRET must be at least 16 characters"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL: z.string().regex(/^\d+d$/, "REFRESH_TOKEN_TTL must be a number of days, e.g. 7d").default("7d"),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  PORT: z.coerce.number().int().default(4000),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development")
}).parse(process.env);
const webOrigins = env.WEB_ORIGIN.split(",").map(origin => origin.trim()).filter(Boolean);
// Links in emails point at the web app, which may be served from more than one origin
const webOrigin = webOrigins[0] ?? "http://localhost:3000";

const mailEnabled = !isDemo && Boolean(process.env.SMTP_HOST);
const mailQueue = isDemo ? null : (await import("./queue.js")).mailQueue;
const redisClient = isDemo ? null : (await import("./redis.js")).redis;
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: webOrigins } });
app.set("trust proxy", env.TRUST_PROXY);
app.use(helmet());
app.use(cors({ origin: webOrigins, credentials: true }));
app.use(express.json({ limit: "1mb" }));

// Counters live in this process only. shortcut: correct for one API replica, add a Redis store before running several
const limiter = (limit: number) => rateLimit({
  windowMs: 15 * 60 * 1000, limit: env.NODE_ENV === "test" ? 100_000 : limit,
  standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many requests, please try again later" }
});
app.use("/api/auth/login", limiter(30));
app.use("/api/auth/register", limiter(30));
app.use("/api/auth/refresh", limiter(900));
app.use("/api/auth/reset-password", limiter(5));
app.use("/api/invites", limiter(10));
app.use("/api", limiter(1000));
app.get("/api/config", (_req, res) => res.set("Cache-Control", "no-store").json({ mode: env.TEAMFLOW_MODE, mailEnabled }));
app.use("/api/auth", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const mode = req.get("X-TeamFlow-Mode");
  if (mode && mode !== env.TEAMFLOW_MODE) return res.status(409).json({ error: "Web and API modes differ" });
  if ((req.get("origin") || req.get("X-TeamFlow-Client") === "web") && !webOrigins.includes(req.get("origin") ?? ""))
    return res.status(403).json({ error: "Origin not allowed" });
  next();
});
app.use("/api", (req, res, next) => {
  const path = req.path.replace(/\/$/, "").toLowerCase();
  if (isDemo) {
    const read = ["GET", "HEAD"].includes(req.method) && /^\/(me$|today$|inbox|tasks|projects|workspaces)(\/|$)/.test(path)
      && !/\/(invites|audit-logs)(\/|$)/.test(path);
    const write = /^\/(auth\/(demo|logout|refresh)$|inbox(\/|$)|me\/plans\/|tasks\/|projects\/[^/]+\/tasks$|notifications\/[^/]+\/read$)/.test(path);
    if (!read && !write) return res.status(403).json({ error: "Unavailable in demo mode" });
  } else {
    if (path === "/auth/demo") return res.status(403).json({ error: "Demo disabled" });
    if (!mailEnabled && env.NODE_ENV === "production" && req.method === "POST"
      && (path === "/auth/reset-password" || /^\/workspaces\/[^/]+\/invites(\/|$)/.test(path)))
      return res.status(503).json({ error: "Email disabled. Configure SMTP to send email." });
  }
  next();
});

app.get("/health", (_req, res) => res.json({ status: "ok", service: "teamflow-api" }));
app.get("/health/ready", async (_req, res) => {
  const check = (probe: Promise<unknown>) => Promise.race([probe, new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000).unref())])
    .then(() => true, () => false);
  const [database, redis] = await Promise.all([check(prisma.$queryRaw`SELECT 1`), redisClient ? check(redisClient.ping()) : undefined]);
  const ready = database && redis !== false;
  res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "unavailable", database, redis });
});

// Route parameters are single strings; @types/express also allows arrays for wildcard segments
const params = (req: Request) => req.params as Record<string, string>;
const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(10).max(100);
const days = (count: number) => new Date(Date.now() + count * 24 * 60 * 60 * 1000);

function browserSession(req: Request) {
  return req.get("X-TeamFlow-Client") === "web" && webOrigins.includes(req.get("origin") ?? "");
}

// Demo tabs can run independent workspaces on the same browser origin.
function cookieName(req: Request) {
  const tab = req.get("X-TeamFlow-Tab");
  return isDemo && tab && z.string().uuid().safeParse(tab).success ? "teamflow_demo_"+tab : "teamflow_refresh";
}
const cookieOptions = { httpOnly: true, sameSite: "strict" as const, secure: webOrigin.startsWith("https:"), path: "/api/auth" };
function sessionResponse(req: Request, res: Response, accessToken: string, refreshToken: string, expiresAt?: Date | null) {
  if (!browserSession(req)) return { accessToken, refreshToken, expiresAt: expiresAt ?? undefined };
  res.cookie(cookieName(req), refreshToken, { ...cookieOptions, expires: expiresAt ?? refreshExpiry() });
  return { accessToken, expiresAt: expiresAt ?? undefined };
}

function refreshCredential(req: Request) {
  return browserSession(req)
    ? req.headers.cookie?.split(";").map(c => c.trim()).find(c => c.startsWith(cookieName(req)+"="))?.split("=")[1]
    : req.body?.refreshToken;
}

async function startSession(req: Request, res: Response, user: { id: string; email: string; guestExpiresAt?: Date | null }) {
  const refreshToken = newToken();
  await prisma.$transaction([
    prisma.refreshToken.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } }),
    prisma.refreshToken.create({ data: { tokenHash: hashToken(refreshToken), userId: user.id, expiresAt: user.guestExpiresAt ?? refreshExpiry() } })
  ]);
  return sessionResponse(req, res, signAccessToken(user), refreshToken, user.guestExpiresAt);
}
const rejectRefresh = (res: Response) => res.status(401).json({ error: "Invalid or expired refresh token" });

app.post("/api/auth/demo", limiter(10), async (req, res) => {
  const key = z.string().uuid().safeParse(req.get("Idempotency-Key"));
  const zone = z.string().min(1).max(80).safeParse(req.body?.timeZone);
  if (!key.success || !zone.success) return res.status(400).json({ error: "Time zone and UUID Idempotency-Key required" });
  const today = new Date(calendarDate(new Date(), zone.data));
  const guest = await startGuest(key.data, today, env.DEMO_MAX_GUESTS);
  const { id, email, name } = guest;
  res.json({ user: { id, name, email }, ...(await startSession(req, res, guest)) });
});

app.post("/api/auth/register", async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80), email, password }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid registration details" });
  const { name, email: address, password: secret } = parsed.data;
  const user = await prisma.user.create({ data: { name, email: address, passwordHash: await hashPassword(secret) }, select: publicUser }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  });
  if (!user) return res.status(409).json({ error: "Email is already registered" });
  res.status(201).json({ user, ...(await startSession(req, res, user)) });
});
app.post("/api/auth/login", async (req, res) => {
  const parsed = z.object({ email, password: z.string().min(1).max(100) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid credentials" });
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || user.guestKey || !(await verifyPassword(parsed.data.password, user.passwordHash))) return res.status(401).json({ error: "Email or password is incorrect" });
  res.json({ user: { id: user.id, name: user.name, email: user.email }, ...(await startSession(req, res, user)) });
});
const accountRefreshLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 60,
  keyGenerator: (_req, res) => res.locals.refresh.userId,
  message: { error: "Too many refreshes for this account" }
});
app.post("/api/auth/refresh", async (req, res, next) => {
  const parsed = z.object({ refreshToken: z.string().min(1).max(200) }).safeParse({ refreshToken: refreshCredential(req) });
  if (!parsed.success) return res.status(400).json({ error: "Refresh token required" });
  const now = new Date();
  const current = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(parsed.data.refreshToken) } });
  if (!current || current.expiresAt < now) return rejectRefresh(res);
  if (current.revokedAt) {
    // A rotated token replayed after a grace period means it leaked: end every session of that user
    if (now.getTime() - current.revokedAt.getTime() > 15_000) await prisma.refreshToken.updateMany({ where: { userId: current.userId, revokedAt: null }, data: { revokedAt: now } });
    return rejectRefresh(res);
  }
  const user = await sessionUser(current.userId);
  if (!user) return rejectRefresh(res);
  res.locals.refresh = { ...current, user };
  next();
}, accountRefreshLimit, async (req, res) => {
  const current = res.locals.refresh;
  const now = new Date();
  const refreshToken = newToken();
  const rotated = await prisma.$transaction(async tx => {
    // The condition makes rotation single-winner when two requests present the same token at once
    const claimed = await tx.refreshToken.updateMany({ where: { id: current.id, revokedAt: null }, data: { revokedAt: now } });
    if (claimed.count !== 1) return false;
    await tx.refreshToken.create({ data: { tokenHash: hashToken(refreshToken), userId: current.userId, expiresAt: current.user.guestExpiresAt ?? refreshExpiry() } });
    return true;
  });
  if (!rotated) return rejectRefresh(res);
  res.json(sessionResponse(req, res, signAccessToken(current.user), refreshToken, current.user.guestExpiresAt));
});
app.post("/api/auth/logout", async (req, res) => {
  const token = refreshCredential(req);
  if (browserSession(req)) res.clearCookie(cookieName(req), cookieOptions);
  if (typeof token === "string") await prisma.refreshToken.updateMany({ where: { tokenHash: hashToken(token), revokedAt: null }, data: { revokedAt: new Date() } });
  res.status(204).send();
});

app.post("/api/auth/reset-password", async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email().max(254) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid email" });
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email.toLowerCase() }, select: { id: true, email: true } });
  if (user) {
    const token = newToken();
    await prisma.passwordResetToken.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + 60 * 60 * 1000) } });
    await mailQueue?.add("send-email", { to: user.email, subject: "Reset your TeamFlow password", text: `Reset your TeamFlow password within the next hour:\n${webOrigin}/reset-password?token=${token}\n\nIf you did not ask for this, you can ignore this email.` });
  }
  // Same answer whether or not the account exists, so this cannot be used to probe for accounts
  res.json({ message: "If that email has an account, a reset link is on its way" });
});
app.post("/api/auth/reset-password-confirm", async (req, res) => {
  const parsed = z.object({ token: z.string().min(1).max(200), password }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid token or password" });
  const reset = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(parsed.data.token) } });
  if (!reset || reset.usedAt || reset.expiresAt < new Date()) return res.status(400).json({ error: "Invalid or expired reset token" });
  const passwordHash = await hashPassword(parsed.data.password);
  const done = await prisma.$transaction(async tx => {
    // Serialize confirmations even when they use different links for the same account.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${reset.userId} FOR UPDATE`;
    const used = await tx.passwordResetToken.updateMany({ where: { id: reset.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (used.count !== 1) return false;
    await tx.passwordResetToken.updateMany({ where: { userId: reset.userId, usedAt: null }, data: { usedAt: new Date() } });
    await tx.user.update({ where: { id: reset.userId }, data: { passwordHash } });
    await tx.refreshToken.updateMany({ where: { userId: reset.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return true;
  });
  if (!done) return res.status(400).json({ error: "Invalid or expired reset token" });
  res.json({ message: "Password updated. Sign in with your new password." });
});
app.get("/api/me", requireAuth, async (req, res) => {
  res.json(await prisma.user.findUnique({ where: { id: req.user!.id }, select: { ...publicUser, memberships: { include: { workspace: true } } } }));
});

app.get("/api/invites/preview", async (req, res) => {
  const token = String(req.query.token ?? "");
  const invite = token ? await prisma.invite.findUnique({ where: { tokenHash: hashToken(token) }, include: { workspace: { select: { name: true } } } }) : null;
  if (!invite) return res.status(404).json({ error: "Invalid or expired invite" });
  const hasAccount = !!(await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true } }));
  res.json({ email: invite.email, role: invite.role, workspaceName: invite.workspace.name, hasAccount, expired: invite.expiresAt < new Date(), accepted: !!invite.acceptedAt });
});
app.post("/api/invites/accept", optionalAuth, async (req, res) => {
  const parsed = z.object({ token: z.string().min(1).max(200), name: z.string().trim().min(2).max(80).optional(), password: password.optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid invite details" });
  const invite = await prisma.invite.findUnique({ where: { tokenHash: hashToken(parsed.data.token) } });
  if (!invite) return res.status(404).json({ error: "Invalid or expired invite" });
  if (invite.acceptedAt) return res.status(409).json({ error: "Invite already accepted" });
  if (invite.expiresAt < new Date()) return res.status(410).json({ error: "Invite expired" });
  const existing = await prisma.user.findUnique({ where: { email: invite.email }, select: publicUser });
  // Whoever holds the link may join as a new user; an existing account must prove it is theirs
  if (req.user && req.user.email !== invite.email) return res.status(403).json({ error: "This invite was sent to a different email address" });
  if (existing && !req.user) return res.status(401).json({ error: "Sign in to accept this invite", code: "LOGIN_REQUIRED" });
  const { name, password: newPassword } = parsed.data;
  if (!existing && !(name && newPassword)) return res.status(400).json({ error: "Name and password are required to create your account" });
  const user = await prisma.$transaction(async tx => {
    const claimed = await tx.invite.updateMany({ where: { id: invite.id, tokenHash: hashToken(parsed.data.token), acceptedAt: null, expiresAt: { gt: new Date() } }, data: { acceptedAt: new Date() } });
    if (claimed.count !== 1) throw new HttpError(409, "Invite already accepted");
    const joined = existing ?? await tx.user.create({ data: { email: invite.email, name: name!, passwordHash: await hashPassword(newPassword!) }, select: publicUser });
    const membership = await tx.membership.findUnique({ where: { userId_workspaceId: { userId: joined.id, workspaceId: invite.workspaceId } } });
    // Someone already in the workspace keeps their role: an old invite must never demote an owner
    if (!membership) {
      await tx.membership.create({ data: { workspaceId: invite.workspaceId, userId: joined.id, role: invite.role } });
      await tx.notification.create({ data: { userId: joined.id, workspaceId: invite.workspaceId, type: "workspace.invite", message: "You joined a workspace." } });
    }
    await recordAudit({ workspaceId: invite.workspaceId, actorId: joined.id, action: "invite.accepted", entityType: "Invite", entityId: invite.id, metadata: { email: invite.email, role: invite.role } }, tx);
    return joined;
  });
  res.json({ user, workspaceId: invite.workspaceId, ...(await startSession(req, res, user)) });
});

app.use("/api", requireAuth);
app.use("/api", todayRouter(io));
// Every route carrying a :workspaceId is members-only, whatever it does; role checks are added per route
app.param("workspaceId", workspaceMembership);

app.get("/api/workspaces", async (req, res) => {
  const memberships = await prisma.membership.findMany({ where: { userId: req.user!.id }, include: { workspace: true } });
  res.json(memberships.map(m => ({ ...m.workspace, role: m.role })));
});
app.post("/api/workspaces", async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80), slug: z.string().min(2).max(40).regex(/^[a-z0-9-]+$/) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid workspace details" });
  try {
    const workspace = await prisma.$transaction(async tx => {
      const workspace = await tx.workspace.create({ data: { ...parsed.data, members: { create: { userId: req.user!.id, role: "OWNER" } } } });
      await recordAudit({ workspaceId: workspace.id, actorId: req.user!.id, action: "workspace.created", entityType: "Workspace", entityId: workspace.id }, tx);
      return workspace;
    });
    res.status(201).json(workspace);
  } catch { res.status(409).json({ error: "Workspace slug is already taken" }); }
});

const workspace = "/api/workspaces/:workspaceId";
app.get(workspace, async (req, res) => {
  const ws = await prisma.workspace.findUnique({ where: { id: params(req).workspaceId }, include: { _count: { select: { projects: true, members: true } } } });
  if (!ws) return res.status(404).json({ error: "Workspace not found" });
  res.json(ws);
});
app.patch(workspace, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80).optional(), slug: z.string().min(2).max(40).regex(/^[a-z0-9-]+$/).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid workspace details" });
  try {
    const updated = await prisma.$transaction(async tx => {
      const updated = await tx.workspace.update({ where: { id: params(req).workspaceId }, data: { ...parsed.data } });
      await recordAudit({ workspaceId: updated.id, actorId: req.user!.id, action: "workspace.updated", entityType: "Workspace", entityId: updated.id, metadata: parsed.data }, tx);
      return updated;
    });
    res.json(updated);
  } catch { res.status(409).json({ error: "Workspace slug is already taken" }); }
});
app.get(`${workspace}/members`, async (req, res) => {
  res.json(await prisma.membership.findMany({ where: { workspaceId: params(req).workspaceId }, include: { user: { select: publicUser } }, orderBy: { joinedAt: "asc" } }));
});
app.post(`${workspace}/members`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email(), role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).default("MEMBER") }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid member details" });
  if (!canGrant(res, parsed.data.role)) return res.status(403).json({ error: "Only owners can add admins" });
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email.toLowerCase() }, select: { id: true, email: true } });
  if (!user) return res.status(404).json({ error: "User must register before being added" });
  const member = await prisma.$transaction(async tx => {
    const member = await tx.membership.create({ data: { workspaceId: params(req).workspaceId, userId: user.id, role: parsed.data.role } }).catch(() => null);
    if (!member) throw new HttpError(409, "User is already a member");
    await recordAudit({ workspaceId: params(req).workspaceId, actorId: req.user!.id, action: "member.added", entityType: "Membership", entityId: member.id, metadata: { role: member.role } }, tx);
    await tx.notification.create({ data: { userId: user.id, workspaceId: params(req).workspaceId, type: "workspace.invite", message: "You were added to a workspace." } });
    return member;
  });
  await mailQueue?.add("send-email", { to: user.email, subject: "You were added to a TeamFlow workspace", text: "Sign in to view your workspace." });
  res.status(201).json(member);
});
app.patch(`${workspace}/members/:memberId`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const parsed = z.object({ role: z.nativeEnum(WorkspaceRole) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid role" });
  const { workspaceId, memberId } = params(req);
  const actor = res.locals.membership;
  const outcome = await prisma.$transaction(async tx => {
    const owners = await lockOwners(tx, workspaceId);
    const target = await tx.membership.findUnique({ where: { id: memberId } });
    if (!target || target.workspaceId !== workspaceId) return { status: 404, error: "Member not found" };
    const problem = roleChangeError(actor.role, target.role, parsed.data.role, owners.length);
    if (problem) return { status: 403, error: problem };
    const member = await tx.membership.update({ where: { id: target.id }, data: { role: parsed.data.role } });
    await recordAudit({ workspaceId, actorId: req.user!.id, action: "member.role_changed", entityType: "Membership", entityId: target.id, metadata: { from: target.role, to: parsed.data.role } }, tx);
    return { status: 200, member };
  });
  if ("error" in outcome) return res.status(outcome.status).json({ error: outcome.error });
  res.json(outcome.member);
});
app.delete(`${workspace}/members/:memberId`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const { workspaceId, memberId } = params(req);
  const actor = res.locals.membership;
  const outcome = await prisma.$transaction(async tx => {
    const owners = await lockOwners(tx, workspaceId);
    const target = await tx.membership.findUnique({ where: { id: memberId } });
    if (!target || target.workspaceId !== workspaceId) return { status: 404, error: "Member not found" };
    const problem = memberRemovalError(actor.role, target.role, owners.length);
    if (problem) return { status: 403, error: problem };
    await tx.membership.delete({ where: { id: target.id } });
    await recordAudit({ workspaceId, actorId: req.user!.id, action: "member.removed", entityType: "Membership", entityId: target.id }, tx);
    return { status: 204, userId: target.userId };
  });
  if ("error" in outcome) return res.status(outcome.status).json({ error: outcome.error });
  for (const id of io.sockets.adapter.rooms.get("user:" + outcome.userId) ?? []) {
    const socket = io.sockets.sockets.get(id);
    if (!socket) continue;
    // Cancel any join that read the membership before removal.
    socket.data.membershipRevision++;
    socket.leave("workspace:" + workspaceId);
    socket.emit("workspace:removed", workspaceId);
  }
  res.status(204).send();
});

const inviteRole = z.enum(["ADMIN", "MEMBER", "VIEWER"]).default("MEMBER");
const inviteSelect = { id: true, email: true, role: true, expiresAt: true, createdAt: true };
const inviteMail = (token: string, workspaceName: string) => ({
  subject: `You are invited to ${workspaceName} on TeamFlow`,
  text: `You have been invited to join "${workspaceName}" on TeamFlow. The link is valid for 7 days:\n${webOrigin}/accept-invite?token=${token}`
});
// Granting the admin role is an owner decision
const canGrant = (res: Response, role: string) => role !== "ADMIN" || res.locals.membership.role === "OWNER";

app.get(`${workspace}/invites`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  res.json(await prisma.invite.findMany({ where: { workspaceId: params(req).workspaceId, acceptedAt: null, expiresAt: { gt: new Date() } }, select: inviteSelect, orderBy: { createdAt: "desc" } }));
});
app.post(`${workspace}/invites`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const workspaceId = params(req).workspaceId;
  const parsed = z.object({ email, role: inviteRole }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid invite details" });
  if (!canGrant(res, parsed.data.role)) return res.status(403).json({ error: "Only owners can invite admins" });
  const { email: address, role } = parsed.data;
  const token = newToken();
  const { invite, ws } = await prisma.$transaction(async tx => {
    // A second sender must see the first sender's pending invitation.
    const [ws] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`;
    if (!ws) throw new HttpError(404, "Workspace not found");
    const member = await tx.membership.findFirst({ where: { workspaceId, user: { email: address } } });
    if (member) throw new HttpError(409, "That person is already a member");
    const pending = await tx.invite.findFirst({ where: { workspaceId, email: address, acceptedAt: null, expiresAt: { gt: new Date() } } });
    if (pending) throw new HttpError(409, "An invite for this email is already waiting to be accepted");
    const invite = await tx.invite.create({ data: { tokenHash: hashToken(token), workspaceId, email: address, role, expiresAt: days(7) }, select: inviteSelect });
    await recordAudit({ workspaceId, actorId: req.user!.id, action: "invite.created", entityType: "Invite", entityId: invite.id, metadata: { email: address, role } }, tx);
    return { invite, ws };
  });
  await mailQueue?.add("send-email", { to: address, ...inviteMail(token, ws.name) });
  res.status(201).json(invite);
});
app.post(`${workspace}/invites/:inviteId/resend`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const { workspaceId, inviteId } = params(req);
  const invite = await prisma.invite.findUnique({ where: { id: inviteId }, include: { workspace: { select: { name: true } } } });
  if (!invite || invite.workspaceId !== workspaceId || invite.acceptedAt) return res.status(404).json({ error: "Invite not found" });
  const token = newToken();
  const [updated] = await prisma.invite.updateManyAndReturn({ where: { id: invite.id, tokenHash: invite.tokenHash, acceptedAt: null }, data: { tokenHash: hashToken(token), expiresAt: days(7) }, select: inviteSelect });
  if (!updated) throw new HttpError(409, "Invitation has already changed");
  await mailQueue?.add("send-email", { to: updated.email, ...inviteMail(token, invite.workspace.name) });
  res.json(updated);
});
app.delete(`${workspace}/invites/:inviteId`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const { workspaceId, inviteId } = params(req);
  await prisma.$transaction(async tx => {
    const { count } = await tx.invite.deleteMany({ where: { id: inviteId, workspaceId } });
    if (!count) throw new HttpError(404, "Invite not found");
    await recordAudit({ workspaceId, actorId: req.user!.id, action: "invite.revoked", entityType: "Invite", entityId: inviteId }, tx);
  });
  res.status(204).send();
});

app.get(`${workspace}/projects`, async (req, res) => {
  const page = pageParams(req.query);
  const [total, projects] = await Promise.all([
    prisma.project.count({ where: { workspaceId: params(req).workspaceId } }),
    prisma.project.findMany({ where: { workspaceId: params(req).workspaceId }, include: { _count: { select: { tasks: true } } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: page.skip, take: page.limit })
  ]);
  res.json(paged("projects", projects, total, page));
});
app.post(`${workspace}/projects`, requireRole("OWNER", "ADMIN", "MEMBER"), async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(100), key: z.string().min(2).max(8).regex(/^[A-Z0-9]+$/), description: z.string().max(1000).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid project details" });
  try {
    const project = await prisma.$transaction(async tx => {
      const project = await tx.project.create({ data: { ...parsed.data, workspaceId: params(req).workspaceId } });
      await recordAudit({ workspaceId: params(req).workspaceId, actorId: req.user!.id, action: "project.created", entityType: "Project", entityId: project.id }, tx);
      return project;
    });
    res.status(201).json(project);
  } catch { res.status(409).json({ error: "Project key already exists in this workspace" }); }
});

const project = "/api/projects/:projectId";
// Loads the project only if the caller belongs to its workspace
async function projectFor(req: Request, res: Response) {
  const project = await prisma.project.findUnique({ where: { id: params(req).projectId } });
  if (!project) { res.status(404).json({ error: "Project not found" }); return null; }
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: project.workspaceId } } });
  if (!member) { res.status(403).json({ error: "Project access denied" }); return null; }
  return { project, member };
}
app.get(project, async (req, res) => {
  const found = await projectFor(req, res);
  if (found) res.json({ ...found.project, role: found.member.role });
});
app.patch(project, async (req, res) => {
  const found = await projectFor(req, res);
  if (!found) return;
  if (!["OWNER", "ADMIN"].includes(found.member.role)) return res.status(403).json({ error: "Only workspace admins can edit projects" });
  const parsed = z.object({ name: z.string().trim().min(2).max(100).optional(), key: z.string().min(2).max(8).regex(/^[A-Z0-9]+$/).optional(), description: z.string().max(1000).nullable().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid project details" });
  const updated = await prisma.$transaction(async tx => {
    const updated = await tx.project.update({ where: { id: found.project.id }, data: parsed.data }).catch(() => null);
    if (!updated) throw new HttpError(409, "Project key already exists in this workspace");
    await recordAudit({ workspaceId: found.project.workspaceId, actorId: req.user!.id, action: "project.edited", entityType: "Project", entityId: found.project.id, metadata: parsed.data }, tx);
    return updated;
  });
  res.json(updated);
});
app.delete(project, async (req, res) => {
  const found = await projectFor(req, res);
  if (!found) return;
  if (!["OWNER", "ADMIN"].includes(found.member.role)) return res.status(403).json({ error: "Only workspace admins can delete projects" });
  await prisma.$transaction(async tx => {
    await tx.project.delete({ where: { id: found.project.id } });
    await recordAudit({ workspaceId: found.project.workspaceId, actorId: req.user!.id, action: "project.deleted", entityType: "Project", entityId: found.project.id }, tx);
  });
  res.status(204).send();
});

const assignee = { select: publicUser } as const;
app.get(`${workspace}/my-tasks`, async (req, res) => {
  const page = pageParams(req.query);
  const where = { project: { workspaceId: params(req).workspaceId }, assigneeId: req.user!.id };
  const [total, tasks] = await prisma.$transaction([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where, include: { assignee, project: { select: { id:true, key:true, workspaceId:true } }, _count:{select:{comments:true}} },
      orderBy: [{ projectId:"asc" }, { status:"asc" }, { order:"asc" }, { id:"asc" }],
      skip:page.skip, take:page.limit
    })
  ]);
  res.json(paged("tasks", tasks, total, page));
});

app.get(`${project}/tasks`, async (req, res) => {
  const found = await projectFor(req, res);
  if (!found) return;
  const filter = z.object({
    q: z.string().trim().max(200).optional(), status: z.nativeEnum(TaskStatus).optional(),
    priority: z.nativeEnum(TaskPriority).optional(), assigneeId: z.string().optional()
  }).safeParse(req.query);
  if (!filter.success) return res.status(400).json({ error: "Unknown task status or priority" });
  const page = pageParams(req.query, 20, 200);
  const { q, status, priority, assigneeId } = filter.data;
  const where: Prisma.TaskWhereInput = {
    projectId: found.project.id,
    ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }] } : {}),
    ...(status ? { status } : {}), ...(priority ? { priority } : {}), ...(assigneeId ? { assigneeId } : {})
  };
  const [total, tasks] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.findMany({ where, include: { assignee, _count: { select: { comments: true } } }, orderBy: [{ status: "asc" }, { order: "asc" }, { createdAt: "desc" }], skip: page.skip, take: page.limit })
  ]);
  res.json(paged("tasks", tasks, total, page));
});
app.post(`${project}/tasks`, async (req, res) => {
  const parsed = z.object({ title: z.string().trim().min(2).max(180), description: z.string().max(5000).optional(), priority: z.nativeEnum(TaskPriority).default("MEDIUM"), assigneeId: z.string().optional(), dueDate: z.string().datetime().optional(), labels: z.array(z.string().trim().max(24)).max(8).default([]) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid task details" });
  const found = await projectFor(req, res);
  if (!found) return;
  if (found.member.role === "VIEWER") return res.status(403).json({ error: "Task creation is not permitted" });
  const { dueDate, assigneeId, ...fields } = parsed.data;
  if (assigneeId && !(await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: assigneeId, workspaceId: found.project.workspaceId } } }))) return res.status(400).json({ error: "Assignee must belong to this workspace" });
  // New tasks go to the end of their column
  const task = await prisma.$transaction(async tx => {
    await assertGuestCapacity(tx, req.user!.id, "task");
    await lockProject(tx, found.project.id);
    const last = await tx.task.aggregate({ where: { projectId: found.project.id, status: "TODO" }, _max: { order: true } });
    const task = await tx.task.create({ data: { ...fields, assigneeId, dueDate: dueDate ? new Date(dueDate) : undefined, order: (last._max.order ?? -1) + 1, projectId: found.project.id, creatorId: req.user!.id }, include: { assignee } });
    await recordActivity({ workspaceId: found.project.workspaceId, actorId: req.user!.id, action: "created", entityType: "Task", entityId: task.id, summary: `Created task "${task.title}"` }, tx);
    await recordAudit({ workspaceId: found.project.workspaceId, actorId: req.user!.id, action: "task.created", entityType: "Task", entityId: task.id }, tx);
    return task;
  });
  io.to(`workspace:${found.project.workspaceId}`).emit("task:created", { task });
  res.status(201).json(task);
});

// Serialize position changes within one project, including creates and deletes.
async function lockProject(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${id} FOR UPDATE`;
}

// Loads the task only if the caller belongs to its workspace
async function taskFor(req: Request, res: Response) {
  const task = await prisma.task.findUnique({ where: { id: params(req).taskId }, include: { project: true } });
  if (!task) { res.status(404).json({ error: "Task not found" }); return null; }
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: task.project.workspaceId } } });
  if (!member) { res.status(403).json({ error: "Access denied" }); return null; }
  return { task, member };
}
app.get("/api/tasks/:taskId", async (req, res) => {
  const found = await taskFor(req, res);
  if (!found) return;
  const [comments, activity, members] = await Promise.all([
    prisma.comment.findMany({ where: { taskId: found.task.id }, include: { author: { select: publicUser } }, orderBy: { createdAt: "asc" } }),
    prisma.activity.findMany({ where: { entityType: "Task", entityId: found.task.id }, include: { actor: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.membership.findMany({ where: { workspaceId: found.task.project.workspaceId }, include: { user: { select: publicUser } } })
  ]);
  res.json({ ...found.task, comments, activity, workspaceMembers: members });
});
app.patch("/api/tasks/:taskId", async (req, res) => {
  const found = await taskFor(req, res);
  if (!found) return;
  const { task, member } = found;
  if (member.role === "VIEWER") return res.status(403).json({ error: "Task update is not permitted" });
  const parsed = z.object({
    title: z.string().trim().min(2).max(180).optional(), description: z.string().max(5000).nullable().optional(),
    status: z.nativeEnum(TaskStatus).optional(), priority: z.nativeEnum(TaskPriority).optional(),
    assigneeId: z.string().nullable().optional(), order: z.number().int().min(0).optional(),
    dueDate: z.string().datetime().nullable().optional(), labels: z.array(z.string().trim().max(24)).max(8).optional()
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid task update" });
  const { order, ...fields } = parsed.data;
  if (fields.assigneeId && !(await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: fields.assigneeId, workspaceId: task.project.workspaceId } } }))) return res.status(400).json({ error: "Assignee must belong to this workspace" });
  const workspaceId = task.project.workspaceId;
  const updated = await prisma.$transaction(async tx => {
    let position: number | undefined;
    let movedColumn = false;
    if (order !== undefined || fields.status !== undefined) {
      const projectId = task.projectId;
      await lockProject(tx, projectId);
      const current = await tx.task.findUniqueOrThrow({ where: { id: task.id } });
      const status = fields.status ?? current.status;
      movedColumn = status !== current.status;
      const count = await tx.task.count({ where: { projectId, status } });
      position = Math.min(order ?? (movedColumn ? count : current.order), movedColumn ? count : count - 1);
      if (movedColumn || position > current.order) {
        await tx.task.updateMany({
          where: { projectId, status: current.status, order: { gt: current.order, lte: movedColumn ? undefined : position } },
          data: { order: { decrement: 1 } }
        });
      }
      if (movedColumn || position < current.order) {
        await tx.task.updateMany({
          where: { projectId, status, order: { gte: position, lt: movedColumn ? undefined : current.order } },
          data: { order: { increment: 1 } }
        });
      }
    }
    const completedAt = movedColumn ? (fields.status === "DONE" ? new Date() : null) : undefined;
    const saved = await tx.task.update({ where: { id: task.id }, data: { ...fields, order: position, completedAt }, include: { assignee } });
    const summary = movedColumn ? "Moved task to " + saved.status.replace("_", " ").toLowerCase()
      : order !== undefined ? "Reordered task" : "Updated task " + saved.title;
    await recordActivity({ workspaceId, actorId: req.user!.id, action: "updated", entityType: "Task", entityId: task.id, summary }, tx);
    await recordAudit({ workspaceId, actorId: req.user!.id, action: "task.updated", entityType: "Task", entityId: task.id, metadata: parsed.data }, tx);
    return saved;
  });
  io.to(`workspace:${workspaceId}`).emit("task:updated", { task: updated });
  res.json(updated);
});
app.delete("/api/tasks/:taskId", async (req, res) => {
  const found = await taskFor(req, res);
  if (!found) return;
  if (!["OWNER", "ADMIN"].includes(found.member.role)) return res.status(403).json({ error: "Only workspace admins can delete tasks" });
  await prisma.$transaction(async tx => {
    await lockProject(tx, found.task.projectId);
    const removed = await tx.task.delete({ where: { id: found.task.id } });
    await tx.task.updateMany({
      where: { projectId: removed.projectId, status: removed.status, order: { gt: removed.order } },
      data: { order: { decrement: 1 } }
    });
    await recordAudit({ workspaceId: found.task.project.workspaceId, actorId: req.user!.id, action: "task.deleted", entityType: "Task", entityId: found.task.id }, tx);
  });
  io.to(`workspace:${found.task.project.workspaceId}`).emit("task:deleted", { taskId: found.task.id });
  res.status(204).send();
});

app.get("/api/tasks/:taskId/comments", async (req, res) => {
  const found = await taskFor(req, res);
  if (!found) return;
  res.json(await prisma.comment.findMany({ where: { taskId: found.task.id }, include: { author: { select: publicUser } }, orderBy: { createdAt: "asc" } }));
});
app.post("/api/tasks/:taskId/comments", async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(1).max(3000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Comment cannot be empty" });
  const found = await taskFor(req, res);
  if (!found) return;
  if (found.member.role === "VIEWER") return res.status(403).json({ error: "Commenting is not permitted" });
  const comment = await prisma.$transaction(async tx => {
    await assertGuestCapacity(tx, req.user!.id, "comment");
    const comment = await tx.comment.create({ data: { ...parsed.data, taskId: found.task.id, authorId: req.user!.id }, include: { author: { select: publicUser } } });
    await recordActivity({ workspaceId: found.task.project.workspaceId, actorId: req.user!.id, action: "commented", entityType: "Task", entityId: found.task.id, summary: `Commented on "${found.task.title}"` }, tx);
    return comment;
  });
  io.to(`workspace:${found.task.project.workspaceId}`).emit("task:comment", { taskId: found.task.id, comment });
  res.status(201).json(comment);
});

app.get(`${workspace}/notifications`, async (req, res) => {
  res.json(await prisma.notification.findMany({ where: { workspaceId: params(req).workspaceId, userId: req.user!.id }, orderBy: { createdAt: "desc" }, take: 50 }));
});
app.patch("/api/notifications/:notificationId/read", async (req, res) => {
  const notification = await prisma.notification.findFirst({ where: { id: params(req).notificationId, userId: req.user!.id } });
  if (!notification) return res.status(404).json({ error: "Notification not found" });
  res.json(await prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() } }));
});
app.get(`${workspace}/activity`, async (req, res) => {
  const page = pageParams(req.query, 50);
  const [total, activities] = await Promise.all([
    prisma.activity.count({ where: { workspaceId: params(req).workspaceId } }),
    prisma.activity.findMany({ where: { workspaceId: params(req).workspaceId }, include: { actor: { select: { name: true } } }, orderBy: { createdAt: "desc" }, skip: page.skip, take: page.limit })
  ]);
  res.json(paged("activities", activities, total, page));
});
app.get(`${workspace}/audit-logs`, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const page = pageParams(req.query, 50);
  const [total, auditLogs] = await Promise.all([
    prisma.auditLog.count({ where: { workspaceId: params(req).workspaceId } }),
    prisma.auditLog.findMany({ where: { workspaceId: params(req).workspaceId }, orderBy: { createdAt: "desc" }, skip: page.skip, take: page.limit })
  ]);
  res.json(paged("auditLogs", auditLogs, total, page));
});
app.get(`${workspace}/analytics`, async (req, res) => {
  const projects = await prisma.project.findMany({ where: { workspaceId: params(req).workspaceId }, select: { id: true } });
  const projectIds = projects.map(p => p.id);
  const [total, byStatus, byPriority, overdue, members] = await Promise.all([
    prisma.task.count({ where: { projectId: { in: projectIds } } }),
    prisma.task.groupBy({ by: ["status"], where: { projectId: { in: projectIds } }, _count: true }),
    prisma.task.groupBy({ by: ["priority"], where: { projectId: { in: projectIds } }, _count: true }),
    prisma.task.count({ where: { projectId: { in: projectIds }, dueDate: { lt: new Date(calendarDate(new Date(), String(req.query.timeZone ?? "UTC"))) }, status: { not: "DONE" } } }),
    prisma.membership.count({ where: { workspaceId: params(req).workspaceId } })
  ]);
  res.json({ totalTasks: total, overdueTasks: overdue, memberCount: members, byStatus, byPriority });
});

app.use((_req, res) => res.status(404).json({ error: "Not found" }));
// Express forwards rejected handlers here; answer every failure as JSON
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError && err.status === 429) res.set("Retry-After", "60");
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") return res.status(404).json({ error: "Not found" });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return res.status(409).json({ error: "That already exists" });
  const failure = err as { status?: number; type?: string };
  const status = typeof failure.status === "number" ? failure.status : 500;
  if (status >= 500) console.error(err);
  const message = status >= 500 ? "Internal server error" : failure.type === "entity.parse.failed" ? "Request body must be valid JSON" : err instanceof Error ? err.message : "Request failed";
  res.status(status).json({ error: message });
});

io.use(async (socket, next) => {
  try {
    const userId = verifyAccessToken(String(socket.handshake.auth.token ?? ""));
    const user = userId ? await sessionUser(userId) : null;
    if (!user) return next(new Error("Unauthorized"));
    socket.data.userId = user.id;
    socket.data.expiresAt = user.guestExpiresAt?.getTime();
    next();
  } catch { next(new Error("Unauthorized")); }
});
io.on("connection", socket => {
  if (socket.data.expiresAt) {
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.expiresAt - Date.now()));
    socket.once("disconnect", () => clearTimeout(expiry));
  }
  socket.data.membershipRevision = 0;
  socket.join("user:" + socket.data.userId);
  socket.on("workspace:join", async (workspaceId: string) => {
    if (typeof workspaceId !== "string") return;
    const revision = socket.data.membershipRevision;
    try {
      if (isDemo && (await sessionUser(socket.data.userId))?.guestWorkspaceId !== workspaceId) return;
      const membership = await prisma.membership.findUnique({
        where: { userId_workspaceId: { userId: socket.data.userId, workspaceId } }
      });
      if (socket.data.expiresAt && socket.data.expiresAt <= Date.now()) return socket.disconnect(true);
      if (socket.connected && membership && revision === socket.data.membershipRevision) socket.join("workspace:" + workspaceId);
    } catch { socket.disconnect(); }
  });
});

export { app, httpServer, io };
export default httpServer;

if (env.NODE_ENV !== "test" && !process.env.VERCEL) {
  if (isDemo) {
    const cleanup = () => purgeGuests().catch(() => console.error("Failed to clean expired demos"));
    await cleanup();
    setInterval(cleanup, 3_600_000).unref();
  }
  httpServer.listen(env.PORT, () => console.log(`TeamFlow API listening on :${env.PORT}`));
}
