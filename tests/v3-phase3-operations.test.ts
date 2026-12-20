import assert from 'node:assert/strict';
import fs from 'node:fs';
import { demoStore } from '../server/db/index.ts';
import {
  deleteUserAccountSafely,
  getAccountDeletionEligibility,
  listAccountDeletionRequests,
  resetDemoAccountDeletionRequestsForTests,
} from '../server/services/accountDeletionService.ts';
import {
  addProviderBlockedDate,
  addProviderDocument,
  applyReferralCode,
  cancelBookingWithPolicy,
  createCoupon,
  createRefundDispute,
  decideRefundDispute,
  getAvailableSlotsForProviderDate,
  getCancellationQuote,
  getDocumentHistory,
  getOrCreateReferralSummary,
  listBookingMessages,
  listRefundLedgerEntries,
  redeemCouponOnBooking,
  reportNoShow,
  requestBookingReschedule,
  resetPhase3DemoStateForTests,
  respondToRescheduleRequest,
  reviewNoShowReport,
  reviewProviderDocument,
  saveProviderAvailabilityRules,
  sendBookingMessage,
  updateCancellationPolicyRule,
  validateCouponForOrder,
} from '../server/services/phase3Service.ts';
import {
  consumeBackendPhoneVerificationToken,
  resetDemoSmsStateForTests,
  sendBackendSmsOtp,
  updateAdminOtpSmsSettings,
} from '../server/services/smsOtpService.ts';
import { AppError } from '../server/utils/errors.ts';
import type { SafeUser } from '../src/shared/types.ts';

const superAdmin: SafeUser = {
  id: 1,
  fullName: 'Super Admin',
  email: 'admin@gharbondhu.in',
  phone: '+919999999999',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
};

