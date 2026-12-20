import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  decryptSecretValue,
  encryptSecretValue,
  getAdminOtpSmsSettings,
  getMaintenanceStatus,
  getSmsDeliveryLogs,
  resetDemoSmsStateForTests,
  sendBackendSmsOtp,
  testSmsProviderConnection,
  updateAdminOtpSmsSettings,
  updateMaintenanceMode,
  verifyBackendPhoneVerificationToken,
  verifyBackendSmsOtp,
} from '../server/services/smsOtpService.ts';
import { deleteUserAccountSafely } from '../server/services/accountDeletionService.ts';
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
const areaManager: SafeUser = { ...superAdmin, id: 2, role: 'city_admin', fullName: 'Area Manager' };
const partner: SafeUser = { ...superAdmin, id: 3, role: 'partner', fullName: 'Partner' };
const customer: SafeUser = { ...superAdmin, id: 4, role: 'customer', fullName: 'Customer' };

async function run() {
  resetDemoSmsStateForTests();

  // 1. Secret encryption roundtrip
  const secretKey = 'test_fast2sms_secret_key_987654';
  const encrypted = encryptSecretValue(secretKey);
  assert.notEqual(encrypted, secretKey);
  assert.equal(decryptSecretValue(encrypted), secretKey);

  // 2. Super Admin-only RBAC on OTP/SMS settings, tests, logs, maintenance
  await assert.rejects(() => getAdminOtpSmsSettings(areaManager));
  await assert.rejects(() => getAdminOtpSmsSettings(partner));
  await assert.rejects(() => getAdminOtpSmsSettings(customer));
  await assert.rejects(() => getSmsDeliveryLogs(areaManager));
  await assert.rejects(() => testSmsProviderConnection(customer, { provider: 'fast2sms' }));
  await assert.rejects(() => updateMaintenanceMode(areaManager, { enabled: true, message: 'Maint' }));

  // 3. Invalid provider config rejection
  await assert.rejects(() =>
    updateAdminOtpSmsSettings(superAdmin, {
      firebaseEnabled: true,
      fast2smsEnabled: true,
      primaryProvider: 'fast2sms',
      fallbackProvider: 'fast2sms',
      fast2smsSenderId: 'GHRBND',
      fast2smsRoute: 'otp',
      fast2smsDltTemplateId: '',
      fast2smsEntityId: '',
      otpTtlMinutes: 10,
      otpMaxAttempts: 3,
      otpCooldownSeconds: 60,
    })
  );

  // 4. Save valid Fast2SMS primary + Firebase fallback; API key NEVER leaked
  const saved = await updateAdminOtpSmsSettings(superAdmin, {
    firebaseEnabled: true,
    fast2smsEnabled: true,
    primaryProvider: 'fast2sms',
    fallbackProvider: 'firebase',
    fast2smsApiKey: secretKey,
    fast2smsSenderId: 'GHRBND',
    fast2smsRoute: 'otp',
    fast2smsDltTemplateId: '',
    fast2smsEntityId: '',
    otpTtlMinutes: 10,
    otpMaxAttempts: 3,
    otpCooldownSeconds: 60,
  });
  assert.equal(saved.fast2smsHasApiKey, true);
  assert.equal(saved.fast2smsApiKeyMasked.endsWith('7654'), true);
  assert.equal(JSON.stringify(saved).includes(secretKey), false, 'Raw API key must never be returned');

  // 5. Fast2SMS backend SMS OTP lifecycle with mocked fetch (success + cooldown + replay + purpose binding)
  const okFetch = async () =>
    new Response(JSON.stringify({ return: true, request_id: 'f2s-req-123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const sent = await sendBackendSmsOtp(
    { phone: '+91 98640 12345', purpose: 'customer_login' },
    { fetchImpl: okFetch as typeof fetch, otpOverrideForTest: '482913' }
  );
  assert.equal(sent.mode, 'backend_otp');
  assert.equal(sent.provider, 'fast2sms');
  assert.ok(sent.challengeId);
  assert.equal(JSON.stringify(sent).includes('482913'), false, 'Plaintext OTP must never be returned');

  // Cooldown enforcement
  await assert.rejects(() =>
    sendBackendSmsOtp(
      { phone: '9864012345', purpose: 'customer_login' },
      { fetchImpl: okFetch as typeof fetch }
    )
  );

  // Wrong OTP rejected
  await assert.rejects(() =>
    verifyBackendSmsOtp({
      challengeId: sent.challengeId!,
      phone: '9864012345',
      otp: '111111',
      purpose: 'customer_login',
    })
  );

  // Correct OTP verifies and issues signed token
  const verified = await verifyBackendSmsOtp({
    challengeId: sent.challengeId!,
    phone: '9864012345',
    otp: '482913',
    purpose: 'customer_login',
  });
  assert.equal(verified.verified, true);
  const decoded = verifyBackendPhoneVerificationToken(verified.phoneVerificationToken, ['customer_login']);
  assert.equal(decoded.phoneDigits, '9864012345');

  // Token cannot be reused for wrong purpose
  assert.throws(() =>
    verifyBackendPhoneVerificationToken(verified.phoneVerificationToken, ['customer_register'])
  );

  // Replay rejected
  await assert.rejects(() =>
    verifyBackendSmsOtp({
      challengeId: sent.challengeId!,
      phone: '9864012345',
      otp: '482913',
      purpose: 'customer_login',
    })
  );

  // 6. Attempt lockout after max attempts (3)
  const sentLock = await sendBackendSmsOtp(
    { phone: '9864099999', purpose: 'customer_register' },
    { fetchImpl: okFetch as typeof fetch, otpOverrideForTest: '739154' }
  );
  for (let i = 0; i < 3; i++) {
    await assert.rejects(() =>
      verifyBackendSmsOtp({
        challengeId: sentLock.challengeId!,
        phone: '9864099999',
        otp: '000000',
        purpose: 'customer_register',
      })
    );
  }
  await assert.rejects(() =>
    verifyBackendSmsOtp({
      challengeId: sentLock.challengeId!,
      phone: '9864099999',
      otp: '739154',
      purpose: 'customer_register',
    })
  );

  // 7. Fast2SMS failure triggers Firebase fallback + redacts 6-digit codes from logs
  const failFetch = async () =>
    new Response(JSON.stringify({ return: false, message: 'Gateway rejected 482913 temporarily' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  const fallbackRes = await sendBackendSmsOtp(
    { phone: '9864055555', purpose: 'customer_login' },
    { fetchImpl: failFetch as typeof fetch, otpOverrideForTest: '482913', firebaseFallbackReadyOverrideForTest: true }
  );
  assert.equal(fallbackRes.mode, 'fallback_firebase');
  assert.equal(fallbackRes.provider, 'firebase');

  const logs = await getSmsDeliveryLogs(superAdmin);
  assert.ok(logs.length >= 4);
  assert.equal(JSON.stringify(logs).includes('482913'), false, 'Logs must never contain plaintext OTPs');
  assert.equal(JSON.stringify(logs).includes(secretKey), false, 'Logs must never contain API keys');
  assert.ok(logs.some((l) => l.outcome === 'fallback'));

  // 8. Maintenance mode toggle
  const maint = await updateMaintenanceMode(superAdmin, {
    enabled: true,
    message: 'Upgrading servers <script>alert(1)</script>',
  });
  assert.equal(maint.enabled, true);
  assert.equal(maint.message.includes('<script'), false);
  assert.equal((await getMaintenanceStatus()).enabled, true);

  // 9. Account deletion safeguards
  await assert.rejects(() =>
    deleteUserAccountSafely(superAdmin, { confirmationText: 'DELETE' })
  );
  await assert.rejects(() =>
    deleteUserAccountSafely(customer, { confirmationText: 'WRONG' })
  );

  // 10. UI invariants: 3-screen onboarding, Skip for now, no mobile welcome greeting, Super Admin gating
  const welcomeSrc = fs.readFileSync('src/components/WelcomeOverlay.tsx', 'utf8');
  assert.ok(welcomeSrc.includes('নমস্কাৰ'));
  assert.ok(welcomeSrc.includes('नमस्ते'));
  assert.ok(welcomeSrc.includes('Welcome'));
  assert.ok(welcomeSrc.includes('Skip for now'));
  assert.ok(welcomeSrc.includes('<AuthView'));
  assert.ok(welcomeSrc.includes('ONBOARDING_DONE_KEY'));

  const landingSrc = fs.readFileSync('src/components/LandingPage.tsx', 'utf8');
  assert.ok(landingSrc.includes('hidden sm:block font-display text-4xl'));
  assert.ok(landingSrc.includes('Welcome Guide'));

  const custSrc = fs.readFileSync('src/components/CustomerDashboard.tsx', 'utf8');
  assert.ok(custSrc.includes('hidden sm:block font-display text-lg font-bold'));
  assert.ok(custSrc.includes('Delete My Account'));
  assert.ok(custSrc.includes('/api/customer/properties/'));

  const adminSrc = fs.readFileSync('src/components/AdminDashboard.tsx', 'utf8');
  assert.ok(adminSrc.includes("tab === 'otp_sms' && isSuperAdmin"));

  // 11. Migration 014 is additive & idempotent
  const mig014 = fs.readFileSync('database/migrations/014_otp_sms_and_maintenance.sql', 'utf8');
  assert.ok(mig014.includes('CREATE TABLE IF NOT EXISTS otp_sms_settings'));
  assert.ok(mig014.includes('CREATE TABLE IF NOT EXISTS phone_otp_challenges'));
  assert.ok(mig014.includes('CREATE TABLE IF NOT EXISTS sms_delivery_logs'));
  assert.ok(mig014.includes('CREATE TABLE IF NOT EXISTS account_deletion_requests'));
  assert.ok(mig014.includes('INSERT IGNORE INTO otp_sms_settings'));
  const nonCommentSql = mig014
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.equal(/DROP\s+TABLE/i.test(nonCommentSql), false, 'Migration must not execute DROP TABLE');

  console.log('All V3 Phase 2 SMS/OTP, onboarding, mobile home & safeguard tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
