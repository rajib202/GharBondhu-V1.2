import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import { ADMIN_ENV, HAS_FIREBASE_PROJECT, SESSION_COOKIE_NAME } from '../server/config.ts';
import { demoStore } from '../server/db/index.ts';
import { attachSession, verifyMutationOrigin } from '../server/middleware/auth.ts';
import apiRouter from '../server/routes/api.ts';
import authRouter from '../server/routes/auth.ts';
import { deleteUserAccountSafely } from '../server/services/accountDeletionService.ts';
import {
  consumeBackendPhoneVerificationToken,
  getSmsDeliveryLogs,
  resetDemoSmsStateForTests,
  sendBackendSmsOtp,
  updateAdminOtpSmsSettings,
  verifyBackendPhoneVerificationToken,
  verifyBackendSmsOtp,
} from '../server/services/smsOtpService.ts';
import { AppError, translateDatabaseError } from '../server/utils/errors.ts';
import type { SafeUser } from '../src/shared/types.ts';

const superAdmin: SafeUser = {
  id: 1,
  fullName: 'Super Admin',
  email: ADMIN_ENV.email,
  phone: '+919999999999',
  role: 'admin',
  isActive: true,
  createdAt: new Date().toISOString(),
};

const okFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ return: true, request_id: 'mock-f2s-ok' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const failFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ return: false, message: 'Gateway down for 654321' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json' },
  });

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    const firstPart = header.split(';')[0] || '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0 && firstPart.slice(0, eqIdx).trim() === name) {
      return firstPart.slice(eqIdx + 1).trim();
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

  setCookie(cookie: string) {
    this.cookieHeader = cookie;
  }

  async request<T = Record<string, unknown>>(
    path: string,
    opts: { method?: string; body?: unknown } = {}
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'GharBondhu',
      ...(this.cookieHeader ? { Cookie: this.cookieHeader } : {}),
    };
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers,
      body,
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const sessionVal = extractCookieValue(setCookies, SESSION_COOKIE_NAME);
    if (sessionVal !== null) {
      this.cookieHeader = sessionVal ? `${SESSION_COOKIE_NAME}=${sessionVal}` : '';
    }
    const data = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, data };
  }
}

