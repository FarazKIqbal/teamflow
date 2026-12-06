import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { z } from "zod";
import { prisma } from "./db.js";
import { requireAuth, hashPassword, verifyPassword, signAccessToken, accessSecret } from "./auth.js";
import { workspaceMembership, requireRole } from "./permissions.js";
import { recordActivity, recordAudit } from "./audit.js";
import { mailQueue } from "./queue.js";

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" }));
app.use(express.json({ limit: "1mb" }));
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }));
app.use("/api/invites/accept", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }));
app.get("/health", (_req, res) => res.json({ status: "ok", service: "teamflow-api" }));
app.get("/api/docs", (_req, res) => res.json({ openapi: "3.1.0", documentation: "See docs/openapi.yaml" }));

app.post("/api/auth/register", async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).max(80), email: z.string().email(), password: z.string().min(10).max(100) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid registration details", details: parsed.error.flatten() });
  try {
    const user = await prisma.user.create({ data: { ...parsed.data, passwordHash: await hashPassword(parsed.data.password) }, select: { id: true, name: true, email: true } });
    return res.status(201).json({ user, accessToken: signAccessToken(user) });
  } catch { return res.status(409).json({ error: "Email is already registered" }); }
});
app.post("/api/auth/login", async (req, res) => {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid credentials" });
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) return res.status(401).json({ error: "Email or password is incorrect" });
  return res.json({ user: { id: user.id, name: user.name, email: user.email }, accessToken: signAccessToken(user) });
});
app.get("/api/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, name: true, email: true, memberships: { include: { workspace: true } } } });
  res.json(user);
});

app.use("/api", requireAuth);

app.get("/api/workspaces", async (req, res) => {
  const memberships = await prisma.membership.findMany({ where: { userId: req.user!.id }, include: { workspace: true } });
  res.json(memberships.map(m => ({ ...m.workspace, role: m.role })));
});
app.post("/api/workspaces", async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).max(80), slug: z.string().min(2).max(40).regex(/^[a-z0-9-]+$/) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid workspace details" });
  try {
    const workspace = await prisma.workspace.create({ data: { ...parsed.data, members: { create: { userId: req.user!.id, role: "OWNER" } } } });
    await recordAudit({ workspaceId: workspace.id, actorId: req.user!.id, action: "workspace.created", entityType: "Workspace", entityId: workspace.id });
    res.status(201).json(workspace);
  } catch { res.status(409).json({ error: "Workspace slug is already taken" }); }
});

const workspace = "/api/workspaces/:workspaceId";
app.get(`${workspace}/members`, requireAuth, workspaceMembership, async (req, res) => {
  const members = await prisma.membership.findMany({ where: { workspaceId: req.params.workspaceId }, include: { user: { select: { id: true, name: true, email: true } } } });
  res.json(members);
});
app.post(`${workspace}/members`, requireAuth, workspaceMembership, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const parsed = z.object({ email: z.string().email(), role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).default("MEMBER") }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid member details" });
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user) return res.status(404).json({ error: "User must register before being added" });
  const member = await prisma.membership.create({ data: { workspaceId: req.params.workspaceId, userId: user.id, role: parsed.data.role } }).catch(() => null);
  if (!member) return res.status(409).json({ error: "User is already a member" });
  await recordAudit({ workspaceId: req.params.workspaceId, actorId: req.user!.id, action: "member.added", entityType: "Membership", entityId: member.id, metadata: { role: member.role } });
  await prisma.notification.create({ data: { userId: user.id, workspaceId: req.params.workspaceId, type: "workspace.invite", message: "You were added to a workspace." } });
  await mailQueue.add("send-email", { to: user.email, subject: "You were added to a TeamFlow workspace", text: "Sign in to view your workspace." });
  res.status(201).json(member);
});