async function testPartA() {
  resetDemoSmsStateForTests();
  resetDemoAccountDeletionRequestsForTests();
  resetPhase3DemoStateForTests();

  // --- A2: Consistent pre/post Firebase fallback readiness + idempotency ---
  await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: true,
    primaryProvider: 'fast2sms',
    fallbackProvider: 'firebase',
    fast2smsApiKey: 'key_part_a_1234',
    fast2smsSenderId: 'GHRBND',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
  });

  const failFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ return: false, message: 'Provider down' }), { status: 502 });

  // Unconfigured Firebase MUST fail closed post-send (no inconsistent fallback!)
  await assert.rejects(
    () =>
      sendBackendSmsOtp(
        { phone: '9864111111', purpose: 'customer_login' },
        { fetchImpl: failFetch, firebaseFallbackReadyOverrideForTest: false }
      ),
    (e: unknown) => e instanceof AppError && e.code === 'SMS_SEND_FAILED'
  );

  // Incompatible flow (admin_test) must NEVER fall back to Firebase
  await assert.rejects(
    () =>
      sendBackendSmsOtp(
        { phone: '9864111112', purpose: 'admin_test' },
        { fetchImpl: failFetch, firebaseFallbackReadyOverrideForTest: true }
      ),
    (e: unknown) => e instanceof AppError && e.code === 'SMS_SEND_FAILED'
  );

  // Configured + compatible flow DOES fall back cleanly
  const fb = await sendBackendSmsOtp(
    { phone: '9864111113', purpose: 'customer_login' },
    { fetchImpl: failFetch, firebaseFallbackReadyOverrideForTest: true }
  );
  assert.equal(fb.mode, 'fallback_firebase');

  // Idempotency prevents duplicate OTP delivery on client retries
  let fetchCalls = 0;
  const countingOkFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ return: true, request_id: 'req-idem' }), { status: 200 });
  };
  const first = await sendBackendSmsOtp(
    { phone: '9864111114', purpose: 'customer_login', idempotencyKey: 'retry-abc' },
    { fetchImpl: countingOkFetch }
  );
  const second = await sendBackendSmsOtp(
    { phone: '9864111114', purpose: 'customer_login', idempotencyKey: 'retry-abc' },
    { fetchImpl: countingOkFetch }
  );
  assert.equal(fetchCalls, 1, 'Duplicate idempotency key must not send second SMS');
  assert.equal(first.challengeId, second.challengeId);

  // --- A3: Production replay protection fails closed ---
  await assert.rejects(
    () =>
      consumeBackendPhoneVerificationToken('challenge-prod-check', {
        forceProductionModeForTest: true,
      }),
    (e: unknown) => e instanceof AppError && e.status === 503 && e.code === 'OTP_REPLAY_STORE_UNAVAILABLE'
  );
  await assert.rejects(
    () =>
      consumeBackendPhoneVerificationToken('challenge-schema-missing', {
        forceProductionModeForTest: true,
        simulateSchemaMissingForTest: true,
      }),
    (e: unknown) => e instanceof AppError && e.status === 503 && e.code === 'MIGRATION_015_REQUIRED'
  );

  // --- A1: Distinct partner account deletion workflow ---
  const stamp = String(Date.now()).slice(-5);
  const partnerUser = await demoStore.registerPartner({
    fullName: 'Audit Partner',
    email: `audit.partner.${stamp}@example.in`,
    phone: `98642${stamp}`,
    password: 'PartnerPass123!',
    primarySkill: 'Electrician',
    experienceYears: 5,
    serviceArea: 'Dibrugarh Town',
    idProofType: 'Aadhaar',
    idProofLast4: '4321',
    bio: 'Senior electrician bio',
    bankAccountName: 'Audit Partner Bank',
    bankAccountLast4: '8765',
    ifscCode: 'SBIN0000123',
    upiId: 'auditpartner@upi',
  });
  const internalPartner = demoStore.users.find((u) => u.id === partnerUser.id)!;
  const partnerSid = await demoStore.createSession(partnerUser.id, 3600000);

  // Add unsettled earning blocker
  demoStore.providerEarnings.push({
    id: 999001,
    bookingId: 999001,
    providerId: partnerUser.id,
    cityId: 1,
    grossAmount: 500,
    platformPercent: 20,
    platformCommission: 100,
    providerEarning: 400,
    commissionRuleDesc: 'Audit test rule',
    paymentStatus: 'Pending',
    commissionStatus: 'Accrued',
    payoutId: null,
    settledAmount: 0,
    createdAt: new Date().toISOString(),
  } as never);

  const blockedElig = await getAccountDeletionEligibility(partnerUser);
  assert.equal(blockedElig.eligible, false);
  assert.equal(blockedElig.unsettledEarningsCount, 1);

  await assert.rejects(
    () =>
      deleteUserAccountSafely(partnerUser, {
        password: 'PartnerPass123!',
        confirmationText: 'DELETE',
      }),
    (e: unknown) => e instanceof AppError && e.code === 'PENDING_FINANCIAL_OBLIGATIONS'
  );

  // Settle obligation -> deletion succeeds & scrubs KYC/bank/UPI/bio/photo while retaining ledger row
  const earningRef = demoStore.providerEarnings.find((e) => e.id === 999001)!;
  earningRef.paymentStatus = 'Paid';
  earningRef.commissionStatus = 'Settled';

  const delPartner = await deleteUserAccountSafely(partnerUser, {
    password: 'PartnerPass123!',
    confirmationText: 'DELETE',
    reason: 'Retiring from platform',
  });
  assert.equal(delPartner.deleted, true);
  assert.equal(delPartner.role, 'partner');
  assert.equal(internalPartner.fullName, 'Deleted Provider');
  assert.equal(internalPartner.isActive, false);
  assert.equal(internalPartner.partnerProfile?.idProofLast4, '');
  assert.equal(internalPartner.partnerProfile?.bankAccountName, '');
  assert.equal(internalPartner.partnerProfile?.bankAccountLast4, '');
  assert.equal(internalPartner.partnerProfile?.ifscCode, '');
  assert.equal(internalPartner.partnerProfile?.upiId, '');
  assert.equal(internalPartner.partnerProfile?.bio, '');
  assert.equal(internalPartner.partnerProfile?.availabilityStatus, 'offline');
  assert.equal(internalPartner.partnerProfile?.approvalStatus, 'suspended');
  assert.equal(demoStore.sessions.has(partnerSid), false, 'All partner sessions revoked');
  assert.ok(demoStore.providerEarnings.find((e) => e.id === 999001), 'Financial ledger preserved');

  // Super Admin oversight records deletion
  const auditList = await listAccountDeletionRequests(superAdmin);
  assert.ok(auditList.some((r) => r.userId === partnerUser.id && r.role === 'partner'));
  await assert.rejects(() => listAccountDeletionRequests(partnerUser));
}

