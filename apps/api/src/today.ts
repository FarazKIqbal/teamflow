import { Router, type Request, type Response } from "express";
import type { Server } from "socket.io";
import { Prisma, TaskPriority, type PersonalTask } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./db.js";
import { publicUser } from "./auth.js";
import { recordActivity, recordAudit } from "./audit.js";
import { assertGuestCapacity } from "./demo.js";
import { HttpError } from "./errors.js";

function dayFormatter(timeZone: string) {
  if (!timeZone || timeZone.length > 100 || /^[+-]/.test(timeZone)) throw new HttpError(400, "Invalid time zone");
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    throw new HttpError(400, "Invalid time zone");
  }
}

export function calendarDate(date: Date, timeZone: string) {
  return dayFormatter(timeZone).format(date);
}

export function classify(date: string, due: string | null, plan: string | null, done: boolean, completion: string | null) {
  const review = Boolean(!done && plan && plan < date);
  if (done) return { review, group: completion === date ? "completed" : null };
  if (due && due < date) return { review, group: "overdue" };
  if (due === date) return { review, group: "today" };
  return { review, group: plan && plan <= date ? "planned" : null };
}

const calendarDay = z.string().date().refine(value => !value.startsWith("0000")).transform(value => new Date(value));
const fields = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().max(5000).nullable().optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  dueDate: calendarDay.nullable().optional(),
  completed: z.boolean().optional()
}).strict();

