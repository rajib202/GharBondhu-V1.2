import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { SafeUser, UserRole } from '../../src/shared/types.ts';
import { ADMIN_ENV, IS_PRODUCTION, SESSION_TTL_MS } from '../config.ts';
import { assertStoreAvailable, demoStore, getDataMode, mysqlStore } from '../db/index.ts';
import {
  type AuthRequest,
  authRateLimiter,
  clearSessionCookie,
  loginRateLimiter,
  requireAuth,
  setSessionCookie,
} from '../middleware/auth.ts';
import { canUserAccessUpload, parsePrivateUploadUrl } from '../middleware/upload.ts';
import { normalizeIndianPhoneDigits } from '../services/completionOtp.ts';
import { getFirebaseAuthStatus, verifyFirebaseIdToken } from '../services/firebaseAdmin.ts';
import {
  authenticateCustomerWithFirebase,
  linkVerifiedPhoneForUser,
} from '../services/firebaseCustomerAuth.ts';
import {
  deleteUserAccountSafely,
  getAccountDeletionEligibility,
} from '../services/accountDeletionService.ts';
import {
  consumeBackendPhoneVerificationToken,
  getMaintenanceStatus,
  getPublicOtpAndMaintenanceStatus,
  sendBackendSmsOtp,
  verifyBackendPhoneVerificationToken,
  verifyBackendSmsOtp,
} from '../services/smsOtpService.ts';
import { translateDatabaseError } from '../utils/errors.ts';

const router = Router();

// Precomputed dummy bcrypt hash so unknown-email logins take comparable CPU time.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);

const strongUserPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128)
  .regex(/[A-Za-z]/, 'Password must include at least one letter.')
  .regex(/\d/, 'Password must include at least one number.');

const strongAdminPassword = z
  .string()
  .min(10, 'Admin password must be at least 10 characters.')
  .max(128)
  .regex(/[A-Z]/, 'Admin password must include an uppercase letter.')
  .regex(/[a-z]/, 'Admin password must include a lowercase letter.')
  .regex(/\d/, 'Admin password must include a number.');

const loginSchema = z.object({
  email: z.string().trim().min(3).max(190),
  password: z.string().min(6).max(128),
  expectedRole: z.enum(['customer', 'partner', 'city_admin', 'admin']).optional(),
});

const registerCustomerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z
    .string()
    .trim()
    .max(190)
    .optional()
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid email address.'),
  phone: z
    .string()
    .trim()
    .min(10, 'Enter a valid 10-digit mobile number.')
    .max(24)
    .refine((v) => Boolean(normalizeIndianPhoneDigits(v)), 'Enter a valid 10-digit Indian mobile number.'),
  password: strongUserPassword,
  city: z.string().trim().max(80).optional(),
  isNriOrOutstation: z.boolean().optional(),
  firebaseIdToken: z.string().trim().min(20).max(8192).optional(),
  smsVerificationToken: z.string().trim().min(20).max(2048).optional(),
});

const registerPartnerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(190),
  phone: z
    .string()
    .trim()
    .min(8)
    .max(24)
    .refine((v) => Boolean(normalizeIndianPhoneDigits(v)), 'Enter a valid 10-digit Indian mobile number.'),
  password: strongUserPassword,
  primarySkill: z.string().trim().min(2).max(120),
  experienceYears: z.coerce.number().int().min(0).max(60),
  serviceArea: z.string().trim().min(2).max(220),
  cityId: z.coerce.number().int().positive().nullable().optional(),
  serviceAreaIds: z.array(z.coerce.number().int().positive()).max(30).optional(),
  serviceIds: z.array(z.coerce.number().int().positive()).max(30).optional(),
  idProofType: z.enum(['Aadhaar', 'PAN', 'Voter ID', 'Driving Licence']),
  idProofLast4: z.string().trim().min(4).max(8),
  bio: z.string().trim().max(500).default(''),
  profilePhotoUrl: z.string().trim().max(255).nullable().optional(),
  bankAccountName: z.string().trim().max(120).optional(),
  bankAccountLast4: z.string().trim().max(8).optional(),
  ifscCode: z.string().trim().max(20).optional(),
  upiId: z.string().trim().max(120).optional(),
  workingHours: z.string().trim().max(60).optional(),
  firebaseIdToken: z.string().trim().min(20).max(8192).optional(),
});

