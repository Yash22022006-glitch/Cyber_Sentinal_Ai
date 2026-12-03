import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';

export type UserRole = 'admin' | 'investigator' | 'reviewer' | 'viewer';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  inactivityMinutes: number;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  requestId?: string;
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hexHash, 'hex');
  if (derivedBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, storedBuf);
}

export function needsInitialSetup(): boolean {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  return row.c === 0;
}

export function createSessionToken(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHmac('sha256', config.sessionSecret).update(rawToken).digest('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.sessionTtlMinutes * 60 * 1000).toISOString();

  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), userId, tokenHash, expiresAt, now.toISOString());

  return { token: rawToken, expiresAt };
}

export function verifySessionToken(rawToken: string): AuthUser | null {
  const db = getDb();
  const tokenHash = crypto.createHmac('sha256', config.sessionSecret).update(rawToken).digest('hex');
  const nowIso = new Date().toISOString();

  const row = db
    .prepare(`
      SELECT u.id, u.username, u.display_name, u.role, u.is_active, u.inactivity_minutes, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1
    `)
    .get(tokenHash, nowIso) as
    | {
        id: string;
        username: string;
        display_name: string;
        role: UserRole;
        is_active: number;
        inactivity_minutes: number;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    inactivityMinutes: row.inactivity_minutes || config.inactivityLockMinutes,
  };
}

export function revokeSessionToken(rawToken: string): void {
  const db = getDb();
  const tokenHash = crypto.createHmac('sha256', config.sessionSecret).update(rawToken).digest('hex');
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return { allowed: true };
  }
  if (entry.count >= 15) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true };
}

export function clearLoginRateLimit(key: string): void {
  loginAttempts.delete(key);
}

export function bootstrapFirstRunAccounts(params: {
  adminUsername: string;
  adminPassword: string;
  adminDisplayName: string;
  ioUsername?: string;
  ioPassword?: string;
  ioDisplayName?: string;
}): { adminUser: AuthUser; ioUser?: AuthUser } {
  const db = getDb();
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    const count = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    if (count > 0) {
      throw new Error('SETUP_ALREADY_CLAIMED');
    }

    const adminId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO users (id, username, password_hash, display_name, role, is_active, inactivity_minutes, created_at)
      VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)
    `).run(
      adminId,
      params.adminUsername.trim().toLowerCase(),
      hashPassword(params.adminPassword),
      params.adminDisplayName.trim(),
      config.inactivityLockMinutes,
      now
    );

    const adminUser: AuthUser = {
      id: adminId,
      username: params.adminUsername.trim().toLowerCase(),
      displayName: params.adminDisplayName.trim(),
      role: 'admin',
      inactivityMinutes: config.inactivityLockMinutes,
    };

    let ioUser: AuthUser | undefined;
    if (params.ioUsername && params.ioPassword && params.ioDisplayName) {
      const ioId = crypto.randomUUID();
      const ioUname = params.ioUsername.trim().toLowerCase();
      db.prepare(`
        INSERT INTO users (id, username, password_hash, display_name, role, is_active, inactivity_minutes, created_at)
        VALUES (?, ?, ?, ?, 'investigator', 1, ?, ?)
      `).run(ioId, ioUname, hashPassword(params.ioPassword), params.ioDisplayName.trim(), config.inactivityLockMinutes, now);

      ioUser = {
        id: ioId,
        username: ioUname,
        displayName: params.ioDisplayName.trim(),
        role: 'investigator',
        inactivityMinutes: config.inactivityLockMinutes,
      };
    }

    return { adminUser, ioUser };
  });

  const result = tx();

  recordAuditEvent({
    actorUserId: result.adminUser.id,
    actorUsername: result.adminUser.username,
    action: 'FIRST_RUN_BOOTSTRAP',
    entityType: 'user',
    entityId: result.adminUser.id,
    details: { createdIoAccount: Boolean(result.ioUser) },
  });

  return result;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication token required.' } });
    return;
  }
  const user = verifySessionToken(token);
  if (!user) {
    res.status(401).json({ error: { code: 'SESSION_EXPIRED', message: 'Session invalid or expired.' } });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      recordAuditEvent({
        actorUserId: req.user.id,
        actorUsername: req.user.username,
        action: 'ACCESS_DENIED',
        entityType: 'route',
        entityId: req.originalUrl,
        requestId: req.requestId,
        details: { role: req.user.role, required: allowedRoles },
      });
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: `Role '${req.user.role}' is not permitted for this action.`,
        },
      });
      return;
    }
    next();
  };
}
