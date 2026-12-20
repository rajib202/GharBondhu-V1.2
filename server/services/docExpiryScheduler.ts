import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { SafeUser } from '../../src/shared/types.ts';
import { demoStore, mysqlStore } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';
import { listAllProviderDocumentsInternal } from './phase3Service.ts';

export type DocExpiryMilestone = '30d' | '7d' | 'expired';
export type DocExpiryChannel = 'in_app' | 'email' | 'sms';
export type DocExpiryDispatchStatus = 'sent' | 'skipped_unconfigured' | 'skipped_opted_out' | 'failed';

export interface ProviderNotificationPrefs {
  providerId: number;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  updatedAt: string;
}

export interface DocumentExpiryNotificationRecord {
  id: number;
  documentId: number;
  documentLabel?: string;
  providerId: number;
  providerName?: string;
  milestone: DocExpiryMilestone;
  targetExpiryDate: string;
  channel: DocExpiryChannel;
  status: DocExpiryDispatchStatus;
  detail: string | null;
  attemptedAt: string;
}

export interface DocumentExpirySweepResult {
  scannedDocuments: number;
  sent: number;
  skippedDuplicate: number;
  skippedUnconfigured: number;
  skippedOptedOut: number;
  failed: number;
  records: DocumentExpiryNotificationRecord[];
}

function isTableMissing(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ER_NO_SUCH_TABLE' || code === '42S02';
}

function isDuplicateEntry(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ER_DUP_ENTRY';
}

function isEmailProviderConfigured(): boolean {
  // Only report true if a real SMTP/API mail transport is explicitly configured and verified in code
  return false;
}

function isSmsExpiryTransportConfigured(): boolean {
  // Doc expiry alerts do not send unconfirmed live SMS from the scheduler
  return false;
}

const memPrefs = new Map<number, ProviderNotificationPrefs>();
const memDispatchKeys = new Set<string>();
const memLogs: DocumentExpiryNotificationRecord[] = [];
let memLogNextId = 1;

export function resetDocExpirySchedulerForTests(): void {
  memPrefs.clear();
  memDispatchKeys.clear();
  memLogs.length = 0;
  memLogNextId = 1;
}

function makeDispatchKey(docId: number, milestone: DocExpiryMilestone, expiryDate: string, channel: DocExpiryChannel): string {
  return `${docId}|${milestone}|${expiryDate}|${channel}`;
}

export async function getProviderNotificationPrefs(actor: SafeUser, providerId: number): Promise<ProviderNotificationPrefs> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin' && !(actor.role === 'partner' && actor.id === providerId)) {
    throw new AppError(403, 'Forbidden: cannot view notification preferences for another provider.');
  }
  return getProviderNotificationPrefsInternal(providerId);
}

async function getProviderNotificationPrefsInternal(providerId: number): Promise<ProviderNotificationPrefs> {
  const defaults: ProviderNotificationPrefs = {
    providerId,
    inAppEnabled: true,
    emailEnabled: true,
    smsEnabled: false,
    updatedAt: new Date().toISOString(),
  };
  if (!mysqlStore) {
    return memPrefs.get(providerId) || defaults;
  }
  try {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      'SELECT provider_id, in_app_enabled, email_enabled, sms_enabled, updated_at FROM provider_notification_prefs WHERE provider_id = ? LIMIT 1',
      [providerId]
    );
    if (!rows.length) return defaults;
    const r = rows[0];
    return {
      providerId: Number(r.provider_id),
      inAppEnabled: Boolean(r.in_app_enabled),
      emailEnabled: Boolean(r.email_enabled),
      smsEnabled: Boolean(r.sms_enabled),
      updatedAt: r.updated_at ? new Date(r.updated_at as string).toISOString() : new Date().toISOString(),
    };
  } catch (err) {
    if (isTableMissing(err)) return defaults;
    throw err;
  }
}

export async function updateProviderNotificationPrefs(
  actor: SafeUser,
  providerId: number,
  input: { inAppEnabled?: boolean; emailEnabled?: boolean; smsEnabled?: boolean }
): Promise<ProviderNotificationPrefs> {
  if (actor.role !== 'admin' && !(actor.role === 'partner' && actor.id === providerId)) {
    throw new AppError(403, 'Forbidden: cannot modify notification preferences for another provider.');
  }
  const current = await getProviderNotificationPrefsInternal(providerId);
  const next: ProviderNotificationPrefs = {
    providerId,
    inAppEnabled: input.inAppEnabled ?? current.inAppEnabled,
    emailEnabled: input.emailEnabled ?? current.emailEnabled,
    smsEnabled: input.smsEnabled ?? current.smsEnabled,
    updatedAt: new Date().toISOString(),
  };
  if (!mysqlStore) {
    memPrefs.set(providerId, next);
    return next;
  }
  await mysqlStore.getPool().query(
    `INSERT INTO provider_notification_prefs (provider_id, in_app_enabled, email_enabled, sms_enabled)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       in_app_enabled = VALUES(in_app_enabled),
       email_enabled = VALUES(email_enabled),
       sms_enabled = VALUES(sms_enabled)`,
    [providerId, next.inAppEnabled ? 1 : 0, next.emailEnabled ? 1 : 0, next.smsEnabled ? 1 : 0]
  );
  return next;
}

