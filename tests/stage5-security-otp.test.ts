import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import express from 'express';
import http from 'node:http';
import { DemoDataStore } from '../server/db/demoStore.ts';
import { demoStore } from '../server/db/index.ts';
import { attachSession } from '../server/middleware/auth.ts';
import apiRouter from '../server/routes/api.ts';
import authRouter from '../server/routes/auth.ts';
import {
  hashCompletionOtp,
  verifyCompletionOtpHash,
} from '../server/services/completionOtp.ts';
import { __setFirebaseTokenVerifierForTests } from '../server/services/firebaseAdmin.ts';
import { authenticateCustomerWithFirebase } from '../server/services/firebaseCustomerAuth.ts';
import { SESSION_COOKIE_NAME, SESSION_TTL_MS } from '../server/config.ts';

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachSession);
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  try {
    const ensureTestAdmin = (targetStore: DemoDataStore) => {
      let admin = targetStore.users.find((u) => u.role === 'admin');
      if (!admin) {
        admin = {
          id: 1,
          fullName: 'Test Super Admin',
          email: 'test-admin@local.invalid',
          phone: '+91 90000 00001',
          role: 'admin',
          isActive: true,
          createdAt: new Date().toISOString(),
          passwordHash: '',
        };
        targetStore.users.unshift(admin);
      }
      return admin;
    };

    const store = new DemoDataStore();
    const superAdmin = ensureTestAdmin(store);
    const approvedPartner = store.users.find(
      (u) => u.role === 'partner' && u.partnerProfile?.approvalStatus === 'approved'
    )!;
    const customer = store.users.find((u) => u.role === 'customer')!;
    const otherCustomer = await store.registerCustomer({
      fullName: 'Other Customer Stage5',
      phone: '+91 98640 77001',
      password: 'Password123',
      city: 'Dibrugarh',
    });
    const property = store.properties.find((p) => p.customerId === customer.id)!;
    const service = store.services[0]!;

    // Test 1: Firebase Phone OTP creates new verified customer without duplicates
    await test('1. Firebase Phone OTP creates verified customer & prevents duplicate accounts on repeat sign-in', async () => {
      __setFirebaseTokenVerifierForTests(async (token) => {
        if (token === 'token-phone-new-customer-123456') {
          return {
            uid: 'fb-uid-cust-new-1',
            email: null,
            emailVerified: false,
            phoneNumber: '+919864055111',
            name: 'Ritu Moni Kalita',
            provider: 'firebase_phone',
            authTime: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 3600,
          };
        }
        throw new Error('Unexpected token');
      });

      const first = await authenticateCustomerWithFirebase(store, {
        idToken: 'token-phone-new-customer-123456',
        city: 'Jorhat',
      });
      assert.equal(first.created, true);
      assert.equal(first.user.role, 'customer');
      assert.equal(first.user.phoneVerified, true);
      assert.equal(first.user.firebaseUid, 'fb-uid-cust-new-1');

      const second = await authenticateCustomerWithFirebase(store, {
        idToken: 'token-phone-new-customer-123456',
      });
      assert.equal(second.created, false);
      assert.equal(second.user.id, first.user.id);
    });

    // Test 2: Firebase Phone safely links existing password customer by normalized phone
    await test('2. Firebase Phone OTP safely links existing customer account with matching mobile number', async () => {
      __setFirebaseTokenVerifierForTests(async () => ({
        uid: 'fb-uid-link-other-cust',
        email: null,
        emailVerified: false,
        phoneNumber: '+919864077001',
        name: null,
        provider: 'firebase_phone',
        authTime: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      }));

      const linked = await authenticateCustomerWithFirebase(store, {
        idToken: 'token-phone-link-existing-12345',
      });
      assert.equal(linked.created, false);
      assert.equal(linked.linked, true);
      assert.equal(linked.user.id, otherCustomer.id);
      assert.equal(linked.user.phoneVerified, true);
      assert.equal(linked.user.firebaseUid, 'fb-uid-link-other-cust');
    });

    // Test 3: Google Sign-In requires verified phone for new customer, links existing customer
    await test('3. Google Sign-In blocks new account until mobile OTP is verified, then creates verified customer', async () => {
      __setFirebaseTokenVerifierForTests(async (token) => {
        if (token === 'token-google-new-user-123456') {
          return {
            uid: 'fb-uid-google-new',
            email: 'new.google.customer@example.in',
            emailVerified: true,
            phoneNumber: null,
            name: 'Pranjal Bora',
            provider: 'firebase_google',
            authTime: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 3600,
          };
        }
        return {
          uid: 'fb-uid-phone-for-google',
          email: null,
          emailVerified: false,
          phoneNumber: '+919864055222',
          name: null,
          provider: 'firebase_phone',
          authTime: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
      });

      await assert.rejects(
        () =>
          authenticateCustomerWithFirebase(store, {
            idToken: 'token-google-new-user-123456',
          }),
        /verify your 10-digit mobile number/i
      );

      const completed = await authenticateCustomerWithFirebase(store, {
        idToken: 'token-google-new-user-123456',
        phoneIdToken: 'token-phone-for-google-123456',
        city: 'Guwahati',
      });
      assert.equal(completed.created, true);
      assert.equal(completed.user.email, 'new.google.customer@example.in');
      assert.equal(completed.user.phoneVerified, true);
      assert.equal(completed.user.firebaseUid, 'fb-uid-google-new');
    });

    // Test 4: Provider / Admin accounts rejected on Firebase customer portal
    await test('4. Non-customer accounts (provider/admin) cannot escalate or log in via Firebase customer portal', async () => {
      __setFirebaseTokenVerifierForTests(async () => ({
        uid: 'fb-uid-partner-hijack-attempt',
        email: approvedPartner.email,
        emailVerified: true,
        phoneNumber: approvedPartner.phone,
        name: approvedPartner.fullName,
        provider: 'firebase_phone',
        authTime: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      }));

      await assert.rejects(
        () =>
          authenticateCustomerWithFirebase(store, {
            idToken: 'token-partner-portal-hijack-12345',
          }),
        /Partner & Staff Portal/i
      );
    });

    // Test 5: Expired Firebase ID token rejected cleanly
    await test('5. Expired Firebase ID token is rejected', async () => {
      __setFirebaseTokenVerifierForTests(async () => ({
        uid: 'fb-uid-expired',
        email: null,
        emailVerified: false,
        phoneNumber: '+919864055999',
        name: null,
        provider: 'firebase_phone',
        authTime: Math.floor(Date.now() / 1000) - 7200,
        exp: Math.floor(Date.now() / 1000) - 60,
      }));

      await assert.rejects(
        () =>
          authenticateCustomerWithFirebase(store, {
            idToken: 'token-expired-firebase-1234567',
          }),
        /expired/i
      );
    });

    // Test 6: Duplicate normalized mobile numbers rejected across customers & providers
    await test('6. Duplicate normalized mobile numbers are rejected for customer and provider registration', async () => {
      await assert.rejects(
        () =>
          store.registerPartner({
            fullName: 'Dup Phone Partner',
            email: 'dup.phone.partner@example.in',
            phone: '098640 55111',
            password: 'Password123',
            primarySkill: 'Plumbing',
            experienceYears: 4,
            serviceArea: 'Guwahati',
            cityId: 1,
            idProofType: 'Aadhaar',
            idProofLast4: '1122',
            bio: 'Tester',
          }),
        /mobile number already exists/i
      );
    });

    // Test 7: Auth audit trail records masked identifiers and outcomes
    await test('7. Auth audit log records masked identifiers and outcomes without exposing secrets', () => {
      assert.ok(store.authAuditLogs.length >= 4);
      const blocked = store.authAuditLogs.find((l) => l.outcome === 'blocked');
      assert.ok(blocked);
      assert.ok(blocked.identifierMasked.includes('***'));
    });

    // Create two bookings for Completion OTP tests
    const bookingA = store.createBooking(customer, {
      propertyId: property.id,
      serviceId: service.id,
      preferredDate: '2026-12-25',
      preferredSlot: '10:00 AM - 12:00 PM',
      customerNotes: 'Stage 5 OTP test A',
    });
    const bookingB = store.createBooking(customer, {
      propertyId: property.id,
      serviceId: service.id,
      preferredDate: '2026-12-26',
      preferredSlot: '02:00 PM - 04:00 PM',
      customerNotes: 'Stage 5 OTP test B',
    });
    store.assignPartner(superAdmin, bookingA.id, approvedPartner.id, 'Assigned for OTP test');
    store.assignPartner(superAdmin, bookingB.id, approvedPartner.id, 'Assigned for OTP test B');
    store.updateBookingStatus(approvedPartner, bookingA.id, 'Accepted');
    store.updateBookingStatus(approvedPartner, bookingA.id, 'In Progress');
    store.updateBookingStatus(approvedPartner, bookingB.id, 'Accepted');
    store.updateBookingStatus(approvedPartner, bookingB.id, 'In Progress');

    // Test 8: Completion OTP blocked without mandatory Before & After photos
    await test('8. Provider cannot request Completion OTP without mandatory Before & After photos', () => {
      assert.throws(
        () =>
          store.requestBookingCompletionOtp(approvedPartner, bookingA.id, {
            beforePhotoUrl: '/uploads/before-only.jpg',
          }),
        /Both Before and After photos are required/i
      );
    });

    // Test 9: Completion OTP blocked when extra estimate is awaiting customer approval
    await test('9. Completion OTP blocked when extra estimate awaits customer approval', () => {
      const est = store.submitBookingEstimate(approvedPartner, bookingA.id, {
        inspectionSummary: 'Need brass valve replacement',
        originalScopeSafe: true,
        items: [{ chargeType: 'replacement_part', description: 'Brass valve', quantity: 1, unitPrice: 450 }],
      });
      assert.throws(
        () =>
          store.requestBookingCompletionOtp(approvedPartner, bookingA.id, {
            beforePhotoUrl: '/uploads/before-a.jpg',
            afterPhotoUrl: '/uploads/after-a.jpg',
          }),
        /awaiting customer approval/i
      );
      store.respondToBookingEstimate(customer, bookingA.id, est.estimate.id, { decision: 'approve' });
    });

    // Test 10: OTP generation hides OTP from provider summary, exposes to customer, binds to bookingId
    let activeOtpA = '';
    await test('10. Requesting Completion OTP hides code from provider, delivers in-app to owning customer, and binds hash to bookingId', () => {
      const nowMs = Date.now();
      const res = store.requestBookingCompletionOtp(approvedPartner, bookingA.id, {
        beforePhotoUrl: '/uploads/before-a.jpg',
        afterPhotoUrl: '/uploads/after-a.jpg',
        completionNotes: 'Completed tap & brass valve replacement.',
        nowMs,
      });
      assert.equal(res.otpSummary.status, 'active');
      assert.equal('otpCode' in res.otpSummary, false);
      assert.equal(res.otpSummary.deliveryChannel, 'in_app');

      // Other customer or partner cannot read customer OTP
      assert.throws(() => store.getCustomerCompletionOtp(otherCustomer, bookingA.id), /Forbidden/i);
      assert.throws(() => store.getCustomerCompletionOtp(approvedPartner, bookingA.id), /Forbidden/i);

      const custPayload = store.getCustomerCompletionOtp(customer, bookingA.id, { nowMs });
      assert.ok(custPayload.otpCode && /^\d{6}$/.test(custPayload.otpCode));
      activeOtpA = custPayload.otpCode!;

      // Cross-booking binding verification
      const hashA = hashCompletionOtp(bookingA.id, activeOtpA);
      assert.equal(verifyCompletionOtpHash(bookingA.id, activeOtpA, hashA), true);
      assert.equal(verifyCompletionOtpHash(bookingB.id, activeOtpA, hashA), false);
    });

    // Test 11: Booking A OTP fails on Booking B
    await test('11. OTP generated for Booking A fails verification when submitted for Booking B', () => {
      store.requestBookingCompletionOtp(approvedPartner, bookingB.id, {
        beforePhotoUrl: '/uploads/before-b.jpg',
        afterPhotoUrl: '/uploads/after-b.jpg',
      });
      assert.throws(
        () => store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingB.id, activeOtpA),
        /Incorrect completion OTP/i
      );
    });

    // Test 12: Brute-force attempt limit & lockout enforcement
    await test('12. Five wrong OTP attempts lock verification and block new OTP generation during lockout', () => {
      const baseNow = Date.now();
      const wrongCode = activeOtpA === '000000' ? '999999' : '000000';
      for (let i = 1; i <= 4; i++) {
        assert.throws(
          () => store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingA.id, wrongCode, { nowMs: baseNow + i * 100 }),
          /attempts? remaining/i
        );
      }
      assert.throws(
        () => store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingA.id, wrongCode, { nowMs: baseNow + 500 }),
        /locked/i
      );
      assert.throws(
        () => store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingA.id, activeOtpA, { nowMs: baseNow + 600 }),
        /locked/i
      );
      assert.throws(
        () =>
          store.requestBookingCompletionOtp(approvedPartner, bookingA.id, {
            beforePhotoUrl: '/uploads/before-a.jpg',
            afterPhotoUrl: '/uploads/after-a.jpg',
            nowMs: baseNow + 700,
          }),
        /Too many failed OTP attempts/i
      );
    });

    // Test 13: Expiry + regeneration invalidates prior OTP cleanly
    let refreshedOtpA = '';
    await test('13. Expired OTP fails verification; regenerating after expiry invalidates prior OTP and issues fresh code', () => {
      const afterLockMs = Date.now() + 20 * 60_000;
      // Prior OTP generated earlier is now expired once time advances past TTL
      assert.throws(
        () => store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingA.id, activeOtpA, { nowMs: afterLockMs }),
        /expired/i
      );

      const regen = store.requestBookingCompletionOtp(approvedPartner, bookingA.id, {
        beforePhotoUrl: '/uploads/before-a.jpg',
        afterPhotoUrl: '/uploads/after-a.jpg',
        nowMs: afterLockMs + 1000,
      });
      assert.equal(regen.otpSummary.status, 'active');

      const custPayload = store.getCustomerCompletionOtp(customer, bookingA.id, { nowMs: afterLockMs + 1500 });
      assert.ok(custPayload.otpCode);
      refreshedOtpA = custPayload.otpCode!;
    });

    // Test 14: Correct OTP completes booking, calculates commission (0% on parts), and prevents duplicate completion
    await test('14. Valid OTP completes booking, preserves 0% parts commission split, and blocks OTP reuse', () => {
      const nowMs = Date.now() + 20 * 60_000 + 2000;
      const done = store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingA.id, refreshedOtpA, {
        nowMs,
      });
      assert.equal(done.booking.status, 'Completed');
      assert.equal(done.otpSummary.status, 'verified');

      const earningsForA = store.providerEarnings.filter((e) => e.bookingId === bookingA.id);
      assert.equal(earningsForA.length, 1);
      // Base service labour had commission; 450 replacement part pass-through has 0% commission -> provider gets full 450 + labour share!
      assert.ok(earningsForA[0].providerEarning >= service.basePrice * 0.7 + 450);

      // Customer cannot view plaintext OTP anymore once verified
      const afterVerifyPayload = store.getCustomerCompletionOtp(customer, bookingA.id, { nowMs: nowMs + 100 });
      assert.equal(afterVerifyPayload.otpCode, null);
      assert.equal(afterVerifyPayload.status, 'verified');

      // Reusing same OTP fails without creating duplicate financial entry
      assert.throws(
        () => store.verifyAndCompleteBookingWithOtp(approvedPartner, bookingA.id, refreshedOtpA, { nowMs: nowMs + 200 }),
        /already completed/i
      );
      assert.equal(store.providerEarnings.filter((e) => e.bookingId === bookingA.id).length, 1);
    });

    // Test 15: OTP Audit trail logs lifecycle events for authorized actors only
    await test('15. Completion OTP audit trail records events and enforces ownership authorization', () => {
      const trail = store.getCompletionOtpAuditTrail(customer, bookingA.id);
      assert.ok(trail.some((e) => e.eventType === 'generated'));
      assert.ok(trail.some((e) => e.eventType === 'viewed_by_customer'));
      assert.ok(trail.some((e) => e.eventType === 'verify_failed'));
      assert.ok(trail.some((e) => e.eventType === 'locked'));
      assert.ok(trail.some((e) => e.eventType === 'regenerated'));
      assert.ok(trail.some((e) => e.eventType === 'verify_success'));

      assert.throws(() => store.getCompletionOtpAuditTrail(otherCustomer, bookingA.id), /Forbidden/i);
    });

    // Test 16: Real Express HTTP guard blocks direct Completed transition without OTP on both partner & admin routes
    await test('16. HTTP API blocks direct Completed status calls without valid Completion OTP', async () => {
      const srv = await startTestServer();
      try {
        const partnerUser = demoStore.users.find(
          (u) => u.role === 'partner' && u.partnerProfile?.approvalStatus === 'approved'
        )!;
        const custUser = demoStore.users.find((u) => u.role === 'customer')!;
        const adminUser = ensureTestAdmin(demoStore);
        const prop = demoStore.properties.find((p) => p.customerId === custUser.id)!;
        const svc = demoStore.services[0]!;
        const httpBooking = demoStore.createBooking(custUser, {
          propertyId: prop.id,
          serviceId: svc.id,
          preferredDate: '2026-12-27',
          preferredSlot: '09:00 AM - 11:00 AM',
          customerNotes: 'HTTP route guard test',
        });
        demoStore.assignPartner(adminUser, httpBooking.id, partnerUser.id);
        demoStore.updateBookingStatus(partnerUser, httpBooking.id, 'Accepted');
        demoStore.updateBookingStatus(partnerUser, httpBooking.id, 'In Progress');

        const partnerSid = await demoStore.createSession(partnerUser.id, SESSION_TTL_MS);
        const adminSid = await demoStore.createSession(adminUser.id, SESSION_TTL_MS);

        const partnerRes = await fetch(`${srv.baseUrl}/api/partner/jobs/${httpBooking.id}/status`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: `${SESSION_COOKIE_NAME}=${partnerSid}`,
          },
          body: JSON.stringify({
            status: 'Completed',
            beforePhotoUrl: '/uploads/b.jpg',
            afterPhotoUrl: '/uploads/a.jpg',
          }),
        });
        assert.equal(partnerRes.status, 400);
        const partnerJson = (await partnerRes.json()) as { code?: string };
        assert.equal(partnerJson.code, 'COMPLETION_OTP_REQUIRED');

        const adminRes = await fetch(`${srv.baseUrl}/api/admin/bookings/${httpBooking.id}/status`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: `${SESSION_COOKIE_NAME}=${adminSid}`,
          },
          body: JSON.stringify({ status: 'Completed' }),
        });
        assert.equal(adminRes.status, 400);
        const adminJson = (await adminRes.json()) as { code?: string };
        assert.equal(adminJson.code, 'COMPLETION_OTP_REQUIRED');
      } finally {
        await srv.close();
      }
    });

    console.log(`\nALL ${passed} STAGE 5 SECURITY & COMPLETION OTP TESTS PASSED!`);
  } finally {
    __setFirebaseTokenVerifierForTests(null);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