async function runOtpProviderAudit() {
  resetDemoSmsStateForTests();

  // 1a. Firebase-only (Fast2SMS disabled, fallback='none'): backend SMS OTP must NOT fall back to Firebase
  await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: false,
    primaryProvider: 'firebase',
    fallbackProvider: 'none',
    fast2smsSenderId: '',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
  });
  await assert.rejects(
    () => sendBackendSmsOtp({ phone: '9864011111', purpose: 'customer_login' }, { fetchImpl: okFetch }),
    (err: unknown) => err instanceof AppError && err.code === 'SMS_PROVIDER_UNAVAILABLE'
  );

  // 1b. DLT validation rejects missing Sender ID and missing DLT Template ID
  await assert.rejects(() =>
    updateAdminOtpSmsSettings(superAdmin, {
      firebaseEnabled: false,
      fast2smsEnabled: true,
      primaryProvider: 'fast2sms',
      fallbackProvider: 'none',
      fast2smsApiKey: 'test_dlt_key_123456',
      fast2smsSenderId: '',
      fast2smsRoute: 'dlt',
      fast2smsDltTemplateId: 'TMPL001',
      fast2smsEntityId: 'ENT001',
      otpTtlMinutes: 10,
      otpMaxAttempts: 5,
      otpCooldownSeconds: 60,
    })
  );
  await assert.rejects(() =>
    updateAdminOtpSmsSettings(superAdmin, {
      firebaseEnabled: false,
      fast2smsEnabled: true,
      primaryProvider: 'fast2sms',
      fallbackProvider: 'none',
      fast2smsApiKey: 'test_dlt_key_123456',
      fast2smsSenderId: 'GHRBND',
      fast2smsRoute: 'dlt',
      fast2smsDltTemplateId: '',
      fast2smsEntityId: 'ENT001',
      otpTtlMinutes: 10,
      otpMaxAttempts: 5,
      otpCooldownSeconds: 60,
    })
  );
  const dltSaved = await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: false,
    fast2smsEnabled: true,
    primaryProvider: 'fast2sms',
    fallbackProvider: 'none',
    fast2smsApiKey: 'test_dlt_key_123456',
    fast2smsSenderId: 'GHRBND',
    fast2smsRoute: 'dlt',
    fast2smsDltTemplateId: 'TMPL001',
    fast2smsEntityId: 'ENT001',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
  });
  assert.equal(dltSaved.fast2smsRoute, 'dlt');

  // 1c. Fast2SMS-only (fallback='none'): success works, failure throws SMS_SEND_FAILED (NO Firebase fallback)
  await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: true,
    primaryProvider: 'fast2sms',
    fallbackProvider: 'none',
    fast2smsApiKey: 'test_secret_key_9999',
    fast2smsSenderId: 'GHRBND',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
  });

  const sentOk = await sendBackendSmsOtp(
    { phone: '9864022222', purpose: 'customer_login' },
    { fetchImpl: okFetch, otpOverrideForTest: '654321' }
  );
  assert.equal(sentOk.mode, 'backend_otp');
  assert.equal(sentOk.provider, 'fast2sms');

  // Verify OTP and confirm single-use token consumption blocks replay
  const verified = await verifyBackendSmsOtp({
    challengeId: sentOk.challengeId!,
    phone: '9864022222',
    otp: '654321',
    purpose: 'customer_login',
  });
  const decoded = verifyBackendPhoneVerificationToken(verified.phoneVerificationToken, ['customer_login']);
  await consumeBackendPhoneVerificationToken(decoded.challengeId);
  await assert.rejects(
    () => consumeBackendPhoneVerificationToken(decoded.challengeId),
    (err: unknown) => err instanceof AppError && err.code === 'PHONE_TOKEN_REPLAY'
  );

  // Cooldown must STILL be enforced even AFTER the prior OTP was verified (used_at set)
  await assert.rejects(
    () => sendBackendSmsOtp({ phone: '9864022222', purpose: 'customer_login' }, { fetchImpl: okFetch }),
    (err: unknown) => err instanceof AppError && err.code === 'OTP_COOLDOWN'
  );

  // Fast2SMS failure with fallbackProvider='none' MUST throw SMS_SEND_FAILED (even when firebaseEnabled=true!)
  await assert.rejects(
    () =>
      sendBackendSmsOtp(
        { phone: '9864033333', purpose: 'customer_login' },
        { fetchImpl: failFetch, otpOverrideForTest: '654321' }
      ),
    (err: unknown) => err instanceof AppError && err.code === 'SMS_SEND_FAILED'
  );

  // 1d. Fast2SMS primary + Firebase fallback: on Fast2SMS failure returns fallback_firebase
  await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: true,
    primaryProvider: 'fast2sms',
    fallbackProvider: 'firebase',
    fast2smsSenderId: 'GHRBND',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
  });
  const fbRes = await sendBackendSmsOtp(
    { phone: '9864044444', purpose: 'customer_login' },
    { fetchImpl: failFetch, otpOverrideForTest: '654321', firebaseFallbackReadyOverrideForTest: true }
  );
  assert.equal(fbRes.mode, 'fallback_firebase');
  assert.equal(fbRes.provider, 'firebase');

  // 1e. Fast2SMS disabled + Firebase fallback respects HAS_FIREBASE_PROJECT
  await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: false,
    primaryProvider: 'firebase',
    fallbackProvider: 'firebase' as never,
  }).catch(() => {});
  await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: false,
    primaryProvider: 'firebase',
    fallbackProvider: 'none',
    fast2smsSenderId: '',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 5,
    otpCooldownSeconds: 60,
  });
  if (!HAS_FIREBASE_PROJECT) {
    await assert.rejects(
      () => sendBackendSmsOtp({ phone: '9864055555', purpose: 'customer_login' }, { fetchImpl: okFetch }),
      (err: unknown) => err instanceof AppError && err.code === 'SMS_PROVIDER_UNAVAILABLE'
    );
  }

  // Log redaction audit
  const logs = await getSmsDeliveryLogs(superAdmin);
  const serializedLogs = JSON.stringify(logs);
  assert.equal(serializedLogs.includes('654321'), false, 'Logs must never contain plaintext 6-digit OTPs');
  assert.equal(serializedLogs.includes('test_secret_key_9999'), false, 'Logs must never contain API keys');
  assert.equal(serializedLogs.includes('test_dlt_key_123456'), false, 'Logs must never contain DLT API keys');

  resetDemoSmsStateForTests();
}