app.patch(`${workspace}/members/:memberId`, requireAuth, workspaceMembership, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const { memberId } = req.params;
  const parsed = z.object({ role: z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid role" });
  const target = await prisma.membership.findUnique({ where: { id: memberId } });
  if (!target || target.workspaceId !== req.params.workspaceId) return res.status(404).json({ error: "Member not found" });
  const actor = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: req.params.workspaceId } } });
  const targetRole = String(target.role);
  if (targetRole === "OWNER") return res.status(403).json({ error: "Cannot change owner role" });
  const newRole: string = parsed.data.role;
  const actorRole: string = String(actor!.role);
  const canPromote = actorRole !== "ADMIN" || newRole !== "OWNER";
  if (!canPromote) return res.status(403).json({ error: "Admins cannot promote to owner" });
  const ownerCount = await prisma.membership.count({ where: { workspaceId: req.params.workspaceId, role: "OWNER" } });
  const canModifyOwner = actorRole === "OWNER" || targetRole !== "OWNER";
  if (!canModifyOwner) return res.status(403).json({ error: "Only owners can modify owner" });
  const updated = await prisma.membership.update({ where: { id: memberId }, data: { role: parsed.data.role } });
  await recordAudit({ workspaceId: req.params.workspaceId, actorId: req.user!.id, action: "member.role_changed", entityType: "Membership", entityId: memberId, metadata: { from: target.role, to: parsed.data.role } });
  res.json(updated);
});

app.delete(`${workspace}/members/:memberId`, requireAuth, workspaceMembership, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const { memberId } = req.params;
  const target = await prisma.membership.findUnique({ where: { id: memberId } });
  if (!target || target.workspaceId !== req.params.workspaceId) return res.status(404).json({ error: "Member not found" });
  const actor = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: req.params.workspaceId } } });
  if (target.role === "OWNER") {
    const ownerCount = await prisma.membership.count({ where: { workspaceId: req.params.workspaceId, role: "OWNER" } });
    if (ownerCount <= 1) return res.status(403).json({ error: "Cannot remove the last owner" });
  }
  if (actor!.role === "ADMIN" && target.role === "OWNER") return res.status(403).json({ error: "Admins cannot remove owners" });
  await prisma.membership.delete({ where: { id: memberId } });
  await recordAudit({ workspaceId: req.params.workspaceId, actorId: req.user!.id, action: "member.removed", entityType: "Membership", entityId: memberId });
  res.status(204).send();
});

app.post(`${workspace}/invites`, requireAuth, workspaceMembership, requireRole("OWNER", "ADMIN"), async (req, res) => {
  const parsed = z.object({ email: z.string().email(), role: z.enum(["ADMIN", "MEMBER", "VIEWER"]).default("MEMBER") }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid invite details" });
  // Role is already constrained to ADMIN/MEMBER/VIEWER by the schema, so OWNER check is redundant
  const existingUser = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b => b.toString(16).padStart(2, "0")).join("");
  const tokenHash = await import("crypto").then(c => c.createHash("sha256").update(token).digest("hex"));
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const invite = await prisma.invite.create({ data: { tokenHash, workspaceId: req.params.workspaceId, email: parsed.data.email, role: parsed.data.role, expiresAt } });
  await recordAudit({ workspaceId: req.params.workspaceId, actorId: req.user!.id, action: "invite.created", entityType: "Invite", entityId: invite.id, metadata: { email: parsed.data.email, role: parsed.data.role } });
  const inviteUrl = `${process.env.WEB_ORIGIN ?? "http://localhost:3000"}/accept-invite?token=${token}`;
  await mailQueue.add("send-email", { to: parsed.data.email, subject: "Invitation to join TeamFlow workspace", text: `You've been invited to join a workspace. Accept here: ${inviteUrl}` });
  res.status(201).json({ id: invite.id, email: invite.email, role: invite.role, expiresAt: invite.expiresAt });
});

