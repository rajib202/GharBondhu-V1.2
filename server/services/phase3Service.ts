import crypto from 'crypto';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type {
  AvailableSlotInfo,
  BookingMessageRecord,
  BookingRescheduleRecord,
  CancellationPolicyRule,
  CancellationQuote,
  CouponRecord,
  CouponValidationResult,
  DiscountFundedBy,
  DisputeStatus,
  DisputeType,
  NoShowConsequence,
  NoShowReportRecord,
  NoShowStatus,
  ProviderAvailabilityRule,
  ProviderBlockedDate,
  ProviderDocType,
  ProviderDocVerificationStatus,
  ProviderDocumentHistoryRecord,
  ProviderDocumentRecord,
  ReferralSummary,
  RefundDisputeRecord,
  RefundLedgerEntryRecord,
  SafeUser,
} from '../../src/shared/types.ts';
import { demoStore, mysqlStore } from '../db/index.ts';
import { AppError } from '../utils/errors.ts';
import { registerOpenDisputeChecker } from './accountDeletionService.ts';

const STANDARD_SLOTS = [
  '08:00 AM – 10:00 AM',
  '10:00 AM – 12:00 PM',
  '12:00 PM – 02:00 PM',
  '02:00 PM – 04:00 PM',
  '04:00 PM – 06:00 PM',
  '06:00 PM – 08:00 PM',
];

const DEFAULT_CANCELLATION_RULES: CancellationPolicyRule[] = [
  {
    id: 1,
    ruleKey: 'early_free',
    name: 'Early Free Cancellation',
    appliesToStatus: 'Pending',
    minHoursBefore: 0,
    feePercent: 0,
    flatFee: 0,
    refundPercent: 100,
    providerCompensationPercent: 0,
    maxReschedulesPerBooking: 2,
    rescheduleFreeHoursBefore: 6,
    rescheduleFee: 0,
    description: 'Free cancellation before a provider is assigned.',
    isActive: true,
    priority: 10,
  },
  {
    id: 2,
    ruleKey: 'confirmed_advance',
    name: 'Advance Confirmed Cancellation',
    appliesToStatus: 'Confirmed',
    minHoursBefore: 12,
    feePercent: 0,
    flatFee: 0,
    refundPercent: 100,
    providerCompensationPercent: 0,
    maxReschedulesPerBooking: 2,
    rescheduleFreeHoursBefore: 6,
    rescheduleFee: 0,
    description: 'Free cancellation 12+ hours before your scheduled slot.',
    isActive: true,
    priority: 20,
  },
  {
    id: 3,
    ruleKey: 'assigned_standard',
    name: 'Assigned Booking Late Cancel',
    appliesToStatus: 'Partner Assigned',
    minHoursBefore: 0,
    feePercent: 10,
    flatFee: 0,
    refundPercent: 90,
    providerCompensationPercent: 50,
    maxReschedulesPerBooking: 2,
    rescheduleFreeHoursBefore: 6,
    rescheduleFee: 49,
    description: '10% cancellation fee once a provider has been assigned.',
    isActive: true,
    priority: 30,
  },
  {
    id: 4,
    ruleKey: 'accepted_late',
    name: 'Accepted Job Late Cancel',
    appliesToStatus: 'Accepted',
    minHoursBefore: 0,
    feePercent: 20,
    flatFee: 0,
    refundPercent: 80,
    providerCompensationPercent: 60,
    maxReschedulesPerBooking: 1,
    rescheduleFreeHoursBefore: 12,
    rescheduleFee: 79,
    description: '20% cancellation fee after the provider accepts the booking.',
    isActive: true,
    priority: 40,
  },
  {
    id: 5,
    ruleKey: 'in_progress_locked',
    name: 'In-Progress Cancellation',
    appliesToStatus: 'In Progress',
    minHoursBefore: 0,
    feePercent: 50,
    flatFee: 0,
    refundPercent: 50,
    providerCompensationPercent: 75,
    maxReschedulesPerBooking: 0,
    rescheduleFreeHoursBefore: 24,
    rescheduleFee: 0,
    description: 'Partial charge applies once service work has started; admin review required.',
    isActive: true,
    priority: 50,
  },
];

const DEFAULT_WEEKLY_RULES: ProviderAvailabilityRule[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  dayOfWeek: day,
  isWorking: day !== 0, // Mon-Sat working by default
  startTime: '08:00',
  endTime: '19:00',
  slotBufferMinutes: 30,
}));

function isTableMissing(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ER_NO_SUCH_TABLE' || code === '42S02';
}

function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function parseSlotStartHour(slot: string): number {
  const m = slot.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return 10;
  let hr = Number(m[1]);
  const ampm = m[3].toUpperCase();
  if (ampm === 'PM' && hr < 12) hr += 12;
  if (ampm === 'AM' && hr === 12) hr = 0;
  return hr;
}

function parseSlotEndHour(slot: string): number {
  const parts = slot.split(/[–-]/);
  if (parts.length < 2) return parseSlotStartHour(slot) + 2;
  const m = parts[1].match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return parseSlotStartHour(slot) + 2;
  let hr = Number(m[1]);
  const ampm = m[3].toUpperCase();
  if (ampm === 'PM' && hr < 12) hr += 12;
  if (ampm === 'AM' && hr === 12) hr = 0;
  return hr;
}

function timeStrToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function isValidIsoDate(d: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(d);
}

function computeDocAlert(expiryDate: string | null, status: ProviderDocVerificationStatus): {
  daysUntilExpiry: number | null;
  alertLevel: 'ok' | 'expiring_30d' | 'expiring_7d' | 'expired';
  effectiveValid: boolean;
} {
  if (!expiryDate) {
    return {
      daysUntilExpiry: null,
      alertLevel: status === 'expired' ? 'expired' : 'ok',
      effectiveValid: status === 'verified',
    };
  }
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const exp = new Date(`${expiryDate}T00:00:00Z`);
  const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays < 0 || status === 'expired') {
    return { daysUntilExpiry: diffDays, alertLevel: 'expired', effectiveValid: false };
  }
  if (diffDays <= 7) {
    return { daysUntilExpiry: diffDays, alertLevel: 'expiring_7d', effectiveValid: status === 'verified' };
  }
  if (diffDays <= 30) {
    return { daysUntilExpiry: diffDays, alertLevel: 'expiring_30d', effectiveValid: status === 'verified' };
  }
  return { daysUntilExpiry: diffDays, alertLevel: 'ok', effectiveValid: status === 'verified' };
}

interface BookingContext {
  id: number;
  bookingCode: string;
  customerId: number;
  assignedPartnerId: number | null;
  cityId: number | null;
  serviceId: number;
  preferredDate: string;
  preferredSlot: string;
  status: string;
  quotedAmount: number;
}

async function getBookingContext(bookingId: number): Promise<BookingContext | null> {
  if (!mysqlStore) {
    const b = demoStore.bookings.find((x) => x.id === bookingId);
    if (!b) return null;
    return {
      id: b.id,
      bookingCode: b.bookingCode,
      customerId: b.customerId,
      assignedPartnerId: b.assignedPartnerId ?? null,
      cityId: b.cityId ?? null,
      serviceId: b.serviceId,
      preferredDate: b.preferredDate,
      preferredSlot: b.preferredSlot,
      status: b.status,
      quotedAmount: Number(b.quotedAmount || 0),
    };
  }
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
    `SELECT id, booking_code, customer_id, assigned_partner_id, city_id, service_id,
            DATE_FORMAT(preferred_date, '%Y-%m-%d') AS preferred_date, preferred_slot, status, quoted_amount
     FROM bookings WHERE id = ? LIMIT 1`,
    [bookingId]
  );
  if (!rows.length) return null;
  const r = rows[0];
  return {
    id: Number(r.id),
    bookingCode: String(r.booking_code),
    customerId: Number(r.customer_id),
    assignedPartnerId: r.assigned_partner_id === null ? null : Number(r.assigned_partner_id),
    cityId: r.city_id === null ? null : Number(r.city_id),
    serviceId: Number(r.service_id),
    preferredDate: String(r.preferred_date),
    preferredSlot: String(r.preferred_slot),
    status: String(r.status),
    quotedAmount: Number(r.quoted_amount || 0),
  };
}

function assertStaffCityScope(actor: SafeUser, cityId: number | null): void {
  if (actor.role === 'admin') return;
  if (actor.role === 'city_admin') {
    const actorCity = actor.cityAdminProfile?.cityId ?? -1;
    if (cityId !== actorCity) {
      throw new AppError(403, 'Forbidden: booking belongs to a different service city.');
    }
    return;
  }
  throw new AppError(403, 'Forbidden: administrative role required.');
}

function assertBookingParticipantOrStaff(actor: SafeUser, bk: BookingContext): void {
  if (actor.role === 'admin') return;
  if (actor.role === 'city_admin') {
    assertStaffCityScope(actor, bk.cityId);
    return;
  }
  if (actor.role === 'customer' && bk.customerId === actor.id) return;
  if (actor.role === 'partner' && bk.assignedPartnerId === actor.id) return;
  throw new AppError(403, 'Forbidden: you do not have access to this booking.');
}

function hoursUntilBooking(dateStr: string, slot: string): number {
  const startHr = parseSlotStartHour(slot);
  const target = new Date(`${dateStr}T${String(startHr).padStart(2, '0')}:00:00Z`).getTime();
  return (target - Date.now()) / (60 * 60 * 1000);
}

// ============================================================================
// In-memory store for demo mode / automated tests
// ============================================================================
const mem = {
  nextId: 1,
  reschedules: [] as BookingRescheduleRecord[],
  availabilityRules: new Map<number, ProviderAvailabilityRule[]>(),
  blockedDates: [] as ProviderBlockedDate[],
  messages: [] as BookingMessageRecord[],
  noShows: [] as NoShowReportRecord[],
  cancellationRules: DEFAULT_CANCELLATION_RULES.map((r) => ({ ...r })),
  disputes: [] as RefundDisputeRecord[],
  ledger: [] as RefundLedgerEntryRecord[],
  documents: [] as ProviderDocumentRecord[],
  docHistory: [] as ProviderDocumentHistoryRecord[],
  coupons: [] as CouponRecord[],
  redemptions: [] as Array<{
    id: number;
    couponId: number;
    userId: number;
    bookingId: number | null;
    orderAmount: number;
    discountAmount: number;
    platformAbsorbed: number;
    providerAbsorbed: number;
    createdAt: string;
  }>,
  referralCodes: new Map<number, { id: number; userId: number; code: string; rewardAmount: number; totalReferrals: number; totalRewardEarned: number; isActive: boolean }>(),
  referralAttributions: [] as Array<{
    id: number;
    referralCodeId: number;
    referrerUserId: number;
    referredUserId: number;
    bookingId: number | null;
    rewardAmount: number;
    status: 'attributed' | 'rewarded' | 'rejected_fraud';
    reason: string | null;
    createdAt: string;
  }>,
  discountEntries: [] as Array<{
    id: number;
    bookingId: number;
    sourceType: 'coupon' | 'referral';
    sourceCode: string;
    grossAmount: number;
    discountAmount: number;
    netCustomerAmount: number;
    fundedBy: DiscountFundedBy;
    platformAbsorbed: number;
    providerAbsorbed: number;
    commissionImpactNote: string;
    createdAt: string;
  }>,
  cancelledBookingKeys: new Set<string>(),
};

export function resetPhase3DemoStateForTests(): void {
  mem.nextId = 1;
  mem.reschedules = [];
  mem.availabilityRules.clear();
  mem.blockedDates = [];
  mem.messages = [];
  mem.noShows = [];
  mem.cancellationRules = DEFAULT_CANCELLATION_RULES.map((r) => ({ ...r }));
  mem.disputes = [];
  mem.ledger = [];
  mem.documents = [];
  mem.docHistory = [];
  mem.coupons = [];
  mem.redemptions = [];
  mem.referralCodes.clear();
  mem.referralAttributions = [];
  mem.discountEntries = [];
  mem.cancelledBookingKeys.clear();
}

// Wire open refund/dispute checker into A1 account deletion guard
registerOpenDisputeChecker(async (userId, role) => {
  const closedStatuses = new Set(['approved_full', 'approved_partial', 'rejected', 'closed']);
  if (!mysqlStore) {
    return mem.disputes.filter((d) => {
      if (closedStatuses.has(d.status)) return false;
      const bk = demoStore.bookings.find((b) => b.id === d.bookingId);
      if (!bk) return d.openedBy === userId;
      return role === 'partner' ? bk.assignedPartnerId === userId : bk.customerId === userId;
    }).length;
  }
  try {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      role === 'partner'
        ? `SELECT COUNT(*) AS cnt FROM refund_disputes d
           INNER JOIN bookings b ON b.id = d.booking_id
           WHERE b.assigned_partner_id = ? AND d.status IN ('open', 'under_review')`
        : `SELECT COUNT(*) AS cnt FROM refund_disputes d
           INNER JOIN bookings b ON b.id = d.booking_id
           WHERE b.customer_id = ? AND d.status IN ('open', 'under_review')`,
      [userId]
    );
    return Number(rows[0]?.cnt || 0);
  } catch (err) {
    if (isTableMissing(err)) return 0;
    throw err;
  }
});

