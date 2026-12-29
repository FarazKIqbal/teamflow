import type { NextFunction, Request, Response } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { prisma } from "./db.js";

if (!process.env.JWT_ACCESS_SECRET) {
  throw new Error("JWT_ACCESS_SECRET is not set");
}
const accessSecret = process.env.JWT_ACCESS_SECRET;
const accessTtl = process.env.ACCESS_TOKEN_TTL ?? "15m";
// REFRESH_TOKEN_TTL is written like "7d"
export const REFRESH_TOKEN_DAYS = Number.parseInt(process.env.REFRESH_TOKEN_TTL ?? "7", 10) || 7;
// Tests hash a real password on every sign-up; production keeps bcrypt's default cost of 12
const hashCost = process.env.NODE_ENV === "test" ? 4 : 12;

export type AuthUser = { id: string; name: string; email: string };
export const publicUser = { id: true, name: true, email: true } as const;
export const isDemo = process.env.TEAMFLOW_MODE === "demo";

// Fail closed if a guest has lost their membership or gained access to any other workspace.
export async function sessionUser(id: string) {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { ...publicUser, guestExpiresAt: true, guestWorkspaceId: true, guestKey: true,
      memberships: isDemo && { select: { workspaceId: true }, take: 2 } }
  });
  if (!user) return null;
  const { guestExpiresAt, guestKey, guestWorkspaceId, memberships, ...profile } = user;
  if (isDemo) {
    if (!guestKey || !guestWorkspaceId || !guestExpiresAt || guestExpiresAt.getTime() <= Date.now()
      || memberships.length !== 1 || memberships[0].workspaceId !== guestWorkspaceId) return null;
  } else if (guestExpiresAt || guestKey || guestWorkspaceId) return null;
  return { ...profile, guestExpiresAt, guestWorkspaceId };
}

export const hashPassword = (password: string) => bcrypt.hash(password, hashCost);
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);
export function signAccessToken(user: { id: string; email: string }) {
  return jwt.sign({ sub: user.id, email: user.email }, accessSecret, { expiresIn: accessTtl as jwt.SignOptions["expiresIn"] });
}
export function verifyAccessToken(token: string) {
  try {
    const payload = jwt.verify(token, accessSecret) as jwt.JwtPayload;
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}
// Refresh and reset tokens are opaque: only their hash is stored, so a database leak cannot be replayed
export const newToken = () => crypto.randomBytes(32).toString("hex");
export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export const refreshExpiry = () => new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);

async function bearerUser(req: Request) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  const userId = token ? verifyAccessToken(token) : null;
  if (!userId) return { token, user: null };
  return { token, user: await sessionUser(userId) };
}
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const { token, user } = await bearerUser(req);
  if (!user) return res.status(401).json({ error: token ? "Invalid or expired token" : "Authentication required" });
  req.user = user;
  next();
}
// For the one route that works signed out (accepting an invite as a new user) but must know who is signed in
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  req.user = (await bearerUser(req)).user ?? undefined;
  next();
}

declare global {
  namespace Express { interface Request { user?: AuthUser } }
}