app.post("/api/invites/accept", async (req, res) => {
  const parsed = z.object({ token: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid token" });
  const tokenHash = await import("crypto").then(c => c.createHash("sha256").update(parsed.data.token).digest("hex"));
  const invite = await prisma.invite.findUnique({ where: { tokenHash } });
  if (!invite) return res.status(404).json({ error: "Invalid or expired invite" });
  if (invite.acceptedAt) return res.status(409).json({ error: "Invite already accepted" });
  if (invite.expiresAt < new Date()) return res.status(410).json({ error: "Invite expired" });
  let user = await prisma.user.findUnique({ where: { email: invite.email } });
  if (!user) {
    user = await prisma.user.create({ data: { email: invite.email, name: invite.email.split("@")[0], passwordHash: await import("./auth.js").then(m => m.hashPassword(Math.random().toString(36).slice(2))) } });
  }
  await prisma.membership.create({ data: { workspaceId: invite.workspaceId, userId: user.id, role: invite.role } }).catch(() => null);
  await prisma.invite.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } });
  await recordAudit({ workspaceId: invite.workspaceId, actorId: user.id, action: "invite.accepted", entityType: "Invite", entityId: invite.id, metadata: { email: invite.email, role: invite.role } });
  await prisma.notification.create({ data: { userId: user.id, workspaceId: invite.workspaceId, type: "workspace.invite", message: "You joined a workspace." } });
  const accessToken = await import("./auth.js").then(m => m.signAccessToken(user));
  res.json({ user: { id: user.id, name: user.name, email: user.email }, accessToken });
});

