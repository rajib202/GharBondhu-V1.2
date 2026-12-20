import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import type {
  AdminOtpSmsSettings,
  Fast2SmsRoute,
  MaintenanceStatus,
  OtpFallbackProviderId,
  OtpProviderId,
  OtpSmsPublicStatus,
  SafeUser,
  SmsDeliveryLogRecord,
  SmsOtpPurpose,
} from '../../src/shared/types.ts';
import {
  HAS_FIREBASE_ADMIN_CERT,
  HAS_FIREBASE_CLIENT_ENV,
  HAS_FIREBASE_PROJECT,
  IS_PRODUCTION,
  OTP_CONFIG,
} from '../config.ts';
import { mysqlStore } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';
import { maskIdentifier, normalizeIndianPhoneDigits } from './completionOtp.ts';

const FAST2SMS_ENDPOINT = 'https://www.fast2sms.com/dev/bulkV2';
const DEFAULT_MAINTENANCE_MSG =
  'GharBondhu is undergoing scheduled maintenance. Please check back shortly.';

function getSmsSecret(): string {
  return (process.env.SMS_CONFIG_SECRET || '').trim() || OTP_CONFIG.secret;
}

function deriveKey(purpose: string): Buffer {
  return crypto.createHash('sha256').update(`${getSmsSecret()}:gharbondhu:${purpose}`).digest();
}

