import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import type { SafeUser } from '../../src/shared/types.ts';
import { BCRYPT_ROUNDS } from '../config.ts';
import { demoStore, mysqlStore } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';

/** Matches BOOKING_STATUS_FLOW terminal states exactly (both MySQL & demo mode). */
const TERMINAL_BOOKING_STATUSES = new Set(['Completed', 'Cancelled', 'Rejected']);
const CLOSED_COMPLAINT_STATUSES = new Set(['Resolved', 'Closed']);
const TERMINAL_PAYOUT_REQUEST_STATUSES = new Set(['Paid', 'Rejected', 'Failed']);

export interface AccountDeletionInput {
  password?: string;
  confirmationText: string;
  reason?: string;
}

export interface AccountDeletionEligibility {
  eligible: boolean;
  role: SafeUser['role'];
  activeBookings: number;
  openDisputes: number;
  pendingPayoutRequests: number;
  unsettledEarningsCount: number;
  blockers: string[];
  retentionNotice: string;
}

export interface AccountDeletionAuditRecord {
  id: number;
  userId: number;
  role: string;
  reason: string;
  status: string;
  requestedAt: string;
}

const demoDeletionRequests: AccountDeletionAuditRecord[] = [];
let nextDemoDeletionId = 1;

/** Optional hook wired by phase3Service so deletion checks open refund/dispute ledger records without circular imports. */
let extraOpenDisputeChecker: ((userId: number, role: SafeUser['role']) => Promise<number>) | null = null;
export function registerOpenDisputeChecker(
  fn: (userId: number, role: SafeUser['role']) => Promise<number>
): void {
  extraOpenDisputeChecker = fn;
}