async function testPartB() {
  resetPhase3DemoStateForTests();
  const stamp = String(Date.now()).slice(-5);

  const cust = await demoStore.registerCustomer({
    fullName: 'Phase 3 Customer',
    email: `p3cust.${stamp}@example.in`,
    phone: `98643${stamp}`,
    password: 'CustPass123!',
    city: 'Dibrugarh',
  });
  const otherCust = await demoStore.registerCustomer({
    fullName: 'Outsider Customer',
    email: `p3out.${stamp}@example.in`,
    phone: `98644${stamp}`,
    password: 'CustPass123!',
    city: 'Dibrugarh',
  });
  const prov = await demoStore.registerPartner({
    fullName: 'Phase 3 Provider',
    email: `p3prov.${stamp}@example.in`,
    phone: `98645${stamp}`,
    password: 'ProvPass123!',
    primarySkill: 'Plumber',
    experienceYears: 4,
    serviceArea: 'Dibrugarh Town',
    idProofType: 'PAN',
    idProofLast4: '9988',
    bio: '',
  });

  const prop = demoStore.createProperty(cust, {
    label: 'P3 Home',
    propertyType: 'independent_house',
    areaSqft: 1200,
    bedrooms: 2,
    occupancyStatus: 'occupied_self',
    addressLine: 'Station Road',
    locality: 'Graham Bazar',
    city: 'Dibrugarh',
    cityId: demoStore.cities[0]?.id ?? null,
    serviceAreaId: demoStore.cities[0]?.areas[0]?.id ?? null,
    pincode: '786001',
    notes: '',
    photoUrl: null,
  });

  const booking = demoStore.createBooking(cust, {
    propertyId: prop.id,
    serviceId: demoStore.services[0].id,
    preferredDate: '2026-12-28',
    preferredSlot: '10:00 AM – 12:00 PM',
    customerNotes: 'Initial booking',
  });
  const bkRef = demoStore.bookings.find((b) => b.id === booking.id)!;
  bkRef.assignedPartnerId = prov.id;
  bkRef.status = 'Accepted';
  bkRef.quotedAmount = 1000;

  // --- B2: Provider availability calendar ---
  await saveProviderAvailabilityRules(prov, prov.id, [
    { dayOfWeek: 0, isWorking: false, startTime: '08:00', endTime: '18:00', slotBufferMinutes: 30 },
    { dayOfWeek: 1, isWorking: true, startTime: '08:00', endTime: '18:00', slotBufferMinutes: 30 },
  ]);
  await assert.rejects(() =>
    saveProviderAvailabilityRules(otherCust, prov.id, [
      { dayOfWeek: 1, isWorking: false, startTime: '08:00', endTime: '18:00', slotBufferMinutes: 30 },
    ])
  );
  await addProviderBlockedDate(prov, prov.id, { blockedDate: '2026-12-29', reason: 'Personal leave' });
  const blockedSlots = await getAvailableSlotsForProviderDate(prov.id, '2026-12-29');
  assert.equal(blockedSlots.every((s) => !s.available), true);

  // --- B1: Booking rescheduling ---
  const resReq = await requestBookingReschedule(cust, booking.id, {
    newDate: '2026-12-30',
    newSlot: '02:00 PM – 04:00 PM',
    reason: 'Need afternoon slot',
  });
  // Duplicate pending blocked
  await assert.rejects(
    () =>
      requestBookingReschedule(cust, booking.id, {
        newDate: '2026-12-31',
        newSlot: '02:00 PM – 04:00 PM',
        reason: 'Dup',
      }),
    (e: unknown) => e instanceof AppError && e.code === 'DUPLICATE_RESCHEDULE'
  );
  // Self-approval blocked
  await assert.rejects(() => respondToRescheduleRequest(cust, resReq.id, 'accept'));
  // Provider accepts
  const accepted = await respondToRescheduleRequest(prov, resReq.id, 'accept', 'Confirmed');
  assert.equal(accepted.status, 'accepted');
  assert.equal(bkRef.preferredDate, '2026-12-30');

  // --- B3: Booking-linked chat ---
  await sendBookingMessage(cust, booking.id, 'Please bring a ladder.');
  await sendBookingMessage(prov, booking.id, 'Sure, arriving at 2 PM.');
  await assert.rejects(() => listBookingMessages(otherCust, booking.id), (e: unknown) => e instanceof AppError && e.status === 403);
  const msgs = await listBookingMessages(superAdmin, booking.id);
  assert.ok(msgs.length >= 2);

  // --- B4: No-show management ---
  await assert.rejects(() => reportNoShow(cust, booking.id, { absentParty: 'customer', description: 'Invalid self' }));
  const ns = await reportNoShow(cust, booking.id, { absentParty: 'partner', description: 'Provider did not arrive after 30 mins' });
  const reviewedNs = await reviewNoShowReport(superAdmin, ns.id, {
    status: 'confirmed',
    consequenceType: 'refund_customer',
    penaltyAmount: 200,
    adminNotes: 'Verified via call log',
  });
  assert.equal(reviewedNs.status, 'confirmed');

  // --- B6: Refund & Dispute Ledger ---
  const dispute = await createRefundDispute(cust, booking.id, {
    disputeType: 'service_quality',
    reason: 'Incomplete repair work',
    requestedAmount: 400,
  });
  // While dispute is open, customer account deletion MUST be blocked
  const custElig = await getAccountDeletionEligibility(cust);
  assert.equal(custElig.eligible, false);
  assert.ok(custElig.openDisputes >= 1);

  await assert.rejects(() => listRefundLedgerEntries(cust));
  const decided = await decideRefundDispute(superAdmin, dispute.id, {
    status: 'approved_partial',
    approvedAmount: 250,
    commissionAdjustment: 50,
    providerWalletAdjustment: 200,
    resolutionNotes: 'Fair partial refund agreed',
  });
  assert.equal(decided.ledgerEntries.length, 3);
  // Duplicate decision blocked
  await assert.rejects(
    () =>
      decideRefundDispute(superAdmin, dispute.id, {
        status: 'approved_full',
        approvedAmount: 400,
        commissionAdjustment: 0,
        providerWalletAdjustment: 0,
        resolutionNotes: 'Retry',
      }),
    (e: unknown) => e instanceof AppError && e.code === 'DUPLICATE_REFUND_DECISION'
  );

  // --- B5: Cancellation policy engine ---
  await assert.rejects(() => updateCancellationPolicyRule(cust, 1, { feePercent: 50 }));
  const quote = await getCancellationQuote(cust, booking.id);
  assert.equal(quote.cancellationFee, 200); // 20% of 1000 for Accepted
  const cancelled = await cancelBookingWithPolicy(cust, booking.id, 'Plans changed');
  assert.equal(cancelled.bookingStatus, 'Cancelled');
  // Duplicate cancel blocked
  await assert.rejects(
    () => cancelBookingWithPolicy(cust, booking.id, 'Cancel again'),
    (e: unknown) => e instanceof AppError && e.code === 'DUPLICATE_CANCELLATION'
  );

  // --- B7: Provider document expiry alerts ---
  const expiredDoc = await addProviderDocument(prov, {
    docType: 'trade_licence',
    documentLabel: 'Old Trade Licence',
    isMandatory: true,
    expiryDate: '2020-01-01',
  });
  assert.equal(expiredDoc.alertLevel, 'expired');
  assert.equal(expiredDoc.effectiveValid, false);
  await assert.rejects(
    () => reviewProviderDocument(superAdmin, expiredDoc.id, { status: 'verified', remarks: 'Invalid override' }),
    (e: unknown) => e instanceof AppError && e.code === 'DOCUMENT_EXPIRED'
  );
  const validDoc = await addProviderDocument(prov, {
    docType: 'police_verification',
    documentLabel: 'Police Clearance',
    isMandatory: true,
    expiryDate: '2028-12-31',
  });
  const verifiedDoc = await reviewProviderDocument(superAdmin, validDoc.id, { status: 'verified', remarks: 'Verified OK' });
  assert.equal(verifiedDoc.effectiveValid, true);
  assert.ok((await getDocumentHistory(superAdmin, validDoc.id)).length >= 2);

  // --- B8: Coupons & referral system ---
  const now = new Date();
  const future = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  await assert.rejects(() =>
    createCoupon(cust, {
      code: 'HACK',
      title: 'Hack',
      discountType: 'flat',
      discountValue: 500,
      discountFundedBy: 'platform',
      validFrom: now.toISOString(),
      validUntil: future.toISOString(),
    })
  );
  await createCoupon(superAdmin, {
    code: 'GBPLATFORM',
    title: 'Platform Promo',
    discountType: 'flat',
    discountValue: 150,
    minOrderAmount: 500,
    discountFundedBy: 'platform',
    validFrom: now.toISOString(),
    validUntil: future.toISOString(),
    usageLimitPerUser: 1,
  });
  const val = await validateCouponForOrder(cust, 'GBPLATFORM', 1000);
  assert.equal(val.discountAmount, 150);
  assert.equal(val.platformAbsorbed, 150);
  assert.equal(val.providerAbsorbed, 0, 'Platform-funded coupon must protect provider earnings');

  const booking2 = demoStore.createBooking(cust, {
    propertyId: prop.id,
    serviceId: demoStore.services[0].id,
    preferredDate: '2027-01-05',
    preferredSlot: '10:00 AM – 12:00 PM',
    customerNotes: 'Coupon booking',
  });
  await redeemCouponOnBooking(cust, booking2.id, 'GBPLATFORM');
  await assert.rejects(() => redeemCouponOnBooking(cust, booking2.id, 'GBPLATFORM'));

  // Referral code & fraud/self-referral protection
  const refA = await getOrCreateReferralSummary(cust);
  await assert.rejects(
    () => applyReferralCode(cust, refA.code),
    (e: unknown) => e instanceof AppError && e.code === 'SELF_REFERRAL_BLOCKED'
  );
  const applied = await applyReferralCode(otherCust, refA.code);
  assert.equal(applied.status, 'attributed');
  await assert.rejects(
    () => applyReferralCode(otherCust, refA.code),
    (e: unknown) => e instanceof AppError && e.code === 'DUPLICATE_REFERRAL'
  );

  // Migration 016 additive safety check
  const mig016 = fs.readFileSync('database/migrations/016_phase3_marketplace_operations.sql', 'utf8');
  const nonComment = mig016
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  assert.equal(/DROP\s+TABLE/i.test(nonComment), false, 'Migration 016 must never DROP TABLE');
  assert.ok(mig016.includes('booking_reschedule_requests'));
  assert.ok(mig016.includes('provider_availability_rules'));
  assert.ok(mig016.includes('booking_messages'));
  assert.ok(mig016.includes('no_show_reports'));
  assert.ok(mig016.includes('cancellation_policy_rules'));
  assert.ok(mig016.includes('refund_ledger_entries'));
  assert.ok(mig016.includes('provider_documents'));
  assert.ok(mig016.includes('booking_discount_entries'));
}

async function main() {
  await testPartA();
  await testPartB();
  console.log('All V3 Phase 3 Part A & Part B tests passed!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
