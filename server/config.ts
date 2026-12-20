import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const rawPort = Number(process.env.PORT);
export const PORT = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000;
export const HAS_EXPLICIT_PORT_ENV = Boolean((process.env.PORT || '').trim());
export const IS_PORT_ENV_VALID =
  !HAS_EXPLICIT_PORT_ENV || (Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535);
export const HOST = (process.env.HOST || '0.0.0.0').trim() || '0.0.0.0';
export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Never hardcode session secrets; require SESSION_SECRET in production.
const rawSessionSecret = (process.env.SESSION_SECRET || '').trim();
export const HAS_SESSION_SECRET_ENV = rawSessionSecret.length >= 16;
export const SESSION_SECRET = rawSessionSecret || crypto.randomBytes(32).toString('hex');
const rawCompletionOtpSecret = (process.env.COMPLETION_OTP_SECRET || '').trim();
export const HAS_COMPLETION_OTP_SECRET_ENV = rawCompletionOtpSecret.length >= 16;
export const COMPLETION_OTP_SECRET = rawCompletionOtpSecret || SESSION_SECRET;
export const SESSION_COOKIE_NAME = 'gharbondhu_sid';
export const LEGACY_SESSION_COOKIE_NAME = 'gharsathi_sid';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Supports MYSQL_* (canonical) with optional DB_* aliases for Hostinger convenience
export const MYSQL_CONFIG = {
  host: (process.env.MYSQL_HOST || process.env.DB_HOST || '').trim(),
  port: Number(process.env.MYSQL_PORT || process.env.DB_PORT) || 3306,
  user: (process.env.MYSQL_USER || process.env.DB_USER || '').trim(),
  password: process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD ?? '',
  database: (process.env.MYSQL_DATABASE || process.env.DB_NAME || '').trim(),
  ssl: String(process.env.MYSQL_SSL || '').toLowerCase() === 'true',
};

export const HAS_MYSQL_ENV = Boolean(
  MYSQL_CONFIG.host && MYSQL_CONFIG.database && MYSQL_CONFIG.user
);

export const BCRYPT_ROUNDS = 12;

export const ADMIN_ENV = {
  email: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  password: process.env.ADMIN_PASSWORD || '',
  name: (process.env.ADMIN_NAME || 'GharBondhu Super Administrator').trim(),
  setupToken: (process.env.ADMIN_SETUP_TOKEN || '').trim(),
};

export const BUSINESS_CONFIG = {
  whatsappNumber: (process.env.VITE_WHATSAPP_NUMBER || '919435000000').replace(/\D/g, ''),
  upiId: (process.env.UPI_ID || 'gharbondhu@upi').trim(),
  upiMerchantName: (process.env.UPI_MERCHANT_NAME || 'GharBondhu Marketplace').trim(),
};