export async function getAccountDeletionEligibility(actor: SafeUser): Promise<AccountDeletionEligibility> {
  if (actor.role === 'admin' || actor.role === 'city_admin') {
    return {
      eligible: false,
      role: actor.role,
      activeBookings: 0,
      openDisputes: 0,
      pendingPayoutRequests: 0,
      unsettledEarningsCount: 0,
      blockers: ['Administrative accounts cannot be deleted through self-service.'],
      retentionNotice: 'Staff accounts must be deactivated by a Super Admin.',
    };
  }

  let activeBookings = 0;
  let openDisputes = 0;
  let pendingPayoutRequests = 0;
  let unsettledEarningsCount = 0;

  if (!mysqlStore) {
    activeBookings = demoStore.bookings.filter((b) => {
      if (actor.role === 'partner') {
        return b.assignedPartnerId === actor.id && !TERMINAL_BOOKING_STATUSES.has(String(b.status));
      }
      return b.customerId === actor.id && !TERMINAL_BOOKING_STATUSES.has(String(b.status));
    }).length;

    const partnerBookingIds = new Set(
      demoStore.bookings.filter((b) => b.assignedPartnerId === actor.id).map((b) => b.id)
    );
    openDisputes = demoStore.complaints.filter((c) => {
      if (CLOSED_COMPLAINT_STATUSES.has(String(c.status))) return false;
      if (actor.role === 'partner') {
        return c.bookingId != null && partnerBookingIds.has(c.bookingId);
      }
      return c.customerId === actor.id;
    }).length;

    if (actor.role === 'partner') {
      pendingPayoutRequests = demoStore.providerPayoutRequests.filter(
        (pr) => pr.providerId === actor.id && !TERMINAL_PAYOUT_REQUEST_STATUSES.has(String(pr.status))
      ).length;
      unsettledEarningsCount = demoStore.providerEarnings.filter(
        (e) =>
          e.providerId === actor.id &&
          (e.paymentStatus === 'Pending' || e.commissionStatus === 'Accrued')
      ).length;
    }
  } else {
    const pool = mysqlStore.getPool();
    const [activeRows] = await pool.query<RowDataPacket[]>(
      actor.role === 'partner'
        ? `SELECT COUNT(*) AS cnt FROM bookings
           WHERE assigned_partner_id = ? AND status NOT IN ('Completed', 'Cancelled', 'Rejected')`
        : `SELECT COUNT(*) AS cnt FROM bookings
           WHERE customer_id = ? AND status NOT IN ('Completed', 'Cancelled', 'Rejected')`,
      [actor.id]
    );
    activeBookings = Number(activeRows[0]?.cnt || 0);

    const [compRows] = await pool.query<RowDataPacket[]>(
      actor.role === 'partner'
        ? `SELECT COUNT(*) AS cnt FROM complaints c
           INNER JOIN bookings b ON b.id = c.booking_id
           WHERE b.assigned_partner_id = ? AND c.status NOT IN ('Resolved', 'Closed')`
        : `SELECT COUNT(*) AS cnt FROM complaints
           WHERE customer_id = ? AND status NOT IN ('Resolved', 'Closed')`,
      [actor.id]
    );
    openDisputes = Number(compRows[0]?.cnt || 0);

    if (actor.role === 'partner') {
      try {
        const [prRows] = await pool.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS cnt FROM provider_payout_requests
           WHERE provider_id = ? AND status NOT IN ('Paid', 'Rejected', 'Failed')`,
          [actor.id]
        );
        pendingPayoutRequests = Number(prRows[0]?.cnt || 0);
      } catch {
        pendingPayoutRequests = 0;
      }
      const [earnRows] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM provider_earnings
         WHERE provider_id = ? AND (payment_status = 'Pending' OR commission_status = 'Accrued')`,
        [actor.id]
      );
      unsettledEarningsCount = Number(earnRows[0]?.cnt || 0);
    }
  }

  if (extraOpenDisputeChecker) {
    openDisputes += await extraOpenDisputeChecker(actor.id, actor.role);
  }

  const blockers: string[] = [];
  if (activeBookings > 0) {
    blockers.push(
      `You have ${activeBookings} active booking${activeBookings === 1 ? '' : 's'}. Complete, reassign, or cancel them first.`
    );
  }
  if (openDisputes > 0) {
    blockers.push(
      `You have ${openDisputes} open complaint${openDisputes === 1 ? '' : 's'} or refund dispute${openDisputes === 1 ? '' : 's'} requiring resolution.`
    );
  }
  if (actor.role === 'partner' && pendingPayoutRequests > 0) {
    blockers.push(
      `You have ${pendingPayoutRequests} pending payout request${pendingPayoutRequests === 1 ? '' : 's'} awaiting completion or closure.`
    );
  }
  if (actor.role === 'partner' && unsettledEarningsCount > 0) {
    blockers.push(
      `You have ${unsettledEarningsCount} unsettled earning or commission record${unsettledEarningsCount === 1 ? '' : 's'}. Contact Area Manager / Super Admin to settle them before deletion.`
    );
  }

  const retentionNotice =
    actor.role === 'partner'
      ? 'Deleting your provider account removes personal contact, bio, business name, profile photo, ID-proof reference, bank account, and UPI details, disables all service listings, and revokes every session. Completed bookings, invoices, earnings/payout ledgers, and verification audit history are retained as legally required financial records.'
      : 'Deleting your customer account anonymizes your name, email, phone, and saved address/emergency contact details and revokes every session. Completed bookings and invoices are retained for financial and tax compliance.';

  return {
    eligible: blockers.length === 0,
    role: actor.role,
    activeBookings,
    openDisputes,
    pendingPayoutRequests,
    unsettledEarningsCount,
    blockers,
    retentionNotice,
  };
}

