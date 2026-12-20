import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import cookieParser from 'cookie-parser';
import express from 'express';
import { demoStore, initDatabase } from '../server/db/index.ts';
import { SESSION_COOKIE_NAME } from '../server/config.ts';
import { attachSession } from '../server/middleware/auth.ts';
import apiRoutes from '../server/routes/api.ts';
import authRoutes from '../server/routes/auth.ts';
import {
  listDocumentExpiryNotifications,
  resetDocExpirySchedulerForTests,
  runDocumentExpiryNotificationSweep,
  updateProviderNotificationPrefs,
} from '../server/services/docExpiryScheduler.ts';
import { __setFirebaseTokenVerifierForTests } from '../server/services/firebaseAdmin.ts';
import {
  addProviderBlockedDate,
  addProviderDocument,
  applyReferralCode,
  cancelBookingWithPolicy,
  createCoupon,
  createRefundDispute,
  decideRefundDispute,
  getOrCreateReferralSummary,
  listRefundLedgerEntries,
  redeemCouponOnBooking,
  resetPhase3DemoStateForTests,
  saveProviderAvailabilityRules,
} from '../server/services/phase3Service.ts';
import { calculateFlexibleCommission } from '../src/shared/pricing.ts';
import type { SafeUser } from '../src/shared/types.ts';