async function dailyList(userId: string, zone: string) {
  const formatter = dayFormatter(zone);
  const date = formatter.format(new Date());
  const plans = { where: { userId }, select: { plannedFor: true } };
  const [personal, shared] = await prisma.$transaction([
    prisma.personalTask.findMany({ where: { ownerId: userId }, include: { plans }, orderBy: { createdAt: "desc" } }),
    prisma.task.findMany({
      where: { assigneeId: userId, project: { workspace: { members: { some: { userId } } } } },
      include: { plans, project: { include: { workspace: { include: {
        members: { where: { userId }, select: { role: true } }
      } } } } },
      orderBy: { createdAt: "desc" }
    })
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  function item(task: typeof personal[number] | typeof shared[number]) {
    const project = "project" in task ? task.project : null;
    const status = "status" in task ? task.status : task.completedAt ? "DONE" : "TODO";
    // Picker deadlines and plans are calendar dates, only completions are instants.
    const dueDate = task.dueDate?.toISOString().slice(0, 10) ?? null;
    const plannedFor = task.plans[0]?.plannedFor.toISOString().slice(0, 10) ?? null;
    const { id, title, description, priority, completedAt } = task;
    return {
      source: project ? "task" : "personal", id, title, description, priority, status, dueDate, plannedFor, completedAt,
      version: project ? null : task.updatedAt.toISOString(),
      projectId: project?.id ?? null, projectName: project?.name ?? null,
      workspaceId: project?.workspaceId ?? null, workspaceName: project?.workspace.name ?? null,
      canEdit: project?.workspace.members[0].role !== "VIEWER",
      ...classify(date, dueDate, plannedFor, status === "DONE", completedAt && formatter.format(completedAt))
    };
  }
  const groups = ["overdue", "today", "planned", "completed", null];
  const items = [...personal, ...shared].map(item).sort((a, b) =>
    groups.indexOf(a.group) - groups.indexOf(b.group) || (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"));
  return { date, items };
}

async function lockPersonal(tx: Prisma.TransactionClient, ownerId: string, id: string) {
  const [task] = await tx.$queryRaw<PersonalTask[]>`SELECT * FROM "PersonalTask"
    WHERE id = ${id} AND "ownerId" = ${ownerId} FOR UPDATE`;
  if (!task) throw new HttpError(404, "Inbox task not found");
  return task;
}

export function todayRouter(io: Server) {
  const router = Router();
  router.use(["/today", "/inbox", "/me/plans"], (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });

  router.get("/today", async (req, res) => {
    if (typeof req.query.timeZone !== "string") throw new HttpError(400, "Time zone required");
    res.json(await dailyList(req.user!.id, req.query.timeZone));
  });

  router.get("/inbox", async (req, res) => {
    res.json(await prisma.personalTask.findMany({ where: { ownerId: req.user!.id }, orderBy: { createdAt: "desc" } }));
  });

  router.post("/inbox", async (req, res) => {
    const parsed = fields.extend({ plannedFor: calendarDay.optional() }).safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, "Invalid inbox details");
    const { completed, plannedFor, ...data } = parsed.data;
    const ownerId = req.user!.id;
    const task = await prisma.$transaction(async tx => {
      await assertGuestCapacity(tx, ownerId, "task");
      return tx.personalTask.create({ data: {
        ...data, ownerId, completedAt: completed ? new Date() : null,
        plans: plannedFor ? { create: { userId: ownerId, plannedFor } } : undefined
      } });
    });
    res.status(201).json(task);
  });

  router.patch("/inbox/:id", async (req, res) => {
    const parsed = fields.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) throw new HttpError(400, "Invalid inbox details");
    const { completed, ...data } = parsed.data;
    res.json(await prisma.$transaction(async tx => {
      const task = await lockPersonal(tx, req.user!.id, req.params.id);
      const completedAt = completed === undefined ? undefined : completed ? task.completedAt ?? new Date() : null;
      // Even consecutive edits within the same millisecond must invalidate a move preview.
      const updatedAt = new Date(Math.max(Date.now(), task.updatedAt.getTime() + 1));
      return tx.personalTask.update({ where: { id: task.id }, data: { ...data, completedAt, updatedAt } });
    }));
  });

  router.delete("/inbox/:id", async (req, res) => {
    await prisma.personalTask.delete({ where: { id: req.params.id, ownerId: req.user!.id } });
    res.json({ ok: true });
  });

  const plan = router.route("/me/plans/:source/:id");
  plan.put(savePlan).delete(savePlan);
  async function savePlan(req: Request, res: Response) {
    const params = z.object({ source: z.enum(["personal", "task"]), id: z.string() }).safeParse(req.params);
    if (!params.success) throw new HttpError(400, "Invalid plan target");
    const { source, id } = params.data;
    const userId = req.user!.id;
    const body = z.object({ plannedFor: calendarDay }).strict().safeParse(req.body);
    if (req.method === "PUT" && !body.success) throw new HttpError(400, "Invalid plan date");
    const plannedFor = req.method === "PUT" ? body.data?.plannedFor : undefined;
    res.json(await prisma.$transaction(async tx => {
      if (source === "personal") await lockPersonal(tx, userId, id);
      else {
        const targets = await tx.$queryRaw<{ id: string }[]>`SELECT t.id FROM "Task" t
          JOIN "Project" p ON p.id = t."projectId"
          JOIN "Membership" m ON m."workspaceId" = p."workspaceId"
          WHERE t.id = ${id} AND t."assigneeId" = ${userId} AND m."userId" = ${userId}
          FOR UPDATE OF t FOR SHARE OF m`;
        if (!targets.length) throw new HttpError(404, "Assignment not found");
      }
      const target = source === "personal" ? { personalTaskId: id, userId } : { taskId: id, userId };
      if (!plannedFor) {
        await tx.dailyPlan.deleteMany({ where: target });
        return { ok: true };
      }
      return tx.dailyPlan.upsert({
        where: source === "personal" ? { userId_personalTaskId: { userId, personalTaskId: id } }
          : { userId_taskId: { userId, taskId: id } },
        create: { ...target, plannedFor }, update: { plannedFor }
      });
    }));
  }

  router.post("/inbox/:id/move", async (req, res) => {
    const parsed = z.object({ projectId: z.string().min(1), version: z.string().datetime() }).strict().safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, "Project and task version required");
    const { projectId, version } = parsed.data;
    const userId = req.user!.id;
    const { task, workspaceId } = await prisma.$transaction(async tx => {
      const source = await lockPersonal(tx, userId, req.params.id);
      if (source.updatedAt.toISOString() !== version) {
        throw new HttpError(409, "This task changed. Review the latest details before sharing.");
      }
      // Serialize with board positions and hold the permission check until commit.
      const [project] = await tx.$queryRaw<{ workspaceId: string }[]>`
        SELECT p."workspaceId" FROM "Project" p JOIN "Membership" m ON p."workspaceId" = m."workspaceId"
        WHERE p.id = ${projectId} AND m."userId" = ${userId} AND m.role != 'VIEWER'
        FOR UPDATE OF p FOR SHARE OF m`;
      if (!project) throw new HttpError(403, "Task creation is not permitted");
      const { title, description, priority, dueDate, completedAt } = source;
      const status = completedAt ? "DONE" : "TODO";
      const last = await tx.task.aggregate({ where: { projectId, status }, _max: { order: true } });
      const task = await tx.task.create({
        data: { projectId, title, description, priority, dueDate, status, completedAt,
          creatorId: userId, assigneeId: userId, order: (last._max.order ?? -1) + 1 },
        include: { assignee: { select: publicUser } }
      });
      await tx.dailyPlan.updateMany({
        where: { userId, personalTaskId: source.id }, data: { personalTaskId: null, taskId: task.id }
      });
      await tx.personalTask.delete({ where: { id: source.id } });
      const event = { workspaceId: project.workspaceId, actorId: userId, entityType: "Task", entityId: task.id };
      await recordActivity({ ...event, action: "created", summary: `Created task "${title}"` }, tx);
      await recordAudit({ ...event, action: "task.created" }, tx);
      return { task, workspaceId: project.workspaceId };
    });
    io.to(`workspace:${workspaceId}`).emit("task:created", { task });
    res.status(201).json(task);
  });

  return router;
}
