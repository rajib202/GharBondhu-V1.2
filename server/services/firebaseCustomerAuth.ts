import type { AuthProviderType, SafeUser } from '../../src/shared/types.ts';
import { AppError } from '../utils/errors.ts';
import { normalizeIndianPhoneDigits } from './completionOtp.ts';
import { verifyFirebaseIdToken, type VerifiedFirebaseIdentity } from './firebaseAdmin.ts';

export interface FirebaseAuthStore {
  findUserByFirebaseUid(uid: string): Promise<(SafeUser & { passwordHash: string }) | null>;
  findUserByPhone(phone: string): Promise<(SafeUser & { passwordHash: string }) | null>;
  findUserByEmail(email: string): Promise<(SafeUser & { passwordHash: string }) | null>;
  linkFirebaseIdentity(
    userId: number,
    input: {
      firebaseUid: string;
      phone?: string | null;
      phoneVerified?: boolean;
      authProvider: AuthProviderType;
    }
  ): Promise<SafeUser | null>;
  registerCustomer(input: {
    fullName: string;
    email?: string;
    phone: string;
    password?: string;
    city?: string;
    isNriOrOutstation?: boolean;
    firebaseUid?: string | null;
    phoneVerified?: boolean;
    authProvider?: AuthProviderType;
  }): Promise<SafeUser>;
  logAuthEvent(input: {
    userId?: number | null;
    actorRole?: string | null;
    eventType: string;
    identifier?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    outcome: 'success' | 'failure' | 'blocked';
    reason?: string;
  }): Promise<void>;
}

export interface FirebaseCustomerAuthInput {
  idToken: string;
  phoneIdToken?: string;
  fullName?: string;
  email?: string;
  city?: string;
  isNriOrOutstation?: boolean;
}

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

function stripPassword<T extends SafeUser & { passwordHash?: string }>(user: T): SafeUser {
  const { passwordHash: _ignored, ...safeUser } = user;
  return safeUser;
}

function assertCustomerPortalAllowed(
  user: SafeUser,
  store: FirebaseAuthStore,
  identifier: string | null,
  meta?: RequestMeta
) {
  if (!user.isActive) {
    void store.logAuthEvent({
      userId: user.id,
      actorRole: user.role,
      eventType: 'firebase_customer_login',
      identifier,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      outcome: 'blocked',
      reason: 'Inactive account attempted Firebase customer sign-in.',
    });
    throw new AppError(403, 'This account is inactive. Please contact support.', 'ACCOUNT_INACTIVE');
  }
  if (user.role !== 'customer') {
    void store.logAuthEvent({
      userId: user.id,
      actorRole: user.role,
      eventType: 'firebase_customer_login',
      identifier,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      outcome: 'blocked',
      reason: `Non-customer role (${user.role}) rejected on customer Firebase login endpoint.`,
    });
    throw new AppError(
      403,
      'This account belongs to the Partner & Staff Portal. Please sign in through the Partner & Staff Portal.',
      'ROLE_PORTAL_MISMATCH'
    );
  }
}

