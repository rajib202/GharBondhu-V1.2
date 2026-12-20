import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { SafeUser, UserRole } from '../../src/shared/types.ts';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  resolveCookiePolicy,
} from '../config.ts';
import { assertStoreAvailable, demoStore, mysqlStore } from '../db/index.ts';

export interface AuthRequest extends Request {
  user?: SafeUser;
  sessionId?: string;
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again in 15 minutes.' },
});

export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please wait 15 minutes before trying again.' },
});

export const otpRequestRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many completion OTP requests. Please wait a few minutes and try again.' },
});

export const otpVerifyRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP verification attempts. Please wait before trying again.' },
});

const SESSION_ID_PATTERN = /^[a-f0-9]{64}$/;

function buildCookieConfig(req: Request): {
  isCrossSite: boolean;
  options: CookieOptions & { partitioned?: boolean };
} {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  const policy = resolveCookiePolicy(isHttps);

  const options: CookieOptions & { partitioned?: boolean } = {
    httpOnly: true,
    secure: policy.secure,
    sameSite: policy.sameSite,
    path: '/',
  };
  if (policy.partitioned) {
    options.partitioned = true;
  }
  return { isCrossSite: policy.sameSite === 'none', options };
}

export function setSessionCookie(req: Request, res: Response, sessionId: string) {
  const { options } = buildCookieConfig(req);
  res.cookie(SESSION_COOKIE_NAME, sessionId, {
    ...options,
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(req: Request, res: Response) {
  const { options } = buildCookieConfig(req);
  res.clearCookie(SESSION_COOKIE_NAME, options);
  res.clearCookie(LEGACY_SESSION_COOKIE_NAME, options);
}

// CSRF guard for cookie-authenticated mutations
export function verifyMutationOrigin(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'GharBondhu' || requestedWith === 'GharSathi') {
    return next();
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        return next();
      }
    } catch {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
  }
  if (!origin) {
    return next();
  }
  return res.status(403).json({ error: 'Cross-origin request blocked.' });
}

export async function attachSession(req: AuthRequest, _res: Response, next: NextFunction) {
  try {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] || req.cookies?.[LEGACY_SESSION_COOKIE_NAME];
    if (!sid || typeof sid !== 'string' || !SESSION_ID_PATTERN.test(sid)) {
      return next();
    }
    assertStoreAvailable();
    const user = mysqlStore
      ? await mysqlStore.getSessionUser(sid)
      : await demoStore.getSessionUser(sid);
    if (user) {
      req.user = user;
      req.sessionId = sid;
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to access this resource.' });
    }
    next();
  };
}