async function runAccountDeletionAudit() {
  const uniquePhone = `98649${String(Date.now()).slice(-5)}`;
  const uniqueEmail = `audit.del.${Date.now()}@example.in`;
  const created = await demoStore.registerCustomer({
    fullName: 'Audit Delete Customer',
    email: uniqueEmail,
    phone: uniquePhone,
    password: 'StrongPass123!',
    city: 'Dibrugarh',
    isNriOrOutstation: false,
  });
  const customerUser: SafeUser = { ...created };

  // Set PII in customerProfile and attach an active session
  const internalUser = demoStore.users.find((u) => u.id === customerUser.id)!;
  internalUser.customerProfile = {
    addressLine: 'House 42, Graham Bazar',
    city: 'Dibrugarh',
    state: 'Assam',
    pincode: '786001',
    alternatePhone: '+919999988888',
    isNriOrOutstation: false,
    emergencyContact: 'Neighbor 9864000000',
  };
  internalUser.phoneVerified = true;
  internalUser.firebaseUid = 'fb-uid-audit-123';
  const sid = await demoStore.createSession(customerUser.id, 60 * 60 * 1000);
  assert.ok(demoStore.sessions.has(sid));

  // Block Super Admin self-deletion
  await assert.rejects(
    () => deleteUserAccountSafely(superAdmin, { confirmationText: 'DELETE' }),
    (err: unknown) => err instanceof AppError && err.status === 403
  );

  // Reject wrong confirmation text
  await assert.rejects(
    () => deleteUserAccountSafely(customerUser, { password: 'StrongPass123!', confirmationText: 'REMOVE' }),
    (err: unknown) => err instanceof AppError && err.status === 400
  );

  // Reject missing password & wrong password for password-based accounts
  await assert.rejects(
    () => deleteUserAccountSafely(customerUser, { confirmationText: 'DELETE' }),
    (err: unknown) => err instanceof AppError && err.status === 400
  );
  await assert.rejects(
    () => deleteUserAccountSafely(customerUser, { password: 'WrongPassword1!', confirmationText: 'DELETE' }),
    (err: unknown) => err instanceof AppError && err.status === 401
  );

  // Create a property & active bookings to verify status blocking
  const prop = demoStore.createProperty(customerUser, {
    label: 'Audit Home',
    propertyType: 'apartment',
    areaSqft: 1100,
    bedrooms: 2,
    occupancyStatus: 'occupied_self',
    addressLine: 'Graham Bazar',
    locality: 'Graham Bazar',
    city: 'Dibrugarh',
    cityId: demoStore.cities[0]?.id ?? null,
    serviceAreaId: demoStore.cities[0]?.areas[0]?.id ?? null,
    pincode: '786001',
    notes: '',
    photoUrl: null,
  });
  const serviceId = demoStore.services[0].id;

  const activeBooking = demoStore.createBooking(customerUser, {
    propertyId: prop.id,
    serviceId,
    preferredDate: '2026-12-25',
    preferredSlot: '10:00 AM – 12:00 PM',
    customerNotes: 'Audit test booking',
  });
  assert.equal(activeBooking.status, 'Pending');

  // Must block deletion on 'Pending' booking
  await assert.rejects(
    () => deleteUserAccountSafely(customerUser, { password: 'StrongPass123!', confirmationText: 'DELETE' }),
    (err: unknown) => err instanceof AppError && err.status === 409 && err.code === 'ACTIVE_BOOKINGS_EXIST'
  );

  // Must also block deletion on 'Partner Assigned' booking
  const bkRef = demoStore.bookings.find((b) => b.id === activeBooking.id)!;
  bkRef.status = 'Partner Assigned';
  await assert.rejects(
    () => deleteUserAccountSafely(customerUser, { password: 'StrongPass123!', confirmationText: 'DELETE' }),
    (err: unknown) => err instanceof AppError && err.status === 409 && err.code === 'ACTIVE_BOOKINGS_EXIST'
  );

  // Once terminal ('Completed'), deletion succeeds and preserves booking while anonymizing PII & revoking sessions
  bkRef.status = 'Completed';
  const delRes = await deleteUserAccountSafely(customerUser, {
    password: 'StrongPass123!',
    confirmationText: 'DELETE',
    reason: 'Pre-phase 3 audit verification',
  });
  assert.equal(delRes.deleted, true);
  assert.equal(delRes.status, 'anonymized');

  assert.equal(internalUser.fullName, 'Deleted User');
  assert.ok(internalUser.email.endsWith('@deleted.local'));
  assert.ok(internalUser.phone.startsWith('DEL'));
  assert.equal(internalUser.isActive, false);
  assert.equal(internalUser.firebaseUid, null);
  assert.equal(internalUser.phoneVerified, false);
  assert.equal(internalUser.customerProfile?.addressLine, '');
  assert.equal(internalUser.customerProfile?.pincode, '');
  assert.equal(internalUser.customerProfile?.alternatePhone, '');
  assert.equal(internalUser.customerProfile?.emergencyContact, '');
  assert.equal(demoStore.sessions.has(sid), false, 'All active sessions must be revoked');

  // Historical booking record remains intact for financial/audit continuity
  const preserved = demoStore.bookings.find((b) => b.id === activeBooking.id);
  assert.ok(preserved, 'Historical completed booking must remain preserved');
  assert.equal(preserved.status, 'Completed');
}

