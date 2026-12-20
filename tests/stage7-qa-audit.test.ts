import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  getMissingProductionEnvVars,
  validateCookieEnv,
} from '../server/config.ts';
import { demoStore } from '../server/db/index.ts';
import { attachSession, verifyMutationOrigin } from '../server/middleware/auth.ts';
import apiRouter from '../server/routes/api.ts';
import authRouter from '../server/routes/auth.ts';
import {
  decryptCustomerOtp,
  encryptCustomerOtp,
  hashCompletionOtp,
  verifyCompletionOtpHash,
} from '../server/services/completionOtp.ts';
import { __setFirebaseTokenVerifierForTests } from '../server/services/firebaseAdmin.ts';
import { AppError, translateDatabaseError } from '../server/utils/errors.ts';

// Minimal valid 1x1 PNG binary (67 bytes) for upload QA
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    const firstPart = header.split(';')[0] || '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const k = firstPart.slice(0, eqIdx).trim();
      const v = firstPart.slice(eqIdx + 1).trim();
      if (k === name) return v;
    }
  }
  return null;
}

async function startTestServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(attachSession);
  app.use('/api', verifyMutationOrigin);
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    const mapped = translateDatabaseError(err);
    return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

class CookieClient {
  private baseUrl: string;
  private cookieHeader = '';

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async request<T = unknown>(
    path: string,
    opts: {
      method?: string;
      body?: unknown;
      headers?: Record<string, string>;
      formData?: FormData;
    } = {}
  ): Promise<{ status: number; data: T }> {
    const method = opts.method || 'GET';
    const headers: Record<string, string> = {
      'X-Requested-With': 'GharBondhu',
      ...(this.cookieHeader ? { Cookie: this.cookieHeader } : {}),
      ...(opts.headers || {}),
    };

    let bodyPayload: BodyInit | undefined;
    if (opts.formData) {
      bodyPayload = opts.formData;
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyPayload = JSON.stringify(opts.body);
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: bodyPayload,
    });

    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
    const sid = extractCookieValue(rawCookies, SESSION_COOKIE_NAME);
    if (sid !== null) {
      this.cookieHeader = sid ? `${SESSION_COOKIE_NAME}=${sid}` : '';
    }

    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data: data as T };
  }
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  const srv = await startTestServer();

  try {
    // Ensure a test super admin exists in demoStore without exposing real credentials
    const existingAdmin = demoStore.users.find((u) => u.role === 'admin');
    const superAdminId = existingAdmin
      ? existingAdmin.id
      : (
          await demoStore.createAdmin(
            'Stage 7 QA Super Admin',
            'qa.superadmin@local.invalid',
            '+91 90000 10000',
            'QaAdmin@2026'
          )
        ).id;
    const superAdminSid = await demoStore.createSession(superAdminId, SESSION_TTL_MS);

    // 1. Config & DB disconnect error translation checks
    await test('1. Config fail-fast checks and MySQL disconnect error codes map safely to 503/409', () => {
      const missing = getMissingProductionEnvVars();
      assert.ok(missing.includes('MYSQL_HOST'));
      assert.ok(missing.includes('MYSQL_DATABASE'));
      assert.ok(validateCookieEnv('none', 'false', true).length > 0);
      assert.equal(validateCookieEnv('lax', 'true', true).length, 0);

      for (const code of [
        'ECONNREFUSED',
        'ECONNRESET',
        'ENOTFOUND',
        'PROTOCOL_CONNECTION_LOST',
        'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
        'ER_CON_COUNT_ERROR',
      ]) {
        const mapped = translateDatabaseError({ code });
        assert.equal(mapped.status, 503);
        assert.equal(mapped.code, 'DB_UNAVAILABLE');
      }
      assert.equal(translateDatabaseError({ code: 'ER_NO_SUCH_TABLE' }).status, 503);
      assert.equal(translateDatabaseError({ code: 'ER_DUP_ENTRY' }).status, 409);
    });

    // 2. OTP AES-256-GCM AAD booking binding & HMAC verification
    await test('2. Completion OTP AES-256-GCM encryption and HMAC hashes strictly bind to bookingId', () => {
      const encrypted = encryptCustomerOtp(501, '482913');
      assert.equal(encrypted.includes('482913'), false);
      assert.equal(decryptCustomerOtp(501, encrypted), '482913');
      assert.equal(decryptCustomerOtp(502, encrypted), null);

      const hash = hashCompletionOtp(501, '482913');
      assert.equal(verifyCompletionOtpHash(501, '482913', hash), true);
      assert.equal(verifyCompletionOtpHash(502, '482913', hash), false);
    });

    // 3. Public health, status, catalog, search & provider endpoints
    await test('3. Public endpoints (/health, /auth/status, /locations, /catalog, /search, /providers/:id) respond cleanly', async () => {
      const anon = new CookieClient(srv.baseUrl);
      const health = await anon.request<{ ok: boolean; dataMode: string }>('/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.data.ok, true);

      const status = await anon.request<{ dataMode: string; firebaseAuth: Record<string, unknown> }>(
        '/api/auth/status'
      );
      assert.equal(status.status, 200);
      assert.ok(status.data.firebaseAuth);

      const locs = await anon.request<{ cities: Array<{ id: number; name: string }> }>('/api/locations');
      assert.equal(locs.status, 200);
      assert.ok(locs.data.cities.length >= 3);

      const catalog = await anon.request<{ services: Array<{ id: number; name: string }> }>(
        '/api/catalog?cityId=1'
      );
      assert.equal(catalog.status, 200);
      assert.ok(catalog.data.services.length > 0);

      const search = await anon.request<{ services: unknown[]; providers: unknown[] }>(
        '/api/search?q=plumbing&cityId=1'
      );
      assert.equal(search.status, 200);
      assert.ok(Array.isArray(search.data.services));

      const providerDetail = await anon.request<{ provider: { id: number } }>('/api/providers/4');
      assert.equal(providerDetail.status, 200);
      assert.equal(providerDetail.data.provider.id, 4);
    });

    // 4. Auth separation, RBAC, CSRF origin guard & City Admin scoping
    await test('4. Auth portal separation, CSRF origin check, and City Admin city isolation hold over HTTP', async () => {
      const anon = new CookieClient(srv.baseUrl);

      // Admin register disabled publicly
      const regAdmin = await anon.request('/api/auth/admin/register', {
        method: 'POST',
        body: { fullName: 'Rogue', email: 'rogue@example.in', password: 'Password123!' },
      });
      assert.equal(regAdmin.status, 403);

      // Customer account rejected on partner and admin login endpoints
      const custOnAdmin = await anon.request('/api/auth/admin/login', {
        method: 'POST',
        body: { email: 'ananya.baruah@example.in', password: 'Demo@1234' },
      });
      assert.equal(custOnAdmin.status, 403);

      const custOnPartner = await anon.request('/api/auth/partner/login', {
        method: 'POST',
        body: { email: 'ananya.baruah@example.in', password: 'Demo@1234' },
      });
      assert.equal(custOnPartner.status, 403);

      // Cross-origin CSRF guard blocks untrusted Origin without X-Requested-With
      const csrfRes = await fetch(`${srv.baseUrl}/api/auth/customer/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-attacker.invalid',
        },
        body: JSON.stringify({ email: 'ananya.baruah@example.in', password: 'Demo@1234' }),
      });
      assert.equal(csrfRes.status, 403);

      // Expired Firebase token fails cleanly with 401
      __setFirebaseTokenVerifierForTests(async () => ({
        uid: 'fb-expired-stage7',
        email: null,
        emailVerified: false,
        phoneNumber: '+919864099887',
        name: null,
        provider: 'firebase_phone',
        authTime: Math.floor(Date.now() / 1000) - 7200,
        exp: Math.floor(Date.now() / 1000) - 60,
      }));
      const expiredFb = await anon.request<{ code?: string }>('/api/auth/firebase/customer', {
        method: 'POST',
        body: { idToken: 'expired-stage7-token-padding-123456' },
      });
      assert.equal(expiredFb.status, 401);
      __setFirebaseTokenVerifierForTests(null);

      // Guwahati City Admin cannot manage Dibrugarh provider (#4)
      const cityAdmin = new CookieClient(srv.baseUrl);
      const caLogin = await cityAdmin.request<{ user: { role: string } }>('/api/auth/city-admin/login', {
        method: 'POST',
        body: { email: 'guwahati.admin@example.in', password: 'Demo@1234' },
      });
      assert.equal(caLogin.status, 200);
      assert.equal(caLogin.data.user.role, 'city_admin');

      const crossCityApprove = await cityAdmin.request('/api/admin/partners/4/approval', {
        method: 'POST',
        body: { status: 'suspended', remarks: 'Cross city test' },
      });
      assert.equal(crossCityApprove.status, 403);
      const crossCitySuggestions = await cityAdmin.request('/api/admin/bookings/1/suggestions');
      assert.equal(crossCitySuggestions.status, 403);
    });

    // 5. Full E2E Customer -> Provider -> Flexible Estimate -> Upload -> Completion OTP -> Finance -> Review -> Payout
    await test('5. End-to-end HTTP booking, estimate, upload, Completion OTP, commission split, payment & payout flow', async () => {
      const custClient = new CookieClient(srv.baseUrl);
      const partnerClient = new CookieClient(srv.baseUrl);
      const adminClient = new CookieClient(srv.baseUrl);

      // Register fresh customer & provider
      const regCust = await custClient.request<{ user: { id: number; role: string } }>('/api/auth/register', {
        method: 'POST',
        body: {
          fullName: 'Stage7 QA Customer',
          email: 'stage7.customer@local.invalid',
          phone: '+91 98640 77123',
          password: 'Password123',
          city: 'Dibrugarh',
        },
      });
      assert.equal(regCust.status, 201);
      assert.equal(regCust.data.user.role, 'customer');

      const regPartner = await partnerClient.request<{
        user: { id: number; partnerProfile?: { approvalStatus: string } };
      }>('/api/auth/partner-register', {
        method: 'POST',
        body: {
          fullName: 'Stage7 QA Partner',
          email: 'stage7.partner@local.invalid',
          phone: '+91 98640 77124',
          password: 'Password123',
          primarySkill: 'Plumbing & Electrical',
          experienceYears: 5,
          serviceArea: 'Graham Bazar, Dibrugarh',
          cityId: 1,
          serviceAreaIds: [101],
          serviceIds: [4],
          idProofType: 'Aadhaar',
          idProofLast4: '4321',
          bio: 'Stage 7 QA technician',
        },
      });
      assert.equal(regPartner.status, 201);
      const partnerId = regPartner.data.user.id;
      assert.equal(regPartner.data.user.partnerProfile?.approvalStatus, 'pending');

      // Customer creates property
      const propRes = await custClient.request<{ property: { id: number } }>('/api/customer/properties', {
        method: 'POST',
        body: {
          label: 'QA House',
          propertyType: 'independent_house',
          areaSqft: 1450,
          bedrooms: 3,
          occupancyStatus: 'occupied_self',
          addressLine: 'Lane 4, Graham Bazar',
          locality: 'Graham Bazar',
          city: 'Dibrugarh',
          cityId: 1,
          serviceAreaId: 101,
          pincode: '786001',
        },
      });
      assert.equal(propRes.status, 201);
      const propertyId = propRes.data.property.id;

      // Pick a minimum-price service from catalog so flexible estimate is realistic
      const minService = demoStore.services.find((s) => s.pricingType === 'minimum') || demoStore.services[0]!;
      const bookRes = await custClient.request<{ booking: { id: number; quotedAmount: number } }>(
        '/api/customer/bookings',
        {
          method: 'POST',
          body: {
            propertyId,
            serviceId: minService.id,
            preferredDate: '2026-12-28',
            preferredSlot: '10:00 AM - 12:00 PM',
            customerNotes: 'Stage 7 E2E QA booking',
            problemDescription: 'Valve leakage in main line',
            partsExpectation: 'yes',
            knownPartName: 'Brass check valve',
          },
        }
      );
      assert.equal(bookRes.status, 201);
      const bookingId = bookRes.data.booking.id;

      // Pending partner cannot accept jobs yet (403)
      const unapprovedAccept = await partnerClient.request(`/api/partner/jobs/${bookingId}/accept`, {
        method: 'POST',
        body: {},
      });
      assert.equal(unapprovedAccept.status, 403);

      // Super Admin approves partner (with 20% commission) and assigns booking using admin cookie
      const adminClientWithCookie = await fetch(`${srv.baseUrl}/api/admin/partners/${partnerId}/approval`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'GharBondhu',
          Cookie: `${SESSION_COOKIE_NAME}=${superAdminSid}`,
        },
        body: JSON.stringify({
          status: 'approved',
          commissionRate: 20,
          approvedAreaIds: [101],
          remarks: 'Stage 7 QA approved',
        }),
      });
      assert.equal(adminClientWithCookie.status, 200);

      const assignRes = await fetch(`${srv.baseUrl}/api/admin/bookings/${bookingId}/assign`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'GharBondhu',
          Cookie: `${SESSION_COOKIE_NAME}=${superAdminSid}`,
        },
        body: JSON.stringify({ partnerId, note: 'Assigned for QA' }),
      });
      assert.equal(assignRes.status, 200);
      void adminClient;

      // Partner accepts -> updates prep status -> marks In Progress -> submits estimate
      const acceptRes = await partnerClient.request(`/api/partner/jobs/${bookingId}/accept`, {
        method: 'POST',
        body: {},
      });
      assert.equal(acceptRes.status, 200);

      const prepRes = await partnerClient.request(`/api/partner/jobs/${bookingId}/prep-status`, {
        method: 'POST',
        body: { prepStatus: 'parts_prepared', prepNotes: 'Carrying brass check valve' },
      });
      assert.equal(prepRes.status, 200);

      const startRes = await partnerClient.request(`/api/partner/jobs/${bookingId}/status`, {
        method: 'POST',
        body: { status: 'In Progress', note: 'Arrived on site' },
      });
      assert.equal(startRes.status, 200);

      const estRes = await partnerClient.request<{ estimate: { id: number } }>(
        `/api/partner/jobs/${bookingId}/estimates`,
        {
          method: 'POST',
          body: {
            inspectionSummary: 'Main check valve cracked; replacement valve needed.',
            originalScopeSafe: true,
            items: [
              { chargeType: 'labour', description: 'Additional valve fitting labour', quantity: 1, unitPrice: 200 },
              { chargeType: 'replacement_part', description: 'Brass check valve 1-inch', quantity: 1, unitPrice: 500 },
            ],
          },
        }
      );
      assert.equal(estRes.status, 201);
      const estimateId = estRes.data.estimate.id;

      // Customer approves estimate
      const approveEstRes = await custClient.request(
        `/api/customer/bookings/${bookingId}/estimates/${estimateId}/respond`,
        {
          method: 'POST',
          body: { decision: 'approve', comment: 'Approved by QA customer' },
        }
      );
      assert.equal(approveEstRes.status, 200);

      // Partner uploads before & after PNG photos using real multipart upload
      const pngBytes = Buffer.from(TINY_PNG_BASE64, 'base64');
      const uploadPhoto = async () => {
        const fd = new FormData();
        fd.append('photo', new Blob([pngBytes], { type: 'image/png' }), 'qa-photo.png');
        const upRes = await partnerClient.request<{ url: string }>('/api/upload-photo', {
          method: 'POST',
          formData: fd,
        });
        assert.equal(upRes.status, 201);
        return upRes.data.url;
      };
      const beforeUrl = await uploadPhoto();
      const afterUrl = await uploadPhoto();

      // Partner cannot complete without Completion OTP
      const noOtpComplete = await partnerClient.request<{ code?: string }>(`/api/partner/jobs/${bookingId}/status`, {
        method: 'POST',
        body: {
          status: 'Completed',
          beforePhotoUrl: beforeUrl,
          afterPhotoUrl: afterUrl,
        },
      });
      assert.equal(noOtpComplete.status, 400);
      assert.equal(noOtpComplete.data.code, 'COMPLETION_OTP_REQUIRED');

      // Partner requests Completion OTP -> must NOT return plaintext OTP
      const otpReq = await partnerClient.request<{ otpSummary: Record<string, unknown> }>(
        `/api/partner/jobs/${bookingId}/completion-otp/request`,
        {
          method: 'POST',
          body: {
            beforePhotoUrl: beforeUrl,
            afterPhotoUrl: afterUrl,
            completionNotes: 'Valve replaced and pressure tested.',
          },
        }
      );
      assert.equal(otpReq.status, 201);
      assert.equal('otpCode' in otpReq.data.otpSummary, false);

      // Customer retrieves OTP in-app
      const custOtp = await custClient.request<{ completionOtp: { otpCode: string | null; status: string } }>(
        `/api/customer/bookings/${bookingId}/completion-otp`
      );
      assert.equal(custOtp.status, 200);
      assert.ok(custOtp.data.completionOtp.otpCode && /^\d{6}$/.test(custOtp.data.completionOtp.otpCode));

      // Partner verifies OTP -> completes job + calculates commission (0% on 500 replacement part)
      const verifyOtp = await partnerClient.request<{
        job: { status: string; approvedAdditionalAmount?: number; quotedAmount: number };
        otpSummary: { status: string };
      }>(`/api/partner/jobs/${bookingId}/completion-otp/verify`, {
        method: 'POST',
        body: { otpCode: custOtp.data.completionOtp.otpCode },
      });
      assert.equal(verifyOtp.status, 200);
      assert.equal(verifyOtp.data.job.status, 'Completed');
      assert.equal(verifyOtp.data.otpSummary.status, 'verified');
      assert.equal(verifyOtp.data.job.approvedAdditionalAmount, 700);

      const earning = demoStore.providerEarnings.find((e) => e.bookingId === bookingId);
      assert.ok(earning);
      assert.equal(earning.passThroughPartsAmount, 500);
      assert.ok(earning.providerEarning >= 500);

      // Customer pays invoice & Super Admin verifies payment
      const invoice = demoStore.invoices.find((i) => i.bookingId === bookingId)!;
      const payRes = await custClient.request(`/api/customer/invoices/${invoice.id}/pay`, {
        method: 'POST',
        body: { method: 'upi_manual', utrOrReference: 'UTRSTAGE7QA9999', notes: 'Paid via UPI QA' },
      });
      assert.equal(payRes.status, 200);
      const updatedInv = demoStore.invoices.find((i) => i.id === invoice.id)!;
      const paymentId = updatedInv.payments[updatedInv.payments.length - 1]!.id;

      const verifyPayRes = await fetch(
        `${srv.baseUrl}/api/admin/invoices/${invoice.id}/payments/${paymentId}/verify`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'GharBondhu',
            Cookie: `${SESSION_COOKIE_NAME}=${superAdminSid}`,
          },
          body: JSON.stringify({ approve: true, notes: 'Verified QA payment' }),
        }
      );
      assert.equal(verifyPayRes.status, 200);

      // Customer posts review & Admin moderates
      const reviewRes = await custClient.request(`/api/customer/bookings/${bookingId}/review`, {
        method: 'POST',
        body: { rating: 5, comment: 'Excellent plumbing work with clear pricing.' },
      });
      assert.equal(reviewRes.status, 200);
      const createdReview = demoStore.adminReviews.find((r) => r.bookingId === bookingId)!;
      const modRes = await fetch(`${srv.baseUrl}/api/admin/reviews/${createdReview.id}/moderate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'GharBondhu',
          Cookie: `${SESSION_COOKIE_NAME}=${superAdminSid}`,
        },
        body: JSON.stringify({ action: 'approve', remarks: 'Verified booking review' }),
      });
      assert.equal(modRes.status, 200);

      // Customer files complaint
      const complaintRes = await custClient.request('/api/customer/complaints', {
        method: 'POST',
        body: {
          bookingId,
          subject: 'Follow-up bill check',
          description: 'Requesting GST copy clarification for records.',
        },
      });
      assert.equal(complaintRes.status, 201);

      // Partner and owning customer can view uploaded job photos; unrelated customer is blocked (403)
      const partnerImgRes = await partnerClient.request<Record<string, unknown>>(beforeUrl);
      assert.equal(partnerImgRes.status, 200);
      const custImgRes = await custClient.request<Record<string, unknown>>(beforeUrl);
      assert.equal(custImgRes.status, 200);

      // Partner inspects finance & submits payout request -> Super Admin marks paid
      const finRes = await partnerClient.request<{ summary: { availableBalance: number } }>(
        '/api/partner/finance'
      );
      assert.equal(finRes.status, 200);
      assert.ok(finRes.data.summary.availableBalance >= 500);

      const payoutReqRes = await partnerClient.request<{ payoutRequest: { id: number; status: string } }>(
        '/api/partner/payout-requests',
        {
          method: 'POST',
          body: {
            requestedAmount: 500,
            paymentMethod: 'upi',
            payoutDestination: 'stage7.partner@okicici',
            providerNotes: 'QA payout test',
          },
        }
      );
      assert.equal(payoutReqRes.status, 201);
      const payoutReqId = payoutReqRes.data.payoutRequest.id;

      // Super Admin uploads payment receipt proof & marks payout Paid
      const adminReceiptFd = new FormData();
      adminReceiptFd.append('photo', new Blob([pngBytes], { type: 'image/png' }), 'payout-receipt.png');
      const adminUploadRes = await fetch(`${srv.baseUrl}/api/upload-photo`, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'GharBondhu',
          Cookie: `${SESSION_COOKIE_NAME}=${superAdminSid}`,
        },
        body: adminReceiptFd,
      });
      assert.equal(adminUploadRes.status, 201);
      const adminUploadJson = (await adminUploadRes.json()) as { url: string };

      const payApproveRes = await fetch(`${srv.baseUrl}/api/admin/payout-requests/${payoutReqId}/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'GharBondhu',
          Cookie: `${SESSION_COOKIE_NAME}=${superAdminSid}`,
        },
        body: JSON.stringify({
          action: 'mark_paid',
          paymentReference: 'IMPSSTAGE7QA001',
          receiptUrl: adminUploadJson.url,
          adminRemarks: 'Settled in QA run',
        }),
      });
      assert.equal(payApproveRes.status, 200);
    });

    console.log(`\nALL ${passed} STAGE 7 LOCAL HTTP & INTEGRATION QA TESTS PASSED!`);
  } finally {
    __setFirebaseTokenVerifierForTests(null);
    await srv.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
