import type { Prisma } from "@prisma/client";
import { hashToken, isDemo, newToken, publicUser, sessionUser } from "./auth.js";
import { prisma } from "./db.js";
import { HttpError } from "./errors.js";

const day = 86_400_000;
export async function purgeGuests() {
  const expired = await prisma.user.findMany({
    where: { guestExpiresAt: { lte: new Date() }, guestKey: { not: null }, guestWorkspaceId: { not: null } },
    select: { id: true }, orderBy: { guestExpiresAt: "asc" }, take: 20
  });
  for (const { id } of expired) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
      const guest = await tx.user.findUnique({ where: { id } });
      if (!guest?.guestKey || !guest.guestWorkspaceId || !guest.guestExpiresAt || guest.guestExpiresAt > new Date()) return;
      // The workspace and all its contents must go first (creator/author foreign keys).
      const workspaceId = guest.guestWorkspaceId;
      if (await tx.membership.count({ where: { workspaceId, userId: { not: id } } })) return;
      await tx.workspace.deleteMany({ where: { id: workspaceId } });
      await tx.user.delete({ where: { id } });
    });
  }
}

export async function startGuest(key: string, today: Date, limit: number) {
  const guestKey = hashToken(key);
  await purgeGuests();
  const guest = await prisma.$transaction(async tx => {
    // Serialize the capacity check and retries across processes, including when no guest exists yet.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(74004521)`;
    const prior = await tx.user.findUnique({ where: { guestKey }, select: { id: true } });
    if (prior) return prior;
    if (await tx.user.count({ where: { guestKey: { not: null } } }) >= limit)
      throw new HttpError(429, "Demo is at capacity. Try again later.");
    const now = new Date();
    const yesterday = new Date(today.getTime() - day);
    const workspace = await tx.workspace.create({ data: { name: "Product Studio", slug: "demo-" + newToken().slice(0, 24) } });
    const user = await tx.user.create({
      data: {
        name: "Alex Morgan", email: workspace.slug + "@example.invalid", passwordHash: "!",
        guestKey, guestExpiresAt: new Date(now.getTime() + day), guestWorkspaceId: workspace.id,
        memberships: { create: { workspaceId: workspace.id, role: "MEMBER" } },
        personalTasks: { create: { title: "Draft release notes", dueDate: today } }
      }, select: publicUser
    });
    const project = await tx.project.create({ data: { workspaceId: workspace.id, name: "Website Revamp", key: "WEB" } });
    const platform = await tx.project.create({ data: { workspaceId: workspace.id, name: "Developer Tools", key: "DT" } });
    await tx.task.create({data: {
      title: "Check the staging deployment", projectId: platform.id, creatorId: user.id,
      assigneeId: user.id, dueDate: new Date(today.getTime() + day)
    }});
    const items = [
      ["Design onboarding flow", "IN_PROGRESS", "HIGH", today, null],
      ["Fix mobile navigation", "TODO", "MEDIUM", null, yesterday],
      ["Review API contract", "IN_REVIEW", "URGENT", yesterday, null],
      ["Set up CI pipeline", "DONE", "LOW", today, null],
      ["Create empty state illustrations", "BACKLOG", "MEDIUM", null, today],
      ["Improve dashboard performance", "TODO", "HIGH", null, null]
    ] as const;
    const positions = new Map<string, number>();
    for (const [title, status, priority, dueDate, plannedFor] of items) {
      const order = positions.get(status) ?? 0;
      positions.set(status, order + 1);
      await tx.task.create({ data: {
        title, status, priority, dueDate, creatorId: user.id, assigneeId: user.id, projectId: project.id,
        order, completedAt: status === "DONE" ? now : null,
        plans: plannedFor ? { create: { userId: user.id, plannedFor } } : undefined
      } });
    }
    return user;
  });
  const result = await sessionUser(guest.id);
  if (!result?.guestExpiresAt) throw new HttpError(401, "Demo expired");
  return result;
}

export async function assertGuestCapacity(tx: Prisma.TransactionClient, userId: string, kind: "task" | "comment") {
  if (!isDemo) return;
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const count = kind === "comment" ? await tx.comment.count({ where: { authorId: userId } })
    : await tx.task.count({ where: { creatorId: userId } }) + await tx.personalTask.count({ where: { ownerId: userId } });
  if (count >= (kind === "comment" ? 100 : 50)) throw new HttpError(429, "Demo " + kind + " limit reached");
}
