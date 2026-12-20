import { Router, type Response } from 'express';
import { z } from 'zod';
import type { SafeUser } from '../../src/shared/types.ts';
import { demoStore, mysqlStore } from '../db/index.ts';
import { type AuthRequest, requireAuth, requireRole } from '../middleware/auth.ts';
import { canUserAccessUpload } from '../middleware/upload.ts';
import { listAccountDeletionRequests } from '../services/accountDeletionService.ts';
import {
  getProviderNotificationPrefs,
  listDocumentExpiryNotifications,
  runDocumentExpiryNotificationSweep,
  updateProviderNotificationPrefs,
} from '../services/docExpiryScheduler.ts';
import {
  addProviderBlockedDate,
  addProviderDocument,
  applyReferralCode,
  cancelBookingWithPolicy,
  createCoupon,
  createRefundDispute,
  decideRefundDispute,
  deleteProviderBlockedDate,
  getAggregateAvailableSlots,
  getAvailableSlotsForProviderDate,
  getCancellationQuote,
  getDocumentHistory,
  getOrCreateReferralSummary,
  getProviderAvailability,
  listBookingMessages,
  listBookingReschedules,
  listCancellationPolicyRules,
  listCoupons,
  listNoShowReports,
  listProviderDocuments,
  listRefundDisputes,
  listRefundLedgerEntries,
  redeemCouponOnBooking,
  reportNoShow,
  requestBookingReschedule,
  respondToRescheduleRequest,
  reviewNoShowReport,
  reviewProviderDocument,
  saveProviderAvailabilityRules,
  sendBookingMessage,
  toggleCouponActive,
  updateCancellationPolicyRule,
  validateCouponForOrder,
} from '../services/phase3Service.ts';
import { translateDatabaseError } from '../utils/errors.ts';

const router = Router();

async function authorizePhase3Upload(user: SafeUser, rawUrl: string | null | undefined): Promise<boolean> {
  return canUserAccessUpload(
    user,
    rawUrl,
    (actor, url) => (mysqlStore ? mysqlStore.checkUploadAccess(actor, url) : demoStore.checkUploadAccess(actor, url)),
    (url) => (mysqlStore ? mysqlStore.getUploadOwner(url) : demoStore.getUploadOwner(url))
  );
}