// Firebase Admin SDK configuration (server-side only; never commit private keys)
const firebasePrivateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || '';
export const FIREBASE_ENV = {
  projectId: (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim(),
  clientEmail: (process.env.FIREBASE_CLIENT_EMAIL || '').trim(),
  privateKey: firebasePrivateKeyRaw ? firebasePrivateKeyRaw.replace(/\\n/g, '\n').trim() : '',
};

export const HAS_FIREBASE_PROJECT = Boolean(FIREBASE_ENV.projectId);
export const HAS_FIREBASE_ADMIN_CERT = Boolean(
  FIREBASE_ENV.projectId && FIREBASE_ENV.clientEmail && FIREBASE_ENV.privateKey
);
export const HAS_FIREBASE_CLIENT_ENV = Boolean(
  (process.env.VITE_FIREBASE_API_KEY || '').trim() &&
    (process.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim() &&
    (process.env.VITE_FIREBASE_PROJECT_ID || '').trim()
);

function clampInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export const OTP_CONFIG = {
  ttlMinutes: clampInt(process.env.COMPLETION_OTP_TTL_MINUTES, 10, 2, 60),
  maxAttempts: clampInt(process.env.COMPLETION_OTP_MAX_ATTEMPTS, 5, 3, 10),
  lockMinutes: clampInt(process.env.COMPLETION_OTP_LOCK_MINUTES, 15, 5, 60),
  secret: COMPLETION_OTP_SECRET,
  hasDedicatedSecret: HAS_COMPLETION_OTP_SECRET_ENV,
};

export function resolveUploadsDir(rawDir: string | undefined = process.env.UPLOAD_DIR): string {
  const baseDir = path.resolve(process.cwd());
  const defaultDir = path.resolve(baseDir, 'uploads');
  const configured = (rawDir || '').trim();
  if (!configured) return defaultDir;
  if (configured.includes('\0')) {
    throw new Error('Invalid UPLOAD_DIR configuration.');
  }
  const normalized = path.normalize(configured);
  const isAbs = path.isAbsolute(normalized);
  const resolved = isAbs ? path.resolve(normalized) : path.resolve(baseDir, normalized);
  if (resolved === path.parse(resolved).root || resolved === baseDir) {
    throw new Error('UPLOAD_DIR must point to a dedicated subdirectory.');
  }
  if (!isAbs) {
    const relativeToBase = path.relative(baseDir, resolved);
    if (relativeToBase.startsWith('..') || path.isAbsolute(relativeToBase)) {
      throw new Error('Relative UPLOAD_DIR must stay inside the application directory.');
    }
  }
  return resolved;
}

export function ensureUploadsDir(targetDir: string = UPLOADS_DIR): string {
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  return targetDir;
}

export const UPLOADS_DIR = resolveUploadsDir();
let uploadsDirReady = false;
try {
  ensureUploadsDir(UPLOADS_DIR);
  uploadsDirReady = true;
} catch (err) {
  console.error(
    '[GharBondhu] Upload directory initialization error:',
    err instanceof Error ? err.message : err
  );
}

export function checkUploadsDirHealth(): boolean {
  try {
    if (!uploadsDirReady) {
      ensureUploadsDir(UPLOADS_DIR);
      uploadsDirReady = true;
    }
    fs.accessSync(UPLOADS_DIR, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export const ALLOWED_UPLOAD_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export type CookieSameSitePolicy = 'lax' | 'strict' | 'none';

export interface CookiePolicyResult {
  sameSite: CookieSameSitePolicy;
  secure: boolean;
  partitioned: boolean;
}

const VALID_COOKIE_SAME_SITE = new Set<CookieSameSitePolicy>(['lax', 'strict', 'none']);

export function validateCookieEnv(
  sameSiteEnv: string | undefined = process.env.COOKIE_SAME_SITE,
  secureEnv: string | undefined = process.env.COOKIE_SECURE,
  isProduction: boolean = IS_PRODUCTION
): string[] {
  const errors: string[] = [];
  const rawSameSite = (sameSiteEnv || '').trim().toLowerCase();
  if (rawSameSite && !VALID_COOKIE_SAME_SITE.has(rawSameSite as CookieSameSitePolicy)) {
    errors.push('COOKIE_SAME_SITE (must be lax, strict, or none)');
  }
  const rawSecure = (secureEnv || '').trim().toLowerCase();
  if (rawSecure && rawSecure !== 'true' && rawSecure !== 'false') {
    errors.push('COOKIE_SECURE (must be true or false)');
  }
  if (isProduction && rawSecure === 'false') {
    errors.push('COOKIE_SECURE (cannot be false in production)');
  }
  return errors;
}

export function resolveCookiePolicy(
  isHttps: boolean,
  opts?: {
    isProduction?: boolean;
    sameSiteEnv?: string;
    secureEnv?: string;
  }
): CookiePolicyResult {
  const isProduction = opts?.isProduction ?? IS_PRODUCTION;
  const rawSameSite = (opts?.sameSiteEnv ?? process.env.COOKIE_SAME_SITE ?? '').trim().toLowerCase();
  const rawSecure = (opts?.secureEnv ?? process.env.COOKIE_SECURE ?? '').trim().toLowerCase();

  if (rawSameSite && !VALID_COOKIE_SAME_SITE.has(rawSameSite as CookieSameSitePolicy)) {
    throw new Error(`Invalid COOKIE_SAME_SITE value "${rawSameSite}". Expected lax, strict, or none.`);
  }
  if (rawSecure && rawSecure !== 'true' && rawSecure !== 'false') {
    throw new Error(`Invalid COOKIE_SECURE value "${rawSecure}". Expected true or false.`);
  }
  if (isProduction && rawSecure === 'false') {
    throw new Error('COOKIE_SECURE cannot be false in production.');
  }

  // Honor explicit COOKIE_SAME_SITE under HTTPS/HTTP.
  // When unset: default to 'lax' in production; in non-production keep 'none' on HTTPS
  // so cross-origin preview iframes continue to work.
  const sameSite: CookieSameSitePolicy = rawSameSite
    ? (rawSameSite as CookieSameSitePolicy)
    : isProduction
      ? 'lax'
      : isHttps
        ? 'none'
        : 'lax';

  const forceSecure = rawSecure === 'true';
  const secure = isProduction || isHttps || forceSecure || sameSite === 'none';
  const partitioned = sameSite === 'none';

  return { sameSite, secure, partitioned };
}

export function safeUploadPath(filename: string, baseDir: string = UPLOADS_DIR): string | null {
  const baseName = path.basename(filename);
  if (!baseName || baseName !== filename || baseName === '.' || baseName === '..' || baseName.startsWith('.')) {
    return null;
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(baseName)) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, baseName);
  if (!resolved.startsWith(resolvedBase + path.sep)) return null;
  return resolved;
}

export function getMissingProductionEnvVars(): string[] {
  const missing: string[] = [];
  if (!IS_PORT_ENV_VALID) missing.push('PORT (must be an integer between 1 and 65535)');
  if (!MYSQL_CONFIG.host) missing.push('MYSQL_HOST');
  if (!MYSQL_CONFIG.database) missing.push('MYSQL_DATABASE');
  if (!MYSQL_CONFIG.user) missing.push('MYSQL_USER');
  if (!MYSQL_CONFIG.password) missing.push('MYSQL_PASSWORD');
  if (!HAS_SESSION_SECRET_ENV) missing.push('SESSION_SECRET (min 16 characters)');
  missing.push(...validateCookieEnv(process.env.COOKIE_SAME_SITE, process.env.COOKIE_SECURE, true));
  return missing;
}

export function getServiceConfigStatus(): {
  coreEnvReady: boolean;
  firebaseConfigured: boolean;
  firebaseAdminCertConfigured: boolean;
  fast2SmsEnvConfigured: boolean;
  completionOtpDedicatedSecret: boolean;
} {
  return {
    coreEnvReady: !IS_PRODUCTION || getMissingProductionEnvVars().length === 0,
    firebaseConfigured: HAS_FIREBASE_PROJECT && HAS_FIREBASE_CLIENT_ENV,
    firebaseAdminCertConfigured: HAS_FIREBASE_ADMIN_CERT,
    fast2SmsEnvConfigured: Boolean((process.env.FAST2SMS_API_KEY || '').trim()),
    completionOtpDedicatedSecret: HAS_COMPLETION_OTP_SECRET_ENV,
  };
}

export function formatDateISO(date: Date = new Date()): string {
  return date.toISOString();
}

export function formatDateOnly(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