// ============================================================================
// B5. CANCELLATION POLICY ENGINE
// ============================================================================
export async function listCancellationPolicyRules(): Promise<CancellationPolicyRule[]> {
  if (!mysqlStore) {
    return [...mem.cancellationRules].sort((a, b) => a.priority - b.priority);
  }
  try {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      'SELECT * FROM cancellation_policy_rules ORDER BY priority ASC, id ASC'
    );
    if (!rows.length) return DEFAULT_CANCELLATION_RULES;
    return rows.map((r) => ({
      id: Number(r.id),
      ruleKey: String(r.rule_key),
      name: String(r.name),
      appliesToStatus: String(r.applies_to_status),
      minHoursBefore: Number(r.min_hours_before || 0),
      feePercent: Number(r.fee_percent || 0),
      flatFee: Number(r.flat_fee || 0),
      refundPercent: Number(r.refund_percent ?? 100),
      providerCompensationPercent: Number(r.provider_compensation_percent || 0),
      maxReschedulesPerBooking: Number(r.max_reschedules_per_booking ?? 2),
      rescheduleFreeHoursBefore: Number(r.reschedule_free_hours_before ?? 6),
      rescheduleFee: Number(r.reschedule_fee || 0),
      description: String(r.description || ''),
      isActive: Boolean(r.is_active),
      priority: Number(r.priority || 100),
    }));
  } catch (err) {
    if (isTableMissing(err)) return DEFAULT_CANCELLATION_RULES;
    throw err;
  }
}

export async function updateCancellationPolicyRule(
  actor: SafeUser,
  ruleId: number,
  patch: Partial<Omit<CancellationPolicyRule, 'id' | 'ruleKey'>>
): Promise<CancellationPolicyRule> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can edit cancellation policy rules.');
  }
  if (!mysqlStore) {
    const idx = mem.cancellationRules.findIndex((r) => r.id === ruleId);
    if (idx === -1) throw new AppError(404, 'Policy rule not found.');
    const cur = mem.cancellationRules[idx];
    const updated: CancellationPolicyRule = {
      ...cur,
      ...patch,
      feePercent: patch.feePercent !== undefined ? Math.max(0, Math.min(100, Number(patch.feePercent))) : cur.feePercent,
      refundPercent: patch.refundPercent !== undefined ? Math.max(0, Math.min(100, Number(patch.refundPercent))) : cur.refundPercent,
      flatFee: patch.flatFee !== undefined ? Math.max(0, Number(patch.flatFee)) : cur.flatFee,
      providerCompensationPercent:
        patch.providerCompensationPercent !== undefined
          ? Math.max(0, Math.min(100, Number(patch.providerCompensationPercent)))
          : cur.providerCompensationPercent,
      maxReschedulesPerBooking:
        patch.maxReschedulesPerBooking !== undefined
          ? Math.max(0, Math.min(10, Math.round(Number(patch.maxReschedulesPerBooking))))
          : cur.maxReschedulesPerBooking,
      rescheduleFreeHoursBefore:
        patch.rescheduleFreeHoursBefore !== undefined
          ? Math.max(0, Math.min(168, Math.round(Number(patch.rescheduleFreeHoursBefore))))
          : cur.rescheduleFreeHoursBefore,
      rescheduleFee: patch.rescheduleFee !== undefined ? Math.max(0, Number(patch.rescheduleFee)) : cur.rescheduleFee,
    };
    mem.cancellationRules[idx] = updated;
    return updated;
  }
  await mysqlStore.getPool().query(
    `UPDATE cancellation_policy_rules SET
       name = COALESCE(?, name),
       min_hours_before = COALESCE(?, min_hours_before),
       fee_percent = COALESCE(?, fee_percent),
       flat_fee = COALESCE(?, flat_fee),
       refund_percent = COALESCE(?, refund_percent),
       provider_compensation_percent = COALESCE(?, provider_compensation_percent),
       max_reschedules_per_booking = COALESCE(?, max_reschedules_per_booking),
       reschedule_free_hours_before = COALESCE(?, reschedule_free_hours_before),
       reschedule_fee = COALESCE(?, reschedule_fee),
       description = COALESCE(?, description),
       is_active = COALESCE(?, is_active),
       updated_by = ?
     WHERE id = ?`,
    [
      patch.name ?? null,
      patch.minHoursBefore ?? null,
      patch.feePercent ?? null,
      patch.flatFee ?? null,
      patch.refundPercent ?? null,
      patch.providerCompensationPercent ?? null,
      patch.maxReschedulesPerBooking ?? null,
      patch.rescheduleFreeHoursBefore ?? null,
      patch.rescheduleFee ?? null,
      patch.description ?? null,
      patch.isActive === undefined ? null : patch.isActive ? 1 : 0,
      actor.id,
      ruleId,
    ]
  );
  const rules = await listCancellationPolicyRules();
  const updated = rules.find((r) => r.id === ruleId);
  if (!updated) throw new AppError(404, 'Policy rule not found.');
  return updated;
}

function matchCancellationRule(
  rules: CancellationPolicyRule[],
  status: string,
  hoursLeft: number
): CancellationPolicyRule {
  const active = rules.filter((r) => r.isActive);
  const match = active.find(
    (r) =>
      (r.appliesToStatus === status || r.appliesToStatus === 'ANY') &&
      hoursLeft >= r.minHoursBefore
  );
  return match || active[0] || DEFAULT_CANCELLATION_RULES[0];
}

export async function getCancellationQuote(actor: SafeUser, bookingId: number): Promise<CancellationQuote> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);

  const rules = await listCancellationPolicyRules();
  const hoursLeft = hoursUntilBooking(bk.preferredDate, bk.preferredSlot);
  const rule = matchCancellationRule(rules, bk.status, hoursLeft);
  const pctFee = round2((bk.quotedAmount * rule.feePercent) / 100);
  const rawFee = round2(pctFee + rule.flatFee);
  const cancellationFee = Math.min(bk.quotedAmount, rawFee);
  const refundAmount = round2(Math.max(0, bk.quotedAmount - cancellationFee));
  const providerCompensation = bk.assignedPartnerId
    ? round2((cancellationFee * rule.providerCompensationPercent) / 100)
    : 0;
  const commissionAdjustment = round2(Math.max(0, cancellationFee - providerCompensation));

  return {
    bookingId: bk.id,
    status: bk.status,
    ruleName: rule.name,
    ruleDescription: rule.description,
    quotedAmount: bk.quotedAmount,
    cancellationFee,
    refundAmount,
    providerCompensation,
    commissionAdjustment,
    requiresAdminReview: bk.status === 'In Progress',
  };
}

export async function cancelBookingWithPolicy(
  actor: SafeUser,
  bookingId: number,
  reason: string
): Promise<{ bookingStatus: 'Cancelled'; quote: CancellationQuote; ledgerEntries: RefundLedgerEntryRecord[] }> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);
  if (bk.status === 'Completed' || bk.status === 'Cancelled' || bk.status === 'Rejected') {
    throw new AppError(409, `Booking cannot be cancelled from status "${bk.status}".`, 'DUPLICATE_CANCELLATION');
  }
  const cleanReason = reason.trim().slice(0, 320);
  if (cleanReason.length < 3) {
    throw new AppError(400, 'Please provide a brief cancellation reason.');
  }
  const quote = await getCancellationQuote(actor, bookingId);
  const idempotencyBase = `cancel-${bk.id}`;

  if (!mysqlStore) {
    if (mem.cancelledBookingKeys.has(idempotencyBase)) {
      throw new AppError(409, 'Cancellation already processed for this booking.', 'DUPLICATE_CANCELLATION');
    }
    mem.cancelledBookingKeys.add(idempotencyBase);
    demoStore.updateBookingStatus(actor, bookingId, 'Cancelled', `${cleanReason} (Policy: ${quote.ruleName})`);
  } else {
    await mysqlStore.updateBookingStatus(actor, bookingId, 'Cancelled', `${cleanReason} (Policy: ${quote.ruleName})`);
  }

  const ledgerEntries: RefundLedgerEntryRecord[] = [];
  if (quote.refundAmount > 0) {
    ledgerEntries.push(
      await appendLedgerEntry(actor, {
        bookingId: bk.id,
        disputeId: null,
        idempotencyKey: `${idempotencyBase}-refund`,
        entryType: 'customer_refund',
        amount: quote.refundAmount,
        direction: 'credit',
        referenceNote: `Policy refund (${quote.ruleName}): ${cleanReason}`,
      })
    );
  }
  if (quote.cancellationFee > 0) {
    ledgerEntries.push(
      await appendLedgerEntry(actor, {
        bookingId: bk.id,
        disputeId: null,
        idempotencyKey: `${idempotencyBase}-fee`,
        entryType: 'cancellation_fee',
        amount: quote.cancellationFee,
        direction: 'debit',
        referenceNote: `Cancellation fee (${quote.ruleName})`,
      })
    );
  }
  if (quote.providerCompensation > 0) {
    ledgerEntries.push(
      await appendLedgerEntry(actor, {
        bookingId: bk.id,
        disputeId: null,
        idempotencyKey: `${idempotencyBase}-prov-comp`,
        entryType: 'provider_credit',
        amount: quote.providerCompensation,
        direction: 'credit',
        referenceNote: `Provider compensation for cancelled booking (${quote.ruleName})`,
      })
    );
  }

  return { bookingStatus: 'Cancelled', quote, ledgerEntries };
}