const firebaseCustomerSchema = z.object({
  idToken: z.string().trim().min(20).max(8192),
  phoneIdToken: z.string().trim().min(20).max(8192).optional(),
  fullName: z.string().trim().max(120).optional(),
  email: z
    .string()
    .trim()
    .max(190)
    .optional()
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid email address.'),
  city: z.string().trim().max(80).optional(),
  isNriOrOutstation: z.boolean().optional(),
});

const setupAdminSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(190),
  phone: z.string().trim().min(8).max(24),
  password: strongAdminPassword,
  setupToken: z.string().trim().max(256).optional(),
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().min(8).max(24).optional(),
  addressLine: z.string().trim().max(255).optional(),
  city: z.string().trim().max(80).optional(),
  pincode: z.string().trim().max(12).optional(),
  alternatePhone: z.string().trim().max(24).optional(),
  isNriOrOutstation: z.boolean().optional(),
  emergencyContact: z.string().trim().max(120).optional(),
  primarySkill: z.string().trim().max(120).optional(),
  experienceYears: z.coerce.number().int().min(0).max(60).optional(),
  serviceArea: z.string().trim().max(160).optional(),
  bio: z.string().trim().max(500).optional(),
  profilePhotoUrl: z.string().trim().max(255).nullable().optional(),
  bankAccountName: z.string().trim().max(120).optional(),
  bankAccountLast4: z.string().trim().max(8).optional(),
  ifscCode: z.string().trim().max(20).optional(),
  upiId: z.string().trim().max(120).optional(),
  workingHours: z.string().trim().max(60).optional(),
  availabilityStatus: z.enum(['available', 'busy', 'offline']).optional(),
  businessName: z.string().trim().max(140).optional(),
  idProofDocUrl: z.string().trim().max(255).nullable().optional(),
});

function handleError(res: Response, err: unknown) {
  const mapped = translateDatabaseError(err);
  return res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getAuthStore() {
  assertStoreAvailable();
  return mysqlStore || demoStore;
}

async function performLogin(req: AuthRequest, res: Response, forcedRole?: UserRole) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter a valid mobile number or email and password.' });
  }
  const store = getAuthStore();
  const requiredRole = forcedRole || parsed.data.expectedRole;
  const identifier = parsed.data.email.trim();
  const isEmail = identifier.includes('@');
  const found = isEmail
    ? await store.findUserByEmail(identifier)
    : await store.findUserByPhone(identifier);

  const hashToCheck = found ? found.passwordHash : DUMMY_PASSWORD_HASH;
  const passwordValid = await bcrypt.compare(parsed.data.password, hashToCheck);

  if (!found || !found.isActive || !passwordValid) {
    await store.logAuthEvent({
      userId: found?.id ?? null,
      actorRole: found?.role ?? requiredRole ?? null,
      eventType: `password_login_${requiredRole || 'any'}`,
      identifier,
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      outcome: 'failure',
      reason: !found ? 'Unknown identifier' : !found.isActive ? 'Inactive account' : 'Invalid password',
    });
    return res.status(401).json({ error: 'Invalid credentials. Check your mobile/email and password.' });
  }

  if (requiredRole) {
    const allowed =
      requiredRole === 'admin' && found.role === 'city_admin' ? true : found.role === requiredRole;
    if (!allowed) {
      await store.logAuthEvent({
        userId: found.id,
        actorRole: found.role,
        eventType: `password_login_${requiredRole}`,
        identifier,
        ipAddress: req.ip,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        outcome: 'blocked',
        reason: `Role ${found.role} rejected on ${requiredRole} portal.`,
      });
      const portalLabel =
        requiredRole === 'admin'
          ? 'Administrator'
          : requiredRole === 'city_admin'
            ? 'City Administrator'
            : requiredRole === 'partner'
              ? 'Service Provider'
              : 'Customer';
      return res.status(403).json({
        error: `This account is not authorized for the ${portalLabel} login portal.`,
      });
    }
  }

  const { passwordHash: _ignored, ...safeUser } = found;
  const sid = mysqlStore
    ? await mysqlStore.createSession(safeUser.id, SESSION_TTL_MS, req.ip, req.headers['user-agent'])
    : await demoStore.createSession(safeUser.id, SESSION_TTL_MS);

  await store.logAuthEvent({
    userId: safeUser.id,
    actorRole: safeUser.role,
    eventType: `password_login_${requiredRole || 'any'}`,
    identifier,
    ipAddress: req.ip,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    outcome: 'success',
    reason: 'Authenticated with password.',
  });

  setSessionCookie(req, res, sid);
  return res.json({ user: safeUser, dataMode: getDataMode() });
}

