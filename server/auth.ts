import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';

export type UserRole = 'customer' | 'driver' | 'admin';

export interface AuthUser {
  id: number;
  role: UserRole;
  full_name: string;
  mobile: string;
  email: string | null;
  profile_picture: string | null;
  status: string;
  customer_id?: number;
  driver_id?: number;
  approval_status?: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update(`aidh-taxi-${process.cwd()}`).digest('hex');

export function signSessionToken(payload: { userId: number; role: UserRole; exp: number; stamp?: string }): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): { userId: number; role: UserRole; exp: number; stamp?: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as {
      userId: number;
      role: UserRole;
      exp: number;
      stamp?: string;
    };
    if (!parsed.userId || !parsed.role || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
    result[key] = val;
  }
  return result;
}

export function loadAuthUser(userId: number): AuthUser | null {
  const user = db
    .prepare(
      `SELECT u.id, u.role, u.full_name, u.mobile, u.email, u.profile_picture, u.status,
              c.id as customer_id, d.id as driver_id, d.approval_status
       FROM users u
       LEFT JOIN customers c ON c.user_id = u.id
       LEFT JOIN drivers d ON d.user_id = u.id
       WHERE u.id = ?`
    )
    .get(userId) as AuthUser | undefined;
  return user ?? null;
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.aidh_session) {
    return cookies.aidh_session;
  }
  return null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const parsed = verifySessionToken(token);
  if (!parsed) {
    res.status(401).json({ error: 'Invalid or expired session.' });
    return;
  }
  const user = loadAuthUser(parsed.userId);
  if (!user) {
    res.status(401).json({ error: 'Account not found.' });
    return;
  }
  if (user.role === 'admin') {
    const current = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as
      | { password_hash: string }
      | undefined;
    if (!current || parsed.stamp !== current.password_hash.slice(0, 16)) {
      res.status(401).json({ error: 'Sign in again.' });
      return;
    }
  }
  if (user.status === 'suspended') {
    res.status(403).json({ error: 'Account is suspended. Contact administrator.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this resource.' });
      return;
    }
    next();
  };
}

const rateBuckets = new Map<string, number[]>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (rateBuckets.get(key) || []).filter((t) => t > cutoff);
    if (timestamps.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    timestamps.push(now);
    rateBuckets.set(key, timestamps);
    next();
  };
}