export async function deleteUserAccountSafely(
  actor: SafeUser,
  input: AccountDeletionInput
): Promise<{ deleted: true; status: 'anonymized'; role: SafeUser['role']; anonymizedAt: string }> {
  if (actor.role === 'admin' || actor.role === 'city_admin') {
    throw new AppError(403, 'Administrative accounts cannot be deleted through self-service.');
  }
  if (input.confirmationText.trim().toUpperCase() !== 'DELETE') {
    throw new AppError(400, 'Please type DELETE to confirm account deletion.');
  }

  const reason = (input.reason || '').trim().slice(0, 380);
  const store = mysqlStore || demoStore;
  const userRow =
    (actor.email ? await store.findUserByEmail(actor.email) : undefined) ||
    (actor.phone ? await store.findUserByPhone(actor.phone) : undefined);

  if (!userRow) {
    throw new AppError(404, 'Account not found.');
  }

  // Fail closed: require password verification for password-based accounts
  if (!userRow.authProvider || userRow.authProvider === 'password') {
    if (!input.password) {
      throw new AppError(400, 'Please enter your current password to confirm account deletion.');
    }
    const ok = await bcrypt.compare(input.password, userRow.passwordHash);
    if (!ok) {
      throw new AppError(401, 'Current password is incorrect.');
    }
  }

  const eligibility = await getAccountDeletionEligibility(actor);
  if (!eligibility.eligible) {
    const primaryCode =
      eligibility.activeBookings > 0
        ? 'ACTIVE_BOOKINGS_EXIST'
        : eligibility.openDisputes > 0
          ? 'OPEN_DISPUTES_EXIST'
          : 'PENDING_FINANCIAL_OBLIGATIONS';
    throw new AppError(409, eligibility.blockers.join(' '), primaryCode);
  }

  const isPartner = actor.role === 'partner';
  const stamp = Date.now();
  const randSuffix = crypto.randomBytes(4).toString('hex');
  const anonEmail = `deleted-${actor.id}-${stamp}-${randSuffix}@deleted.local`;
  const anonPhone = `DEL${actor.id}${String(stamp).slice(-6)}`;
  const anonName = isPartner ? 'Deleted Provider' : 'Deleted User';
  const unusableHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), BCRYPT_ROUNDS);
  const anonymizedAt = new Date().toISOString();

  if (!mysqlStore) {
    const target = demoStore.users.find((u) => u.id === actor.id);
    if (!target) {
      throw new AppError(404, 'Account not found.');
    }
    target.fullName = anonName;
    target.email = anonEmail;
    target.phone = anonPhone;
    target.passwordHash = unusableHash;
    target.isActive = false;
    target.firebaseUid = null;
    target.phoneVerified = false;
    target.phoneVerifiedAt = null;

    if (isPartner && target.partnerProfile) {
      // Remove legally erasable KYC, identity, bank, UPI, photo, business & bio PII
      target.partnerProfile.businessName = '';
      target.partnerProfile.idProofLast4 = '';
      target.partnerProfile.idProofDocUrl = null;
      target.partnerProfile.profilePhotoUrl = null;
      target.partnerProfile.bankAccountName = '';
      target.partnerProfile.bankAccountLast4 = '';
      target.partnerProfile.ifscCode = '';
      target.partnerProfile.upiId = '';
      target.partnerProfile.bio = '';
      target.partnerProfile.serviceArea = 'Anonymized';
      target.partnerProfile.availabilityStatus = 'offline';
      target.partnerProfile.approvalStatus = 'suspended';
      target.partnerProfile.statusRemarks = 'Provider self-service account deletion completed.';
      // Deactivate offered services while preserving historical booking/commission/payout records
      for (const s of target.partnerProfile.servicesOffered || []) {
        s.isActive = false;
      }
    } else if (target.customerProfile) {
      target.customerProfile.addressLine = '';
      target.customerProfile.pincode = '';
      target.customerProfile.alternatePhone = '';
      target.customerProfile.emergencyContact = '';
    }

    for (const [sid, session] of demoStore.sessions.entries()) {
      if (session.userId === actor.id) demoStore.sessions.delete(sid);
    }

    demoDeletionRequests.unshift({
      id: nextDemoDeletionId++,
      userId: actor.id,
      role: actor.role,
      reason: reason || `Self-service ${actor.role} account anonymization completed.`,
      status: 'anonymized',
      requestedAt: anonymizedAt,
    });

    await demoStore.logAuthEvent({
      userId: actor.id,
      actorRole: actor.role,
      eventType: 'account_deleted',
      identifier: actor.phone || actor.email || String(actor.id),
      outcome: 'success',
      reason: reason || `Self-service ${actor.role} account anonymization completed.`,
    });
    return { deleted: true, status: 'anonymized', role: actor.role, anonymizedAt };
  }

  const pool = mysqlStore.getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Re-verify blockers atomically inside the transaction
    const [activeBookings] = await conn.query<RowDataPacket[]>(
      isPartner
        ? `SELECT COUNT(*) AS cnt FROM bookings
           WHERE assigned_partner_id = ? AND status NOT IN ('Completed', 'Cancelled', 'Rejected') FOR UPDATE`
        : `SELECT COUNT(*) AS cnt FROM bookings
           WHERE customer_id = ? AND status NOT IN ('Completed', 'Cancelled', 'Rejected') FOR UPDATE`,
      [actor.id]
    );
    if (Number(activeBookings[0]?.cnt || 0) > 0) {
      await conn.rollback();
      throw new AppError(409, 'Active bookings detected. Deletion cancelled.', 'ACTIVE_BOOKINGS_EXIST');
    }

    if (isPartner) {
      const [unsettled] = await conn.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM provider_earnings
         WHERE provider_id = ? AND (payment_status = 'Pending' OR commission_status = 'Accrued') FOR UPDATE`,
        [actor.id]
      );
      if (Number(unsettled[0]?.cnt || 0) > 0) {
        await conn.rollback();
        throw new AppError(
          409,
          'Outstanding unsettled earnings or commission obligations exist. Deletion cancelled.',
          'PENDING_FINANCIAL_OBLIGATIONS'
        );
      }

      const [pendingPr] = await conn.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM provider_payout_requests
         WHERE provider_id = ? AND status NOT IN ('Paid', 'Rejected', 'Failed') FOR UPDATE`,
        [actor.id]
      );
      if (Number(pendingPr[0]?.cnt || 0) > 0) {
        await conn.rollback();
        throw new AppError(
          409,
          'Pending payout requests must be completed or closed before deletion.',
          'PENDING_FINANCIAL_OBLIGATIONS'
        );
      }
    }

    await conn.query(
      `UPDATE users
       SET full_name = ?,
           email = ?,
           phone = ?,
           phone_normalized = NULL,
           phone_verified = 0,
           phone_verified_at = NULL,
           password_hash = ?,
           is_active = 0,
           firebase_uid = NULL
       WHERE id = ?`,
      [anonName, anonEmail, anonPhone, unusableHash, actor.id]
    );

    if (isPartner) {
      // Remove legally erasable KYC/identity/bank/UPI/contact PII; retain city_id, commission_rate, verified_at, ledgers
      await conn.query(
        `UPDATE partner_profiles
         SET business_name = NULL,
             service_area = 'Anonymized',
             id_proof_last4 = NULL,
             id_proof_doc_url = NULL,
             profile_photo_url = NULL,
             bank_account_name = NULL,
             bank_account_last4 = NULL,
             ifsc_code = NULL,
             upi_id = NULL,
             bio = NULL,
             availability_status = 'offline',
             approval_status = 'suspended',
             status_remarks = 'Provider self-service account deletion completed.'
         WHERE user_id = ?`,
        [actor.id]
      );
      // Disable active service offerings without deleting historical rows
      try {
        await conn.query('UPDATE partner_services SET is_active = 0 WHERE partner_id = ?', [actor.id]);
      } catch {
        // Ignore if table name differs in older partial installs
      }
      // Remove future availability blocks/rules PII if present
      try {
        await conn.query('DELETE FROM provider_availability_rules WHERE provider_id = ?', [actor.id]);
      } catch {
        // Migration 016 may not be applied yet
      }
    } else {
      await conn.query(
        `UPDATE customer_profiles
         SET address_line = NULL,
             pincode = NULL,
             alternate_phone = NULL,
             emergency_contact = NULL
         WHERE user_id = ?`,
        [actor.id]
      );
    }

    await conn.query('DELETE FROM sessions WHERE user_id = ?', [actor.id]);

    try {
      await conn.query(
        `INSERT INTO account_deletion_requests (user_id, role, reason, status)
         VALUES (?, ?, ?, 'anonymized')`,
        [actor.id, actor.role, reason || `Self-service ${actor.role} anonymization`]
      );
    } catch {
      // Keep deletion atomic if optional audit table migration 014 isn't applied yet
    }

    await conn.commit();
  } catch (err) {
    if (!(err instanceof AppError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  await store.logAuthEvent({
    userId: actor.id,
    actorRole: actor.role,
    eventType: 'account_deleted',
    identifier: actor.phone || actor.email || String(actor.id),
    outcome: 'success',
    reason: reason || `Self-service ${actor.role} account anonymization completed.`,
  });

  return { deleted: true, status: 'anonymized', role: actor.role, anonymizedAt };
}

export async function listAccountDeletionRequests(actor: SafeUser): Promise<AccountDeletionAuditRecord[]> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can review account deletion audit records.');
  }
  if (!mysqlStore) {
    return demoDeletionRequests.slice(0, 100);
  }
  try {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT id, user_id, role, reason, status, created_at
       FROM account_deletion_requests
       ORDER BY id DESC LIMIT 100`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      userId: Number(r.user_id),
      role: String(r.role || ''),
      reason: String(r.reason || ''),
      status: String(r.status || ''),
      requestedAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch {
    return [];
  }
}

export function resetDemoAccountDeletionRequestsForTests(): void {
  demoDeletionRequests.length = 0;
  nextDemoDeletionId = 1;
}