export function encryptSecretValue(plaintext: string): string {
  const key = deriveKey('sms-config-enc');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecretValue(payload: string | null | undefined): string {
  if (!payload || typeof payload !== 'string') return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const key = deriveKey('sms-config-enc');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '••••';
  return `••••••••${trimmed.slice(-4)}`;
}

function hashChallengeOtp(challengeId: string, phoneDigits: string, purpose: SmsOtpPurpose, otp: string): string {
  const key = deriveKey('sms-otp-hmac');
  return crypto
    .createHmac('sha256', key)
    .update(`${challengeId}:${phoneDigits}:${purpose}:${otp.trim()}`)
    .digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Issues a short-lived signed backend verification token after a Fast2SMS OTP succeeds. */
export function signBackendPhoneVerificationToken(payload: {
  phoneDigits: string;
  purpose: SmsOtpPurpose;
  challengeId: string;
  provider: OtpProviderId;
  ttlSeconds?: number;
}): string {
  const exp = Math.floor(Date.now() / 1000) + (payload.ttlSeconds ?? 600);
  const bodyObj = {
    p: payload.phoneDigits,
    u: payload.purpose,
    c: payload.challengeId,
    v: payload.provider,
    e: exp,
  };
  const bodyB64 = Buffer.from(JSON.stringify(bodyObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', deriveKey('sms-verified-token'))
    .update(bodyB64)
    .digest('base64url');
  return `${bodyB64}.${sig}`;
}

export function verifyBackendPhoneVerificationToken(
  token: string,
  expectedPurposes?: SmsOtpPurpose[]
): { phoneDigits: string; purpose: SmsOtpPurpose; challengeId: string; provider: OtpProviderId } {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) {
    throw new AppError(400, 'Invalid mobile verification token.', 'INVALID_PHONE_TOKEN');
  }
  const [bodyB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', deriveKey('sms-verified-token'))
    .update(bodyB64)
    .digest('base64url');
  if (!timingSafeHexEqual(sigB64, expectedSig)) {
    throw new AppError(401, 'Mobile verification token signature is invalid.', 'INVALID_PHONE_TOKEN');
  }
  let parsed: { p?: string; u?: string; c?: string; v?: string; e?: number };
  try {
    parsed = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
  } catch {
    throw new AppError(400, 'Malformed mobile verification token.', 'INVALID_PHONE_TOKEN');
  }
  if (!parsed.e || parsed.e < Math.floor(Date.now() / 1000)) {
    throw new AppError(401, 'Mobile verification expired. Please request a fresh OTP.', 'PHONE_TOKEN_EXPIRED');
  }
  const digits = normalizeIndianPhoneDigits(parsed.p || '');
  if (!digits || !parsed.u || !parsed.c) {
    throw new AppError(400, 'Incomplete mobile verification token.', 'INVALID_PHONE_TOKEN');
  }
  if (expectedPurposes && !expectedPurposes.includes(parsed.u as SmsOtpPurpose)) {
    throw new AppError(403, 'Verification token cannot be used for this action.', 'PHONE_TOKEN_PURPOSE_MISMATCH');
  }
  return {
    phoneDigits: digits,
    purpose: parsed.u as SmsOtpPurpose,
    challengeId: parsed.c,
    provider: parsed.v === 'firebase' ? 'firebase' : 'fast2sms',
  };
}

interface InternalSettingsRow {
  firebaseEnabled: boolean;
  fast2smsEnabled: boolean;
  primaryProvider: OtpProviderId;
  fallbackProvider: OtpFallbackProviderId;
  fast2smsApiKeyEnc: string | null;
  fast2smsSenderId: string;
  fast2smsRoute: Fast2SmsRoute;
  fast2smsDltTemplateId: string;
  fast2smsEntityId: string;
  otpTtlMinutes: number;
  otpMaxAttempts: number;
  otpCooldownSeconds: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  updatedAt?: string;
}

interface DemoOtpChallenge {
  id: string;
  phoneDigits: string;
  purpose: SmsOtpPurpose;
  otpHash: string;
  provider: OtpProviderId;
  attempts: number;
  maxAttempts: number;
  expiresAtMs: number;
  usedAtMs: number | null;
  lockedUntilMs: number | null;
  createdAtMs: number;
  createdIp: string | null;
}

const FIREBASE_COMPATIBLE_PURPOSES = new Set<SmsOtpPurpose>([
  'customer_login',
  'customer_register',
  'phone_verify',
]);

export function isFast2SmsConfigured(row: InternalSettingsRow): boolean {
  if (!row.fast2smsEnabled) return false;
  if (!getEffectiveFast2SmsKey(row).key) return false;
  if (row.fast2smsRoute === 'dlt') {
    return Boolean(row.fast2smsSenderId.trim() && row.fast2smsDltTemplateId.trim());
  }
  return true;
}

export function isFirebaseFallbackReady(
  row: InternalSettingsRow,
  purpose: SmsOtpPurpose,
  firebaseReadyOverride?: boolean
): boolean {
  if (row.fallbackProvider !== 'firebase' || !row.firebaseEnabled) return false;
  if (!FIREBASE_COMPATIBLE_PURPOSES.has(purpose)) return false;
  if (firebaseReadyOverride !== undefined) return firebaseReadyOverride;
  return HAS_FIREBASE_PROJECT && HAS_FIREBASE_CLIENT_ENV;
}

const demoState: {
  settings: InternalSettingsRow;
  challenges: Map<string, DemoOtpChallenge>;
  consumedTokenIds: Set<string>;
  idempotencyCache: Map<string, { result: SendSmsOtpResult; expiresAtMs: number }>;
  logs: SmsDeliveryLogRecord[];
  nextLogId: number;
} = {
  settings: {
    firebaseEnabled: true,
    fast2smsEnabled: false,
    primaryProvider: 'firebase',
    fallbackProvider: 'none',
    fast2smsApiKeyEnc: null,
    fast2smsSenderId: '',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
    maintenanceMode: false,
    maintenanceMessage: DEFAULT_MAINTENANCE_MSG,
    updatedAt: new Date().toISOString(),
  },
  challenges: new Map(),
  consumedTokenIds: new Set(),
  idempotencyCache: new Map(),
  logs: [],
  nextLogId: 1,
};

function isTableMissingError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ER_NO_SUCH_TABLE' || code === '42S02';
}

function getEffectiveFast2SmsKey(row: InternalSettingsRow): { key: string; fromEnv: boolean } {
  const stored = decryptSecretValue(row.fast2smsApiKeyEnc).trim();
  if (stored) return { key: stored, fromEnv: false };
  const envKey = (process.env.FAST2SMS_API_KEY || '').trim();
  if (envKey) return { key: envKey, fromEnv: true };
  return { key: '', fromEnv: false };
}

function toSafeAdminSettings(row: InternalSettingsRow): AdminOtpSmsSettings {
  const stored = decryptSecretValue(row.fast2smsApiKeyEnc).trim();
  const envKey = (process.env.FAST2SMS_API_KEY || '').trim();
  const activeKey = stored || envKey;
  return {
    firebaseEnabled: row.firebaseEnabled,
    fast2smsEnabled: row.fast2smsEnabled,
    primaryProvider: row.primaryProvider,
    fallbackProvider: row.fallbackProvider,
    fast2smsHasApiKey: Boolean(activeKey),
    fast2smsApiKeyMasked: activeKey ? maskApiKey(activeKey) : '',
    fast2smsEnvKeyConfigured: Boolean(envKey),
    fast2smsSenderId: row.fast2smsSenderId,
    fast2smsRoute: row.fast2smsRoute,
    fast2smsDltTemplateId: row.fast2smsDltTemplateId,
    fast2smsEntityId: row.fast2smsEntityId,
    otpTtlMinutes: row.otpTtlMinutes,
    otpMaxAttempts: row.otpMaxAttempts,
    otpCooldownSeconds: row.otpCooldownSeconds,
    firebaseAdminConfigured: HAS_FIREBASE_PROJECT || HAS_FIREBASE_ADMIN_CERT,
    firebaseClientConfigured: HAS_FIREBASE_CLIENT_ENV,
    maintenanceMode: row.maintenanceMode,
    maintenanceMessage: row.maintenanceMessage || DEFAULT_MAINTENANCE_MSG,
    updatedAt: row.updatedAt,
  };
}

async function readInternalSettings(): Promise<InternalSettingsRow> {
  if (!mysqlStore) {
    return { ...demoState.settings };
  }
  try {
    const [rows] = await mysqlStore
      .getPool()
      .query<RowDataPacket[]>('SELECT * FROM otp_sms_settings WHERE id = 1 LIMIT 1');
    if (!rows.length) {
      return { ...demoState.settings };
    }
    const r = rows[0];
    return {
      firebaseEnabled: Boolean(r.firebase_enabled),
      fast2smsEnabled: Boolean(r.fast2sms_enabled),
      primaryProvider: r.primary_provider === 'fast2sms' ? 'fast2sms' : 'firebase',
      fallbackProvider:
        r.fallback_provider === 'firebase' || r.fallback_provider === 'fast2sms'
          ? r.fallback_provider
          : 'none',
      fast2smsApiKeyEnc: typeof r.fast2sms_api_key_enc === 'string' ? r.fast2sms_api_key_enc : null,
      fast2smsSenderId: String(r.fast2sms_sender_id || ''),
      fast2smsRoute:
        r.fast2sms_route === 'dlt' || r.fast2sms_route === 'q' ? r.fast2sms_route : 'otp',
      fast2smsDltTemplateId: String(r.fast2sms_dlt_template_id || ''),
      fast2smsEntityId: String(r.fast2sms_entity_id || ''),
      otpTtlMinutes: Math.max(2, Math.min(30, Number(r.otp_ttl_minutes || 10))),
      otpMaxAttempts: Math.max(3, Math.min(10, Number(r.otp_max_attempts || 5))),
      otpCooldownSeconds: Math.max(15, Math.min(300, Number(r.otp_cooldown_seconds || 60))),
      maintenanceMode: Boolean(r.maintenance_mode),
      maintenanceMessage: String(r.maintenance_message || DEFAULT_MAINTENANCE_MSG),
      updatedAt: r.updated_at ? new Date(r.updated_at as string).toISOString() : undefined,
    };
  } catch (err) {
    if (isTableMissingError(err)) {
      return { ...demoState.settings };
    }
    throw err;
  }
}

export async function recordSmsLog(entry: {
  provider: OtpProviderId;
  eventType: string;
  purpose: string;
  recipientMasked: string;
  outcome: 'success' | 'failure' | 'fallback' | 'blocked';
  httpStatus?: number | null;
  failureReason?: string | null;
  referenceId?: string | null;
  actorId?: number | null;
}): Promise<void> {
  // Never store plaintext secrets or 6-digit OTP codes inside failureReason.
  const sanitizedReason = entry.failureReason
    ? String(entry.failureReason)
        .replace(/\b\d{6}\b/g, '[REDACTED]')
        .slice(0, 290)
    : null;
  if (!mysqlStore) {
    demoState.logs.unshift({
      id: demoState.nextLogId++,
      provider: entry.provider,
      eventType: entry.eventType.slice(0, 40),
      purpose: entry.purpose.slice(0, 40),
      recipientMasked: entry.recipientMasked.slice(0, 32),
      outcome: entry.outcome,
      httpStatus: entry.httpStatus ?? null,
      failureReason: sanitizedReason,
      referenceId: entry.referenceId ? entry.referenceId.slice(0, 80) : null,
      actorId: entry.actorId ?? null,
      createdAt: new Date().toISOString(),
    });
    if (demoState.logs.length > 500) demoState.logs.length = 500;
    return;
  }
  try {
    await mysqlStore.getPool().query(
      `INSERT INTO sms_delivery_logs
        (provider, event_type, purpose, recipient_masked, outcome, http_status, failure_reason, reference_id, actor_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.provider,
        entry.eventType.slice(0, 40),
        entry.purpose.slice(0, 40),
        entry.recipientMasked.slice(0, 32),
        entry.outcome,
        entry.httpStatus ?? null,
        sanitizedReason,
        entry.referenceId ? entry.referenceId.slice(0, 80) : null,
        entry.actorId ?? null,
      ]
    );
  } catch (err) {
    if (!isTableMissingError(err)) {
      console.error('[SMS Log Error]', err instanceof Error ? err.message : err);
    }
  }
}

export async function getPublicOtpAndMaintenanceStatus(): Promise<{
  otpSettings: OtpSmsPublicStatus;
  maintenance: MaintenanceStatus;
}> {
  const row = await readInternalSettings();
  const fast2Key = getEffectiveFast2SmsKey(row).key;
  const supportsFirebaseOtp = row.firebaseEnabled && HAS_FIREBASE_PROJECT && HAS_FIREBASE_CLIENT_ENV;
  const supportsBackendSmsOtp = row.fast2smsEnabled && Boolean(fast2Key);
  return {
    otpSettings: {
      firebaseEnabled: row.firebaseEnabled,
      fast2smsEnabled: row.fast2smsEnabled,
      primaryProvider: row.primaryProvider,
      fallbackProvider: row.fallbackProvider,
      supportsBackendSmsOtp,
      supportsFirebaseOtp,
    },
    maintenance: {
      enabled: row.maintenanceMode,
      message: row.maintenanceMessage || DEFAULT_MAINTENANCE_MSG,
    },
  };
}

export async function getMaintenanceStatus(): Promise<MaintenanceStatus> {
  const row = await readInternalSettings();
  return {
    enabled: row.maintenanceMode,
    message: row.maintenanceMessage || DEFAULT_MAINTENANCE_MSG,
  };
}

export async function getAdminOtpSmsSettings(actor: SafeUser): Promise<AdminOtpSmsSettings> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can view OTP and SMS provider settings.');
  }
  const row = await readInternalSettings();
  return toSafeAdminSettings(row);
}

const updateOtpSettingsSchema = z.object({
  firebaseEnabled: z.boolean(),
  fast2smsEnabled: z.boolean(),
  primaryProvider: z.enum(['firebase', 'fast2sms']),
  fallbackProvider: z.enum(['none', 'firebase', 'fast2sms']),
  fast2smsApiKey: z.string().trim().max(256).optional(),
  clearFast2smsApiKey: z.boolean().optional(),
  fast2smsSenderId: z.string().trim().max(20).regex(/^[A-Za-z0-9]*$/, 'Sender ID must be alphanumeric.'),
  fast2smsRoute: z.enum(['otp', 'dlt', 'q']),
  fast2smsDltTemplateId: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]*$/, 'Invalid DLT template ID.'),
  fast2smsEntityId: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]*$/, 'Invalid entity ID.'),
  otpTtlMinutes: z.coerce.number().int().min(2).max(30),
  otpMaxAttempts: z.coerce.number().int().min(3).max(10),
  otpCooldownSeconds: z.coerce.number().int().min(15).max(300),
});

export async function updateAdminOtpSmsSettings(
  actor: SafeUser,
  rawBody: unknown
): Promise<AdminOtpSmsSettings> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can update OTP and SMS provider settings.');
  }
  const parsed = updateOtpSettingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid OTP/SMS configuration.');
  }
  const data = parsed.data;
  if (data.fallbackProvider === data.primaryProvider) {
    throw new AppError(400, 'Fallback provider must be different from the primary provider.');
  }
  if (data.primaryProvider === 'firebase' && !data.firebaseEnabled) {
    throw new AppError(400, 'Primary provider Firebase must be enabled.');
  }
  if (data.primaryProvider === 'fast2sms' && !data.fast2smsEnabled) {
    throw new AppError(400, 'Primary provider Fast2SMS must be enabled.');
  }
  if (data.fast2smsEnabled && data.fast2smsRoute === 'dlt') {
    if (!data.fast2smsSenderId) {
      throw new AppError(400, 'DLT route requires a registered Sender ID.');
    }
    if (!data.fast2smsDltTemplateId) {
      throw new AppError(400, 'DLT route requires a valid DLT Template ID.');
    }
  }

  const current = await readInternalSettings();
  let nextEncKey = current.fast2smsApiKeyEnc;
  if (data.clearFast2smsApiKey) {
    nextEncKey = null;
  } else if (data.fast2smsApiKey && data.fast2smsApiKey.length > 0) {
    nextEncKey = encryptSecretValue(data.fast2smsApiKey);
  }

  const now = new Date().toISOString();
  const nextRow: InternalSettingsRow = {
    ...current,
    firebaseEnabled: data.firebaseEnabled,
    fast2smsEnabled: data.fast2smsEnabled,
    primaryProvider: data.primaryProvider,
    fallbackProvider: data.fallbackProvider,
    fast2smsApiKeyEnc: nextEncKey,
    fast2smsSenderId: data.fast2smsSenderId,
    fast2smsRoute: data.fast2smsRoute,
    fast2smsDltTemplateId: data.fast2smsDltTemplateId,
    fast2smsEntityId: data.fast2smsEntityId,
    otpTtlMinutes: data.otpTtlMinutes,
    otpMaxAttempts: data.otpMaxAttempts,
    otpCooldownSeconds: data.otpCooldownSeconds,
    updatedAt: now,
  };

  if (!mysqlStore) {
    demoState.settings = nextRow;
  } else {
    try {
      await mysqlStore.getPool().query(
        `INSERT INTO otp_sms_settings (
          id, firebase_enabled, fast2sms_enabled, primary_provider, fallback_provider,
          fast2sms_api_key_enc, fast2sms_sender_id, fast2sms_route, fast2sms_dlt_template_id,
          fast2sms_entity_id, otp_ttl_minutes, otp_max_attempts, otp_cooldown_seconds, updated_by
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          firebase_enabled = VALUES(firebase_enabled),
          fast2sms_enabled = VALUES(fast2sms_enabled),
          primary_provider = VALUES(primary_provider),
          fallback_provider = VALUES(fallback_provider),
          fast2sms_api_key_enc = VALUES(fast2sms_api_key_enc),
          fast2sms_sender_id = VALUES(fast2sms_sender_id),
          fast2sms_route = VALUES(fast2sms_route),
          fast2sms_dlt_template_id = VALUES(fast2sms_dlt_template_id),
          fast2sms_entity_id = VALUES(fast2sms_entity_id),
          otp_ttl_minutes = VALUES(otp_ttl_minutes),
          otp_max_attempts = VALUES(otp_max_attempts),
          otp_cooldown_seconds = VALUES(otp_cooldown_seconds),
          updated_by = VALUES(updated_by)`,
        [
          nextRow.firebaseEnabled ? 1 : 0,
          nextRow.fast2smsEnabled ? 1 : 0,
          nextRow.primaryProvider,
          nextRow.fallbackProvider,
          nextRow.fast2smsApiKeyEnc,
          nextRow.fast2smsSenderId,
          nextRow.fast2smsRoute,
          nextRow.fast2smsDltTemplateId,
          nextRow.fast2smsEntityId,
          nextRow.otpTtlMinutes,
          nextRow.otpMaxAttempts,
          nextRow.otpCooldownSeconds,
          actor.id,
        ]
      );
    } catch (err) {
      if (isTableMissingError(err)) {
        throw new AppError(
          503,
          'Run migration 014_otp_sms_and_maintenance.sql before saving OTP/SMS settings.',
          'SMS_MIGRATION_REQUIRED'
        );
      }
      throw err;
    }
  }

  await recordSmsLog({
    provider: nextRow.primaryProvider,
    eventType: 'config_updated',
    purpose: 'admin_settings',
    recipientMasked: maskIdentifier(actor.email || actor.phone),
    outcome: 'success',
    failureReason: null,
    actorId: actor.id,
  });

  return toSafeAdminSettings(nextRow);
}

const maintenanceUpdateSchema = z.object({
  enabled: z.boolean(),
  message: z.string().trim().max(400),
});

export async function updateMaintenanceMode(
  actor: SafeUser,
  rawBody: unknown
): Promise<MaintenanceStatus> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can change maintenance mode.');
  }
  const parsed = maintenanceUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'Invalid maintenance mode settings.');
  }
  const cleanMsg = parsed.data.message
    .replace(/<script\b|<\/script|javascript:|onerror\s*=|onload\s*=/gi, '')
    .trim() || DEFAULT_MAINTENANCE_MSG;

  if (!mysqlStore) {
    demoState.settings.maintenanceMode = parsed.data.enabled;
    demoState.settings.maintenanceMessage = cleanMsg;
    demoState.settings.updatedAt = new Date().toISOString();
    return { enabled: parsed.data.enabled, message: cleanMsg };
  }
  try {
    await mysqlStore.getPool().query(
      `INSERT INTO otp_sms_settings (id, maintenance_mode, maintenance_message, updated_by)
       VALUES (1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         maintenance_mode = VALUES(maintenance_mode),
         maintenance_message = VALUES(maintenance_message),
         updated_by = VALUES(updated_by)`,
      [parsed.data.enabled ? 1 : 0, cleanMsg, actor.id]
    );
    return { enabled: parsed.data.enabled, message: cleanMsg };
  } catch (err) {
    if (isTableMissingError(err)) {
      throw new AppError(
        503,
        'Run migration 014_otp_sms_and_maintenance.sql before toggling maintenance mode.',
        'SMS_MIGRATION_REQUIRED'
      );
    }
    throw err;
  }
}

export async function getSmsDeliveryLogs(
  actor: SafeUser,
  filters?: { provider?: string; outcome?: string; limit?: number }
): Promise<SmsDeliveryLogRecord[]> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can view SMS delivery logs.');
  }
  const limit = Math.max(1, Math.min(200, Number(filters?.limit || 60)));
  if (!mysqlStore) {
    return demoState.logs
      .filter((l) => {
        if (filters?.provider && filters.provider !== 'all' && l.provider !== filters.provider) return false;
        if (filters?.outcome && filters.outcome !== 'all' && l.outcome !== filters.outcome) return false;
        return true;
      })
      .slice(0, limit);
  }
  try {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters?.provider && (filters.provider === 'firebase' || filters.provider === 'fast2sms')) {
      clauses.push('provider = ?');
      params.push(filters.provider);
    }
    if (
      filters?.outcome &&
      ['success', 'failure', 'fallback', 'blocked'].includes(filters.outcome)
    ) {
      clauses.push('outcome = ?');
      params.push(filters.outcome);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT * FROM sms_delivery_logs ${whereSql} ORDER BY id DESC LIMIT ?`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      provider: r.provider === 'fast2sms' ? 'fast2sms' : 'firebase',
      eventType: String(r.event_type || ''),
      purpose: String(r.purpose || ''),
      recipientMasked: String(r.recipient_masked || ''),
      outcome: r.outcome as SmsDeliveryLogRecord['outcome'],
      httpStatus: r.http_status === null ? null : Number(r.http_status),
      failureReason: r.failure_reason ? String(r.failure_reason) : null,
      referenceId: r.reference_id ? String(r.reference_id) : null,
      actorId: r.actor_id === null ? null : Number(r.actor_id),
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissingError(err)) return [];
    throw err;
  }
}

async function callFast2Sms(
  apiKey: string,
  row: InternalSettingsRow,
  phoneDigits: string,
  otp: string,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status: number; requestId?: string; reason?: string }> {
  const payload: Record<string, string> = {
    numbers: phoneDigits,
    route: row.fast2smsRoute,
  };
  if (row.fast2smsRoute === 'otp') {
    payload.variables_values = otp;
  } else if (row.fast2smsRoute === 'dlt') {
    payload.sender_id = row.fast2smsSenderId;
    payload.message = row.fast2smsDltTemplateId;
    payload.variables_values = otp;
  } else {
    payload.message = `Your GharBondhu verification code is ${otp}. Valid for ${row.otpTtlMinutes} minutes. Do not share.`;
  }

  try {
    const response = await fetchImpl(FAST2SMS_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const text = await response.text().catch(() => '');
    let json: { return?: boolean; request_id?: string; message?: string | string[] } = {};
    try {
      json = JSON.parse(text);
    } catch {
      // keep raw fallback
    }
    if (response.ok && json.return === true) {
      return {
        ok: true,
        status: response.status,
        requestId: typeof json.request_id === 'string' ? json.request_id : undefined,
      };
    }
    const msg = Array.isArray(json.message)
      ? json.message.join(' ')
      : typeof json.message === 'string'
        ? json.message
        : `Fast2SMS returned HTTP ${response.status}`;
    return { ok: false, status: response.status, reason: msg.slice(0, 260) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      reason: err instanceof Error ? err.message.slice(0, 240) : 'Fast2SMS network error.',
    };
  }
}

export interface SendSmsOtpResult {
  mode: 'backend_otp' | 'fallback_firebase';
  provider: OtpProviderId;
  challengeId?: string;
  maskedPhone: string;
  expiresAt?: string;
  cooldownSeconds: number;
  message: string;
}

export async function sendBackendSmsOtp(
  input: {
    phone: string;
    purpose: SmsOtpPurpose;
    ipAddress?: string | null;
    actorId?: number | null;
    idempotencyKey?: string | null;
  },
  deps?: {
    fetchImpl?: typeof fetch;
    otpOverrideForTest?: string;
    firebaseFallbackReadyOverrideForTest?: boolean;
    forceProductionCheckForTest?: boolean;
  }
): Promise<SendSmsOtpResult> {
  const phoneDigits = normalizeIndianPhoneDigits(input.phone);
  if (!phoneDigits) {
    throw new AppError(400, 'Enter a valid 10-digit Indian mobile number.');
  }

  // Prevent duplicate OTP delivery on client retries sharing an idempotency key
  const idemKey = input.idempotencyKey?.trim() ? `${phoneDigits}:${input.purpose}:${input.idempotencyKey.trim()}` : '';
  if (idemKey) {
    const cached = demoState.idempotencyCache.get(idemKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.result;
    }
    if (cached) demoState.idempotencyCache.delete(idemKey);
  }

  const maskedPhone = maskIdentifier(phoneDigits);
  const settings = await readInternalSettings();
  const fetchImpl = deps?.fetchImpl || fetch;

  const canUseFast2Sms = isFast2SmsConfigured(settings);
  const canFallbackFirebase = isFirebaseFallbackReady(
    settings,
    input.purpose,
    deps?.firebaseFallbackReadyOverrideForTest
  );

  if (!canUseFast2Sms) {
    if (canFallbackFirebase) {
      await recordSmsLog({
        provider: 'firebase',
        eventType: 'fallback_triggered',
        purpose: input.purpose,
        recipientMasked: maskedPhone,
        outcome: 'fallback',
        failureReason: !settings.fast2smsEnabled
          ? 'Fast2SMS is disabled; switched to configured Firebase fallback.'
          : settings.fast2smsRoute === 'dlt' && (!settings.fast2smsSenderId || !settings.fast2smsDltTemplateId)
            ? 'Fast2SMS DLT configuration incomplete; switched to configured Firebase fallback.'
            : 'Fast2SMS API key is not configured; switched to configured Firebase fallback.',
        actorId: input.actorId ?? null,
      });
      const res: SendSmsOtpResult = {
        mode: 'fallback_firebase',
        provider: 'firebase',
        maskedPhone,
        cooldownSeconds: settings.otpCooldownSeconds,
        message: 'Switching to Firebase Phone Authentication.',
      };
      if (idemKey) demoState.idempotencyCache.set(idemKey, { result: res, expiresAtMs: Date.now() + 60_000 });
      return res;
    }
    await recordSmsLog({
      provider: 'fast2sms',
      eventType: 'send_otp',
      purpose: input.purpose,
      recipientMasked: maskedPhone,
      outcome: 'blocked',
      failureReason: 'Fast2SMS unavailable and Firebase fallback is not configured or incompatible for this flow.',
      actorId: input.actorId ?? null,
    });
    throw new AppError(503, 'SMS OTP service is not configured yet.', 'SMS_PROVIDER_UNAVAILABLE');
  }

  // Enforce resend cooldown per phone + purpose
  const nowMs = Date.now();
  const cooldownMs = settings.otpCooldownSeconds * 1000;
  if (!mysqlStore) {
    for (const ch of demoState.challenges.values()) {
      if (ch.phoneDigits === phoneDigits && ch.purpose === input.purpose) {
        if (ch.lockedUntilMs && ch.lockedUntilMs > nowMs) {
          throw new AppError(429, 'Too many invalid OTP attempts. Please try again later.', 'OTP_LOCKED');
        }
        if (nowMs - ch.createdAtMs < cooldownMs) {
          const waitSec = Math.ceil((cooldownMs - (nowMs - ch.createdAtMs)) / 1000);
          throw new AppError(429, `Please wait ${waitSec}s before requesting another OTP.`, 'OTP_COOLDOWN');
        }
      }
    }
  } else {
    try {
      const [recent] = await mysqlStore.getPool().query<RowDataPacket[]>(
        `SELECT created_at, locked_until FROM phone_otp_challenges
         WHERE phone_digits = ? AND purpose = ?
         ORDER BY created_at DESC LIMIT 1`,
        [phoneDigits, input.purpose]
      );
      if (recent.length) {
        const lockedMs = recent[0].locked_until ? new Date(recent[0].locked_until as string).getTime() : 0;
        if (lockedMs > nowMs) {
          throw new AppError(429, 'Too many invalid OTP attempts. Please try again later.', 'OTP_LOCKED');
        }
        const createdMs = new Date(recent[0].created_at as string).getTime();
        if (nowMs - createdMs < cooldownMs) {
          const waitSec = Math.ceil((cooldownMs - (nowMs - createdMs)) / 1000);
          throw new AppError(429, `Please wait ${waitSec}s before requesting another OTP.`, 'OTP_COOLDOWN');
        }
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (isTableMissingError(err)) {
        throw new AppError(
          503,
          'Run migration 014_otp_sms_and_maintenance.sql before using backend SMS OTP.',
          'SMS_MIGRATION_REQUIRED'
        );
      }
      throw err;
    }
  }

  const { key: apiKey } = getEffectiveFast2SmsKey(settings);
  const otp = deps?.otpOverrideForTest && /^\d{6}$/.test(deps.otpOverrideForTest)
    ? deps.otpOverrideForTest
    : crypto.randomInt(100000, 1000000).toString();
  const challengeId = crypto.randomUUID();
  const otpHash = hashChallengeOtp(challengeId, phoneDigits, input.purpose, otp);
  const expiresAtMs = nowMs + settings.otpTtlMinutes * 60 * 1000;
  const expiresAtIso = new Date(expiresAtMs).toISOString();

  const sendRes = await callFast2Sms(apiKey, settings, phoneDigits, otp, fetchImpl);
  if (!sendRes.ok) {
    await recordSmsLog({
      provider: 'fast2sms',
      eventType: 'send_otp',
      purpose: input.purpose,
      recipientMasked: maskedPhone,
      outcome: 'failure',
      httpStatus: sendRes.status || null,
      failureReason: sendRes.reason || 'Fast2SMS delivery failed.',
      actorId: input.actorId ?? null,
    });
    if (canFallbackFirebase) {
      await recordSmsLog({
        provider: 'firebase',
        eventType: 'fallback_triggered',
        purpose: input.purpose,
        recipientMasked: maskedPhone,
        outcome: 'fallback',
        failureReason: `Fast2SMS failed (${sendRes.reason || 'error'}); switched to verified Firebase fallback.`,
        actorId: input.actorId ?? null,
      });
      const res: SendSmsOtpResult = {
        mode: 'fallback_firebase',
        provider: 'firebase',
        maskedPhone,
        cooldownSeconds: settings.otpCooldownSeconds,
        message: 'Primary SMS provider unavailable. Switching to Firebase Phone Authentication.',
      };
      if (idemKey) demoState.idempotencyCache.set(idemKey, { result: res, expiresAtMs: Date.now() + 60_000 });
      return res;
    }
    throw new AppError(502, `SMS delivery failed: ${sendRes.reason || 'Provider error.'}`, 'SMS_SEND_FAILED');
  }

  // Persist hashed OTP challenge (never plaintext OTP!)
  if (!mysqlStore) {
    // Invalidate any prior unused challenge for the same phone + purpose
    for (const ch of demoState.challenges.values()) {
      if (ch.phoneDigits === phoneDigits && ch.purpose === input.purpose && !ch.usedAtMs) {
        ch.usedAtMs = nowMs;
      }
    }
    demoState.challenges.set(challengeId, {
      id: challengeId,
      phoneDigits,
      purpose: input.purpose,
      otpHash,
      provider: 'fast2sms',
      attempts: 0,
      maxAttempts: settings.otpMaxAttempts,
      expiresAtMs,
      usedAtMs: null,
      lockedUntilMs: null,
      createdAtMs: nowMs,
      createdIp: input.ipAddress ?? null,
    });
  } else {
    const conn = await mysqlStore.getPool().getConnection();
    try {
      await conn.beginTransaction();
      await conn.query(
        `UPDATE phone_otp_challenges SET used_at = NOW()
         WHERE phone_digits = ? AND purpose = ? AND used_at IS NULL`,
        [phoneDigits, input.purpose]
      );
      await conn.query(
        `INSERT INTO phone_otp_challenges
          (id, phone_digits, purpose, otp_hash, provider, attempts, max_attempts, expires_at, created_ip)
         VALUES (?, ?, ?, ?, 'fast2sms', 0, ?, ?, ?)`,
        [
          challengeId,
          phoneDigits,
          input.purpose,
          otpHash,
          settings.otpMaxAttempts,
          new Date(expiresAtMs),
          input.ipAddress ?? null,
        ]
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  await recordSmsLog({
    provider: 'fast2sms',
    eventType: 'send_otp',
    purpose: input.purpose,
    recipientMasked: maskedPhone,
    outcome: 'success',
    httpStatus: sendRes.status,
    referenceId: sendRes.requestId || challengeId,
    actorId: input.actorId ?? null,
  });

  const result: SendSmsOtpResult = {
    mode: 'backend_otp',
    provider: 'fast2sms',
    challengeId,
    maskedPhone,
    expiresAt: expiresAtIso,
    cooldownSeconds: settings.otpCooldownSeconds,
    message: `6-digit SMS OTP sent to +91 ${maskedPhone}.`,
  };
  if (idemKey) {
    demoState.idempotencyCache.set(idemKey, { result, expiresAtMs: Date.now() + settings.otpCooldownSeconds * 1000 });
  }
  return result;
}

export async function verifyBackendSmsOtp(input: {
  challengeId: string;
  phone: string;
  otp: string;
  purpose: SmsOtpPurpose;
}): Promise<{
  verified: true;
  phoneDigits: string;
  provider: OtpProviderId;
  phoneVerificationToken: string;
}> {
  const phoneDigits = normalizeIndianPhoneDigits(input.phone);
  const otp = String(input.otp || '').replace(/\s+/g, '').trim();
  if (!phoneDigits || !/^\d{6}$/.test(otp) || !input.challengeId) {
    throw new AppError(400, 'Enter a valid mobile number and 6-digit OTP.');
  }
  const maskedPhone = maskIdentifier(phoneDigits);
  const nowMs = Date.now();
  const lockDurationMs = 15 * 60 * 1000;

  if (!mysqlStore) {
    const ch = demoState.challenges.get(input.challengeId);
    if (!ch || ch.phoneDigits !== phoneDigits || ch.purpose !== input.purpose) {
      throw new AppError(400, 'Invalid or unknown OTP session.', 'OTP_NOT_FOUND');
    }
    if (ch.usedAtMs) {
      await recordSmsLog({
        provider: ch.provider,
        eventType: 'verify_otp',
        purpose: input.purpose,
        recipientMasked: maskedPhone,
        outcome: 'blocked',
        failureReason: 'Attempted OTP replay.',
        referenceId: ch.id,
      });
      throw new AppError(409, 'This OTP has already been used. Please request a new OTP.', 'OTP_REPLAY');
    }
    if (ch.lockedUntilMs && ch.lockedUntilMs > nowMs) {
      throw new AppError(429, 'OTP verification is temporarily locked.', 'OTP_LOCKED');
    }
    if (ch.expiresAtMs < nowMs) {
      throw new AppError(400, 'OTP has expired. Please request a fresh code.', 'OTP_EXPIRED');
    }
    const candidateHash = hashChallengeOtp(ch.id, ch.phoneDigits, ch.purpose, otp);
    if (!timingSafeHexEqual(candidateHash, ch.otpHash)) {
      ch.attempts += 1;
      if (ch.attempts >= ch.maxAttempts) {
        ch.lockedUntilMs = nowMs + lockDurationMs;
      }
      await recordSmsLog({
        provider: ch.provider,
        eventType: 'verify_otp',
        purpose: input.purpose,
        recipientMasked: maskedPhone,
        outcome: 'failure',
        failureReason: ch.attempts >= ch.maxAttempts ? 'Invalid OTP — max attempts reached, locked.' : 'Invalid OTP.',
        referenceId: ch.id,
      });
      throw new AppError(
        400,
        ch.attempts >= ch.maxAttempts
          ? 'Too many incorrect attempts. OTP locked for 15 minutes.'
          : 'Incorrect OTP. Please try again.',
        'OTP_INVALID'
      );
    }
    ch.usedAtMs = nowMs;
    await recordSmsLog({
      provider: ch.provider,
      eventType: 'verify_otp',
      purpose: input.purpose,
      recipientMasked: maskedPhone,
      outcome: 'success',
      referenceId: ch.id,
    });
    return {
      verified: true,
      phoneDigits,
      provider: ch.provider,
      phoneVerificationToken: signBackendPhoneVerificationToken({
        phoneDigits,
        purpose: input.purpose,
        challengeId: ch.id,
        provider: ch.provider,
      }),
    };
  }

  const conn = await mysqlStore.getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT * FROM phone_otp_challenges WHERE id = ? FOR UPDATE',
      [input.challengeId]
    );
    if (!rows.length) {
      await conn.rollback();
      throw new AppError(400, 'Invalid or unknown OTP session.', 'OTP_NOT_FOUND');
    }
    const row = rows[0];
    if (String(row.phone_digits) !== phoneDigits || String(row.purpose) !== input.purpose) {
      await conn.rollback();
      throw new AppError(400, 'OTP session does not match this mobile number or action.', 'OTP_MISMATCH');
    }
    if (row.used_at) {
      await conn.rollback();
      await recordSmsLog({
        provider: 'fast2sms',
        eventType: 'verify_otp',
        purpose: input.purpose,
        recipientMasked: maskedPhone,
        outcome: 'blocked',
        failureReason: 'Attempted OTP replay.',
        referenceId: input.challengeId,
      });
      throw new AppError(409, 'This OTP has already been used.', 'OTP_REPLAY');
    }
    const lockedMs = row.locked_until ? new Date(row.locked_until as string).getTime() : 0;
    if (lockedMs > nowMs) {
      await conn.rollback();
      throw new AppError(429, 'OTP verification is temporarily locked.', 'OTP_LOCKED');
    }
    const expiresMs = new Date(row.expires_at as string).getTime();
    if (expiresMs < nowMs) {
      await conn.rollback();
      throw new AppError(400, 'OTP has expired. Please request a fresh code.', 'OTP_EXPIRED');
    }
    const candidateHash = hashChallengeOtp(input.challengeId, phoneDigits, input.purpose, otp);
    if (!timingSafeHexEqual(candidateHash, String(row.otp_hash))) {
      const nextAttempts = Number(row.attempts) + 1;
      const maxAttempts = Number(row.max_attempts || 5);
      const nextLock = nextAttempts >= maxAttempts ? new Date(nowMs + lockDurationMs) : null;
      await conn.query(
        'UPDATE phone_otp_challenges SET attempts = ?, locked_until = ? WHERE id = ?',
        [nextAttempts, nextLock, input.challengeId]
      );
      await conn.commit();
      await recordSmsLog({
        provider: 'fast2sms',
        eventType: 'verify_otp',
        purpose: input.purpose,
        recipientMasked: maskedPhone,
        outcome: 'failure',
        failureReason: nextLock ? 'Invalid OTP — max attempts reached, locked.' : 'Invalid OTP.',
        referenceId: input.challengeId,
      });
      throw new AppError(
        400,
        nextLock ? 'Too many incorrect attempts. OTP locked for 15 minutes.' : 'Incorrect OTP.',
        'OTP_INVALID'
      );
    }
    await conn.query('UPDATE phone_otp_challenges SET used_at = NOW() WHERE id = ?', [input.challengeId]);
    await conn.commit();
  } catch (err) {
    if (!(err instanceof AppError)) {
      await conn.rollback();
    }
    throw err;
  } finally {
    conn.release();
  }

  await recordSmsLog({
    provider: 'fast2sms',
    eventType: 'verify_otp',
    purpose: input.purpose,
    recipientMasked: maskedPhone,
    outcome: 'success',
    referenceId: input.challengeId,
  });

  return {
    verified: true,
    phoneDigits,
    provider: 'fast2sms',
    phoneVerificationToken: signBackendPhoneVerificationToken({
      phoneDigits,
      purpose: input.purpose,
      challengeId: input.challengeId,
      provider: 'fast2sms',
    }),
  };
}

export async function testSmsProviderConnection(
  actor: SafeUser,
  input: { provider: OtpProviderId; testPhone?: string },
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; provider: OtpProviderId; message: string }> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can test OTP/SMS provider connections.');
  }
  const settings = await readInternalSettings();
  if (input.provider === 'firebase') {
    const ok = HAS_FIREBASE_PROJECT && HAS_FIREBASE_CLIENT_ENV;
    const message = ok
      ? 'Firebase project and client configuration detected. Client Phone OTP runs through Firebase directly.'
      : 'Firebase configuration is incomplete. Check FIREBASE_PROJECT_ID and VITE_FIREBASE_* environment variables.';
    await recordSmsLog({
      provider: 'firebase',
      eventType: 'test_connection',
      purpose: 'admin_test',
      recipientMasked: maskIdentifier(actor.email || actor.phone),
      outcome: ok ? 'success' : 'failure',
      failureReason: ok ? null : message,
      actorId: actor.id,
    });
    return { ok, provider: 'firebase', message };
  }

  const { key, fromEnv } = getEffectiveFast2SmsKey(settings);
  if (!key) {
    const message = 'No Fast2SMS API key saved or configured in FAST2SMS_API_KEY.';
    await recordSmsLog({
      provider: 'fast2sms',
      eventType: 'test_connection',
      purpose: 'admin_test',
      recipientMasked: maskIdentifier(actor.email || actor.phone),
      outcome: 'failure',
      failureReason: message,
      actorId: actor.id,
    });
    return { ok: false, provider: 'fast2sms', message };
  }

  if (input.testPhone && input.testPhone.trim()) {
    const res = await sendBackendSmsOtp(
      { phone: input.testPhone, purpose: 'admin_test', actorId: actor.id },
      { fetchImpl }
    );
    return {
      ok: res.mode === 'backend_otp',
      provider: res.provider,
      message: res.message,
    };
  }

  const msg = `Fast2SMS API key is configured (${fromEnv ? 'env var' : 'encrypted DB'}), route="${settings.fast2smsRoute}". Enter a 10-digit test mobile to send a live OTP test.`;
  await recordSmsLog({
    provider: 'fast2sms',
    eventType: 'test_connection',
    purpose: 'admin_test',
    recipientMasked: maskIdentifier(actor.email || actor.phone),
    outcome: 'success',
    failureReason: null,
    actorId: actor.id,
  });
  return { ok: true, provider: 'fast2sms', message: msg };
}

/**
 * Atomically marks a verified backend phone verification token as consumed (single-use).
 * In production, durable MySQL storage with migration 015 (`token_consumed_at`) is MANDATORY;
 * the function fails closed instead of silently falling back to in-memory state.
 */
export async function consumeBackendPhoneVerificationToken(
  challengeId: string,
  opts?: { forceProductionModeForTest?: boolean; simulateSchemaMissingForTest?: boolean }
): Promise<void> {
  if (!challengeId) {
    throw new AppError(400, 'Invalid mobile verification reference.', 'INVALID_PHONE_TOKEN');
  }
  const enforceProduction = IS_PRODUCTION || Boolean(opts?.forceProductionModeForTest);
  const devMemoryAllowed = !enforceProduction && (!mysqlStore || process.env.ALLOW_DEV_MEMORY_OTP_FALLBACK === 'true');

  if (opts?.simulateSchemaMissingForTest) {
    if (enforceProduction) {
      throw new AppError(
        503,
        'Mobile verification replay protection schema (migration 015) is required in production.',
        'MIGRATION_015_REQUIRED'
      );
    }
    if (!devMemoryAllowed) {
      throw new AppError(
        503,
        'Run migration 015_fix_site_content_fk_types.sql to enable durable OTP replay protection.',
        'MIGRATION_015_REQUIRED'
      );
    }
  }

  if (!mysqlStore) {
    if (enforceProduction) {
      throw new AppError(
        503,
        'Database-backed OTP replay protection is mandatory in production.',
        'OTP_REPLAY_STORE_UNAVAILABLE'
      );
    }
    if (demoState.consumedTokenIds.has(challengeId)) {
      throw new AppError(
        409,
        'This mobile verification token has already been used. Please request a fresh OTP.',
        'PHONE_TOKEN_REPLAY'
      );
    }
    demoState.consumedTokenIds.add(challengeId);
    return;
  }

  try {
    const [res] = await mysqlStore.getPool().query(
      `UPDATE phone_otp_challenges
       SET token_consumed_at = NOW()
       WHERE id = ? AND used_at IS NOT NULL AND token_consumed_at IS NULL`,
      [challengeId]
    );
    const affected = Number((res as { affectedRows?: number })?.affectedRows ?? 0);
    if (affected === 0) {
      throw new AppError(
        409,
        'This mobile verification token has already been used or is invalid.',
        'PHONE_TOKEN_REPLAY'
      );
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    const code = (err as { code?: string })?.code;
    if (code === 'ER_BAD_FIELD_ERROR' || code === 'ER_NO_SUCH_TABLE' || code === '42S02') {
      if (enforceProduction || !devMemoryAllowed) {
        throw new AppError(
          503,
          'Run migration 015_fix_site_content_fk_types.sql before verifying phone tokens in this environment.',
          'MIGRATION_015_REQUIRED'
        );
      }
      if (demoState.consumedTokenIds.has(challengeId)) {
        throw new AppError(
          409,
          'This mobile verification token has already been used.',
          'PHONE_TOKEN_REPLAY'
        );
      }
      demoState.consumedTokenIds.add(challengeId);
      return;
    }
    throw err;
  }
}

/** Test-only helper to clear in-memory demo SMS state cleanly between test cases. */
export function resetDemoSmsStateForTests(): void {
  demoState.settings = {
    firebaseEnabled: true,
    fast2smsEnabled: false,
    primaryProvider: 'firebase',
    fallbackProvider: 'none',
    fast2smsApiKeyEnc: null,
    fast2smsSenderId: '',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
    maintenanceMode: false,
    maintenanceMessage: DEFAULT_MAINTENANCE_MSG,
    updatedAt: new Date().toISOString(),
  };
  demoState.challenges.clear();
  demoState.consumedTokenIds.clear();
  demoState.idempotencyCache.clear();
  demoState.logs = [];
  demoState.nextLogId = 1;
}