function asId(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function handleErr(res: Response, err: unknown) {
  const mapped = translateDatabaseError(err);
  return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
}

// ---------- B1. Booking Rescheduling ----------
router.get('/bookings/:id/reschedules', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const reschedules = await listBookingReschedules(req.user!, id);
    res.json({ reschedules });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bookings/:id/reschedules', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z
      .object({
        newDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        newSlot: z.string().trim().min(5).max(40),
        reason: z.string().trim().max(320).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid date and time slot.' });
    const reschedule = await requestBookingReschedule(req.user!, id, parsed.data);
    res.status(201).json({ reschedule });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/reschedules/:requestId/respond', requireAuth, async (req: AuthRequest, res) => {
  try {
    const requestId = asId(req.params.requestId);
    if (!requestId) return res.status(400).json({ error: 'Invalid reschedule request ID.' });
    const parsed = z
      .object({
        action: z.enum(['accept', 'reject', 'cancel']),
        responseNote: z.string().trim().max(320).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid action.' });
    const reschedule = await respondToRescheduleRequest(
      req.user!,
      requestId,
      parsed.data.action,
      parsed.data.responseNote
    );
    res.json({ reschedule });
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B2. Provider Availability Calendar ----------
router.get('/providers/:providerId/availability', requireAuth, async (req: AuthRequest, res) => {
  try {
    const providerId = asId(req.params.providerId);
    if (!providerId) return res.status(400).json({ error: 'Invalid provider ID.' });
    const data = await getProviderAvailability(providerId);
    res.json(data);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/providers/:providerId/available-slots', async (req, res) => {
  try {
    const providerId = asId(req.params.providerId);
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    const excludeBookingId = req.query.excludeBookingId ? asId(req.query.excludeBookingId) || undefined : undefined;
    if (!providerId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Provide providerId and date (YYYY-MM-DD).' });
    }
    const slots = await getAvailableSlotsForProviderDate(providerId, date, excludeBookingId);
    res.json({ slots });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/availability/slots', async (req, res) => {
  try {
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Provide date in YYYY-MM-DD format.' });
    }
    const cityId = req.query.cityId ? asId(req.query.cityId) : null;
    const serviceId = req.query.serviceId ? asId(req.query.serviceId) : null;
    const providerId = req.query.providerId ? asId(req.query.providerId) : null;
    const excludeBookingId = req.query.excludeBookingId ? asId(req.query.excludeBookingId) || undefined : undefined;
    const result = await getAggregateAvailableSlots({ date, cityId, serviceId, providerId, excludeBookingId });
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/partner/availability', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        providerId: z.coerce.number().int().positive().optional(),
        rules: z
          .array(
            z.object({
              dayOfWeek: z.coerce.number().int().min(0).max(6),
              isWorking: z.boolean(),
              startTime: z.string().regex(/^\d{2}:\d{2}$/),
              endTime: z.string().regex(/^\d{2}:\d{2}$/),
              slotBufferMinutes: z.coerce.number().int().min(0).max(180).default(30),
            })
          )
          .min(1)
          .max(7),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid availability schedule.' });
    const targetId = req.user!.role === 'partner' ? req.user!.id : parsed.data.providerId || 0;
    if (!targetId) return res.status(400).json({ error: 'Provider ID required.' });
    const rules = await saveProviderAvailabilityRules(req.user!, targetId, parsed.data.rules);
    res.json({ rules });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/partner/availability/blocked-dates', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        providerId: z.coerce.number().int().positive().optional(),
        blockedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
        endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
        reason: z.string().trim().max(180).default('Unavailable'),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid blocked date entry.' });
    const targetId = req.user!.role === 'partner' ? req.user!.id : parsed.data.providerId || 0;
    if (!targetId) return res.status(400).json({ error: 'Provider ID required.' });
    const blocked = await addProviderBlockedDate(req.user!, targetId, parsed.data);
    res.status(201).json({ blocked });
  } catch (err) {
    handleErr(res, err);
  }
});

router.delete('/partner/availability/blocked-dates/:id', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid blocked date ID.' });
    await deleteProviderBlockedDate(req.user!, id);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B3. Customer-Provider Booking Chat ----------
router.get('/bookings/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const messages = await listBookingMessages(req.user!, id);
    res.json({ messages });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bookings/:id/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z
      .object({
        body: z.string().trim().min(1).max(1200),
        attachmentUrl: z.string().trim().max(255).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Message cannot be empty (max 1200 chars).' });
    if (!(await authorizePhase3Upload(req.user!, parsed.data.attachmentUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this file.' });
    }
    const message = await sendBookingMessage(req.user!, id, parsed.data.body, parsed.data.attachmentUrl);
    res.status(201).json({ message });
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B4. No-Show Management ----------
router.get('/no-shows', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bookingId = req.query.bookingId ? asId(req.query.bookingId) || undefined : undefined;
    const reports = await listNoShowReports(req.user!, bookingId);
    res.json({ reports });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bookings/:id/no-show', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z
      .object({
        absentParty: z.enum(['customer', 'partner']),
        description: z.string().trim().min(5).max(780),
        evidenceUrl: z.string().trim().max(255).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Provide absent party and details.' });
    if (!(await authorizePhase3Upload(req.user!, parsed.data.evidenceUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this evidence file.' });
    }
    const report = await reportNoShow(req.user!, id, parsed.data);
    res.status(201).json({ report });
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/admin/no-shows/:id', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid report ID.' });
    const parsed = z
      .object({
        status: z.enum(['open', 'under_review', 'confirmed', 'dismissed', 'disputed']),
        consequenceType: z.enum(['none', 'warning', 'fee_charge', 'refund_customer', 'provider_suspension']),
        penaltyAmount: z.coerce.number().min(0).max(500000).default(0),
        adminNotes: z.string().trim().max(580).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid review payload.' });
    const report = await reviewNoShowReport(req.user!, id, parsed.data);
    res.json({ report });
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B5. Cancellation Policy Engine ----------
router.get('/cancellation-policies', async (_req, res) => {
  try {
    const rules = await listCancellationPolicyRules();
    res.json({ rules });
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/admin/cancellation-policies/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid policy rule ID.' });
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(120).optional(),
        minHoursBefore: z.coerce.number().int().min(0).max(720).optional(),
        feePercent: z.coerce.number().min(0).max(100).optional(),
        flatFee: z.coerce.number().min(0).max(50000).optional(),
        refundPercent: z.coerce.number().min(0).max(100).optional(),
        providerCompensationPercent: z.coerce.number().min(0).max(100).optional(),
        maxReschedulesPerBooking: z.coerce.number().int().min(0).max(10).optional(),
        rescheduleFreeHoursBefore: z.coerce.number().int().min(0).max(168).optional(),
        rescheduleFee: z.coerce.number().min(0).max(5000).optional(),
        description: z.string().trim().max(320).optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid policy configuration.' });
    const rule = await updateCancellationPolicyRule(req.user!, id, parsed.data);
    res.json({ rule });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/bookings/:id/cancellation-quote', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const quote = await getCancellationQuote(req.user!, id);
    res.json({ quote });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bookings/:id/cancel-with-policy', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z.object({ reason: z.string().trim().min(3).max(320) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please provide a cancellation reason.' });
    const result = await cancelBookingWithPolicy(req.user!, id, parsed.data.reason);
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B6. Refund & Dispute Ledger ----------
router.get('/disputes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bookingId = req.query.bookingId ? asId(req.query.bookingId) || undefined : undefined;
    const disputes = await listRefundDisputes(req.user!, bookingId);
    res.json({ disputes });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bookings/:id/disputes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z
      .object({
        disputeType: z.enum(['refund_request', 'service_quality', 'overcharge', 'no_show', 'cancellation_fee', 'other']),
        reason: z.string().trim().min(5).max(780),
        requestedAmount: z.coerce.number().min(0).max(500000),
        evidenceUrl: z.string().trim().max(255).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter dispute type, reason, and requested amount.' });
    if (!(await authorizePhase3Upload(req.user!, parsed.data.evidenceUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this evidence file.' });
    }
    const dispute = await createRefundDispute(req.user!, id, parsed.data);
    res.status(201).json({ dispute });
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/admin/disputes/:id/decide', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid dispute ID.' });
    const parsed = z
      .object({
        status: z.enum(['under_review', 'approved_partial', 'approved_full', 'rejected', 'closed']),
        approvedAmount: z.coerce.number().min(0).max(500000).default(0),
        commissionAdjustment: z.coerce.number().min(0).max(500000).default(0),
        providerWalletAdjustment: z.coerce.number().min(0).max(500000).default(0),
        resolutionNotes: z.string().trim().max(780).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid decision payload.' });
    const result = await decideRefundDispute(req.user!, id, parsed.data);
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/admin/refund-ledger', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const bookingId = req.query.bookingId ? asId(req.query.bookingId) || undefined : undefined;
    const entries = await listRefundLedgerEntries(req.user!, bookingId);
    res.json({ entries });
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B7. Provider Document Expiry Alerts ----------
router.get('/provider-documents', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const providerId = req.query.providerId ? asId(req.query.providerId) || undefined : undefined;
    const documents = await listProviderDocuments(req.user!, providerId);
    res.json({ documents });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/provider-documents', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        providerId: z.coerce.number().int().positive().optional(),
        docType: z.enum([
          'aadhaar_kyc',
          'pan_card',
          'trade_licence',
          'police_verification',
          'insurance',
          'skill_certificate',
          'other',
        ]),
        documentLabel: z.string().trim().min(2).max(120),
        documentNumberLast4: z.string().trim().max(16).nullable().optional(),
        documentUrl: z.string().trim().max(255).nullable().optional(),
        isMandatory: z.boolean().default(true),
        issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid document details.' });
    if (!(await authorizePhase3Upload(req.user!, parsed.data.documentUrl))) {
      return res.status(403).json({ error: 'You do not have permission to attach this document file.' });
    }
    const document = await addProviderDocument(req.user!, parsed.data);
    res.status(201).json({ document });
  } catch (err) {
    handleErr(res, err);
  }
});

// Notification preferences & automated document expiry reminders
router.get('/partner/notification-prefs', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const providerId = req.user!.role === 'partner' ? req.user!.id : (asId(req.query.providerId) || 0);
    if (!providerId) return res.status(400).json({ error: 'Provider ID required.' });
    const prefs = await getProviderNotificationPrefs(req.user!, providerId);
    res.json({ prefs });
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/partner/notification-prefs', requireRole('partner', 'admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        providerId: z.coerce.number().int().positive().optional(),
        inAppEnabled: z.boolean().optional(),
        emailEnabled: z.boolean().optional(),
        smsEnabled: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid notification preferences.' });
    const providerId = req.user!.role === 'partner' ? req.user!.id : (parsed.data.providerId || 0);
    if (!providerId) return res.status(400).json({ error: 'Provider ID required.' });
    const prefs = await updateProviderNotificationPrefs(req.user!, providerId, parsed.data);
    res.json({ prefs });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/admin/provider-documents/run-expiry-sweep', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const result = await runDocumentExpiryNotificationSweep(req.user!);
    res.json({ result });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/admin/provider-documents/notifications', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const notifications = await listDocumentExpiryNotifications(req.user!);
    res.json({ notifications });
  } catch (err) {
    handleErr(res, err);
  }
});

router.put('/admin/provider-documents/:id/review', requireRole('admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid document ID.' });
    const parsed = z
      .object({
        status: z.enum(['pending', 'verified', 'rejected', 'expired']),
        remarks: z.string().trim().max(340).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid verification decision.' });
    const document = await reviewProviderDocument(req.user!, id, parsed.data);
    res.json({ document });
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/provider-documents/:id/history', requireRole('partner', 'admin', 'city_admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid document ID.' });
    const history = await getDocumentHistory(req.user!, id);
    res.json({ history });
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- B8. Coupons & Referral System ----------
router.get('/coupons', requireAuth, async (req: AuthRequest, res) => {
  try {
    const coupons = await listCoupons(req.user!);
    res.json({ coupons });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/admin/coupons', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        code: z.string().trim().min(3).max(40),
        title: z.string().trim().min(2).max(140),
        description: z.string().trim().max(320).optional(),
        discountType: z.enum(['percent', 'flat']),
        discountValue: z.coerce.number().positive(),
        maxDiscountAmount: z.coerce.number().positive().nullable().optional(),
        minOrderAmount: z.coerce.number().min(0).default(0),
        discountFundedBy: z.enum(['platform', 'provider', 'shared']).default('platform'),
        platformSharePercent: z.coerce.number().min(0).max(100).default(100),
        usageLimitTotal: z.coerce.number().int().positive().nullable().optional(),
        usageLimitPerUser: z.coerce.number().int().min(1).max(20).default(1),
        validFrom: z.string().min(8),
        validUntil: z.string().min(8),
        cityId: z.coerce.number().int().positive().nullable().optional(),
        firstBookingOnly: z.boolean().default(false),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid coupon details.' });
    const coupon = await createCoupon(req.user!, parsed.data);
    res.status(201).json({ coupon });
  } catch (err) {
    handleErr(res, err);
  }
});

router.patch('/admin/coupons/:id', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid coupon ID.' });
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Provide isActive boolean.' });
    await toggleCouponActive(req.user!, id, parsed.data.isActive);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/coupons/validate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        code: z.string().trim().min(2).max(40),
        orderAmount: z.coerce.number().min(0),
        cityId: z.coerce.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a coupon code and order amount.' });
    const result = await validateCouponForOrder(req.user!, parsed.data.code, parsed.data.orderAmount, parsed.data.cityId);
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/bookings/:id/apply-coupon', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = asId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid booking ID.' });
    const parsed = z.object({ code: z.string().trim().min(2).max(40) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a coupon code.' });
    const result = await redeemCouponOnBooking(req.user!, id, parsed.data.code);
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

router.get('/referrals/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const referral = await getOrCreateReferralSummary(req.user!);
    res.json({ referral });
  } catch (err) {
    handleErr(res, err);
  }
});

router.post('/referrals/apply', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = z.object({ code: z.string().trim().min(3).max(32) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid referral code.' });
    const result = await applyReferralCode(req.user!, parsed.data.code);
    res.json(result);
  } catch (err) {
    handleErr(res, err);
  }
});

// ---------- A1. Super Admin Account Deletion Oversight ----------
router.get('/admin/account-deletions', requireRole('admin'), async (req: AuthRequest, res) => {
  try {
    const requests = await listAccountDeletionRequests(req.user!);
    res.json({ requests });
  } catch (err) {
    handleErr(res, err);
  }
});

export default router;