async function runMaintenanceHttpAudit() {
  resetDemoSmsStateForTests();
  const srv = await startTestServer();
  try {
    const anon = new CookieClient(srv.baseUrl);
    const admin = new CookieClient(srv.baseUrl);
    const areaMgr = new CookieClient(srv.baseUrl);
    const cust = new CookieClient(srv.baseUrl);

    // Ensure Super Admin and Area Manager sessions exist without depending on env passwords
    const existingAdmin = demoStore.users.find((u) => u.role === 'admin');
    const adminId = existingAdmin
      ? existingAdmin.id
      : (
          await demoStore.createAdmin(
            'Audit Super Admin',
            'audit.superadmin@local.invalid',
            '+919000010001',
            'AuditAdmin@2026'
          )
        ).id;
    const adminSid = await demoStore.createSession(adminId, 60 * 60 * 1000);
    admin.setCookie(`${SESSION_COOKIE_NAME}=${adminSid}`);

    const existingAm = demoStore.users.find((u) => u.role === 'city_admin');
    if (existingAm) {
      const amSid = await demoStore.createSession(existingAm.id, 60 * 60 * 1000);
      areaMgr.setCookie(`${SESSION_COOKIE_NAME}=${amSid}`);
      const amToggle = await areaMgr.request('/api/admin/maintenance', {
        method: 'PUT',
        body: { enabled: true, message: 'Unauthorized toggle' },
      });
      assert.equal(amToggle.status, 403, 'Area Manager must be blocked from toggling maintenance mode');
    }

    const anonToggle = await anon.request('/api/admin/maintenance', {
      method: 'PUT',
      body: { enabled: true, message: 'Unauthorized toggle' },
    });
    assert.equal(anonToggle.status, 401);

    // Create fresh customer for HTTP checks while maintenance is OFF
    const phone = `98648${String(Date.now()).slice(-5)}`;
    const reg = await cust.request<{ user: SafeUser }>('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Maint Check Customer',
        email: `maint.${Date.now()}@example.in`,
        phone,
        password: 'Password123!',
        city: 'Dibrugarh',
      },
    });
    assert.equal(reg.status, 201);

    // Toggle maintenance ON as Super Admin
    const onRes = await admin.request<{ maintenance: { enabled: boolean; message: string } }>(
      '/api/admin/maintenance',
      {
        method: 'PUT',
        body: { enabled: true, message: 'Scheduled DB upgrade window.' },
      }
    );
    assert.equal(onRes.status, 200);
    assert.equal(onRes.data.maintenance.enabled, true);

    // Public status & catalog expose maintenance
    const authStatus = await anon.request<{ maintenance: { enabled: boolean } }>('/api/auth/status');
    assert.equal(authStatus.status, 200);
    assert.equal(authStatus.data.maintenance.enabled, true);

    const catalogRes = await anon.request<{ maintenance: { enabled: boolean } }>('/api/catalog');
    assert.equal(catalogRes.status, 200);
    assert.equal(catalogRes.data.maintenance.enabled, true);

    // Customer mutations blocked with consistent 503 MAINTENANCE_MODE
    const blockedBooking = await cust.request<{ code: string }>('/api/customer/bookings', {
      method: 'POST',
      body: {
        propertyId: 1,
        serviceId: 1,
        scheduledDate: '2026-12-28',
        timeSlot: '10:00 AM – 12:00 PM',
        paymentMethod: 'cash',
      },
    });
    assert.equal(blockedBooking.status, 503);
    assert.equal(blockedBooking.data.code, 'MAINTENANCE_MODE');

    const blockedSub = await cust.request<{ code: string }>('/api/customer/subscriptions', {
      method: 'POST',
      body: {
        propertyId: 1,
        planId: 1,
        paymentMethod: 'cash',
      },
    });
    assert.equal(blockedSub.status, 503);
    assert.equal(blockedSub.data.code, 'MAINTENANCE_MODE');

    const blockedReg = await anon.request<{ code: string }>('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Blocked Reg',
        email: `blocked.${Date.now()}@example.in`,
        phone: `98647${String(Date.now()).slice(-5)}`,
        password: 'Password123!',
      },
    });
    assert.equal(blockedReg.status, 503);
    assert.equal(blockedReg.data.code, 'MAINTENANCE_MODE');

    // Existing customer bookings & Super Admin maintenance endpoint remain accessible
    const custDash = await cust.request('/api/customer/overview');
    assert.equal(custDash.status, 200, 'Customer overview / existing bookings stay readable during maintenance');

    const adminGet = await admin.request<{ maintenance: { enabled: boolean } }>('/api/admin/maintenance');
    assert.equal(adminGet.status, 200);
    assert.equal(adminGet.data.maintenance.enabled, true);

    // Toggle maintenance OFF
    const offRes = await admin.request<{ maintenance: { enabled: boolean } }>('/api/admin/maintenance', {
      method: 'PUT',
      body: { enabled: false, message: '' },
    });
    assert.equal(offRes.status, 200);
    assert.equal(offRes.data.maintenance.enabled, false);
  } finally {
    resetDemoSmsStateForTests();
    await srv.close();
  }
}