function classifyMilestone(daysUntilExpiry: number | null, verificationStatus: string): DocExpiryMilestone | null {
  if (verificationStatus === 'rejected') return null;
  if (daysUntilExpiry === null) {
    return verificationStatus === 'expired' ? 'expired' : null;
  }
  if (daysUntilExpiry < 0 || verificationStatus === 'expired') return 'expired';
  if (daysUntilExpiry <= 7) return '7d';
  if (daysUntilExpiry <= 30) return '30d';
  return null;
}

async function sendInAppAlert(
  userId: number,
  cityId: number | null,
  title: string,
  message: string
): Promise<void> {
  if (!mysqlStore) {
    demoStore.addNotification(userId, title, message, cityId);
    return;
  }
  await mysqlStore.getPool().query(
    'INSERT INTO notifications (user_id, city_id, title, message) VALUES (?, ?, ?, ?)',
    [userId, cityId, title, message]
  );
}

async function listStaffRecipients(cityId: number | null): Promise<number[]> {
  if (!mysqlStore) {
    return demoStore.users
      .filter((u) => {
        if (!u.isActive) return false;
        if (u.role === 'admin') return true;
        if (u.role === 'city_admin' && cityId && u.cityAdminProfile?.cityId === cityId) return true;
        return false;
      })
      .map((u) => u.id);
  }
  const params: (number | string)[] = [];
  let sql = `SELECT u.id FROM users u LEFT JOIN city_admins ca ON ca.user_id = u.id WHERE u.is_active = 1 AND (u.role = 'admin'`;
  if (cityId) {
    sql += ` OR (u.role = 'city_admin' AND ca.city_id = ?)`;
    params.push(cityId);
  }
  sql += ')';
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(sql, params);
  return rows.map((r) => Number(r.id));
}

