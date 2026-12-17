import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { get, run, insert } from "./db.ts";
import { addDays, nowIso } from "./util.ts";

export type Role = "admin" | "marketing" | "juridico" | "analista";
export const ROLE_LABEL: Record<Role, string> = { admin: "Administrador", marketing: "Marketing", juridico: "Jurídico", analista: "Analista (leitura)" };

export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const h = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `scrypt:${salt}:${h}`;
}
export function verifyPassword(pw: string, stored: string) {
  const [, salt, h] = stored.split(":");
  const test = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(test, Buffer.from(h, "hex"));
}
export function createUser(name: string, email: string, role: Role, password: string) {
  return insert("users", { name, email: email.toLowerCase(), role, password_hash: hashPassword(password) });
}
export function login(email: string, password: string) {
  const u = get<any>("SELECT * FROM users WHERE email=? AND active=1", [String(email).toLowerCase()]);
  if (!u || !verifyPassword(password, u.password_hash)) return null;
  const token = crypto.randomBytes(32).toString("hex");
  run("INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)", [token, u.id, addDays(nowIso(), 7)]);
  return { token, user: publicUser(u) };
}
export const publicUser = (u: any) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

function cookie(req: Request, name: string) {
  const c = req.headers.cookie || "";
  const m = c.split(/;\s*/).find((p) => p.startsWith(name + "="));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const token = cookie(req, "atl_session") || (req.headers.authorization || "").replace(/^Bearer /, "");
  if (token) {
    const s = get<any>("SELECT u.* , s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.active=1", [token]);
    if (s && s.expires_at > nowIso()) (req as any).user = publicUser(s);
  }
  next();
}
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!(req as any).user) return res.status(401).json({ error: "Sessão expirada. Entre novamente." });
  next();
}
export const requireRole = (...roles: Role[]) => (req: Request, res: Response, next: NextFunction) => {
  const u = (req as any).user;
  if (!u) return res.status(401).json({ error: "Não autenticado" });
  if (u.role !== "admin" && !roles.includes(u.role)) return res.status(403).json({ error: "Seu perfil não tem permissão para esta ação." });
  next();
};
export function logout(req: Request) {
  const token = cookie(req, "atl_session");
  if (token) run("DELETE FROM sessions WHERE token=?", [token]);
}
