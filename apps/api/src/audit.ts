import { prisma } from "./db.js";
export async function recordAudit(input: {
  workspaceId: string; actorId: string; action: string; entityType: string;
  entityId: string; metadata?: unknown; ipAddress?: string;
}) {
  await prisma.auditLog.create({ data: {
    ...input, metadata: input.metadata as object | undefined
  } });
}
export async function recordActivity(input: {
  workspaceId: string; actorId: string; action: string; entityType: string;
  entityId: string; summary: string;
}) {
  await prisma.activity.create({ data: input });
}
