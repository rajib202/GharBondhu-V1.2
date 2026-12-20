import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import type { SafeUser } from '../../src/shared/types.ts';
import { ALLOWED_UPLOAD_EXTENSIONS, UPLOADS_DIR, safeUploadPath } from '../config.ts';

const ALLOWED_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

const PENDING_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const pendingUploads = new Map<string, { ownerId: number; uploadedAt: number }>();

function prunePendingUploads(now: number = Date.now()) {
  for (const [filename, entry] of pendingUploads) {
    if (now - entry.uploadedAt > PENDING_UPLOAD_TTL_MS) {
      pendingUploads.delete(filename);
    }
  }
}

export function registerPendingUpload(filename: string, ownerId: number): void {
  const now = Date.now();
  if (pendingUploads.size > 500) {
    prunePendingUploads(now);
  }
  pendingUploads.set(filename, { ownerId, uploadedAt: now });
}

export function getPendingUploadOwner(filename: string): number | null {
  const entry = pendingUploads.get(filename);
  if (!entry) return null;
  if (Date.now() - entry.uploadedAt > PENDING_UPLOAD_TTL_MS) {
    pendingUploads.delete(filename);
    return null;
  }
  return entry.ownerId;
}

export function parsePrivateUploadUrl(rawUrl: string | null | undefined): {
  isUploadPath: boolean;
  filename: string | null;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { isUploadPath: false, filename: null };
  }
  if (!trimmed.toLowerCase().includes('/api/uploads/')) {
    return { isUploadPath: false, filename: null };
  }
  const prefix = '/api/uploads/';
  if (!trimmed.startsWith(prefix)) {
    return { isUploadPath: true, filename: null };
  }
  const remainder = trimmed.slice(prefix.length);
  const resolved = safeUploadPath(remainder);
  const ext = path.extname(remainder).toLowerCase();
  if (!resolved || !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return { isUploadPath: true, filename: null };
  }
  return { isUploadPath: true, filename: remainder };
}

export async function canUserAccessUpload(
  user: SafeUser | null | undefined,
  rawUrl: string | null | undefined,
  checkDbAccess: (
    actor: SafeUser,
    uploadUrl: string
  ) => Promise<'allow' | 'deny' | 'unlinked'> | 'allow' | 'deny' | 'unlinked',
  checkUploadOwner?: (uploadUrl: string) => Promise<number | null> | number | null
): Promise<boolean> {
  const parsed = parsePrivateUploadUrl(rawUrl);
  if (!parsed.isUploadPath) return true;
  if (!parsed.filename || !user) return false;
  if (user.role === 'admin') return true;
  const normalizedUrl = `/api/uploads/${parsed.filename}`;
  const decision = await checkDbAccess(user, normalizedUrl);
  if (decision === 'allow') return true;
  if (decision === 'unlinked') {
    if (getPendingUploadOwner(parsed.filename) === user.id) return true;
    if (checkUploadOwner) {
      const ownerId = await checkUploadOwner(normalizedUrl);
      if (ownerId === user.id) return true;
    }
  }
  return false;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = ALLOWED_MIME_TYPES.get(file.mimetype);
    if (!ext) {
      return cb(new Error('Only JPG, PNG, and WebP images are allowed.'), '');
    }
    const safeName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, safeName);
  },
});

export const uploadImage = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max
    files: 6,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(file.mimetype) || (ext && !ALLOWED_UPLOAD_EXTENSIONS.has(ext))) {
      return cb(new Error('Invalid image file type. Allowed: JPG, PNG, WebP (max 5 MB).'));
    }
    cb(null, true);
  },
});