export async function authenticateCustomerWithFirebase(
  store: FirebaseAuthStore,
  input: FirebaseCustomerAuthInput,
  meta?: RequestMeta
): Promise<{ user: SafeUser; created: boolean; linked: boolean }> {
  const identity: VerifiedFirebaseIdentity = await verifyFirebaseIdToken(input.idToken);

  let verifiedPhoneIdentity: VerifiedFirebaseIdentity | null = null;
  if (input.phoneIdToken && input.phoneIdToken.trim()) {
    verifiedPhoneIdentity = await verifyFirebaseIdToken(input.phoneIdToken);
    if (!verifiedPhoneIdentity.phoneNumber) {
      throw new AppError(
        400,
        'The supplied phone verification token does not contain a verified mobile number.',
        'PHONE_TOKEN_MISSING_NUMBER'
      );
    }
  }

  const effectivePhone =
    verifiedPhoneIdentity?.phoneNumber || identity.phoneNumber || null;
  const effectivePhoneDigits = effectivePhone ? normalizeIndianPhoneDigits(effectivePhone) : null;
  const auditIdentifier = effectivePhoneDigits || identity.email || identity.uid;

  // 1. Existing user matched by Firebase UID (prevent duplicate accounts & preserve role)
  const byUid = await store.findUserByFirebaseUid(identity.uid);
  if (byUid) {
    assertCustomerPortalAllowed(byUid, store, auditIdentifier, meta);
    let safeUser = stripPassword(byUid);
    if (effectivePhone && effectivePhoneDigits && !safeUser.phoneVerified) {
      const updated = await store.linkFirebaseIdentity(safeUser.id, {
        firebaseUid: identity.uid,
        phone: effectivePhone,
        phoneVerified: true,
        authProvider: identity.provider,
      });
      if (updated) safeUser = updated;
    }
    await store.logAuthEvent({
      userId: safeUser.id,
      actorRole: safeUser.role,
      eventType: 'firebase_customer_login',
      identifier: auditIdentifier,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      outcome: 'success',
      reason: `Signed in via ${identity.provider}.`,
    });
    return { user: safeUser, created: false, linked: false };
  }

  // 2. Match by verified phone number from Firebase token (safe identity linking)
  if (effectivePhoneDigits) {
    const byPhone = await store.findUserByPhone(effectivePhoneDigits);
    if (byPhone) {
      assertCustomerPortalAllowed(byPhone, store, auditIdentifier, meta);
      if (byPhone.firebaseUid && byPhone.firebaseUid !== identity.uid) {
        throw new AppError(
          409,
          'This mobile number is already linked to a different Firebase sign-in identity.',
          'FIREBASE_UID_CONFLICT'
        );
      }
      const linked = await store.linkFirebaseIdentity(byPhone.id, {
        firebaseUid: identity.uid,
        phone: effectivePhone,
        phoneVerified: true,
        authProvider: identity.provider,
      });
      const safeUser = linked || stripPassword(byPhone);
      await store.logAuthEvent({
        userId: safeUser.id,
        actorRole: safeUser.role,
        eventType: 'firebase_identity_linked',
        identifier: auditIdentifier,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        outcome: 'success',
        reason: `Linked ${identity.provider} identity to existing customer via verified mobile.`,
      });
      return { user: safeUser, created: false, linked: true };
    }
  }

  // 3. Match by verified email (e.g. Google Sign-In)
  if (identity.email && identity.emailVerified) {
    const byEmail = await store.findUserByEmail(identity.email);
    if (byEmail) {
      assertCustomerPortalAllowed(byEmail, store, auditIdentifier, meta);
      if (byEmail.firebaseUid && byEmail.firebaseUid !== identity.uid) {
        throw new AppError(
          409,
          'This email address is already linked to a different Firebase sign-in identity.',
          'FIREBASE_UID_CONFLICT'
        );
      }
      const linked = await store.linkFirebaseIdentity(byEmail.id, {
        firebaseUid: identity.uid,
        phone: effectivePhone,
        phoneVerified: Boolean(effectivePhoneDigits),
        authProvider: identity.provider,
      });
      const safeUser = linked || stripPassword(byEmail);
      await store.logAuthEvent({
        userId: safeUser.id,
        actorRole: safeUser.role,
        eventType: 'firebase_identity_linked',
        identifier: auditIdentifier,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        outcome: 'success',
        reason: `Linked ${identity.provider} identity to existing customer via verified email.`,
      });
      return { user: safeUser, created: false, linked: true };
    }
  }

  // 4. New customer registration — mobile MUST be verified in Firebase token
  if (!effectivePhone || !effectivePhoneDigits) {
    await store.logAuthEvent({
      userId: null,
      actorRole: 'customer',
      eventType: 'firebase_customer_register',
      identifier: auditIdentifier,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      outcome: 'blocked',
      reason: 'Google sign-in for new customer rejected until mobile number is verified via Firebase OTP.',
    });
    throw new AppError(
      422,
      'Please verify your 10-digit mobile number via OTP to complete your new customer registration.',
      'VERIFIED_PHONE_REQUIRED'
    );
  }

  const candidateEmail =
    (identity.emailVerified && identity.email) ||
    (input.email?.trim() ? input.email.trim().toLowerCase() : undefined);

  if (candidateEmail) {
    const emailConflict = await store.findUserByEmail(candidateEmail);
    if (emailConflict) {
      throw new AppError(
        409,
        'An account with this email already exists. Please sign in with your existing account to link mobile verification.',
        'DUPLICATE_EMAIL'
      );
    }
  }

  const cleanName = input.fullName?.trim() || identity.name?.trim() || 'GharBondhu Customer';
  const createdUser = await store.registerCustomer({
    fullName: cleanName.length >= 2 ? cleanName.slice(0, 120) : 'GharBondhu Customer',
    email: candidateEmail,
    phone: effectivePhone,
    city: input.city?.trim() || 'Dibrugarh',
    isNriOrOutstation: Boolean(input.isNriOrOutstation),
    firebaseUid: identity.uid,
    phoneVerified: true,
    authProvider: identity.provider,
  });

  await store.logAuthEvent({
    userId: createdUser.id,
    actorRole: 'customer',
    eventType: 'firebase_customer_register',
    identifier: effectivePhoneDigits,
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
    outcome: 'success',
    reason: `Registered new customer via ${identity.provider} with verified mobile.`,
  });

  return { user: createdUser, created: true, linked: false };
}

export async function linkVerifiedPhoneForUser(
  store: FirebaseAuthStore,
  actor: SafeUser,
  phoneIdToken: string,
  meta?: RequestMeta
): Promise<SafeUser> {
  const identity = await verifyFirebaseIdToken(phoneIdToken);
  if (!identity.phoneNumber) {
    throw new AppError(
      400,
      'Firebase token does not contain a verified phone number.',
      'PHONE_TOKEN_MISSING_NUMBER'
    );
  }
  const digits = normalizeIndianPhoneDigits(identity.phoneNumber);
  if (!digits) {
    throw new AppError(400, 'Verified phone number must be a valid 10-digit Indian mobile number.', 'INVALID_PHONE');
  }

  const updated = await store.linkFirebaseIdentity(actor.id, {
    firebaseUid: identity.uid,
    phone: identity.phoneNumber,
    phoneVerified: true,
    authProvider: identity.provider === 'firebase_other' ? 'firebase_phone' : identity.provider,
  });
  if (!updated) {
    throw new AppError(404, 'User account not found.', 'USER_NOT_FOUND');
  }

  await store.logAuthEvent({
    userId: actor.id,
    actorRole: actor.role,
    eventType: 'firebase_phone_linked',
    identifier: digits,
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
    outcome: 'success',
    reason: 'Verified and linked mobile number via Firebase Phone OTP.',
  });

  return updated;
}
