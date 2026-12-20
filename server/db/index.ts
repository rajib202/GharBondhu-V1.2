import {
  HAS_COMPLETION_OTP_SECRET_ENV,
  HAS_MYSQL_ENV,
  IS_PRODUCTION,
  getMissingProductionEnvVars,
} from '../config.ts';
import { AppError } from '../utils/errors.ts';
import { DemoDataStore } from './demoStore.ts';
import { MySQLDataStore } from './mysqlPool.ts';

export let mysqlStore: MySQLDataStore | null = null;
export const demoStore = new DemoDataStore();

let cleanupTimer: NodeJS.Timeout | null = null;

/**
 * Initializes the database layer:
 * - In PRODUCTION (NODE_ENV=production): strictly REQUIRES a real MySQL connection.
 *   Never falls back to demoStore so live production traffic never writes to memory.
 * - In DEVELOPMENT / PREVIEW (NODE_ENV !== production): connects to MySQL if configured,
 *   or runs in clearly-labeled in-memory Preview Demo Mode when MYSQL_* vars are unset.
 */
const TRANSIENT_MYSQL_BOOT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'PROTOCOL_CONNECTION_LOST',
]);

async function pingWithRetry(candidate: MySQLDataStore, maxAttempts = 3, delayMs = 1500): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await candidate.ping();
      return;
    } catch (err) {
      lastError = err;
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (!TRANSIENT_MYSQL_BOOT_CODES.has(code) || attempt === maxAttempts) {
        throw err;
      }
      console.warn(
        `[GharBondhu] MySQL connection attempt ${attempt}/${maxAttempts} failed (${code}); retrying in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export async function initDatabase(): Promise<'live' | 'demo'> {
  if (IS_PRODUCTION) {
    const missing = getMissingProductionEnvVars();
    if (missing.length > 0) {
      throw new Error(
        `Production startup aborted. Missing required environment variable(s): ${missing.join(', ')}. ` +
          `Configure these in Hostinger hPanel → Node.js Environment Variables.`
      );
    }
    if (!HAS_COMPLETION_OTP_SECRET_ENV) {
      console.warn(
        '[GharBondhu] Notice: COMPLETION_OTP_SECRET is not set separately; deriving completion OTP keys from SESSION_SECRET. Set a dedicated COMPLETION_OTP_SECRET (>= 16 chars) before rotating SESSION_SECRET.'
      );
    }
    const candidate = new MySQLDataStore();
    try {
      await pingWithRetry(candidate);
    } catch (err) {
      await candidate.close().catch(() => {});
      throw err;
    }
    mysqlStore = candidate;
    scheduleSessionCleanup();
    console.log('[GharBondhu] Production mode active — connected to live MySQL database.');
    return 'live';
  }

  if (!HAS_MYSQL_ENV) {
    console.log(
      '[GharBondhu] Development preview mode — MYSQL_* env vars not set; using in-memory DemoDataStore.'
    );
    return 'demo';
  }

  try {
    const candidate = new MySQLDataStore();
    await candidate.ping();
    mysqlStore = candidate;
    scheduleSessionCleanup();
    console.log('[GharBondhu] Development mode — connected to live MySQL database.');
    return 'live';
  } catch (err) {
    console.error(
      '[GharBondhu] Development MySQL connection failed, falling back to Preview Demo Mode:',
      err instanceof Error ? err.message : err
    );
    mysqlStore = null;
    return 'demo';
  }
}

/**
 * Guarantees production traffic never silently falls back to the in-memory DemoDataStore.
 */
export function assertStoreAvailable(): void {
  if (IS_PRODUCTION && !mysqlStore) {
    throw new AppError(503, 'Database service is temporarily unavailable.', 'DB_UNAVAILABLE');
  }
}

function scheduleSessionCleanup() {
  if (cleanupTimer) return;
  // Prune expired sessions every 6 hours
  cleanupTimer = setInterval(() => {
    if (mysqlStore) {
      mysqlStore.pruneExpiredSessions().catch((err) => {
        console.error('[GharBondhu] Session cleanup error:', err instanceof Error ? err.message : err);
      });
    }
  }, 1000 * 60 * 60 * 6);
  cleanupTimer.unref?.();
}

export async function closeDatabase(): Promise<void> {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  if (mysqlStore) {
    await mysqlStore.close();
    mysqlStore = null;
  }
}

export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  dataMode: 'live' | 'demo';
  mysqlConnected: boolean;
}> {
  if (!mysqlStore) {
    return {
      ok: !IS_PRODUCTION,
      dataMode: 'demo',
      mysqlConnected: false,
    };
  }
  try {
    await mysqlStore.healthPing();
    return { ok: true, dataMode: 'live', mysqlConnected: true };
  } catch {
    return { ok: false, dataMode: 'live', mysqlConnected: false };
  }
}

export function getDataMode(): 'live' | 'demo' {
  if (IS_PRODUCTION && !mysqlStore) return 'live';
  return mysqlStore ? 'live' : 'demo';
}
