import type { Prisma } from "@prisma/client";


// `client` lets a caller write the audit row inside its own transaction.
export async function recordAudit(input: {
  workspaceId: string; actorId: string; action: string; entityType: string;
  entityId: string; metadata?: unknown; ipAddress?: string;
}, client: Prisma.TransactionClient) {
  await client.auditLog.create({ data: {
    ...input, metadata: input.metadata as object | undefined
  } });
}
export async function recordActivity(input: {
  workspaceId: string; actorId: string; action: string; entityType: string;
  entityId: string; summary: string;
}, client: Prisma.TransactionClient) {
  await client.activity.create({ data: input });
}