router.get('/status', async (req: AuthRequest, res) => {
  try {
    assertStoreAvailable();
    const mode = getDataMode();
    const hasAdmin = mysqlStore ? await mysqlStore.hasAdmin() : demoStore.hasAdmin();
    const envManagedAdmin = Boolean(ADMIN_ENV.email && ADMIN_ENV.password);
    // In production, web-based setup is only offered when ADMIN_SETUP_TOKEN is configured.
    const adminSetupRequired =
      !hasAdmin && !envManagedAdmin && (!IS_PRODUCTION || Boolean(ADMIN_ENV.setupToken));
    const adminSetupTokenRequired = Boolean(ADMIN_ENV.setupToken);

    const { otpSettings, maintenance } = await getPublicOtpAndMaintenanceStatus();

    res.json({
      dataMode: mode,
      adminSetupRequired,
      adminSetupTokenRequired,
      firebaseAuth: getFirebaseAuthStatus(),
      otpSettings,
      maintenance,
      user: req.user || null,
      ...(mode === 'demo'
        ? {
            demoHints: {
              customerEmail: 'ananya.baruah@example.in',
              partnerEmail: 'bikash.partner@example.in',
              cityAdminEmail: 'guwahati.admin@example.in',
              note: 'Preview uses multi-city Assam sample data until MySQL env vars are configured.',
            },
          }
        : {}),
    });
  } catch (err) {
    return handleError(res, err);
  }
});

router.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user, dataMode: getDataMode() });
});

const lookupIdentifierSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter a valid mobile number or email.').max(190),
});

/**
 * Streamlined customer account lookup (Master Spec V3 §6.2).
 * Rate-limited, normalized, and strictly scoped to active customer accounts so
 * staff/provider accounts are never revealed or exposed through customer lookup.
 */
router.post('/lookup', authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = lookupIdentifierSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid email or mobile number.' });
    }
    const raw = parsed.data.identifier.trim();
    const isEmail = raw.includes('@');
    let identifierType: 'email' | 'phone';
    let normalizedIdentifier: string;

    if (isEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      identifierType = 'email';
      normalizedIdentifier = raw.toLowerCase();
    } else {
      const digits = normalizeIndianPhoneDigits(raw);
      if (!digits) {
        return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number or email.' });
      }
      identifierType = 'phone';
      normalizedIdentifier = `+91${digits}`;
    }

    const store = getAuthStore();
    const found = isEmail
      ? await store.findUserByEmail(normalizedIdentifier)
      : await store.findUserByPhone(normalizedIdentifier);

    const firebaseStatus = getFirebaseAuthStatus();
    const { otpSettings } = await getPublicOtpAndMaintenanceStatus();
    const isActiveCustomer = Boolean(found && found.isActive && found.role === 'customer');
    const otpCapable = otpSettings.supportsFirebaseOtp || otpSettings.supportsBackendSmsOtp;

    return res.json({
      found: isActiveCustomer,
      identifierType,
      normalizedIdentifier,
      methods: {
        password: isActiveCustomer,
        otp: isActiveCustomer && otpCapable && identifierType === 'phone',
        google: firebaseStatus.enabled && otpSettings.firebaseEnabled,
      },
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// Explicitly block any public administrator registration attempts.
router.post(['/admin/register', '/register-admin'], (_req, res) => {
  return res.status(403).json({
    error: 'Public administrator registration is disabled. Use the one-time setup command or protected setup procedure.',
  });
});

// Protected one-time initial administrator setup:
// 1. Permanently locked once any admin account exists or ADMIN_EMAIL + ADMIN_PASSWORD are configured.
// 2. If ADMIN_SETUP_TOKEN is configured, caller must supply a matching token (constant-time check).
// 3. In production (NODE_ENV=production), web setup fails closed unless ADMIN_SETUP_TOKEN is set;
//    operators can always run `npm run admin:setup` directly on the server.
router.post('/setup-admin', authRateLimiter, async (req: AuthRequest, res) => {
  try {
    if (ADMIN_ENV.email && ADMIN_ENV.password) {
      return res.status(403).json({ error: 'Administrator account is already managed via environment variables.' });
    }
    const hasAdmin = mysqlStore ? await mysqlStore.hasAdmin() : demoStore.hasAdmin();
    if (hasAdmin) {
      return res.status(403).json({ error: 'Administrator setup is locked. An admin account already exists.' });
    }
    if (IS_PRODUCTION && !ADMIN_ENV.setupToken) {
      return res.status(403).json({
        error: 'Web-based admin setup is disabled in production without ADMIN_SETUP_TOKEN. Run `npm run admin:setup` on the server.',
      });
    }
    const parsed = setupAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid administrator setup details.' });
    }
    if (ADMIN_ENV.setupToken) {
      if (!parsed.data.setupToken || !timingSafeMatch(parsed.data.setupToken, ADMIN_ENV.setupToken)) {
        return res.status(403).json({ error: 'Invalid one-time admin setup token.' });
      }
    }

    const admin = mysqlStore
      ? await mysqlStore.createAdmin(parsed.data.fullName, parsed.data.email, parsed.data.phone, parsed.data.password)
      : await demoStore.createAdmin(parsed.data.fullName, parsed.data.email, parsed.data.phone, parsed.data.password);

    const sid = mysqlStore
      ? await mysqlStore.createSession(admin.id, SESSION_TTL_MS, req.ip, req.headers['user-agent'])
      : await demoStore.createSession(admin.id, SESSION_TTL_MS);

    setSessionCookie(req, res, sid);
    return res.status(201).json({ user: admin, dataMode: getDataMode() });
  } catch (err) {
    return handleError(res, err);
  }
});

// Unified login (supports optional expectedRole)
router.post('/login', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    return await performLogin(req, res);
  } catch (err) {
    return handleError(res, err);
  }
});

