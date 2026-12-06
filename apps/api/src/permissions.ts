import { prisma } from "./db.js";
import type { Request, Response, NextFunction } from "express";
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