app.get(`${workspace}/projects`, requireAuth, workspaceMembership, async (req, res) => {
  res.json(await prisma.project.findMany({ where: { workspaceId: req.params.workspaceId }, include: { _count: { select: { tasks: true } } }, orderBy: { createdAt: "desc" } }));
});
app.post(`${workspace}/projects`, requireAuth, workspaceMembership, requireRole("OWNER", "ADMIN", "MEMBER"), async (req, res) => {
  const parsed = z.object({ name: z.string().min(2).max(100), key: z.string().min(2).max(8).regex(/^[A-Z0-9]+$/), description: z.string().max(1000).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid project details" });
  try {
    const project = await prisma.project.create({ data: { ...parsed.data, workspaceId: req.params.workspaceId } });
    await recordAudit({ workspaceId: req.params.workspaceId, actorId: req.user!.id, action: "project.created", entityType: "Project", entityId: project.id });
    res.status(201).json(project);
  } catch { res.status(409).json({ error: "Project key already exists in this workspace" }); }
});

app.get("/api/projects/:projectId/tasks", requireAuth, async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: req.params.projectId } });
  if (!project) return res.status(404).json({ error: "Project not found" });
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: project.workspaceId } } });
  if (!member) return res.status(403).json({ error: "Project access denied" });
  const q = String(req.query.q ?? "");
  const status = String(req.query.status ?? "");
  const priority = String(req.query.priority ?? "");
  const tasks = await prisma.task.findMany({
    where: { projectId: project.id, ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }] } : {}),
      ...(status ? { status: status as any } : {}), ...(priority ? { priority: priority as any } : {}) },
    include: { assignee: { select: { id: true, name: true, email: true } }, _count: { select: { comments: true } } },
    orderBy: [{ status: "asc" }, { order: "asc" }, { createdAt: "desc" }]
  });
  res.json(tasks);
});
app.post("/api/projects/:projectId/tasks", requireAuth, async (req, res) => {
  const parsed = z.object({ title: z.string().min(2).max(180), description: z.string().max(5000).optional(), priority: z.enum(["LOW","MEDIUM","HIGH","URGENT"]).default("MEDIUM"), assigneeId: z.string().optional(), dueDate: z.string().datetime().optional(), labels: z.array(z.string().max(24)).max(8).default([]) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid task details" });
  const project = await prisma.project.findUnique({ where: { id: req.params.projectId } });
  if (!project) return res.status(404).json({ error: "Project not found" });
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: project.workspaceId } } });
  if (!member || member.role === "VIEWER") return res.status(403).json({ error: "Task creation is not permitted" });
  if (parsed.data.assigneeId) {
    const assignee = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: parsed.data.assigneeId, workspaceId: project.workspaceId } } });
    if (!assignee) return res.status(400).json({ error: "Assignee must belong to this workspace" });
  }
  const task = await prisma.task.create({ data: { ...parsed.data, dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : undefined, projectId: project.id, creatorId: req.user!.id } });
  await recordActivity({ workspaceId: project.workspaceId, actorId: req.user!.id, action: "created", entityType: "Task", entityId: task.id, summary: `Created task "${task.title}"` });
  await recordAudit({ workspaceId: project.workspaceId, actorId: req.user!.id, action: "task.created", entityType: "Task", entityId: task.id });
  io.to(`workspace:${project.workspaceId}`).emit("task:created", { task });
  res.status(201).json(task);
});
app.patch("/api/tasks/:taskId", requireAuth, async (req, res) => {
  const task = await prisma.task.findUnique({ where: { id: req.params.taskId }, include: { project: true } });
  if (!task) return res.status(404).json({ error: "Task not found" });
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: task.project.workspaceId } } });
  if (!member || member.role === "VIEWER") return res.status(403).json({ error: "Task update is not permitted" });
  const parsed = z.object({ title: z.string().min(2).max(180).optional(), description: z.string().max(5000).nullable().optional(), status: z.enum(["BACKLOG","TODO","IN_PROGRESS","IN_REVIEW","DONE"]).optional(), priority: z.enum(["LOW","MEDIUM","HIGH","URGENT"]).optional(), assigneeId: z.string().nullable().optional(), order: z.number().int().optional(), dueDate: z.string().datetime().nullable().optional(), labels: z.array(z.string().max(24)).max(8).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid task update" });
  const data: any = { ...parsed.data };
  if (typeof data.dueDate === "string") data.dueDate = new Date(data.dueDate);
  if (data.assigneeId) {
    const assignee = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: data.assigneeId, workspaceId: task.project.workspaceId } } });
    if (!assignee) return res.status(400).json({ error: "Assignee must belong to this workspace" });
  }
  const updated = await prisma.task.update({ where: { id: task.id }, data, include: { assignee: { select: { id: true, name: true } } } });
  await recordActivity({ workspaceId: task.project.workspaceId, actorId: req.user!.id, action: "updated", entityType: "Task", entityId: task.id, summary: `Updated task "${updated.title}"` });
  await recordAudit({ workspaceId: task.project.workspaceId, actorId: req.user!.id, action: "task.updated", entityType: "Task", entityId: task.id, metadata: parsed.data });
  io.to(`workspace:${task.project.workspaceId}`).emit("task:updated", { task: updated });
  res.json(updated);
});
app.delete("/api/tasks/:taskId", requireAuth, async (req, res) => {
  const task = await prisma.task.findUnique({ where: { id: req.params.taskId }, include: { project: true } });
  if (!task) return res.status(404).json({ error: "Task not found" });
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: task.project.workspaceId } } });
  if (!member || !["OWNER","ADMIN"].includes(member.role)) return res.status(403).json({ error: "Only workspace admins can delete tasks" });
  await prisma.task.delete({ where: { id: task.id } });
  await recordAudit({ workspaceId: task.project.workspaceId, actorId: req.user!.id, action: "task.deleted", entityType: "Task", entityId: task.id });
  io.to(`workspace:${task.project.workspaceId}`).emit("task:deleted", { taskId: task.id });
  res.status(204).send();
});

