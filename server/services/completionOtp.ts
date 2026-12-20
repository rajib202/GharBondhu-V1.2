import crypto from 'crypto';
import { OTP_CONFIG } from '../config.ts';

function deriveKey(purpose: string): Buffer {
  return crypto.createHash('sha256').update(`${OTP_CONFIG.secret}:gharbondhu:${purpose}`).digest();
}

/** Cryptographically unpredictable 6-digit numeric completion OTP. */
export function generateCompletionOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/** HMAC-SHA256 bound to a specific bookingId to prevent cross-booking OTP reuse. */
export function hashCompletionOtp(bookingId: number, otp: string): string {
  const key = deriveKey('completion-otp-hmac');
  return crypto.createHmac('sha256', key).update(`${bookingId}:${otp.trim()}`).digest('hex');
}

/** Constant-time verification of a user-supplied OTP against its stored booking-bound hash. */
export function verifyCompletionOtpHash(bookingId: number, providedOtp: string, storedHash: string): boolean {
  const normalized = providedOtp.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(normalized) || !storedHash) return false;
  const candidate = Buffer.from(hashCompletionOtp(bookingId, normalized), 'utf8');
  const expected = Buffer.from(storedHash, 'utf8');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

/** AES-256-GCM encryption with booking-bound AAD so the owning customer can view active OTP in-app without storing plaintext in DB. */
export function encryptCustomerOtp(bookingId: number, otp: string): string {
  const key = deriveKey('completion-otp-enc');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`gb-otp:${bookingId}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(otp, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptCustomerOtp(bookingId: number, payload: string | null | undefined): string | null {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const key = deriveKey('completion-otp-enc');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAAD(Buffer.from(`gb-otp:${bookingId}`, 'utf8'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function normalizeIndianPhoneDigits(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 10) return '';
  return digits.slice(-10);
}

export function maskIdentifier(identifier: string): string {
  const trimmed = String(identifier || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const head = local.slice(0, Math.min(2, local.length));
    return `${head}***@${domain || '***'}`.slice(0, 120);
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 4) {
    return `***${digits.slice(-4)}`;
  }
  return '***';
}