// Role-specific login endpoints
router.post('/customer/login', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    return await performLogin(req, res, 'customer');
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/partner/login', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    return await performLogin(req, res, 'partner');
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/admin/login', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    return await performLogin(req, res, 'admin');
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/city-admin/login', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    return await performLogin(req, res, 'city_admin');
  } catch (err) {
    return handleError(res, err);
  }
});

// Firebase Customer Auth (Phone OTP or Google Sign-In; strictly role='customer', server-verified ID token)
router.post('/firebase/customer', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = firebaseCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid Firebase authentication token is required.' });
    }
    const store = getAuthStore();
    const result = await authenticateCustomerWithFirebase(store, parsed.data, {
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });

    const sid = mysqlStore
      ? await mysqlStore.createSession(result.user.id, SESSION_TTL_MS, req.ip, req.headers['user-agent'])
      : await demoStore.createSession(result.user.id, SESSION_TTL_MS);

    setSessionCookie(req, res, sid);
    return res.status(result.created ? 201 : 200).json({
      user: result.user,
      created: result.created,
      linked: result.linked,
      dataMode: getDataMode(),
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// Authenticated user mobile verification via Firebase Phone OTP
router.post('/firebase/link-phone', requireAuth, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = z.object({ idToken: z.string().trim().min(20).max(8192) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid Firebase phone verification token is required.' });
    }
    const updated = await linkVerifiedPhoneForUser(getAuthStore(), req.user!, parsed.data.idToken, {
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });
    return res.json({ user: updated });
  } catch (err) {
    return handleError(res, err);
  }
});

// Backend SMS OTP (Fast2SMS provider abstraction with optional Firebase fallback)
router.post('/sms-otp/send', authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        phone: z.string().trim().min(10).max(24),
        purpose: z.enum(['customer_login', 'customer_register', 'phone_verify']),
        idempotencyKey: z.string().trim().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number and purpose.' });
    }
    const result = await sendBackendSmsOtp({
      phone: parsed.data.phone,
      purpose: parsed.data.purpose,
      ipAddress: req.ip,
      actorId: req.user?.id ?? null,
      idempotencyKey: parsed.data.idempotencyKey ?? null,
    });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/sms-otp/verify', authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        challengeId: z.string().trim().min(10).max(64),
        phone: z.string().trim().min(10).max(24),
        otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP.'),
        purpose: z.enum(['customer_login', 'customer_register', 'phone_verify']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OTP details.' });
    }
    const verified = await verifyBackendSmsOtp(parsed.data);
    return res.json(verified);
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/sms-otp/customer-login', loginRateLimiter, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        phoneVerificationToken: z.string().trim().min(20).max(2048),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid verified mobile token is required.' });
    }
    const verified = verifyBackendPhoneVerificationToken(parsed.data.phoneVerificationToken, ['customer_login']);
    await consumeBackendPhoneVerificationToken(verified.challengeId);
    const store = getAuthStore();
    const found = await store.findUserByPhone(`+91${verified.phoneDigits}`);
    if (!found || !found.isActive || found.role !== 'customer') {
      return res.status(403).json({
        error: 'No active customer account found for this mobile number. Please register first.',
      });
    }
    const { passwordHash: _ignored, ...safeUser } = found;
    const sid = mysqlStore
      ? await mysqlStore.createSession(safeUser.id, SESSION_TTL_MS, req.ip, req.headers['user-agent'])
      : await demoStore.createSession(safeUser.id, SESSION_TTL_MS);

    await store.logAuthEvent({
      userId: safeUser.id,
      actorRole: 'customer',
      eventType: 'sms_otp_login_customer',
      identifier: verified.phoneDigits,
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      outcome: 'success',
      reason: `Authenticated via ${verified.provider} SMS OTP.`,
    });

    setSessionCookie(req, res, sid);
    return res.json({ user: safeUser, dataMode: getDataMode() });
  } catch (err) {
    return handleError(res, err);
  }
});