// ============================================================================
// B2. PROVIDER AVAILABILITY CALENDAR
// ============================================================================
export async function getProviderAvailability(
  providerId: number
): Promise<{ rules: ProviderAvailabilityRule[]; blockedDates: ProviderBlockedDate[] }> {
  if (!mysqlStore) {
    const rules = mem.availabilityRules.get(providerId) || DEFAULT_WEEKLY_RULES.map((r) => ({ ...r }));
    const blockedDates = mem.blockedDates
      .filter((b) => b.providerId === providerId)
      .sort((a, b) => a.blockedDate.localeCompare(b.blockedDate));
    return { rules, blockedDates };
  }
  try {
    const [ruleRows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      'SELECT * FROM provider_availability_rules WHERE provider_id = ? ORDER BY day_of_week ASC',
      [providerId]
    );
    const rules = ruleRows.length
      ? ruleRows.map((r) => ({
          dayOfWeek: Number(r.day_of_week),
          isWorking: Boolean(r.is_working),
          startTime: String(r.start_time),
          endTime: String(r.end_time),
          slotBufferMinutes: Number(r.slot_buffer_minutes || 30),
        }))
      : DEFAULT_WEEKLY_RULES.map((r) => ({ ...r }));

    const [blockRows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT id, provider_id, DATE_FORMAT(blocked_date, '%Y-%m-%d') AS blocked_date, start_time, end_time, reason, created_at
       FROM provider_blocked_dates WHERE provider_id = ? ORDER BY blocked_date ASC`,
      [providerId]
    );
    const blockedDates = blockRows.map((r) => ({
      id: Number(r.id),
      providerId: Number(r.provider_id),
      blockedDate: String(r.blocked_date),
      startTime: r.start_time ? String(r.start_time) : null,
      endTime: r.end_time ? String(r.end_time) : null,
      reason: String(r.reason || ''),
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
    return { rules, blockedDates };
  } catch (err) {
    if (isTableMissing(err)) {
      return { rules: DEFAULT_WEEKLY_RULES.map((r) => ({ ...r })), blockedDates: [] };
    }
    throw err;
  }
}

export async function saveProviderAvailabilityRules(
  actor: SafeUser,
  providerId: number,
  rules: ProviderAvailabilityRule[]
): Promise<ProviderAvailabilityRule[]> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin' && !(actor.role === 'partner' && actor.id === providerId)) {
    throw new AppError(403, 'Forbidden: cannot modify another provider\'s availability.');
  }
  const normalized = rules.map((r) => {
    const day = Math.max(0, Math.min(6, Math.round(r.dayOfWeek)));
    if (timeStrToMinutes(r.endTime) <= timeStrToMinutes(r.startTime)) {
      throw new AppError(400, `End time must be after start time for day ${day}.`);
    }
    return {
      dayOfWeek: day,
      isWorking: Boolean(r.isWorking),
      startTime: r.startTime,
      endTime: r.endTime,
      slotBufferMinutes: Math.max(0, Math.min(180, Math.round(r.slotBufferMinutes || 30))),
    };
  });

  if (!mysqlStore) {
    mem.availabilityRules.set(providerId, normalized);
    return normalized;
  }
  const pool = mysqlStore.getPool();
  for (const r of normalized) {
    await pool.query(
      `INSERT INTO provider_availability_rules (provider_id, day_of_week, is_working, start_time, end_time, slot_buffer_minutes)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         is_working = VALUES(is_working),
         start_time = VALUES(start_time),
         end_time = VALUES(end_time),
         slot_buffer_minutes = VALUES(slot_buffer_minutes)`,
      [providerId, r.dayOfWeek, r.isWorking ? 1 : 0, r.startTime, r.endTime, r.slotBufferMinutes]
    );
  }
  return (await getProviderAvailability(providerId)).rules;
}

export async function addProviderBlockedDate(
  actor: SafeUser,
  providerId: number,
  input: { blockedDate: string; startTime?: string | null; endTime?: string | null; reason: string }
): Promise<ProviderBlockedDate> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin' && !(actor.role === 'partner' && actor.id === providerId)) {
    throw new AppError(403, 'Forbidden: cannot block dates for another provider.');
  }
  if (!isValidIsoDate(input.blockedDate)) {
    throw new AppError(400, 'Date must be YYYY-MM-DD.');
  }
  const cleanReason = input.reason.trim().slice(0, 180) || 'Unavailable';
  if (!mysqlStore) {
    const rec: ProviderBlockedDate = {
      id: mem.nextId++,
      providerId,
      blockedDate: input.blockedDate,
      startTime: input.startTime || null,
      endTime: input.endTime || null,
      reason: cleanReason,
      createdAt: new Date().toISOString(),
    };
    mem.blockedDates.push(rec);
    return rec;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO provider_blocked_dates (provider_id, blocked_date, start_time, end_time, reason)
     VALUES (?, ?, ?, ?, ?)`,
    [providerId, input.blockedDate, input.startTime || null, input.endTime || null, cleanReason]
  );
  return {
    id: Number(res.insertId),
    providerId,
    blockedDate: input.blockedDate,
    startTime: input.startTime || null,
    endTime: input.endTime || null,
    reason: cleanReason,
    createdAt: new Date().toISOString(),
  };
}

export async function deleteProviderBlockedDate(actor: SafeUser, blockedId: number): Promise<void> {
  if (!mysqlStore) {
    const idx = mem.blockedDates.findIndex((b) => b.id === blockedId);
    if (idx === -1) throw new AppError(404, 'Blocked date not found.');
    const item = mem.blockedDates[idx];
    if (actor.role !== 'admin' && actor.role !== 'city_admin' && item.providerId !== actor.id) {
      throw new AppError(403, 'Forbidden.');
    }
    mem.blockedDates.splice(idx, 1);
    return;
  }
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
    'SELECT provider_id FROM provider_blocked_dates WHERE id = ? LIMIT 1',
    [blockedId]
  );
  if (!rows.length) throw new AppError(404, 'Blocked date not found.');
  const ownerId = Number(rows[0].provider_id);
  if (actor.role !== 'admin' && actor.role !== 'city_admin' && ownerId !== actor.id) {
    throw new AppError(403, 'Forbidden.');
  }
  await mysqlStore.getPool().query('DELETE FROM provider_blocked_dates WHERE id = ?', [blockedId]);
}

export async function getAvailableSlotsForProviderDate(
  providerId: number,
  dateStr: string,
  excludeBookingId?: number
): Promise<AvailableSlotInfo[]> {
  if (!isValidIsoDate(dateStr)) {
    throw new AppError(400, 'Date must be YYYY-MM-DD.');
  }
  const { rules, blockedDates } = await getProviderAvailability(providerId);
  const dow = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  const dayRule = rules.find((r) => r.dayOfWeek === dow) || DEFAULT_WEEKLY_RULES[dow];
  const dateBlocks = blockedDates.filter((b) => b.blockedDate === dateStr);

  // Find already-booked active slots for this provider on this date
  const bookedSlots = new Set<string>();
  if (!mysqlStore) {
    for (const b of demoStore.bookings) {
      if (
        b.assignedPartnerId === providerId &&
        b.preferredDate === dateStr &&
        b.id !== excludeBookingId &&
        !['Cancelled', 'Rejected', 'Completed'].includes(b.status)
      ) {
        bookedSlots.add(b.preferredSlot);
      }
    }
  } else {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT id, preferred_slot FROM bookings
       WHERE assigned_partner_id = ? AND preferred_date = ?
         AND status NOT IN ('Cancelled', 'Rejected', 'Completed')`,
      [providerId, dateStr]
    );
    for (const r of rows) {
      if (Number(r.id) !== excludeBookingId) bookedSlots.add(String(r.preferred_slot));
    }
  }

  return STANDARD_SLOTS.map((slot) => {
    if (!dayRule.isWorking) {
      return { slot, available: false, reason: 'Provider day off' };
    }
    const startMin = parseSlotStartHour(slot) * 60;
    const endMin = parseSlotEndHour(slot) * 60;
    if (startMin < timeStrToMinutes(dayRule.startTime) || endMin > timeStrToMinutes(dayRule.endTime)) {
      return { slot, available: false, reason: 'Outside working hours' };
    }
    for (const blk of dateBlocks) {
      if (!blk.startTime || !blk.endTime) {
        return { slot, available: false, reason: blk.reason || 'Blocked date' };
      }
      if (startMin < timeStrToMinutes(blk.endTime) && endMin > timeStrToMinutes(blk.startTime)) {
        return { slot, available: false, reason: blk.reason || 'Blocked window' };
      }
    }
    if (bookedSlots.has(slot)) {
      return { slot, available: false, reason: 'Already booked' };
    }
    return { slot, available: true };
  });
}

// Per-(provider,date,slot) in-process async mutex to eliminate race conditions on concurrent requests
const slotLocks = new Map<string, Promise<unknown>>();

export async function withBookingSlotLock<T>(
  providerId: number,
  dateStr: string,
  slot: string,
  fn: () => Promise<T>
): Promise<T> {
  const key = `${providerId}:${dateStr}:${slot}`;
  const prev = slotLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  slotLocks.set(key, prev.then(() => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (slotLocks.get(key) === current) {
      slotLocks.delete(key);
    }
  }
}

export async function assertProviderSlotAvailable(
  providerId: number,
  dateStr: string,
  slot: string,
  excludeBookingId?: number
): Promise<void> {
  const slots = await getAvailableSlotsForProviderDate(providerId, dateStr, excludeBookingId);
  const match = slots.find((s) => s.slot === slot);
  if (!match) {
    throw new AppError(400, `Unsupported time slot "${slot}". Please pick one of the available slots.`, 'INVALID_SLOT');
  }
  if (!match.available) {
    throw new AppError(
      409,
      `Selected time slot (${slot}) on ${dateStr} is unavailable (${match.reason || 'conflict'}). Please pick another slot.`,
      'SLOT_CONFLICT'
    );
  }
}

export async function getAggregateAvailableSlots(input: {
  date: string;
  cityId?: number | null;
  serviceId?: number | null;
  providerId?: number | null;
  excludeBookingId?: number;
}): Promise<{
  mode: 'provider' | 'aggregate';
  providerCount: number;
  slots: Array<AvailableSlotInfo & { availableProviders: number }>;
}> {
  if (!isValidIsoDate(input.date)) {
    throw new AppError(400, 'Date must be YYYY-MM-DD.');
  }
  if (input.providerId) {
    const slots = await getAvailableSlotsForProviderDate(input.providerId, input.date, input.excludeBookingId);
    return {
      mode: 'provider',
      providerCount: 1,
      slots: slots.map((s) => ({ ...s, availableProviders: s.available ? 1 : 0 })),
    };
  }

  // Gather eligible approved providers for the city/service
  let eligibleIds: number[] = [];
  if (!mysqlStore) {
    eligibleIds = demoStore.users
      .filter((u) => {
        if (u.role !== 'partner' || !u.isActive || u.partnerProfile?.approvalStatus !== 'approved') return false;
        if (input.cityId && u.partnerProfile.cityId !== input.cityId) return false;
        if (input.serviceId && u.partnerProfile.servicesOffered?.length) {
          const offers = u.partnerProfile.servicesOffered.some((o) => o.serviceId === input.serviceId && o.isActive);
          if (!offers) return false;
        }
        return true;
      })
      .map((u) => u.id);
  } else {
    const clauses = [`u.role = 'partner'`, `u.is_active = 1`, `pp.approval_status = 'approved'`];
    const params: number[] = [];
    if (input.cityId) {
      clauses.push('pp.city_id = ?');
      params.push(input.cityId);
    }
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT u.id FROM users u
       INNER JOIN partner_profiles pp ON pp.user_id = u.id
       WHERE ${clauses.join(' AND ')}`,
      params
    );
    const candidateIds = rows.map((r) => Number(r.id));
    if (input.serviceId && candidateIds.length) {
      const [svcRows] = await mysqlStore.getPool().query<RowDataPacket[]>(
        `SELECT provider_id FROM provider_services
         WHERE service_id = ? AND is_active = 1 AND provider_id IN (${candidateIds.map(() => '?').join(',')})`,
        [input.serviceId, ...candidateIds]
      );
      eligibleIds = svcRows.length ? svcRows.map((r) => Number(r.provider_id)) : candidateIds;
    } else {
      eligibleIds = candidateIds;
    }
  }

  if (!eligibleIds.length) {
    return {
      mode: 'aggregate',
      providerCount: 0,
      slots: STANDARD_SLOTS.map((slot) => ({
        slot,
        available: false,
        availableProviders: 0,
        reason: 'No approved providers available for this selection',
      })),
    };
  }

  const perProvider = await Promise.all(
    eligibleIds.map((pid) => getAvailableSlotsForProviderDate(pid, input.date, input.excludeBookingId))
  );

  const slots = STANDARD_SLOTS.map((slot, idx) => {
    let availableProviders = 0;
    const reasons = new Map<string, number>();
    for (const pSlots of perProvider) {
      const entry = pSlots[idx];
      if (entry?.available) {
        availableProviders += 1;
      } else {
        const r = entry?.reason || 'Unavailable';
        reasons.set(r, (reasons.get(r) || 0) + 1);
      }
    }
    const topReason = Array.from(reasons.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    return {
      slot,
      available: availableProviders > 0,
      availableProviders,
      reason: availableProviders > 0 ? undefined : topReason || 'All providers booked',
    };
  });

  return {
    mode: 'aggregate',
    providerCount: eligibleIds.length,
    slots,
  };
}