app.get("/api/tasks/:taskId/comments", requireAuth, async (req, res) => {
  const task = await prisma.task.findUnique({ where: { id: req.params.taskId }, include: { project: true } });
  if (!task) return res.status(404).json({ error: "Task not found" });
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: task.project.workspaceId } } });
  if (!member) return res.status(403).json({ error: "Access denied" });
  res.json(await prisma.comment.findMany({ where: { taskId: task.id }, include: { author: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }));
});
app.post("/api/tasks/:taskId/comments", requireAuth, async (req, res) => {
  const parsed = z.object({ body: z.string().min(1).max(3000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Comment cannot be empty" });
  const task = await prisma.task.findUnique({ where: { id: req.params.taskId }, include: { project: true } });
  if (!task) return res.status(404).json({ error: "Task not found" });
  const member = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: req.user!.id, workspaceId: task.project.workspaceId } } });
  if (!member || member.role === "VIEWER") return res.status(403).json({ error: "Commenting is not permitted" });
  const comment = await prisma.comment.create({ data: { ...parsed.data, taskId: task.id, authorId: req.user!.id }, include: { author: { select: { id: true, name: true } } } });
  await recordActivity({ workspaceId: task.project.workspaceId, actorId: req.user!.id, action: "commented", entityType: "Task", entityId: task.id, summary: `Commented on "${task.title}"` });
  res.status(201).json(comment);
});

app.get(`${workspace}/notifications`, requireAuth, workspaceMembership, async (req, res) => {
  res.json(await prisma.notification.findMany({ where: { workspaceId: req.params.workspaceId, userId: req.user!.id }, orderBy: { createdAt: "desc" }, take: 50 }));
});
app.patch("/api/notifications/:notificationId/read", requireAuth, async (req, res) => {
  const notification = await prisma.notification.findFirst({ where: { id: req.params.notificationId, userId: req.user!.id } });
  if (!notification) return res.status(404).json({ error: "Notification not found" });
  res.json(await prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() } }));
});
app.get(`${workspace}/activity`, requireAuth, workspaceMembership, async (req, res) => {
  res.json(await prisma.activity.findMany({ where: { workspaceId: req.params.workspaceId }, include: { actor: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 100 }));
});
app.get(`${workspace}/audit-logs`, requireAuth, workspaceMembership, requireRole("OWNER", "ADMIN"), async (req, res) => {
  res.json(await prisma.auditLog.findMany({ where: { workspaceId: req.params.workspaceId }, orderBy: { createdAt: "desc" }, take: 200 }));
});
app.get(`${workspace}/analytics`, requireAuth, workspaceMembership, async (req, res) => {
  const projects = await prisma.project.findMany({ where: { workspaceId: req.params.workspaceId }, select: { id: true } });
  const projectIds = projects.map(p => p.id);
  const [total, byStatus, byPriority, overdue, members] = await Promise.all([
    prisma.task.count({ where: { projectId: { in: projectIds } } }),
    prisma.task.groupBy({ by: ["status"], where: { projectId: { in: projectIds } }, _count: true }),
    prisma.task.groupBy({ by: ["priority"], where: { projectId: { in: projectIds } }, _count: true }),
    prisma.task.count({ where: { projectId: { in: projectIds }, dueDate: { lt: new Date() }, status: { not: "DONE" } } }),
    prisma.membership.count({ where: { workspaceId: req.params.workspaceId } })
  ]);
  res.json({ totalTasks: total, overdueTasks: overdue, memberCount: members, byStatus, byPriority });
});

const httpServer = createServer(app);
export const io = new Server(httpServer, { cors: { origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" } });
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error("Authentication required"));
    const jwt = await import("jsonwebtoken");
    const payload = jwt.default.verify(token, accessSecret) as { sub: string };
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true } });
    if (!user) return next(new Error("Invalid user"));
    socket.data.userId = user.id;
    next();
  } catch { next(new Error("Unauthorized")); }
});
io.on("connection", socket => {
  socket.on("workspace:join", async (workspaceId: string) => {
    const membership = await prisma.membership.findUnique({ where: { userId_workspaceId: { userId: socket.data.userId, workspaceId } } });
    if (membership) socket.join(`workspace:${workspaceId}`);
  });
});
const port = Number(process.env.PORT ?? 4000);
httpServer.listen(port, () => console.log(`TeamFlow API listening on :${port}`));
