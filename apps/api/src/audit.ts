import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./db.js";

// `client` lets a caller write the audit row inside its own transaction.
export async function recordAudit(input: {
  workspaceId: string; actorId: string; action: string; entityType: string;
  entityId: string; metadata?: unknown; ipAddress?: string;
}, client: Prisma.TransactionClient | PrismaClient = prisma) {
  await client.auditLog.create({ data: {
    ...input, metadata: input.metadata as object | undefined
  } });
}
export async function recordActivity(input: {
  workspaceId: string; actorId: string; action: string; entityType: string;
  entityId: string; summary: string;
}) {
  await prisma.activity.create({ data: input });
}