export async function listAllProviderDocumentsInternal(): Promise<Array<ProviderDocumentRecord & { cityId: number | null }>> {
  if (!mysqlStore) {
    return mem.documents.map((d) => {
      const alert = computeDocAlert(d.expiryDate, d.verificationStatus);
      const u = demoStore.users.find((x) => x.id === d.providerId);
      return {
        ...d,
        providerName: d.providerName || u?.fullName,
        cityId: u?.partnerProfile?.cityId ?? null,
        daysUntilExpiry: alert.daysUntilExpiry,
        alertLevel: alert.alertLevel,
        effectiveValid: alert.effectiveValid,
      };
    });
  }
  try {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT d.*, u.full_name AS provider_name, pp.city_id,
              DATE_FORMAT(d.issue_date, '%Y-%m-%d') AS issue_date_s,
              DATE_FORMAT(d.expiry_date, '%Y-%m-%d') AS expiry_date_s
       FROM provider_documents d
       INNER JOIN users u ON u.id = d.provider_id
       LEFT JOIN partner_profiles pp ON pp.user_id = d.provider_id
       WHERE d.expiry_date IS NOT NULL
       ORDER BY d.expiry_date ASC`
    );
    return rows.map((r) => {
      const status = String(r.verification_status) as ProviderDocVerificationStatus;
      const expiry = r.expiry_date_s ? String(r.expiry_date_s) : null;
      const alert = computeDocAlert(expiry, status);
      return {
        id: Number(r.id),
        providerId: Number(r.provider_id),
        providerName: r.provider_name ? String(r.provider_name) : undefined,
        cityId: r.city_id === null ? null : Number(r.city_id),
        docType: String(r.doc_type) as ProviderDocType,
        documentLabel: String(r.document_label),
        documentNumberLast4: r.document_number_last4 ? String(r.document_number_last4) : null,
        documentUrl: r.document_url ? String(r.document_url) : null,
        isMandatory: Boolean(r.is_mandatory),
        issueDate: r.issue_date_s ? String(r.issue_date_s) : null,
        expiryDate: expiry,
        verificationStatus: status,
        effectiveValid: alert.effectiveValid,
        daysUntilExpiry: alert.daysUntilExpiry,
        alertLevel: alert.alertLevel,
        remarks: r.remarks ? String(r.remarks) : null,
        verifiedBy: r.verified_by === null ? null : Number(r.verified_by),
        verifiedAt: r.verified_at ? new Date(r.verified_at as string).toISOString() : null,
        createdAt: new Date(r.created_at as string).toISOString(),
      };
    });
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

// ============================================================================
// B1. BOOKING RESCHEDULING
// ============================================================================
export async function listBookingReschedules(
  actor: SafeUser,
  bookingId: number
): Promise<BookingRescheduleRecord[]> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);
  if (!mysqlStore) {
    return mem.reschedules
      .filter((r) => r.bookingId === bookingId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT id, booking_id, requested_by, requested_role,
              DATE_FORMAT(old_date, '%Y-%m-%d') AS old_date, old_slot,
              DATE_FORMAT(new_date, '%Y-%m-%d') AS new_date, new_slot,
              reason, status, fee_amount, responded_by, response_note, responded_at, created_at
       FROM booking_reschedule_requests WHERE booking_id = ? ORDER BY created_at DESC`,
      [bookingId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      bookingId: Number(r.booking_id),
      requestedBy: Number(r.requested_by),
      requestedRole: String(r.requested_role) as SafeUser['role'],
      oldDate: String(r.old_date),
      oldSlot: String(r.old_slot),
      newDate: String(r.new_date),
      newSlot: String(r.new_slot),
      reason: String(r.reason || ''),
      status: String(r.status) as BookingRescheduleRecord['status'],
      feeAmount: Number(r.fee_amount || 0),
      respondedBy: r.responded_by === null ? null : Number(r.responded_by),
      responseNote: r.response_note ? String(r.response_note) : null,
      respondedAt: r.responded_at ? new Date(r.responded_at as string).toISOString() : null,
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function requestBookingReschedule(
  actor: SafeUser,
  bookingId: number,
  input: { newDate: string; newSlot: string; reason: string }
): Promise<BookingRescheduleRecord> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);
  if (['Completed', 'Cancelled', 'Rejected', 'In Progress'].includes(bk.status)) {
    throw new AppError(409, `Cannot reschedule a booking with status "${bk.status}".`);
  }
  if (!isValidIsoDate(input.newDate)) {
    throw new AppError(400, 'Select a valid date (YYYY-MM-DD).');
  }
  const existing = await listBookingReschedules(actor, bookingId);
  if (existing.some((r) => r.status === 'pending')) {
    throw new AppError(409, 'A reschedule request is already pending for this booking.', 'DUPLICATE_RESCHEDULE');
  }
  const rules = await listCancellationPolicyRules();
  const rule = matchCancellationRule(rules, bk.status, hoursUntilBooking(bk.preferredDate, bk.preferredSlot));
  const acceptedCount = existing.filter((r) => r.status === 'accepted').length;
  if (acceptedCount >= rule.maxReschedulesPerBooking) {
    throw new AppError(
      409,
      `Maximum reschedule limit (${rule.maxReschedulesPerBooking}) reached for this booking.`,
      'RESCHEDULE_LIMIT_REACHED'
    );
  }
  if (bk.assignedPartnerId) {
    const slots = await getAvailableSlotsForProviderDate(bk.assignedPartnerId, input.newDate, bk.id);
    const chosen = slots.find((s) => s.slot === input.newSlot);
    if (chosen && !chosen.available) {
      throw new AppError(409, `Selected slot is unavailable (${chosen.reason || 'conflict'}).`, 'SLOT_CONFLICT');
    }
  }
  const hoursLeft = hoursUntilBooking(bk.preferredDate, bk.preferredSlot);
  const feeAmount = hoursLeft >= rule.rescheduleFreeHoursBefore ? 0 : rule.rescheduleFee;
  const cleanReason = input.reason.trim().slice(0, 320);

  if (!mysqlStore) {
    const rec: BookingRescheduleRecord = {
      id: mem.nextId++,
      bookingId: bk.id,
      requestedBy: actor.id,
      requestedRole: actor.role,
      oldDate: bk.preferredDate,
      oldSlot: bk.preferredSlot,
      newDate: input.newDate,
      newSlot: input.newSlot,
      reason: cleanReason,
      status: 'pending',
      feeAmount,
      respondedBy: null,
      responseNote: null,
      respondedAt: null,
      createdAt: new Date().toISOString(),
    };
    mem.reschedules.unshift(rec);
    // Notify affected party
    await appendBookingMessageInternal(bk.id, actor.id, actor.role, `Reschedule requested to ${input.newDate} (${input.newSlot}).`, true);
    return rec;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO booking_reschedule_requests
      (booking_id, requested_by, requested_role, old_date, old_slot, new_date, new_slot, reason, status, fee_amount)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [bk.id, actor.id, actor.role, bk.preferredDate, bk.preferredSlot, input.newDate, input.newSlot, cleanReason, feeAmount]
  );
  await appendBookingMessageInternal(bk.id, actor.id, actor.role, `Reschedule requested to ${input.newDate} (${input.newSlot}).`, true);
  return {
    id: Number(res.insertId),
    bookingId: bk.id,
    requestedBy: actor.id,
    requestedRole: actor.role,
    oldDate: bk.preferredDate,
    oldSlot: bk.preferredSlot,
    newDate: input.newDate,
    newSlot: input.newSlot,
    reason: cleanReason,
    status: 'pending',
    feeAmount,
    respondedBy: null,
    responseNote: null,
    respondedAt: null,
    createdAt: new Date().toISOString(),
  };
}

export async function respondToRescheduleRequest(
  actor: SafeUser,
  requestId: number,
  action: 'accept' | 'reject' | 'cancel',
  responseNote = ''
): Promise<BookingRescheduleRecord> {
  const cleanNote = responseNote.trim().slice(0, 320);
  if (!mysqlStore) {
    const rec = mem.reschedules.find((r) => r.id === requestId);
    if (!rec) throw new AppError(404, 'Reschedule request not found.');
    const bk = await getBookingContext(rec.bookingId);
    if (!bk) throw new AppError(404, 'Booking not found.');
    assertBookingParticipantOrStaff(actor, bk);
    if (rec.status !== 'pending') {
      throw new AppError(409, `Reschedule request already ${rec.status}.`, 'DUPLICATE_RESCHEDULE_RESPONSE');
    }
    if (action === 'cancel' && rec.requestedBy !== actor.id && actor.role !== 'admin') {
      throw new AppError(403, 'Only the requester can cancel this reschedule request.');
    }
    if ((action === 'accept' || action === 'reject') && rec.requestedBy === actor.id && actor.role !== 'admin' && actor.role !== 'city_admin') {
      throw new AppError(403, 'You cannot approve your own reschedule request.');
    }
    if (action === 'accept' && bk.assignedPartnerId) {
      const slots = await getAvailableSlotsForProviderDate(bk.assignedPartnerId, rec.newDate, bk.id);
      const chosen = slots.find((s) => s.slot === rec.newSlot);
      if (chosen && !chosen.available) {
        throw new AppError(409, `Cannot accept: slot is now unavailable (${chosen.reason}).`, 'SLOT_CONFLICT');
      }
    }
    rec.status = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled';
    rec.respondedBy = actor.id;
    rec.responseNote = cleanNote || null;
    rec.respondedAt = new Date().toISOString();
    if (action === 'accept') {
      const targetBk = demoStore.bookings.find((b) => b.id === bk.id);
      if (targetBk) {
        targetBk.preferredDate = rec.newDate;
        targetBk.preferredSlot = rec.newSlot;
      }
    }
    await appendBookingMessageInternal(bk.id, actor.id, actor.role, `Reschedule request ${rec.status}${cleanNote ? `: ${cleanNote}` : '.'}`, true);
    return rec;
  }

  const conn = await mysqlStore.getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT * FROM booking_reschedule_requests WHERE id = ? FOR UPDATE',
      [requestId]
    );
    if (!rows.length) {
      await conn.rollback();
      throw new AppError(404, 'Reschedule request not found.');
    }
    const r = rows[0];
    const bookingId = Number(r.booking_id);
    const bk = await getBookingContext(bookingId);
    if (!bk) {
      await conn.rollback();
      throw new AppError(404, 'Booking not found.');
    }
    assertBookingParticipantOrStaff(actor, bk);
    if (String(r.status) !== 'pending') {
      await conn.rollback();
      throw new AppError(409, `Reschedule request already ${r.status}.`, 'DUPLICATE_RESCHEDULE_RESPONSE');
    }
    const requestedBy = Number(r.requested_by);
    if (action === 'cancel' && requestedBy !== actor.id && actor.role !== 'admin') {
      await conn.rollback();
      throw new AppError(403, 'Only the requester can cancel this reschedule request.');
    }
    if ((action === 'accept' || action === 'reject') && requestedBy === actor.id && actor.role !== 'admin' && actor.role !== 'city_admin') {
      await conn.rollback();
      throw new AppError(403, 'You cannot approve your own reschedule request.');
    }
    const nextStatus = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled';
    await conn.query(
      `UPDATE booking_reschedule_requests
       SET status = ?, responded_by = ?, response_note = ?, responded_at = NOW()
       WHERE id = ?`,
      [nextStatus, actor.id, cleanNote || null, requestId]
    );
    if (action === 'accept') {
      await conn.query(
        'UPDATE bookings SET preferred_date = ?, preferred_slot = ? WHERE id = ?',
        [r.new_date, r.new_slot, bookingId]
      );
    }
    await conn.commit();
    await appendBookingMessageInternal(bookingId, actor.id, actor.role, `Reschedule request ${nextStatus}${cleanNote ? `: ${cleanNote}` : '.'}`, true);
    const list = await listBookingReschedules(actor, bookingId);
    return list.find((x) => x.id === requestId)!;
  } catch (err) {
    if (!(err instanceof AppError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ============================================================================
// B3. BOOKING-LINKED CUSTOMER-PROVIDER CHAT
// ============================================================================
async function appendBookingMessageInternal(
  bookingId: number,
  senderId: number,
  senderRole: SafeUser['role'],
  body: string,
  isSystem: boolean,
  attachmentUrl: string | null = null
): Promise<BookingMessageRecord> {
  const cleanBody = body.trim().slice(0, 1200);
  if (!mysqlStore) {
    const sender = demoStore.users.find((u) => u.id === senderId);
    const msg: BookingMessageRecord = {
      id: mem.nextId++,
      bookingId,
      senderId,
      senderRole,
      senderName: sender?.fullName || senderRole,
      body: cleanBody,
      attachmentUrl,
      isSystem,
      readByCustomerAt: senderRole === 'customer' ? new Date().toISOString() : null,
      readByPartnerAt: senderRole === 'partner' ? new Date().toISOString() : null,
      createdAt: new Date().toISOString(),
    };
    mem.messages.push(msg);
    return msg;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO booking_messages (booking_id, sender_id, sender_role, body, attachment_url, is_system, read_by_customer_at, read_by_partner_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      bookingId,
      senderId,
      senderRole,
      cleanBody,
      attachmentUrl,
      isSystem ? 1 : 0,
      senderRole === 'customer' ? new Date() : null,
      senderRole === 'partner' ? new Date() : null,
    ]
  );
  return {
    id: Number(res.insertId),
    bookingId,
    senderId,
    senderRole,
    body: cleanBody,
    attachmentUrl,
    isSystem,
    readByCustomerAt: senderRole === 'customer' ? new Date().toISOString() : null,
    readByPartnerAt: senderRole === 'partner' ? new Date().toISOString() : null,
    createdAt: new Date().toISOString(),
  };
}

export async function listBookingMessages(actor: SafeUser, bookingId: number): Promise<BookingMessageRecord[]> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);

  if (!mysqlStore) {
    const now = new Date().toISOString();
    return mem.messages
      .filter((m) => m.bookingId === bookingId)
      .map((m) => {
        if (actor.role === 'customer' && !m.readByCustomerAt) m.readByCustomerAt = now;
        if (actor.role === 'partner' && !m.readByPartnerAt) m.readByPartnerAt = now;
        return { ...m };
      });
  }
  try {
    if (actor.role === 'customer') {
      await mysqlStore.getPool().query(
        'UPDATE booking_messages SET read_by_customer_at = NOW() WHERE booking_id = ? AND read_by_customer_at IS NULL',
        [bookingId]
      );
    } else if (actor.role === 'partner') {
      await mysqlStore.getPool().query(
        'UPDATE booking_messages SET read_by_partner_at = NOW() WHERE booking_id = ? AND read_by_partner_at IS NULL',
        [bookingId]
      );
    }
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT m.*, u.full_name AS sender_name
       FROM booking_messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.booking_id = ?
       ORDER BY m.created_at ASC, m.id ASC`,
      [bookingId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      bookingId: Number(r.booking_id),
      senderId: Number(r.sender_id),
      senderRole: String(r.sender_role) as SafeUser['role'],
      senderName: r.sender_name ? String(r.sender_name) : undefined,
      body: String(r.body),
      attachmentUrl: r.attachment_url ? String(r.attachment_url) : null,
      isSystem: Boolean(r.is_system),
      readByCustomerAt: r.read_by_customer_at ? new Date(r.read_by_customer_at as string).toISOString() : null,
      readByPartnerAt: r.read_by_partner_at ? new Date(r.read_by_partner_at as string).toISOString() : null,
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function sendBookingMessage(
  actor: SafeUser,
  bookingId: number,
  body: string,
  attachmentUrl?: string | null
): Promise<BookingMessageRecord> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);
  if (actor.role !== 'admin' && actor.role !== 'city_admin' && bk.status === 'Cancelled') {
    throw new AppError(409, 'Chat is locked for cancelled bookings.');
  }
  const cleanBody = body.trim();
  if (!cleanBody) throw new AppError(400, 'Message cannot be empty.');
  return appendBookingMessageInternal(bookingId, actor.id, actor.role, cleanBody, false, attachmentUrl || null);
}

// ============================================================================
// B4. NO-SHOW MANAGEMENT
// ============================================================================
export async function listNoShowReports(actor: SafeUser, bookingId?: number): Promise<NoShowReportRecord[]> {
  if (!mysqlStore) {
    return mem.noShows
      .filter((r) => {
        if (bookingId && r.bookingId !== bookingId) return false;
        const bk = demoStore.bookings.find((b) => b.id === r.bookingId);
        if (actor.role === 'admin') return true;
        if (actor.role === 'city_admin') return bk?.cityId === actor.cityAdminProfile?.cityId;
        if (actor.role === 'customer') return bk?.customerId === actor.id;
        return bk?.assignedPartnerId === actor.id;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const clauses: string[] = [];
    const params: (number | string)[] = [];
    if (bookingId) {
      clauses.push('ns.booking_id = ?');
      params.push(bookingId);
    }
    if (actor.role === 'city_admin') {
      clauses.push('b.city_id = ?');
      params.push(actor.cityAdminProfile?.cityId ?? -1);
    } else if (actor.role === 'customer') {
      clauses.push('b.customer_id = ?');
      params.push(actor.id);
    } else if (actor.role === 'partner') {
      clauses.push('b.assigned_partner_id = ?');
      params.push(actor.id);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT ns.* FROM no_show_reports ns
       INNER JOIN bookings b ON b.id = ns.booking_id
       ${whereSql}
       ORDER BY ns.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      bookingId: Number(r.booking_id),
      reportedBy: Number(r.reported_by),
      reporterRole: String(r.reporter_role) as SafeUser['role'],
      absentParty: r.absent_party === 'customer' ? 'customer' : 'partner',
      description: String(r.description),
      evidenceUrl: r.evidence_url ? String(r.evidence_url) : null,
      status: String(r.status) as NoShowStatus,
      consequenceType: String(r.consequence_type) as NoShowConsequence,
      penaltyAmount: Number(r.penalty_amount || 0),
      adminNotes: r.admin_notes ? String(r.admin_notes) : null,
      reviewedBy: r.reviewed_by === null ? null : Number(r.reviewed_by),
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at as string).toISOString() : null,
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function reportNoShow(
  actor: SafeUser,
  bookingId: number,
  input: { absentParty: 'customer' | 'partner'; description: string; evidenceUrl?: string | null }
): Promise<NoShowReportRecord> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);
  if (actor.role === 'customer' && input.absentParty === 'customer') {
    throw new AppError(400, 'Customers can only report a provider no-show.');
  }
  if (actor.role === 'partner' && input.absentParty === 'partner') {
    throw new AppError(400, 'Providers can only report a customer no-show.');
  }
  const cleanDesc = input.description.trim().slice(0, 780);
  if (cleanDesc.length < 5) throw new AppError(400, 'Provide brief details of the no-show.');

  if (!mysqlStore) {
    const rec: NoShowReportRecord = {
      id: mem.nextId++,
      bookingId,
      reportedBy: actor.id,
      reporterRole: actor.role,
      absentParty: input.absentParty,
      description: cleanDesc,
      evidenceUrl: input.evidenceUrl || null,
      status: 'open',
      consequenceType: 'none',
      penaltyAmount: 0,
      adminNotes: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    };
    mem.noShows.unshift(rec);
    return rec;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO no_show_reports (booking_id, reported_by, reporter_role, absent_party, description, evidence_url, status)
     VALUES (?, ?, ?, ?, ?, ?, 'open')`,
    [bookingId, actor.id, actor.role, input.absentParty, cleanDesc, input.evidenceUrl || null]
  );
  return {
    id: Number(res.insertId),
    bookingId,
    reportedBy: actor.id,
    reporterRole: actor.role,
    absentParty: input.absentParty,
    description: cleanDesc,
    evidenceUrl: input.evidenceUrl || null,
    status: 'open',
    consequenceType: 'none',
    penaltyAmount: 0,
    adminNotes: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date().toISOString(),
  };
}

export async function reviewNoShowReport(
  actor: SafeUser,
  reportId: number,
  input: {
    status: NoShowStatus;
    consequenceType: NoShowConsequence;
    penaltyAmount: number;
    adminNotes: string;
  }
): Promise<NoShowReportRecord> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin') {
    throw new AppError(403, 'Only authorized administrators can review no-show reports.');
  }
  const penalty = Math.max(0, round2(input.penaltyAmount || 0));
  if (!mysqlStore) {
    const rec = mem.noShows.find((r) => r.id === reportId);
    if (!rec) throw new AppError(404, 'No-show report not found.');
    const bk = demoStore.bookings.find((b) => b.id === rec.bookingId);
    assertStaffCityScope(actor, bk?.cityId ?? null);
    rec.status = input.status;
    rec.consequenceType = input.consequenceType;
    rec.penaltyAmount = penalty;
    rec.adminNotes = input.adminNotes.trim().slice(0, 580);
    rec.reviewedBy = actor.id;
    rec.reviewedAt = new Date().toISOString();
    if (input.status === 'confirmed' && input.consequenceType === 'refund_customer' && penalty > 0) {
      await appendLedgerEntry(actor, {
        bookingId: rec.bookingId,
        disputeId: null,
        idempotencyKey: `noshow-${rec.id}-refund`,
        entryType: 'customer_refund',
        amount: penalty,
        direction: 'credit',
        referenceNote: `Confirmed no-show refund (#${rec.id})`,
      });
    }
    return rec;
  }
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
    `SELECT ns.booking_id, b.city_id FROM no_show_reports ns INNER JOIN bookings b ON b.id = ns.booking_id WHERE ns.id = ? LIMIT 1`,
    [reportId]
  );
  if (!rows.length) throw new AppError(404, 'No-show report not found.');
  assertStaffCityScope(actor, rows[0].city_id === null ? null : Number(rows[0].city_id));
  await mysqlStore.getPool().query(
    `UPDATE no_show_reports
     SET status = ?, consequence_type = ?, penalty_amount = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = NOW()
     WHERE id = ?`,
    [input.status, input.consequenceType, penalty, input.adminNotes.trim().slice(0, 580), actor.id, reportId]
  );
  if (input.status === 'confirmed' && input.consequenceType === 'refund_customer' && penalty > 0) {
    await appendLedgerEntry(actor, {
      bookingId: Number(rows[0].booking_id),
      disputeId: null,
      idempotencyKey: `noshow-${reportId}-refund`,
      entryType: 'customer_refund',
      amount: penalty,
      direction: 'credit',
      referenceNote: `Confirmed no-show refund (#${reportId})`,
    });
  }
  const all = await listNoShowReports(actor, Number(rows[0].booking_id));
  return all.find((r) => r.id === reportId)!;
}