function runMigrationAndUiChecks() {
  // Migration 015 safety & idempotency
  const mig015 = fs.readFileSync('database/migrations/015_fix_site_content_fk_types.sql', 'utf8');
  assert.ok(mig015.includes('information_schema.columns'));
  assert.ok(mig015.includes('information_schema.table_constraints'));
  assert.ok(mig015.includes('MODIFY COLUMN updated_by BIGINT UNSIGNED NULL'));
  assert.ok(mig015.includes('MODIFY COLUMN actor_id BIGINT UNSIGNED NULL'));
  assert.ok(mig015.includes('ON DELETE SET NULL'));
  assert.ok(mig015.includes('ADD COLUMN token_consumed_at DATETIME NULL'));
  const nonComment = mig015
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  assert.equal(/DROP\s+TABLE/i.test(nonComment), false, 'Migration 015 must not drop any table');

  // Client Firebase -> Fast2SMS fallback wired in AuthView
  const authView = fs.readFileSync('src/components/AuthView.tsx', 'utf8');
  assert.ok(authView.includes("otpSettings?.fallbackProvider === 'fast2sms'"));
  assert.ok(authView.includes('/api/auth/sms-otp/send'));

  // Maintenance screen & onboarding reopening wired in App.tsx
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.ok(appSrc.includes('maintenance'));
  assert.ok(appSrc.includes('WelcomeOverlay'));
}

async function main() {
  await runOtpProviderAudit();
  await runAccountDeletionAudit();
  await runMaintenanceHttpAudit();
  runMigrationAndUiChecks();
  console.log('All V3 Pre-Phase 3 Safety & Integration Audit tests passed!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