// Live account deletion eligibility check (distinct checks for customers vs providers)
router.get('/account/deletion-eligibility', requireAuth, async (req: AuthRequest, res) => {
  try {
    const eligibility = await getAccountDeletionEligibility(req.user!);
    return res.json({ eligibility });
  } catch (err) {
    return handleError(res, err);
  }
});

// Self-service account deletion/anonymization (preserves booking/financial ledger integrity)
router.post('/account/delete', requireAuth, authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        password: z.string().max(128).optional(),
        confirmationText: z.string().trim().max(20),
        reason: z.string().trim().max(380).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid account deletion request.' });
    }
    const result = await deleteUserAccountSafely(req.user!, parsed.data);
    clearSessionCookie(req, res);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// Customer registration (always assigns role='customer'; never trusts client verification flags)
router.post('/register', authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = registerCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete all fields.' });
    }

    const maintenance = await getMaintenanceStatus();
    if (maintenance.enabled) {
      return res.status(503).json({
        error: maintenance.message || 'GharBondhu is currently undergoing scheduled maintenance.',
        code: 'MAINTENANCE_MODE',
      });
    }

    let firebaseUid: string | null = null;
    let phoneVerified = false;
    let authProvider: 'password' | 'firebase_phone' = 'password';

    if (parsed.data.firebaseIdToken) {
      const identity = await verifyFirebaseIdToken(parsed.data.firebaseIdToken);
      const tokenDigits = identity.phoneNumber ? normalizeIndianPhoneDigits(identity.phoneNumber) : null;
      const inputDigits = normalizeIndianPhoneDigits(parsed.data.phone);
      if (!tokenDigits || tokenDigits !== inputDigits) {
        return res.status(400).json({
          error: 'Verified Firebase phone number must match the mobile number entered on the registration form.',
          code: 'PHONE_MISMATCH',
        });
      }
      firebaseUid = identity.uid;
      phoneVerified = true;
      authProvider = 'firebase_phone';
    } else if (parsed.data.smsVerificationToken) {
      const verified = verifyBackendPhoneVerificationToken(parsed.data.smsVerificationToken, ['customer_register']);
      const inputDigits = normalizeIndianPhoneDigits(parsed.data.phone);
      if (!inputDigits || verified.phoneDigits !== inputDigits) {
        return res.status(400).json({
          error: 'Verified mobile number must match the mobile number entered on the registration form.',
          code: 'PHONE_MISMATCH',
        });
      }
      await consumeBackendPhoneVerificationToken(verified.challengeId);
      phoneVerified = true;
    }

    const user = await getAuthStore().registerCustomer({
      fullName: parsed.data.fullName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      password: parsed.data.password,
      city: parsed.data.city,
      isNriOrOutstation: parsed.data.isNriOrOutstation,
      firebaseUid,
      phoneVerified,
      authProvider,
    });

    await getAuthStore().logAuthEvent({
      userId: user.id,
      actorRole: 'customer',
      eventType: 'customer_register',
      identifier: normalizeIndianPhoneDigits(parsed.data.phone),
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      outcome: 'success',
      reason: phoneVerified ? 'Customer registered with Firebase-verified mobile.' : 'Customer registered with password (mobile unverified).',
    });

    const sid = mysqlStore
      ? await mysqlStore.createSession(user.id, SESSION_TTL_MS, req.ip, req.headers['user-agent'])
      : await demoStore.createSession(user.id, SESSION_TTL_MS);

    setSessionCookie(req, res, sid);
    return res.status(201).json({ user, dataMode: getDataMode() });
  } catch (err) {
    return handleError(res, err);
  }
});