// ============================================================================
// B6. REFUND & DISPUTE LEDGER (Immutable append-only ledger with idempotency)
// ============================================================================
async function appendLedgerEntry(
  actor: SafeUser,
  entry: {
    disputeId: number | null;
    bookingId: number;
    idempotencyKey: string;
    entryType: RefundLedgerEntryRecord['entryType'];
    amount: number;
    direction: 'debit' | 'credit';
    referenceNote: string;
  }
): Promise<RefundLedgerEntryRecord> {
  const amt = round2(entry.amount);
  if (!mysqlStore) {
    const dup = mem.ledger.find((e) => e.idempotencyKey === entry.idempotencyKey);
    if (dup) return dup;
    const rec: RefundLedgerEntryRecord = {
      id: mem.nextId++,
      disputeId: entry.disputeId,
      bookingId: entry.bookingId,
      idempotencyKey: entry.idempotencyKey,
      entryType: entry.entryType,
      amount: amt,
      direction: entry.direction,
      referenceNote: entry.referenceNote.slice(0, 340),
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    };
    mem.ledger.unshift(rec);
    return rec;
  }
  await mysqlStore.getPool().query(
    `INSERT IGNORE INTO refund_ledger_entries
      (dispute_id, booking_id, idempotency_key, entry_type, amount, direction, reference_note, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.disputeId,
      entry.bookingId,
      entry.idempotencyKey,
      entry.entryType,
      amt,
      entry.direction,
      entry.referenceNote.slice(0, 340),
      actor.id,
    ]
  );
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
    'SELECT * FROM refund_ledger_entries WHERE idempotency_key = ? LIMIT 1',
    [entry.idempotencyKey]
  );
  const r = rows[0];
  return {
    id: Number(r.id),
    disputeId: r.dispute_id === null ? null : Number(r.dispute_id),
    bookingId: Number(r.booking_id),
    idempotencyKey: String(r.idempotency_key),
    entryType: String(r.entry_type) as RefundLedgerEntryRecord['entryType'],
    amount: Number(r.amount),
    direction: r.direction === 'debit' ? 'debit' : 'credit',
    referenceNote: String(r.reference_note),
    createdBy: Number(r.created_by),
    createdAt: new Date(r.created_at as string).toISOString(),
  };
}

export async function listRefundDisputes(actor: SafeUser, bookingId?: number): Promise<RefundDisputeRecord[]> {
  if (!mysqlStore) {
    return mem.disputes
      .filter((d) => {
        if (bookingId && d.bookingId !== bookingId) return false;
        const bk = demoStore.bookings.find((b) => b.id === d.bookingId);
        if (actor.role === 'admin') return true;
        if (actor.role === 'city_admin') return bk?.cityId === actor.cityAdminProfile?.cityId;
        if (actor.role === 'customer') return bk?.customerId === actor.id;
        return bk?.assignedPartnerId === actor.id;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const clauses: string[] = [];
    const params: number[] = [];
    if (bookingId) {
      clauses.push('d.booking_id = ?');
      params.push(bookingId);
    }
    if (actor.role === 'city_admin') {
      clauses.push('b.city_id = ?');
      params.push(actor.cityAdminProfile?.cityId ?? -1);
    } else if (actor.role === 'customer') {
      clauses.push('b.customer_id = ?');
      params.push(actor.id);
    } else if (actor.role === 'partner') {
      clauses.push('b.assigned_partner_id = ?');
      params.push(actor.id);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT d.*, b.booking_code FROM refund_disputes d
       INNER JOIN bookings b ON b.id = d.booking_id
       ${whereSql}
       ORDER BY d.created_at DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      bookingId: Number(r.booking_id),
      bookingCode: String(r.booking_code || ''),
      openedBy: Number(r.opened_by),
      openedRole: String(r.opened_role) as SafeUser['role'],
      disputeType: String(r.dispute_type) as DisputeType,
      reason: String(r.reason),
      requestedAmount: Number(r.requested_amount || 0),
      approvedAmount: Number(r.approved_amount || 0),
      commissionAdjustment: Number(r.commission_adjustment || 0),
      providerWalletAdjustment: Number(r.provider_wallet_adjustment || 0),
      evidenceUrl: r.evidence_url ? String(r.evidence_url) : null,
      status: String(r.status) as DisputeStatus,
      resolutionNotes: r.resolution_notes ? String(r.resolution_notes) : null,
      reviewedBy: r.reviewed_by === null ? null : Number(r.reviewed_by),
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at as string).toISOString() : null,
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function listRefundLedgerEntries(actor: SafeUser, bookingId?: number): Promise<RefundLedgerEntryRecord[]> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin') {
    throw new AppError(403, 'Only administrators can inspect the refund ledger.');
  }
  if (!mysqlStore) {
    return mem.ledger.filter((e) => !bookingId || e.bookingId === bookingId);
  }
  try {
    const clauses: string[] = [];
    const params: number[] = [];
    if (bookingId) {
      clauses.push('l.booking_id = ?');
      params.push(bookingId);
    }
    if (actor.role === 'city_admin') {
      clauses.push('b.city_id = ?');
      params.push(actor.cityAdminProfile?.cityId ?? -1);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT l.* FROM refund_ledger_entries l
       INNER JOIN bookings b ON b.id = l.booking_id
       ${whereSql}
       ORDER BY l.created_at DESC, l.id DESC LIMIT 200`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      disputeId: r.dispute_id === null ? null : Number(r.dispute_id),
      bookingId: Number(r.booking_id),
      idempotencyKey: String(r.idempotency_key),
      entryType: String(r.entry_type) as RefundLedgerEntryRecord['entryType'],
      amount: Number(r.amount),
      direction: r.direction === 'debit' ? 'debit' : 'credit',
      referenceNote: String(r.reference_note),
      createdBy: Number(r.created_by),
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function createRefundDispute(
  actor: SafeUser,
  bookingId: number,
  input: { disputeType: DisputeType; reason: string; requestedAmount: number; evidenceUrl?: string | null }
): Promise<RefundDisputeRecord> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  assertBookingParticipantOrStaff(actor, bk);
  const reqAmt = round2(Math.max(0, input.requestedAmount || 0));
  if (reqAmt > bk.quotedAmount) {
    throw new AppError(400, `Requested refund cannot exceed booking value (₹${bk.quotedAmount}).`);
  }
  const cleanReason = input.reason.trim().slice(0, 780);
  if (cleanReason.length < 5) throw new AppError(400, 'Please explain the reason for the dispute or refund.');

  if (!mysqlStore) {
    const rec: RefundDisputeRecord = {
      id: mem.nextId++,
      bookingId,
      bookingCode: bk.bookingCode,
      openedBy: actor.id,
      openedRole: actor.role,
      disputeType: input.disputeType,
      reason: cleanReason,
      requestedAmount: reqAmt,
      approvedAmount: 0,
      commissionAdjustment: 0,
      providerWalletAdjustment: 0,
      evidenceUrl: input.evidenceUrl || null,
      status: 'open',
      resolutionNotes: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    };
    mem.disputes.unshift(rec);
    return rec;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO refund_disputes (booking_id, opened_by, opened_role, dispute_type, reason, requested_amount, evidence_url, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
    [bookingId, actor.id, actor.role, input.disputeType, cleanReason, reqAmt, input.evidenceUrl || null]
  );
  return {
    id: Number(res.insertId),
    bookingId,
    bookingCode: bk.bookingCode,
    openedBy: actor.id,
    openedRole: actor.role,
    disputeType: input.disputeType,
    reason: cleanReason,
    requestedAmount: reqAmt,
    approvedAmount: 0,
    commissionAdjustment: 0,
    providerWalletAdjustment: 0,
    evidenceUrl: input.evidenceUrl || null,
    status: 'open',
    resolutionNotes: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date().toISOString(),
  };
}

export async function decideRefundDispute(
  actor: SafeUser,
  disputeId: number,
  input: {
    status: 'under_review' | 'approved_partial' | 'approved_full' | 'rejected' | 'closed';
    approvedAmount: number;
    commissionAdjustment: number;
    providerWalletAdjustment: number;
    resolutionNotes: string;
  }
): Promise<{ dispute: RefundDisputeRecord; ledgerEntries: RefundLedgerEntryRecord[] }> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin') {
    throw new AppError(403, 'Only authorized administrators can decide refund disputes.');
  }
  const ledgerEntries: RefundLedgerEntryRecord[] = [];
  if (!mysqlStore) {
    const rec = mem.disputes.find((d) => d.id === disputeId);
    if (!rec) throw new AppError(404, 'Dispute not found.');
    const bk = demoStore.bookings.find((b) => b.id === rec.bookingId);
    assertStaffCityScope(actor, bk?.cityId ?? null);
    if (rec.status === 'approved_full' || rec.status === 'approved_partial' || rec.status === 'rejected' || rec.status === 'closed') {
      throw new AppError(409, `Dispute already finalized (${rec.status}).`, 'DUPLICATE_REFUND_DECISION');
    }
    const approved = input.status === 'approved_full'
      ? round2(rec.requestedAmount)
      : input.status === 'approved_partial'
        ? round2(Math.max(0, input.approvedAmount))
        : 0;
    if (approved > (bk?.quotedAmount ?? rec.requestedAmount)) {
      throw new AppError(400, 'Approved refund exceeds booking value.');
    }
    const commAdj = round2(Math.max(0, input.commissionAdjustment || 0));
    const provAdj = round2(Math.max(0, input.providerWalletAdjustment || 0));
    rec.status = input.status;
    rec.approvedAmount = approved;
    rec.commissionAdjustment = commAdj;
    rec.providerWalletAdjustment = provAdj;
    rec.resolutionNotes = input.resolutionNotes.trim().slice(0, 780);
    rec.reviewedBy = actor.id;
    rec.reviewedAt = new Date().toISOString();

    if (approved > 0) {
      ledgerEntries.push(
        await appendLedgerEntry(actor, {
          disputeId: rec.id,
          bookingId: rec.bookingId,
          idempotencyKey: `dispute-${rec.id}-customer-refund`,
          entryType: 'customer_refund',
          amount: approved,
          direction: 'credit',
          referenceNote: `Dispute #${rec.id} (${input.status}): ${rec.resolutionNotes}`,
        })
      );
    }
    if (commAdj > 0) {
      ledgerEntries.push(
        await appendLedgerEntry(actor, {
          disputeId: rec.id,
          bookingId: rec.bookingId,
          idempotencyKey: `dispute-${rec.id}-commission-reversal`,
          entryType: 'commission_reversal',
          amount: commAdj,
          direction: 'debit',
          referenceNote: `Commission reversal for dispute #${rec.id}`,
        })
      );
    }
    if (provAdj > 0) {
      ledgerEntries.push(
        await appendLedgerEntry(actor, {
          disputeId: rec.id,
          bookingId: rec.bookingId,
          idempotencyKey: `dispute-${rec.id}-provider-debit`,
          entryType: 'provider_debit',
          amount: provAdj,
          direction: 'debit',
          referenceNote: `Provider adjustment for dispute #${rec.id}`,
        })
      );
    }
    return { dispute: rec, ledgerEntries };
  }

  const conn = await mysqlStore.getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT d.*, b.city_id, b.quoted_amount FROM refund_disputes d
       INNER JOIN bookings b ON b.id = d.booking_id WHERE d.id = ? FOR UPDATE`,
      [disputeId]
    );
    if (!rows.length) {
      await conn.rollback();
      throw new AppError(404, 'Dispute not found.');
    }
    const r = rows[0];
    assertStaffCityScope(actor, r.city_id === null ? null : Number(r.city_id));
    if (['approved_full', 'approved_partial', 'rejected', 'closed'].includes(String(r.status))) {
      await conn.rollback();
      throw new AppError(409, `Dispute already finalized (${r.status}).`, 'DUPLICATE_REFUND_DECISION');
    }
    const approved =
      input.status === 'approved_full'
        ? round2(Number(r.requested_amount))
        : input.status === 'approved_partial'
          ? round2(Math.max(0, input.approvedAmount))
          : 0;
    if (approved > Number(r.quoted_amount)) {
      await conn.rollback();
      throw new AppError(400, 'Approved refund exceeds booking value.');
    }
    const commAdj = round2(Math.max(0, input.commissionAdjustment || 0));
    const provAdj = round2(Math.max(0, input.providerWalletAdjustment || 0));
    const notes = input.resolutionNotes.trim().slice(0, 780);
    await conn.query(
      `UPDATE refund_disputes
       SET status = ?, approved_amount = ?, commission_adjustment = ?, provider_wallet_adjustment = ?,
           resolution_notes = ?, reviewed_by = ?, reviewed_at = NOW()
       WHERE id = ?`,
      [input.status, approved, commAdj, provAdj, notes, actor.id, disputeId]
    );
    await conn.commit();

    const bookingId = Number(r.booking_id);
    if (approved > 0) {
      ledgerEntries.push(
        await appendLedgerEntry(actor, {
          disputeId,
          bookingId,
          idempotencyKey: `dispute-${disputeId}-customer-refund`,
          entryType: 'customer_refund',
          amount: approved,
          direction: 'credit',
          referenceNote: `Dispute #${disputeId} (${input.status}): ${notes}`,
        })
      );
    }
    if (commAdj > 0) {
      ledgerEntries.push(
        await appendLedgerEntry(actor, {
          disputeId,
          bookingId,
          idempotencyKey: `dispute-${disputeId}-commission-reversal`,
          entryType: 'commission_reversal',
          amount: commAdj,
          direction: 'debit',
          referenceNote: `Commission reversal for dispute #${disputeId}`,
        })
      );
    }
    if (provAdj > 0) {
      ledgerEntries.push(
        await appendLedgerEntry(actor, {
          disputeId,
          bookingId,
          idempotencyKey: `dispute-${disputeId}-provider-debit`,
          entryType: 'provider_debit',
          amount: provAdj,
          direction: 'debit',
          referenceNote: `Provider adjustment for dispute #${disputeId}`,
        })
      );
    }
    const list = await listRefundDisputes(actor, bookingId);
    return { dispute: list.find((d) => d.id === disputeId)!, ledgerEntries };
  } catch (err) {
    if (!(err instanceof AppError)) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// ============================================================================
// B7. PROVIDER DOCUMENT EXPIRY ALERTS
// ============================================================================
export async function listProviderDocuments(
  actor: SafeUser,
  providerId?: number
): Promise<ProviderDocumentRecord[]> {
  if (actor.role === 'customer') {
    throw new AppError(403, 'Forbidden.');
  }
  const effectiveProviderId = actor.role === 'partner' ? actor.id : providerId;

  if (!mysqlStore) {
    return mem.documents
      .filter((d) => {
        if (effectiveProviderId && d.providerId !== effectiveProviderId) return false;
        if (actor.role === 'city_admin') {
          const u = demoStore.users.find((x) => x.id === d.providerId);
          return u?.partnerProfile?.cityId === actor.cityAdminProfile?.cityId;
        }
        return true;
      })
      .map((d) => {
        const alert = computeDocAlert(d.expiryDate, d.verificationStatus);
        return {
          ...d,
          daysUntilExpiry: alert.daysUntilExpiry,
          alertLevel: alert.alertLevel,
          effectiveValid: alert.effectiveValid,
        };
      });
  }
  try {
    const clauses: string[] = [];
    const params: number[] = [];
    if (effectiveProviderId) {
      clauses.push('d.provider_id = ?');
      params.push(effectiveProviderId);
    }
    if (actor.role === 'city_admin') {
      clauses.push('pp.city_id = ?');
      params.push(actor.cityAdminProfile?.cityId ?? -1);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT d.*, u.full_name AS provider_name,
              DATE_FORMAT(d.issue_date, '%Y-%m-%d') AS issue_date_s,
              DATE_FORMAT(d.expiry_date, '%Y-%m-%d') AS expiry_date_s
       FROM provider_documents d
       INNER JOIN users u ON u.id = d.provider_id
       LEFT JOIN partner_profiles pp ON pp.user_id = d.provider_id
       ${whereSql}
       ORDER BY d.expiry_date ASC, d.id DESC`,
      params
    );
    return rows.map((r) => {
      const status = String(r.verification_status) as ProviderDocVerificationStatus;
      const expiry = r.expiry_date_s ? String(r.expiry_date_s) : null;
      const alert = computeDocAlert(expiry, status);
      return {
        id: Number(r.id),
        providerId: Number(r.provider_id),
        providerName: r.provider_name ? String(r.provider_name) : undefined,
        docType: String(r.doc_type) as ProviderDocType,
        documentLabel: String(r.document_label),
        documentNumberLast4: r.document_number_last4 ? String(r.document_number_last4) : null,
        documentUrl: r.document_url ? String(r.document_url) : null,
        isMandatory: Boolean(r.is_mandatory),
        issueDate: r.issue_date_s ? String(r.issue_date_s) : null,
        expiryDate: expiry,
        verificationStatus: status,
        effectiveValid: alert.effectiveValid,
        daysUntilExpiry: alert.daysUntilExpiry,
        alertLevel: alert.alertLevel,
        remarks: r.remarks ? String(r.remarks) : null,
        verifiedBy: r.verified_by === null ? null : Number(r.verified_by),
        verifiedAt: r.verified_at ? new Date(r.verified_at as string).toISOString() : null,
        createdAt: new Date(r.created_at as string).toISOString(),
      };
    });
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function addProviderDocument(
  actor: SafeUser,
  input: {
    providerId?: number;
    docType: ProviderDocType;
    documentLabel: string;
    documentNumberLast4?: string | null;
    documentUrl?: string | null;
    isMandatory: boolean;
    issueDate?: string | null;
    expiryDate?: string | null;
  }
): Promise<ProviderDocumentRecord> {
  if (actor.role === 'customer') throw new AppError(403, 'Forbidden.');
  const targetProviderId = actor.role === 'partner' ? actor.id : (input.providerId || 0);
  if (!targetProviderId) throw new AppError(400, 'Provider ID required.');
  if (input.issueDate && !isValidIsoDate(input.issueDate)) throw new AppError(400, 'Invalid issue date.');
  if (input.expiryDate && !isValidIsoDate(input.expiryDate)) throw new AppError(400, 'Invalid expiry date.');

  const alert = computeDocAlert(input.expiryDate || null, 'pending');
  const initialStatus: ProviderDocVerificationStatus = alert.alertLevel === 'expired' ? 'expired' : 'pending';

  if (!mysqlStore) {
    const rec: ProviderDocumentRecord = {
      id: mem.nextId++,
      providerId: targetProviderId,
      providerName: demoStore.users.find((u) => u.id === targetProviderId)?.fullName,
      docType: input.docType,
      documentLabel: input.documentLabel.trim().slice(0, 120),
      documentNumberLast4: input.documentNumberLast4?.trim().slice(0, 16) || null,
      documentUrl: input.documentUrl || null,
      isMandatory: input.isMandatory,
      issueDate: input.issueDate || null,
      expiryDate: input.expiryDate || null,
      verificationStatus: initialStatus,
      effectiveValid: false,
      daysUntilExpiry: alert.daysUntilExpiry,
      alertLevel: alert.alertLevel,
      remarks: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: new Date().toISOString(),
    };
    mem.documents.unshift(rec);
    mem.docHistory.unshift({
      id: mem.nextId++,
      documentId: rec.id,
      providerId: targetProviderId,
      actorId: actor.id,
      fromStatus: null,
      toStatus: initialStatus,
      note: 'Document submitted.',
      createdAt: new Date().toISOString(),
    });
    return rec;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO provider_documents
      (provider_id, doc_type, document_label, document_number_last4, document_url, is_mandatory, issue_date, expiry_date, verification_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      targetProviderId,
      input.docType,
      input.documentLabel.trim().slice(0, 120),
      input.documentNumberLast4?.trim().slice(0, 16) || null,
      input.documentUrl || null,
      input.isMandatory ? 1 : 0,
      input.issueDate || null,
      input.expiryDate || null,
      initialStatus,
    ]
  );
  await mysqlStore.getPool().query(
    `INSERT INTO provider_document_history (document_id, provider_id, actor_id, from_status, to_status, note)
     VALUES (?, ?, ?, NULL, ?, 'Document submitted.')`,
    [res.insertId, targetProviderId, actor.id, initialStatus]
  );
  const docs = await listProviderDocuments(actor, targetProviderId);
  return docs.find((d) => d.id === Number(res.insertId))!;
}

export async function reviewProviderDocument(
  actor: SafeUser,
  docId: number,
  input: { status: ProviderDocVerificationStatus; remarks: string }
): Promise<ProviderDocumentRecord> {
  if (actor.role !== 'admin' && actor.role !== 'city_admin') {
    throw new AppError(403, 'Only authorized administrators can verify provider documents.');
  }
  if (!mysqlStore) {
    const doc = mem.documents.find((d) => d.id === docId);
    if (!doc) throw new AppError(404, 'Document not found.');
    const alert = computeDocAlert(doc.expiryDate, input.status);
    if (input.status === 'verified' && alert.alertLevel === 'expired') {
      throw new AppError(400, 'Cannot mark an expired document as valid. Upload a renewed document first.', 'DOCUMENT_EXPIRED');
    }
    const prev = doc.verificationStatus;
    doc.verificationStatus = input.status;
    doc.remarks = input.remarks.trim().slice(0, 340);
    doc.verifiedBy = actor.id;
    doc.verifiedAt = new Date().toISOString();
    doc.effectiveValid = alert.effectiveValid;
    doc.alertLevel = alert.alertLevel;
    doc.daysUntilExpiry = alert.daysUntilExpiry;
    mem.docHistory.unshift({
      id: mem.nextId++,
      documentId: doc.id,
      providerId: doc.providerId,
      actorId: actor.id,
      fromStatus: prev,
      toStatus: input.status,
      note: doc.remarks || `Status updated to ${input.status}.`,
      createdAt: new Date().toISOString(),
    });
    return doc;
  }
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
    `SELECT d.*, pp.city_id, DATE_FORMAT(d.expiry_date, '%Y-%m-%d') AS expiry_date_s
     FROM provider_documents d
     LEFT JOIN partner_profiles pp ON pp.user_id = d.provider_id
     WHERE d.id = ? LIMIT 1`,
    [docId]
  );
  if (!rows.length) throw new AppError(404, 'Document not found.');
  assertStaffCityScope(actor, rows[0].city_id === null ? null : Number(rows[0].city_id));
  const alert = computeDocAlert(rows[0].expiry_date_s ? String(rows[0].expiry_date_s) : null, input.status);
  if (input.status === 'verified' && alert.alertLevel === 'expired') {
    throw new AppError(400, 'Cannot mark an expired document as valid. Upload a renewed document first.', 'DOCUMENT_EXPIRED');
  }
  const prev = String(rows[0].verification_status);
  const remarks = input.remarks.trim().slice(0, 340);
  await mysqlStore.getPool().query(
    `UPDATE provider_documents SET verification_status = ?, remarks = ?, verified_by = ?, verified_at = NOW() WHERE id = ?`,
    [input.status, remarks, actor.id, docId]
  );
  await mysqlStore.getPool().query(
    `INSERT INTO provider_document_history (document_id, provider_id, actor_id, from_status, to_status, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [docId, rows[0].provider_id, actor.id, prev, input.status, remarks || `Status updated to ${input.status}.`]
  );
  const docs = await listProviderDocuments(actor, Number(rows[0].provider_id));
  return docs.find((d) => d.id === docId)!;
}

export async function getDocumentHistory(actor: SafeUser, docId: number): Promise<ProviderDocumentHistoryRecord[]> {
  if (actor.role === 'customer') throw new AppError(403, 'Forbidden.');
  if (!mysqlStore) {
    const doc = mem.documents.find((d) => d.id === docId);
    if (!doc) throw new AppError(404, 'Document not found.');
    if (actor.role === 'partner' && doc.providerId !== actor.id) throw new AppError(403, 'Forbidden.');
    return mem.docHistory.filter((h) => h.documentId === docId);
  }
  const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
    'SELECT * FROM provider_document_history WHERE document_id = ? ORDER BY created_at DESC',
    [docId]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    documentId: Number(r.document_id),
    providerId: Number(r.provider_id),
    actorId: Number(r.actor_id),
    fromStatus: r.from_status ? String(r.from_status) : null,
    toStatus: String(r.to_status),
    note: r.note ? String(r.note) : null,
    createdAt: new Date(r.created_at as string).toISOString(),
  }));
}