function futureIso(daysFromNow: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

function makeServer() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachSession);
  app.use('/api/auth', authRoutes);
  app.use('/api', apiRoutes);
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function reqJson(
  baseUrl: string,
  path: string,
  opts: { method?: string; sid?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'GharBondhu',
  };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.sid) headers.Cookie = `${SESSION_COOKIE_NAME}=${opts.sid}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function run() {
  await initDatabase();
  resetPhase3DemoStateForTests();
  resetDocExpirySchedulerForTests();

  const existingAdmin = demoStore.users.find((u) => u.role === 'admin');
  const superAdmin = existingAdmin
    ? existingAdmin
    : await demoStore.createAdmin(
        'QA Completion Super Admin',
        'qa-comp-admin@local.invalid',
        '+91 90000 10099',
        'QaAdmin@2026'
      );

  // Create isolated test city/area/service/users
  const existingCity = demoStore.cities[0];
  assert.ok(existingCity, 'Seeded city must exist');
  const existingArea = existingCity.areas[0];
  const existingService = demoStore.services.find((s) => s.isActive)!;
  const secondCity = demoStore.cities.find((c) => c.id !== existingCity.id) || existingCity;

  const custA = await demoStore.registerCustomer({
    fullName: 'QA Customer A',
    email: 'qa-comp-a@example.com',
    phone: '9864099001',
    password: 'Password@123',
    city: existingCity.name,
  });
  const custB = await demoStore.registerCustomer({
    fullName: 'QA Customer B',
    email: 'qa-comp-b@example.com',
    phone: '9864099002',
    password: 'Password@123',
    city: existingCity.name,
  });
  const partnerA = await demoStore.registerPartner({
    fullName: 'QA Provider A',
    email: 'qa-comp-p1@example.com',
    phone: '9864099003',
    password: 'Password@123',
    primarySkill: 'Plumbing',
    experienceYears: 5,
    serviceArea: existingArea?.name || existingCity.name,
    cityId: existingCity.id,
    serviceAreaIds: existingArea ? [existingArea.id] : [],
    serviceIds: [existingService.id],
    idProofType: 'Aadhaar',
    idProofLast4: '4321',
    bio: 'QA test plumber',
  });
  demoStore.updatePartnerApproval(
    superAdmin,
    partnerA.id,
    'approved',
    20,
    existingArea ? [existingArea.id] : [],
    existingCity.id,
    'Approved for QA'
  );

  // Refresh partner safe user after approval
  const partnerSafe = demoStore.users.find((u) => u.id === partnerA.id)!;
  const propA = demoStore.createProperty(custA, {
    label: 'QA Home A',
    propertyType: 'apartment',
    areaSqft: 1000,
    bedrooms: 2,
    occupancyStatus: 'occupied_self',
    addressLine: 'Station Road 12',
    locality: existingArea?.name || 'Central',
    city: existingCity.name,
    cityId: existingCity.id,
    serviceAreaId: existingArea?.id ?? null,
    pincode: '786001',
    notes: '',
    photoUrl: null,
  });
  const propB = demoStore.createProperty(custB, {
    label: 'QA Home B',
    propertyType: 'independent_house',
    areaSqft: 1400,
    bedrooms: 3,
    occupancyStatus: 'occupied_self',
    addressLine: 'Cole Road 44',
    locality: existingArea?.name || 'Central',
    city: existingCity.name,
    cityId: existingCity.id,
    serviceAreaId: existingArea?.id ?? null,
    pincode: '786001',
    notes: '',
    photoUrl: null,
  });

  // Ensure provider works all 7 days for deterministic test date
  await saveProviderAvailabilityRules(
    partnerSafe,
    partnerA.id,
    [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      dayOfWeek,
      isWorking: true,
      startTime: '08:00',
      endTime: '20:00',
      slotBufferMinutes: 30,
    }))
  );

  const ttlMs = 24 * 60 * 60 * 1000;
  const sidCustA = await demoStore.createSession(custA.id, ttlMs);
  const sidCustB = await demoStore.createSession(custB.id, ttlMs);
  const sidPartnerA = await demoStore.createSession(partnerA.id, ttlMs);
  const sidAdmin = await demoStore.createSession(superAdmin.id, ttlMs);

  const { server, baseUrl } = await makeServer();
  try {
    // 1. Real Slot Availability API + Blocked Date Reflection
    const testDate = futureIso(3);
    const blockedDate = futureIso(4);
    await addProviderBlockedDate(partnerSafe, partnerA.id, {
      blockedDate,
      reason: 'Festival leave',
    });

    const availOpen = await reqJson(
      baseUrl,
      `/api/availability/slots?date=${testDate}&providerId=${partnerA.id}`
    );
    assert.equal(availOpen.status, 200);
    const openSlots = availOpen.json.slots as Array<{ slot: string; available: boolean }>;
    assert.ok(openSlots.some((s) => s.slot === '10:00 AM – 12:00 PM' && s.available));

    const availBlocked = await reqJson(
      baseUrl,
      `/api/availability/slots?date=${blockedDate}&providerId=${partnerA.id}`
    );
    assert.equal(availBlocked.status, 200);
    const blkSlots = availBlocked.json.slots as Array<{ available: boolean; reason?: string }>;
    assert.ok(blkSlots.every((s) => !s.available), 'All slots on blocked date must be unavailable');

    // 2. Simultaneous booking race condition -> strictly 1 succeeds (201), 1 conflicts (409)
    const [race1, race2] = await Promise.all([
      reqJson(baseUrl, '/api/customer/bookings', {
        method: 'POST',
        sid: sidCustA,
        body: {
          propertyId: propA.id,
          serviceId: existingService.id,
          preferredDate: testDate,
          preferredSlot: '10:00 AM – 12:00 PM',
          preferredProviderId: partnerA.id,
          customerNotes: 'Race test A',
        },
      }),
      reqJson(baseUrl, '/api/customer/bookings', {
        method: 'POST',
        sid: sidCustB,
        body: {
          propertyId: propB.id,
          serviceId: existingService.id,
          preferredDate: testDate,
          preferredSlot: '10:00 AM – 12:00 PM',
          preferredProviderId: partnerA.id,
          customerNotes: 'Race test B',
        },
      }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [201, 409], `Expected [201, 409] for concurrent slot booking, got ${JSON.stringify(raceStatuses)}`);

    const winningResp = race1.status === 201 ? race1 : race2;
    const winningBooking = winningResp.json.booking as { id: number; customerId: number };
    const winnerSid = winningBooking.customerId === custA.id ? sidCustA : sidCustB;

    // Confirm slot now shows unavailable in GET /api/availability/slots
    const availAfter = await reqJson(
      baseUrl,
      `/api/availability/slots?date=${testDate}&providerId=${partnerA.id}`
    );
    const bookedEntry = (availAfter.json.slots as Array<{ slot: string; available: boolean; reason?: string }>).find(
      (s) => s.slot === '10:00 AM – 12:00 PM'
    );
    assert.equal(bookedEntry?.available, false);
    assert.equal(bookedEntry?.reason, 'Already booked');

    // 3. Attachment ownership security on Phase 3 routes (foreign upload MUST be rejected 403)
    const foreignUploadUrl = '/api/uploads/1700000000000-00000000-0000-4000-8000-000000000001.jpg';
    demoStore.registerUploadedFile(custB.id, foreignUploadUrl, 'image/jpeg');
    const foreignOwnerSid = custB.id === winningBooking.customerId ? sidCustA : winnerSid;
    const targetOwnerId = winningBooking.customerId;
    const foreignUrl2 = '/api/uploads/1700000000000-00000000-0000-4000-8000-000000000002.jpg';
    const otherUserId = targetOwnerId === custA.id ? custB.id : custA.id;
    demoStore.registerUploadedFile(otherUserId, foreignUrl2, 'image/jpeg');

    const badChat = await reqJson(baseUrl, `/api/bookings/${winningBooking.id}/messages`, {
      method: 'POST',
      sid: winnerSid,
      body: { body: 'Spoofed attachment', attachmentUrl: foreignUrl2 },
    });
    assert.equal(badChat.status, 403, 'Foreign chat attachment must be rejected 403');

    const badNoShow = await reqJson(baseUrl, `/api/bookings/${winningBooking.id}/no-show`, {
      method: 'POST',
      sid: winnerSid,
      body: { absentParty: 'partner', description: 'Spoofed no-show evidence', evidenceUrl: foreignUrl2 },
    });
    assert.equal(badNoShow.status, 403, 'Foreign no-show evidence must be rejected 403');

    const badDispute = await reqJson(baseUrl, `/api/bookings/${winningBooking.id}/disputes`, {
      method: 'POST',
      sid: winnerSid,
      body: {
        disputeType: 'refund_request',
        reason: 'Spoofed dispute evidence',
        requestedAmount: 100,
        evidenceUrl: foreignUrl2,
      },
    });
    assert.equal(badDispute.status, 403, 'Foreign dispute evidence must be rejected 403');

    const badDoc = await reqJson(baseUrl, '/api/provider-documents', {
      method: 'POST',
      sid: sidPartnerA,
      body: {
        docType: 'trade_licence',
        documentLabel: 'Spoofed Licence',
        documentUrl: foreignUrl2,
        isMandatory: true,
      },
    });
    assert.equal(badDoc.status, 403, 'Foreign provider document file must be rejected 403');
    void foreignOwnerSid;

    // 4. Document Expiry Notification Scheduler (30d, 7d, expired + idempotency + opt-out + honest channel status)
    await addProviderDocument(partnerSafe, {
      docType: 'trade_licence',
      documentLabel: 'Licence 30d',
      expiryDate: futureIso(20),
      isMandatory: true,
    });
    await addProviderDocument(partnerSafe, {
      docType: 'police_verification',
      documentLabel: 'Police 7d',
      expiryDate: futureIso(5),
      isMandatory: true,
    });
    await addProviderDocument(partnerSafe, {
      docType: 'insurance',
      documentLabel: 'Insurance Expired',
      expiryDate: futureIso(-2),
      isMandatory: true,
    });

    const sweep1 = await runDocumentExpiryNotificationSweep(superAdmin);
    assert.equal(sweep1.sent, 3, 'Expected 3 in-app expiry alerts sent on first sweep');
    assert.equal(sweep1.skippedUnconfigured, 3, 'Expected 3 email alerts honestly skipped_unconfigured');
    assert.equal(sweep1.skippedOptedOut, 3, 'Expected 3 sms alerts skipped_opted_out by default');

    // Simulated second server instance / repeat sweep => ZERO duplicates sent
    const sweep2 = await runDocumentExpiryNotificationSweep(superAdmin);
    assert.equal(sweep2.sent, 0, 'Repeat sweep must send 0 duplicates');
    assert.equal(sweep2.skippedDuplicate, 9, 'Repeat sweep must skip all 9 (doc x channel) dispatch keys');

    // Provider opt-out respected on new doc
    await updateProviderNotificationPrefs(partnerSafe, partnerA.id, { inAppEnabled: false });
    await addProviderDocument(partnerSafe, {
      docType: 'skill_certificate',
      documentLabel: 'Cert Opt-Out',
      expiryDate: futureIso(3),
      isMandatory: false,
    });
    const sweep3 = await runDocumentExpiryNotificationSweep(superAdmin);
    assert.equal(sweep3.sent, 0, 'Opted-out provider must not receive in-app alert');
    assert.equal(sweep3.skippedOptedOut, 2, 'Opted-out in_app + sms must be logged as skipped_opted_out');

    const notifLogs = await listDocumentExpiryNotifications(superAdmin);
    assert.ok(notifLogs.some((n) => n.milestone === '30d' && n.channel === 'in_app' && n.status === 'sent'));
    assert.ok(notifLogs.some((n) => n.milestone === '7d' && n.channel === 'email' && n.status === 'skipped_unconfigured'));
    assert.ok(notifLogs.some((n) => n.milestone === 'expired' && n.channel === 'in_app' && n.status === 'sent'));

    // 5. Customer Firebase Phone Linking Backend Security
    const unauthLink = await reqJson(baseUrl, '/api/auth/firebase/link-phone', {
      method: 'POST',
      body: { idToken: 'fake-token' },
    });
    assert.equal(unauthLink.status, 401, 'Unauthenticated phone link must return 401');

    __setFirebaseTokenVerifierForTests(async () => ({
      uid: 'fb_uid_dup_1',
      email: null,
      emailVerified: false,
      phoneNumber: `+91${custB.phone}`, // belongs to custB!
      name: custA.fullName,
      provider: 'firebase_phone',
      authTime: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }));
    const shortLink = await reqJson(baseUrl, '/api/auth/firebase/link-phone', {
      method: 'POST',
      sid: sidCustA,
      body: { idToken: 'short' },
    });
    assert.equal(shortLink.status, 400, 'Short/malformed token must return 400');

    const dupLink = await reqJson(baseUrl, '/api/auth/firebase/link-phone', {
      method: 'POST',
      sid: sidCustA,
      body: { idToken: 'valid-mock-dup-token-123456' },
    });
    assert.equal(dupLink.status, 409, 'Linking phone already owned by another account must return 409');

    __setFirebaseTokenVerifierForTests(async () => ({
      uid: 'fb_uid_cust_a_ok',
      email: null,
      emailVerified: false,
      phoneNumber: '+919864099888',
      name: custA.fullName,
      provider: 'firebase_phone',
      authTime: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }));
    const okLink = await reqJson(baseUrl, '/api/auth/firebase/link-phone', {
      method: 'POST',
      sid: sidCustA,
      body: { idToken: 'valid-mock-ok-token-1234567' },
    });
    assert.equal(okLink.status, 200, `Valid phone link failed: ${JSON.stringify(okLink.json)}`);
    assert.equal((okLink.json.user as SafeUser).phoneVerified, true);

    // Existing password login MUST continue working after Firebase phone linking
    const pwdLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: custA.email, password: 'Password@123' },
    });
    assert.equal(pwdLogin.status, 200, 'Password login must still work after Firebase phone link');

    // 6. Financial, Commission, Coupon, Referral, Cancellation & Dispute Idempotency Checks
    // Extra labour vs pass-through parts commission: parts MUST be 0% commission!
    const split = calculateFlexibleCommission({
      baseServiceAmount: 600,
      approvedEstimate: {
        status: 'approved',
        additionalLabourAmount: 400,
        additionalServiceAmount: 0,
        partsAmount: 1200,
        materialsAmount: 300,
      },
      platformPercent: 20,
    });
    assert.equal(split.platformCommission, 200, 'Commission must apply only to ₹1000 labour, NOT ₹1500 parts');
    assert.equal(split.providerTotalEarning, 2300, 'Provider keeps full ₹1500 pass-through parts + ₹800 net labour');

    // Coupon single-use & duplicate prevention
    await createCoupon(superAdmin, {
      code: 'QACOMP100',
      title: 'QA Single Use',
      discountType: 'flat',
      discountValue: 100,
      minOrderAmount: 100,
      discountFundedBy: 'platform',
      platformSharePercent: 100,
      usageLimitPerUser: 1,
      validFrom: futureIso(-1),
      validUntil: futureIso(10),
      firstBookingOnly: false,
    });
    const winnerUser = targetOwnerId === custA.id ? custA : custB;
    const firstRedeem = await redeemCouponOnBooking(winnerUser, winningBooking.id, 'QACOMP100');
    assert.equal(firstRedeem.platformAbsorbed, 100);
    assert.equal(firstRedeem.providerAbsorbed, 0);
    await assert.rejects(() => redeemCouponOnBooking(winnerUser, winningBooking.id, 'QACOMP100'));

    // Referral self-use & duplicate attribution blocked
    const refA = await getOrCreateReferralSummary(custA);
    await assert.rejects(() => applyReferralCode(custA, refA.code));
    await applyReferralCode(custB, refA.code);
    await assert.rejects(() => applyReferralCode(custB, refA.code));

    // Duplicate dispute decision idempotency (ledger must not double-credit!)
    const disp = await createRefundDispute(winnerUser, winningBooking.id, {
      disputeType: 'refund_request',
      reason: 'Quality issue QA',
      requestedAmount: 150,
    });
    await decideRefundDispute(superAdmin, disp.id, {
      status: 'approved_partial',
      approvedAmount: 100,
      commissionAdjustment: 20,
      providerWalletAdjustment: 0,
      resolutionNotes: 'Partial refund approved',
    });
    const ledgerBefore = await listRefundLedgerEntries(superAdmin, winningBooking.id);
    await assert.rejects(() =>
      decideRefundDispute(superAdmin, disp.id, {
        status: 'approved_partial',
        approvedAmount: 100,
        commissionAdjustment: 20,
        providerWalletAdjustment: 0,
        resolutionNotes: 'Duplicate attempt',
      })
    );
    const ledgerAfter = await listRefundLedgerEntries(superAdmin, winningBooking.id);
    assert.equal(ledgerAfter.length, ledgerBefore.length, 'Duplicate dispute decision must not add ledger rows');

    // Policy cancel & duplicate cancel blocked
    await cancelBookingWithPolicy(winnerUser, winningBooking.id, 'Plan changed');
    await assert.rejects(() => cancelBookingWithPolicy(winnerUser, winningBooking.id, 'Duplicate cancel'));

    // Cross-city RBAC: Area Manager from different city cannot access another city's booking/docs via HTTP
    const otherCityManager = demoStore.users.find(
      (u) => u.role === 'city_admin' && u.cityAdminProfile?.cityId !== existingCity.id
    );
    if (otherCityManager && secondCity.id !== existingCity.id) {
      const sidOtherMgr = await demoStore.createSession(otherCityManager.id, ttlMs);
      const crossChat = await reqJson(baseUrl, `/api/bookings/${winningBooking.id}/messages`, {
        sid: sidOtherMgr,
      });
      assert.equal(crossChat.status, 403, 'Cross-city Area Manager must be denied 403');
    }

    // Admin expiry notification endpoint works
    const adminNotifRes = await reqJson(baseUrl, '/api/admin/provider-documents/notifications', {
      sid: sidAdmin,
    });
    assert.equal(adminNotifRes.status, 200);
    assert.ok((adminNotifRes.json.notifications as unknown[]).length >= 9);

    // 7. Responsive / Integration Static QA Invariants
    const customerDash = fs.readFileSync('src/components/CustomerDashboard.tsx', 'utf8');
    assert.ok(customerDash.includes('/api/availability/slots'), 'Booking wizard must fetch real slots API');
    assert.ok(!customerDash.includes("'09:00 AM – 11:00 AM'"), 'Static hardcoded 09:00 AM slot list must be removed');
    assert.ok(customerDash.includes('CustomerPhoneLinkCard'), 'Customer Profile must mount Firebase phone link card');

    const drawer = fs.readFileSync('src/components/phase3/BookingActionsDrawer.tsx', 'utf8');
    assert.ok(drawer.includes('AttachmentUploadField'), 'BookingActionsDrawer must wire real file uploads');

    const provPanel = fs.readFileSync('src/components/phase3/ProviderOperationsPanel.tsx', 'utf8');
    assert.ok(provPanel.includes('AttachmentUploadField'), 'ProviderOperationsPanel must wire document uploads');
    assert.ok(provPanel.includes('/api/partner/notification-prefs'), 'ProviderOperationsPanel must wire notification prefs');

    const adminPanel = fs.readFileSync('src/components/phase3/AdminPhase3Panel.tsx', 'utf8');
    assert.ok(adminPanel.includes('/api/admin/provider-documents/run-expiry-sweep'), 'AdminPhase3Panel must expose expiry sweep trigger');
    assert.ok(adminPanel.includes('/api/admin/provider-documents/notifications'), 'AdminPhase3Panel must expose notification dispatch log');

    console.log('✓ v3-phase3-completion-qa.test.ts passed ALL assertions!');
  } finally {
    __setFirebaseTokenVerifierForTests(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

run().catch((err) => {
  console.error('✗ v3-phase3-completion-qa.test.ts failed:', err);
  process.exit(1);
});