async function reserveDispatchSlot(
  docId: number,
  providerId: number,
  milestone: DocExpiryMilestone,
  targetExpiryDate: string,
  channel: DocExpiryChannel,
  status: DocExpiryDispatchStatus,
  detail: string
): Promise<{ reserved: boolean; record?: DocumentExpiryNotificationRecord }> {
  if (!mysqlStore) {
    const key = makeDispatchKey(docId, milestone, targetExpiryDate, channel);
    if (memDispatchKeys.has(key)) return { reserved: false };
    memDispatchKeys.add(key);
    const rec: DocumentExpiryNotificationRecord = {
      id: memLogNextId++,
      documentId: docId,
      providerId,
      milestone,
      targetExpiryDate,
      channel,
      status,
      detail,
      attemptedAt: new Date().toISOString(),
    };
    memLogs.unshift(rec);
    return { reserved: true, record: rec };
  }
  try {
    const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
      `INSERT INTO document_expiry_notifications
        (document_id, provider_id, milestone, target_expiry_date, channel, status, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [docId, providerId, milestone, targetExpiryDate, channel, status, detail.slice(0, 280)]
    );
    return {
      reserved: true,
      record: {
        id: Number(res.insertId),
        documentId: docId,
        providerId,
        milestone,
        targetExpiryDate,
        channel,
        status,
        detail: detail.slice(0, 280),
        attemptedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    if (isDuplicateEntry(err)) return { reserved: false };
    if (isTableMissing(err)) {
      throw new AppError(
        503,
        'Migration 017 (document_expiry_notifications) has not been applied yet.',
        'MIGRATION_017_REQUIRED'
      );
    }
    throw err;
  }
}

async function updateDispatchStatus(
  id: number,
  status: DocExpiryDispatchStatus,
  detail: string
): Promise<void> {
  if (!mysqlStore) {
    const rec = memLogs.find((r) => r.id === id);
    if (rec) {
      rec.status = status;
      rec.detail = detail;
    }
    return;
  }
  await mysqlStore.getPool().query(
    'UPDATE document_expiry_notifications SET status = ?, detail = ? WHERE id = ?',
    [status, detail.slice(0, 280), id]
  );
}

let sweepInProgress = false;

export async function runDocumentExpiryNotificationSweep(
  actor?: SafeUser | null
): Promise<DocumentExpirySweepResult> {
  if (actor && actor.role !== 'admin' && actor.role !== 'city_admin') {
    throw new AppError(403, 'Only administrators can trigger document expiry sweeps.');
  }
  if (sweepInProgress) {
    return {
      scannedDocuments: 0,
      sent: 0,
      skippedDuplicate: 0,
      skippedUnconfigured: 0,
      skippedOptedOut: 0,
      failed: 0,
      records: [],
    };
  }
  sweepInProgress = true;
  try {
    const allDocs = await listAllProviderDocumentsInternal();
    const filteredDocs =
      actor?.role === 'city_admin'
        ? allDocs.filter((d) => d.cityId === (actor.cityAdminProfile?.cityId ?? -1))
        : allDocs;

    const result: DocumentExpirySweepResult = {
      scannedDocuments: filteredDocs.length,
      sent: 0,
      skippedDuplicate: 0,
      skippedUnconfigured: 0,
      skippedOptedOut: 0,
      failed: 0,
      records: [],
    };

    const emailConfigured = isEmailProviderConfigured();
    const smsConfigured = isSmsExpiryTransportConfigured();

    for (const doc of filteredDocs) {
      if (!doc.expiryDate) continue;
      const milestone = classifyMilestone(doc.daysUntilExpiry, doc.verificationStatus);
      if (!milestone) continue;

      const prefs = await getProviderNotificationPrefsInternal(doc.providerId);
      const label = doc.documentLabel || doc.docType;
      const title =
        milestone === 'expired'
          ? `Document Expired: ${label}`
          : milestone === '7d'
            ? `Urgent: ${label} expires in ${Math.max(0, doc.daysUntilExpiry ?? 0)} days`
            : `Reminder: ${label} expires on ${doc.expiryDate}`;
      const message =
        milestone === 'expired'
          ? `Your document "${label}" expired on ${doc.expiryDate}. Please upload a renewed document to remain compliant.`
          : `Your document "${label}" is scheduled to expire on ${doc.expiryDate}. Upload a renewal before expiry to avoid interruption.`;

      // 1) In-App channel (provider + city Area Manager + Super Admin)
      const inAppSlot = await reserveDispatchSlot(
        doc.id,
        doc.providerId,
        milestone,
        doc.expiryDate,
        'in_app',
        prefs.inAppEnabled ? 'sent' : 'skipped_opted_out',
        prefs.inAppEnabled ? 'In-app alert queued.' : 'Provider opted out of in-app expiry reminders.'
      );
      if (!inAppSlot.reserved) {
        result.skippedDuplicate += 1;
      } else if (!prefs.inAppEnabled) {
        result.skippedOptedOut += 1;
        if (inAppSlot.record) result.records.push({ ...inAppSlot.record, documentLabel: label, providerName: doc.providerName });
      } else {
        try {
          await sendInAppAlert(doc.providerId, doc.cityId, title, message);
          const staffIds = await listStaffRecipients(doc.cityId);
          const staffMsg = `Provider ${doc.providerName || `#${doc.providerId}`}: ${message}`;
          for (const sid of staffIds) {
            if (sid !== doc.providerId) {
              await sendInAppAlert(sid, doc.cityId, `[Compliance] ${title}`, staffMsg);
            }
          }
          const detail = `Delivered in-app to provider and ${staffIds.length} staff recipient(s).`;
          await updateDispatchStatus(inAppSlot.record!.id, 'sent', detail);
          result.sent += 1;
          result.records.push({ ...inAppSlot.record!, status: 'sent', detail, documentLabel: label, providerName: doc.providerName });
        } catch (err) {
          const detail = err instanceof Error ? err.message : 'In-app delivery error';
          await updateDispatchStatus(inAppSlot.record!.id, 'failed', detail);
          result.failed += 1;
          result.records.push({ ...inAppSlot.record!, status: 'failed', detail, documentLabel: label, providerName: doc.providerName });
        }
      }

      // 2) Email channel — honestly logged as skipped_unconfigured unless a live email provider exists
      const emailStatus: DocExpiryDispatchStatus = !prefs.emailEnabled
        ? 'skipped_opted_out'
        : emailConfigured
          ? 'sent'
          : 'skipped_unconfigured';
      const emailDetail = !prefs.emailEnabled
        ? 'Provider opted out of email reminders.'
        : emailConfigured
          ? 'Email dispatched.'
          : 'Email delivery skipped: no live SMTP/email provider configured.';
      const emailSlot = await reserveDispatchSlot(
        doc.id,
        doc.providerId,
        milestone,
        doc.expiryDate,
        'email',
        emailStatus,
        emailDetail
      );
      if (!emailSlot.reserved) {
        result.skippedDuplicate += 1;
      } else {
        if (emailStatus === 'skipped_opted_out') result.skippedOptedOut += 1;
        else if (emailStatus === 'skipped_unconfigured') result.skippedUnconfigured += 1;
        else result.sent += 1;
        if (emailSlot.record) result.records.push({ ...emailSlot.record, documentLabel: label, providerName: doc.providerName });
      }

      // 3) SMS channel — honestly logged as skipped_unconfigured unless live SMS expiry alerts are enabled
      const smsStatus: DocExpiryDispatchStatus = !prefs.smsEnabled
        ? 'skipped_opted_out'
        : smsConfigured
          ? 'sent'
          : 'skipped_unconfigured';
      const smsDetail = !prefs.smsEnabled
        ? 'Provider opted out of SMS expiry alerts.'
        : smsConfigured
          ? 'SMS dispatched.'
          : 'SMS delivery skipped: scheduled doc-expiry SMS transport is not enabled.';
      const smsSlot = await reserveDispatchSlot(
        doc.id,
        doc.providerId,
        milestone,
        doc.expiryDate,
        'sms',
        smsStatus,
        smsDetail
      );
      if (!smsSlot.reserved) {
        result.skippedDuplicate += 1;
      } else {
        if (smsStatus === 'skipped_opted_out') result.skippedOptedOut += 1;
        else if (smsStatus === 'skipped_unconfigured') result.skippedUnconfigured += 1;
        else result.sent += 1;
        if (smsSlot.record) result.records.push({ ...smsSlot.record, documentLabel: label, providerName: doc.providerName });
      }
    }

    return result;
  } finally {
    sweepInProgress = false;
  }
}

export async function listDocumentExpiryNotifications(
  actor: SafeUser
): Promise<DocumentExpiryNotificationRecord[]> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin') {
    throw new AppError(403, 'Forbidden.');
  }
  if (!mysqlStore) {
    const docs = await listAllProviderDocumentsInternal();
    const docMap = new Map(docs.map((d) => [d.id, d]));
    return memLogs
      .filter((r) => {
        if (actor.role !== 'city_admin') return true;
        const d = docMap.get(r.documentId);
        return d?.cityId === actor.cityAdminProfile?.cityId;
      })
      .map((r) => {
        const d = docMap.get(r.documentId);
        return {
          ...r,
          documentLabel: d?.documentLabel || d?.docType,
          providerName: d?.providerName,
        };
      });
  }
  try {
    const params: number[] = [];
    let where = '';
    if (actor.role === 'city_admin') {
      where = 'WHERE pp.city_id = ?';
      params.push(actor.cityAdminProfile?.cityId ?? -1);
    }
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT n.*, d.document_label, u.full_name AS provider_name,
              DATE_FORMAT(n.target_expiry_date, '%Y-%m-%d') AS target_expiry_date_s
       FROM document_expiry_notifications n
       INNER JOIN provider_documents d ON d.id = n.document_id
       INNER JOIN users u ON u.id = n.provider_id
       LEFT JOIN partner_profiles pp ON pp.user_id = n.provider_id
       ${where}
       ORDER BY n.attempted_at DESC, n.id DESC
       LIMIT 200`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      documentId: Number(r.document_id),
      documentLabel: r.document_label ? String(r.document_label) : undefined,
      providerId: Number(r.provider_id),
      providerName: r.provider_name ? String(r.provider_name) : undefined,
      milestone: String(r.milestone) as DocExpiryMilestone,
      targetExpiryDate: String(r.target_expiry_date_s),
      channel: String(r.channel) as DocExpiryChannel,
      status: String(r.status) as DocExpiryDispatchStatus,
      detail: r.detail ? String(r.detail) : null,
      attemptedAt: new Date(r.attempted_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startDocExpiryBackgroundScheduler(intervalMs: number = 6 * 60 * 60 * 1000): void {
  if (schedulerTimer || process.env.DISABLE_BG_SCHEDULERS === 'true' || process.env.NODE_ENV === 'test') {
    return;
  }
  const runSafe = () => {
    void runDocumentExpiryNotificationSweep(null).catch((err) => {
      console.warn('[DocExpiryScheduler] Sweep skipped:', err instanceof Error ? err.message : err);
    });
  };
  // Initial delayed check (45s after boot) so startup stays fast
  const bootDelay = setTimeout(runSafe, 45_000);
  bootDelay.unref?.();
  schedulerTimer = setInterval(runSafe, intervalMs);
  schedulerTimer.unref?.();
}

export function stopDocExpiryBackgroundScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