// ============================================================================
// B8. COUPONS & REFERRAL SYSTEM (Explicit funding rules — no silent deductions)
// ============================================================================
export async function listCoupons(actor: SafeUser): Promise<CouponRecord[]> {
  if (!mysqlStore) {
    return actor.role === 'admin' || actor.role === 'city_admin'
      ? [...mem.coupons]
      : mem.coupons.filter((c) => c.isActive);
  }
  try {
    const whereSql = actor.role === 'admin' || actor.role === 'city_admin' ? '' : 'WHERE is_active = 1 AND valid_until >= NOW()';
    const [rows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      `SELECT * FROM coupons ${whereSql} ORDER BY id DESC`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      code: String(r.code),
      title: String(r.title),
      description: String(r.description || ''),
      discountType: r.discount_type === 'flat' ? 'flat' : 'percent',
      discountValue: Number(r.discount_value),
      maxDiscountAmount: r.max_discount_amount === null ? null : Number(r.max_discount_amount),
      minOrderAmount: Number(r.min_order_amount || 0),
      discountFundedBy: String(r.discount_funded_by) as DiscountFundedBy,
      platformSharePercent: Number(r.platform_share_percent ?? 100),
      usageLimitTotal: r.usage_limit_total === null ? null : Number(r.usage_limit_total),
      usageLimitPerUser: Number(r.usage_limit_per_user ?? 1),
      usedCount: Number(r.used_count || 0),
      validFrom: new Date(r.valid_from as string).toISOString(),
      validUntil: new Date(r.valid_until as string).toISOString(),
      cityId: r.city_id === null ? null : Number(r.city_id),
      firstBookingOnly: Boolean(r.first_booking_only),
      isActive: Boolean(r.is_active),
      createdAt: new Date(r.created_at as string).toISOString(),
    }));
  } catch (err) {
    if (isTableMissing(err)) return [];
    throw err;
  }
}