// Partner registration (always assigns role='partner' and approvalStatus='pending')
router.post('/partner-register', authRateLimiter, async (req: AuthRequest, res) => {
  try {
    const parsed = registerPartnerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete all partner details.' });
    }
    if (parsePrivateUploadUrl(parsed.data.profilePhotoUrl).isUploadPath) {
      return res.status(403).json({ error: 'Private upload URLs cannot be attached during unauthenticated registration.' });
    }

    let firebaseUid: string | null = null;
    let phoneVerified = false;
    let authProvider: 'password' | 'firebase_phone' = 'password';

    if (parsed.data.firebaseIdToken) {
      const identity = await verifyFirebaseIdToken(parsed.data.firebaseIdToken);
      const tokenDigits = identity.phoneNumber ? normalizeIndianPhoneDigits(identity.phoneNumber) : null;
      const inputDigits = normalizeIndianPhoneDigits(parsed.data.phone);
      if (!tokenDigits || tokenDigits !== inputDigits) {
        return res.status(400).json({
          error: 'Verified Firebase phone number must match the mobile number entered on the provider form.',
          code: 'PHONE_MISMATCH',
        });
      }
      firebaseUid = identity.uid;
      phoneVerified = true;
      authProvider = 'firebase_phone';
    }

    const user = await getAuthStore().registerPartner({
      ...parsed.data,
      firebaseUid,
      phoneVerified,
      authProvider,
    });

    await getAuthStore().logAuthEvent({
      userId: user.id,
      actorRole: 'partner',
      eventType: 'partner_register',
      identifier: normalizeIndianPhoneDigits(parsed.data.phone),
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      outcome: 'success',
      reason: phoneVerified ? 'Provider registered with Firebase-verified mobile.' : 'Provider registered with pending approval.',
    });

    const sid = mysqlStore
      ? await mysqlStore.createSession(user.id, SESSION_TTL_MS, req.ip, req.headers['user-agent'])
      : await demoStore.createSession(user.id, SESSION_TTL_MS);

    setSessionCookie(req, res, sid);
    return res.status(201).json({ user, dataMode: getDataMode() });
  } catch (err) {
    return handleError(res, err);
  }
});

router.post('/logout', async (req: AuthRequest, res) => {
  try {
    if (req.sessionId) {
      if (mysqlStore) await mysqlStore.deleteSession(req.sessionId);
      else await demoStore.deleteSession(req.sessionId);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  } catch (err) {
    return handleError(res, err);
  }
});

function checkStoreUploadAccess(actor: SafeUser, uploadUrl: string) {
  return mysqlStore ? mysqlStore.checkUploadAccess(actor, uploadUrl) : demoStore.checkUploadAccess(actor, uploadUrl);
}

function checkStoreUploadOwner(uploadUrl: string) {
  return mysqlStore ? mysqlStore.getUploadOwner(uploadUrl) : demoStore.getUploadOwner(uploadUrl);
}

router.put('/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid profile details.' });
    }
    const allowedPhoto = await canUserAccessUpload(
      req.user!,
      parsed.data.profilePhotoUrl,
      checkStoreUploadAccess,
      checkStoreUploadOwner
    );
    if (!allowedPhoto) {
      return res.status(403).json({ error: 'You do not have permission to attach this profile photo.' });
    }
    const allowedIdDoc = await canUserAccessUpload(
      req.user!,
      parsed.data.idProofDocUrl,
      checkStoreUploadAccess,
      checkStoreUploadOwner
    );
    if (!allowedIdDoc) {
      return res.status(403).json({ error: 'You do not have permission to attach this ID document.' });
    }
    const updated = mysqlStore
      ? await mysqlStore.updateProfile(req.user!, parsed.data)
      : demoStore.updateProfile(req.user!.id, parsed.data);
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: updated });
  } catch (err) {
    return handleError(res, err);
  }
});

export default router;
