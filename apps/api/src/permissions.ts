import type { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "./db.js";

export async function workspaceMembership(req: Request, res: Response, next: NextFunction) {
  const workspaceId = String(req.params.workspaceId ?? "");
  const membership = await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: req.user!.id, workspaceId } }
  });
  if (!membership) return res.status(403).json({ error: "Workspace access denied" });
  res.locals.membership = membership;
  next();
}

export function requireRole(...roles: string[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (!roles.includes(res.locals.membership?.role)) return res.status(403).json({ error: "Insufficient workspace role" });
    next();
  };
}

// Locks the owner rows of a workspace so two concurrent requests cannot both pass the last-owner check.
// Call it inside the same transaction that performs the change.
export function lockOwners(tx: Prisma.TransactionClient, workspaceId: string) {
  return tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Membership" WHERE "workspaceId" = ${workspaceId} AND role = 'OWNER' FOR UPDATE`;
}

// Role policy: owners hold every power, admins only manage plain members, and a workspace always keeps one owner.
// Each returns null when allowed, otherwise the reason to send back.
export function roleChangeError(actor: string, from: string, to: string, ownerCount: number): string | null {
  if (from === to) return null;
  if (actor !== "OWNER" && [from, to].some(role => role === "OWNER" || role === "ADMIN")) return "Only owners can grant or change owner and admin roles";
  if (from === "OWNER" && ownerCount <= 1) return "Cannot demote the last owner";
  return null;
}

export function memberRemovalError(actor: string, target: string, ownerCount: number): string | null {
  if (target === "OWNER" && ownerCount <= 1) return "Cannot remove the last owner";
  if (actor !== "OWNER" && (target === "OWNER" || target === "ADMIN")) return "Only owners can remove owners and admins";
  return null;
}