export async function createCoupon(
  actor: SafeUser,
  input: {
    code: string;
    title: string;
    description?: string;
    discountType: 'percent' | 'flat';
    discountValue: number;
    maxDiscountAmount?: number | null;
    minOrderAmount?: number;
    discountFundedBy: DiscountFundedBy;
    platformSharePercent?: number;
    usageLimitTotal?: number | null;
    usageLimitPerUser?: number;
    validFrom: string;
    validUntil: string;
    cityId?: number | null;
    firstBookingOnly?: boolean;
  }
): Promise<CouponRecord> {
  if (actor.role !== 'admin') {
    throw new AppError(403, 'Only Super Admin can create coupons.');
  }
  const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (code.length < 3 || code.length > 40) throw new AppError(400, 'Coupon code must be 3–40 alphanumeric chars.');
  if (input.discountValue <= 0) throw new AppError(400, 'Discount value must be greater than 0.');
  if (input.discountType === 'percent' && input.discountValue > 90) {
    throw new AppError(400, 'Percent discount cannot exceed 90%.');
  }
  const platformShare =
    input.discountFundedBy === 'platform'
      ? 100
      : input.discountFundedBy === 'provider'
        ? 0
        : Math.max(0, Math.min(100, Number(input.platformSharePercent ?? 50)));

  if (!mysqlStore) {
    if (mem.coupons.some((c) => c.code === code)) {
      throw new AppError(409, 'Coupon code already exists.', 'DUPLICATE_COUPON');
    }
    const rec: CouponRecord = {
      id: mem.nextId++,
      code,
      title: input.title.trim().slice(0, 140),
      description: (input.description || '').trim().slice(0, 320),
      discountType: input.discountType,
      discountValue: round2(input.discountValue),
      maxDiscountAmount: input.maxDiscountAmount ? round2(input.maxDiscountAmount) : null,
      minOrderAmount: round2(input.minOrderAmount || 0),
      discountFundedBy: input.discountFundedBy,
      platformSharePercent: platformShare,
      usageLimitTotal: input.usageLimitTotal ?? null,
      usageLimitPerUser: Math.max(1, Math.round(input.usageLimitPerUser || 1)),
      usedCount: 0,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      cityId: input.cityId ?? null,
      firstBookingOnly: Boolean(input.firstBookingOnly),
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    mem.coupons.unshift(rec);
    return rec;
  }
  const [res] = await mysqlStore.getPool().query<ResultSetHeader>(
    `INSERT INTO coupons
      (code, title, description, discount_type, discount_value, max_discount_amount, min_order_amount,
       discount_funded_by, platform_share_percent, usage_limit_total, usage_limit_per_user,
       valid_from, valid_until, city_id, first_booking_only, is_active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      code,
      input.title.trim().slice(0, 140),
      (input.description || '').trim().slice(0, 320),
      input.discountType,
      round2(input.discountValue),
      input.maxDiscountAmount ? round2(input.maxDiscountAmount) : null,
      round2(input.minOrderAmount || 0),
      input.discountFundedBy,
      platformShare,
      input.usageLimitTotal ?? null,
      Math.max(1, Math.round(input.usageLimitPerUser || 1)),
      new Date(input.validFrom),
      new Date(input.validUntil),
      input.cityId ?? null,
      input.firstBookingOnly ? 1 : 0,
      actor.id,
    ]
  );
  const all = await listCoupons(actor);
  return all.find((c) => c.id === Number(res.insertId))!;
}

export async function toggleCouponActive(actor: SafeUser, couponId: number, isActive: boolean): Promise<void> {
  if (actor.role !== 'admin') throw new AppError(403, 'Only Super Admin can toggle coupons.');
  if (!mysqlStore) {
    const c = mem.coupons.find((x) => x.id === couponId);
    if (!c) throw new AppError(404, 'Coupon not found.');
    c.isActive = isActive;
    return;
  }
  await mysqlStore.getPool().query('UPDATE coupons SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, couponId]);
}

function computeCouponSplit(c: CouponRecord, orderAmount: number): {
  discountAmount: number;
  platformAbsorbed: number;
  providerAbsorbed: number;
  commissionImpactNote: string;
} {
  const raw =
    c.discountType === 'flat' ? c.discountValue : (orderAmount * c.discountValue) / 100;
  const capped = c.maxDiscountAmount ? Math.min(raw, c.maxDiscountAmount) : raw;
  const discountAmount = round2(Math.min(orderAmount, Math.max(0, capped)));
  const platformAbsorbed = round2((discountAmount * c.platformSharePercent) / 100);
  const providerAbsorbed = round2(discountAmount - platformAbsorbed);
  const commissionImpactNote =
    c.discountFundedBy === 'platform'
      ? 'Platform-funded: provider earnings are 100% protected; discount is absorbed by platform share.'
      : c.discountFundedBy === 'provider'
        ? 'Provider-funded (explicit rule): discount deducted from provider payout share.'
        : `Shared funding (${c.platformSharePercent}% platform / ${100 - c.platformSharePercent}% provider).`;
  return { discountAmount, platformAbsorbed, providerAbsorbed, commissionImpactNote };
}

export async function validateCouponForOrder(
  actor: SafeUser,
  code: string,
  orderAmount: number,
  cityId?: number | null
): Promise<CouponValidationResult> {
  const cleanCode = code.trim().toUpperCase();
  const amt = round2(Math.max(0, orderAmount));
  const coupons = await listCoupons({ ...actor, role: 'admin' });
  const c = coupons.find((x) => x.code === cleanCode);
  if (!c || !c.isActive) {
    throw new AppError(404, 'Coupon code is invalid or inactive.', 'COUPON_INVALID');
  }
  const now = Date.now();
  if (now < new Date(c.validFrom).getTime() || now > new Date(c.validUntil).getTime()) {
    throw new AppError(400, 'Coupon has expired or is not yet active.', 'COUPON_EXPIRED');
  }
  if (amt < c.minOrderAmount) {
    throw new AppError(400, `Minimum order amount of ₹${c.minOrderAmount} required.`, 'COUPON_MIN_ORDER');
  }
  if (c.cityId && cityId && c.cityId !== cityId) {
    throw new AppError(400, 'Coupon is not valid in this city.', 'COUPON_CITY_MISMATCH');
  }
  if (c.usageLimitTotal !== null && c.usedCount >= c.usageLimitTotal) {
    throw new AppError(409, 'Coupon usage limit reached.', 'COUPON_LIMIT_REACHED');
  }
  let userUses = 0;
  let totalUserBookings = 0;
  if (!mysqlStore) {
    userUses = mem.redemptions.filter((r) => r.couponId === c.id && r.userId === actor.id).length;
    totalUserBookings = demoStore.bookings.filter((b) => b.customerId === actor.id).length;
  } else {
    const [uRows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?',
      [c.id, actor.id]
    );
    userUses = Number(uRows[0]?.cnt || 0);
    const [bRows] = await mysqlStore.getPool().query<RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt FROM bookings WHERE customer_id = ?',
      [actor.id]
    );
    totalUserBookings = Number(bRows[0]?.cnt || 0);
  }
  if (userUses >= c.usageLimitPerUser) {
    throw new AppError(409, 'You have already reached the usage limit for this coupon.', 'COUPON_USER_LIMIT');
  }
  if (c.firstBookingOnly && totalUserBookings > 0) {
    throw new AppError(400, 'This coupon is valid only for first-time bookings.', 'COUPON_FIRST_BOOKING_ONLY');
  }
  const split = computeCouponSplit(c, amt);
  return {
    valid: true,
    code: c.code,
    orderAmount: amt,
    discountAmount: split.discountAmount,
    netCustomerAmount: round2(amt - split.discountAmount),
    fundedBy: c.discountFundedBy,
    platformAbsorbed: split.platformAbsorbed,
    providerAbsorbed: split.providerAbsorbed,
    commissionImpactNote: split.commissionImpactNote,
    message: `Saved ₹${split.discountAmount}!`,
  };
}

export async function redeemCouponOnBooking(
  actor: SafeUser,
  bookingId: number,
  code: string
): Promise<CouponValidationResult> {
  const bk = await getBookingContext(bookingId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  if (actor.role !== 'admin' && bk.customerId !== actor.id) {
    throw new AppError(403, 'Forbidden.');
  }
  const check = await validateCouponForOrder(actor, code, bk.quotedAmount, bk.cityId);
  const all = await listCoupons({ ...actor, role: 'admin' });
  const c = all.find((x) => x.code === check.code)!;

  if (!mysqlStore) {
    if (mem.redemptions.some((r) => r.bookingId === bookingId)) {
      throw new AppError(409, 'A coupon has already been applied to this booking.', 'DUPLICATE_COUPON_REDEMPTION');
    }
    mem.redemptions.push({
      id: mem.nextId++,
      couponId: c.id,
      userId: bk.customerId,
      bookingId,
      orderAmount: bk.quotedAmount,
      discountAmount: check.discountAmount,
      platformAbsorbed: check.platformAbsorbed,
      providerAbsorbed: check.providerAbsorbed,
      createdAt: new Date().toISOString(),
    });
    const memCoupon = mem.coupons.find((x) => x.id === c.id);
    if (memCoupon) memCoupon.usedCount += 1;
    mem.discountEntries.push({
      id: mem.nextId++,
      bookingId,
      sourceType: 'coupon',
      sourceCode: c.code,
      grossAmount: bk.quotedAmount,
      discountAmount: check.discountAmount,
      netCustomerAmount: check.netCustomerAmount,
      fundedBy: check.fundedBy,
      platformAbsorbed: check.platformAbsorbed,
      providerAbsorbed: check.providerAbsorbed,
      commissionImpactNote: check.commissionImpactNote,
      createdAt: new Date().toISOString(),
    });
    return check;
  }

  const conn = await mysqlStore.getPool().getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO coupon_redemptions
        (coupon_id, user_id, booking_id, order_amount, discount_amount, platform_absorbed, provider_absorbed)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [c.id, bk.customerId, bookingId, bk.quotedAmount, check.discountAmount, check.platformAbsorbed, check.providerAbsorbed]
    );
    await conn.query('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?', [c.id]);
    await conn.query(
      `INSERT INTO booking_discount_entries
        (booking_id, source_type, source_code, gross_amount, discount_amount, net_customer_amount,
         funded_by, platform_absorbed, provider_absorbed, commission_impact_note)
       VALUES (?, 'coupon', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        bookingId,
        c.code,
        bk.quotedAmount,
        check.discountAmount,
        check.netCustomerAmount,
        check.fundedBy,
        check.platformAbsorbed,
        check.providerAbsorbed,
        check.commissionImpactNote,
      ]
    );
    await conn.commit();
    return check;
  } catch (err) {
    await conn.rollback();
    const dup = (err as { code?: string })?.code === 'ER_DUP_ENTRY';
    if (dup) throw new AppError(409, 'A coupon has already been applied to this booking.', 'DUPLICATE_COUPON_REDEMPTION');
    throw err;
  } finally {
    conn.release();
  }
}

export async function getOrCreateReferralSummary(actor: SafeUser): Promise<ReferralSummary> {
  if (!mysqlStore) {
    let rc = mem.referralCodes.get(actor.id);
    if (!rc) {
      const code = `GB${actor.id}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      rc = { id: mem.nextId++, userId: actor.id, code, rewardAmount: 100, totalReferrals: 0, totalRewardEarned: 0, isActive: true };
      mem.referralCodes.set(actor.id, rc);
    }
    const attributions = mem.referralAttributions
      .filter((a) => a.referrerUserId === actor.id)
      .map((a) => ({
        id: a.id,
        referredUserId: a.referredUserId,
        rewardAmount: a.rewardAmount,
        status: a.status,
        reason: a.reason,
        createdAt: a.createdAt,
      }));
    return {
      code: rc.code,
      rewardAmount: rc.rewardAmount,
      totalReferrals: rc.totalReferrals,
      totalRewardEarned: rc.totalRewardEarned,
      isActive: rc.isActive,
      attributions,
    };
  }
  const pool = mysqlStore.getPool();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM referral_codes WHERE user_id = ? LIMIT 1', [actor.id]);
  let rc = rows[0];
  if (!rc) {
    const code = `GB${actor.id}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    await pool.query('INSERT IGNORE INTO referral_codes (user_id, code, reward_amount) VALUES (?, ?, 100.00)', [actor.id, code]);
    const [reRows] = await pool.query<RowDataPacket[]>('SELECT * FROM referral_codes WHERE user_id = ? LIMIT 1', [actor.id]);
    rc = reRows[0];
  }
  const [attrRows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM referral_attributions WHERE referrer_user_id = ? ORDER BY created_at DESC LIMIT 50',
    [actor.id]
  );
  return {
    code: String(rc.code),
    rewardAmount: Number(rc.reward_amount || 100),
    totalReferrals: Number(rc.total_referrals || 0),
    totalRewardEarned: Number(rc.total_reward_earned || 0),
    isActive: Boolean(rc.is_active),
    attributions: attrRows.map((r) => ({
      id: Number(r.id),
      referredUserId: Number(r.referred_user_id),
      rewardAmount: Number(r.reward_amount || 0),
      status: String(r.status) as 'attributed' | 'rewarded' | 'rejected_fraud',
      reason: r.reason ? String(r.reason) : null,
      createdAt: new Date(r.created_at as string).toISOString(),
    })),
  };
}

export async function applyReferralCode(
  actor: SafeUser,
  codeInput: string
): Promise<{ status: 'attributed'; referrerUserId: number; rewardAmount: number }> {
  const code = codeInput.trim().toUpperCase();
  if (!code) throw new AppError(400, 'Enter a referral code.');

  if (!mysqlStore) {
    let targetCode: typeof mem.referralCodes extends Map<number, infer V> ? V | null : never = null;
    for (const rc of mem.referralCodes.values()) {
      if (rc.code === code) {
        targetCode = rc;
        break;
      }
    }
    if (!targetCode || !targetCode.isActive) {
      throw new AppError(404, 'Referral code not found.', 'REFERRAL_INVALID');
    }
    if (targetCode.userId === actor.id) {
      throw new AppError(400, 'Self-referral is not allowed.', 'SELF_REFERRAL_BLOCKED');
    }
    if (mem.referralAttributions.some((a) => a.referredUserId === actor.id)) {
      throw new AppError(409, 'A referral code has already been applied to your account.', 'DUPLICATE_REFERRAL');
    }
    mem.referralAttributions.unshift({
      id: mem.nextId++,
      referralCodeId: targetCode.id,
      referrerUserId: targetCode.userId,
      referredUserId: actor.id,
      bookingId: null,
      rewardAmount: targetCode.rewardAmount,
      status: 'attributed',
      reason: null,
      createdAt: new Date().toISOString(),
    });
    targetCode.totalReferrals += 1;
    return { status: 'attributed', referrerUserId: targetCode.userId, rewardAmount: targetCode.rewardAmount };
  }

  const pool = mysqlStore.getPool();
  const [rcRows] = await pool.query<RowDataPacket[]>(
    'SELECT * FROM referral_codes WHERE code = ? AND is_active = 1 LIMIT 1',
    [code]
  );
  if (!rcRows.length) throw new AppError(404, 'Referral code not found.', 'REFERRAL_INVALID');
  const rc = rcRows[0];
  const referrerId = Number(rc.user_id);
  if (referrerId === actor.id) {
    throw new AppError(400, 'Self-referral is not allowed.', 'SELF_REFERRAL_BLOCKED');
  }
  try {
    await pool.query(
      `INSERT INTO referral_attributions (referral_code_id, referrer_user_id, referred_user_id, reward_amount, status)
       VALUES (?, ?, ?, ?, 'attributed')`,
      [rc.id, referrerId, actor.id, rc.reward_amount]
    );
    await pool.query('UPDATE referral_codes SET total_referrals = total_referrals + 1 WHERE id = ?', [rc.id]);
    return { status: 'attributed', referrerUserId: referrerId, rewardAmount: Number(rc.reward_amount) };
  } catch (err) {
    if ((err as { code?: string })?.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A referral code has already been applied to your account.', 'DUPLICATE_REFERRAL');
    }
    throw err;
  }
}
