import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { FirebaseAuthStatus } from '../../src/shared/types.ts';
import {
  FIREBASE_ENV,
  HAS_FIREBASE_ADMIN_CERT,
  HAS_FIREBASE_CLIENT_ENV,
  HAS_FIREBASE_PROJECT,
} from '../config.ts';
import { AppError } from '../utils/errors.ts';

export interface VerifiedFirebaseIdentity {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  name: string | null;
  provider: 'firebase_phone' | 'firebase_google' | 'firebase_other';
  authTime: number;
  exp: number;
}

export type FirebaseTokenVerifier = (idToken: string) => Promise<VerifiedFirebaseIdentity>;

const FIREBASE_APP_NAME = 'gharbondhu-admin-auth';

let cachedApp: App | null = null;
let customVerifierForTests: FirebaseTokenVerifier | null = null;

/** Test hook to inject a deterministic verifier without requiring live Firebase credentials. */
export function __setFirebaseTokenVerifierForTests(verifier: FirebaseTokenVerifier | null) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test verifier override is forbidden in production.');
  }
  customVerifierForTests = verifier;
}

export function getFirebaseAuthStatus(): FirebaseAuthStatus {
  const projectConfigured = HAS_FIREBASE_PROJECT;
  const adminSdkConfigured = HAS_FIREBASE_ADMIN_CERT;
  const clientConfigured = HAS_FIREBASE_CLIENT_ENV;
  const enabled = projectConfigured && clientConfigured;

  const partialAdminCreds =
    Boolean(FIREBASE_ENV.clientEmail) !== Boolean(FIREBASE_ENV.privateKey);

  let note: string;
  if (enabled && adminSdkConfigured) {
    note =
      'Firebase Authentication is configured with Admin SDK credentials. Phone OTP depends on enabling Phone sign-in and billing/SMS quota in Firebase Console.';
  } else if (enabled && partialAdminCreds) {
    note =
      'Firebase token verification is active using projectId, but service account credentials are incomplete (provide both FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY to enable token revocation checks).';
  } else if (enabled) {
    note =
      'Firebase ID token verification is active using projectId. Set FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY to enable token revocation checks.';
  } else {
    note =
      'Firebase credentials are not yet configured. Set VITE_FIREBASE_* and FIREBASE_PROJECT_ID environment variables to activate real Firebase Phone OTP and Google sign-in.';
  }

  const apiKey = (process.env.VITE_FIREBASE_API_KEY || '').trim();
  const authDomain = (process.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
  const projectId = (process.env.VITE_FIREBASE_PROJECT_ID || FIREBASE_ENV.projectId || '').trim();
  const appId = (process.env.VITE_FIREBASE_APP_ID || '').trim();
  const storageBucket = (process.env.VITE_FIREBASE_STORAGE_BUCKET || '').trim();
  const messagingSenderId = (process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim();

  const clientConfig =
    enabled && apiKey && authDomain && projectId && appId
      ? {
          apiKey,
          authDomain,
          projectId,
          appId,
          ...(storageBucket ? { storageBucket } : {}),
          ...(messagingSenderId ? { messagingSenderId } : {}),
        }
      : undefined;

  return {
    enabled,
    phoneAuthEnabled: enabled,
    googleAuthEnabled: enabled,
    projectConfigured,
    adminSdkConfigured,
    smsDeliveryConfigured: false,
    note,
    ...(clientConfig ? { clientConfig } : {}),
  };
}

function getOrInitAdminApp(): App {
  if (cachedApp) return cachedApp;
  const existing = getApps().find((a) => a.name === FIREBASE_APP_NAME);
  if (existing) {
    cachedApp = existing;
    return cachedApp;
  }
  if (!FIREBASE_ENV.projectId) {
    throw new AppError(
      503,
      'Firebase Authentication is not configured on this server. Set FIREBASE_PROJECT_ID (and VITE_FIREBASE_* on the client).',
      'FIREBASE_NOT_CONFIGURED'
    );
  }
  if (HAS_FIREBASE_ADMIN_CERT) {
    cachedApp = initializeApp(
      {
        credential: cert({
          projectId: FIREBASE_ENV.projectId,
          clientEmail: FIREBASE_ENV.clientEmail,
          privateKey: FIREBASE_ENV.privateKey,
        }),
        projectId: FIREBASE_ENV.projectId,
      },
      FIREBASE_APP_NAME
    );
  } else {
    // Signature & expiry verification via verifyIdToken(token) works with projectId alone (no IAM needed).
    cachedApp = initializeApp(
      {
        projectId: FIREBASE_ENV.projectId,
      },
      FIREBASE_APP_NAME
    );
  }
  return cachedApp;
}

function mapDecodedToken(decoded: DecodedIdToken): VerifiedFirebaseIdentity {
  if (!decoded || typeof decoded.uid !== 'string' || !decoded.uid.trim()) {
    throw new AppError(401, 'Invalid Firebase identity token.', 'FIREBASE_TOKEN_INVALID');
  }
  if (FIREBASE_ENV.projectId) {
    const expectedIss = `https://securetoken.google.com/${FIREBASE_ENV.projectId}`;
    if (decoded.aud !== FIREBASE_ENV.projectId || decoded.iss !== expectedIss) {
      throw new AppError(401, 'Firebase token project mismatch.', 'FIREBASE_TOKEN_AUDIENCE_MISMATCH');
    }
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof decoded.exp === 'number' && decoded.exp <= nowSec) {
    throw new AppError(401, 'Your verification session has expired. Please verify again.', 'FIREBASE_TOKEN_EXPIRED');
  }
  const signInProvider = String(decoded.firebase?.sign_in_provider || '');
  const provider: VerifiedFirebaseIdentity['provider'] =
    signInProvider === 'phone'
      ? 'firebase_phone'
      : signInProvider === 'google.com'
        ? 'firebase_google'
        : 'firebase_other';

  return {
    uid: decoded.uid.trim(),
    email: typeof decoded.email === 'string' && decoded.email.trim() ? decoded.email.trim().toLowerCase() : null,
    emailVerified: Boolean(decoded.email_verified),
    phoneNumber:
      typeof decoded.phone_number === 'string' && decoded.phone_number.trim()
        ? decoded.phone_number.trim()
        : null,
    name: typeof decoded.name === 'string' && decoded.name.trim() ? decoded.name.trim() : null,
    provider,
    authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : nowSec,
    exp: typeof decoded.exp === 'number' ? decoded.exp : nowSec + 3600,
  };
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseIdentity> {
  const token = String(idToken || '').trim();
  if (!token || token.length < 20 || token.length > 8192) {
    throw new AppError(401, 'A valid Firebase ID token is required.', 'FIREBASE_TOKEN_MISSING');
  }

  if (customVerifierForTests) {
    const result = await customVerifierForTests(token);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!result?.uid) {
      throw new AppError(401, 'Invalid Firebase identity token.', 'FIREBASE_TOKEN_INVALID');
    }
    if (result.exp <= nowSec) {
      throw new AppError(401, 'Your verification session has expired. Please verify again.', 'FIREBASE_TOKEN_EXPIRED');
    }
    return result;
  }

  try {
    const app = getOrInitAdminApp();
    const auth = getAuth(app);
    // Only request revocation check when Admin service account credentials are provided.
    const decoded = await auth.verifyIdToken(token, HAS_FIREBASE_ADMIN_CERT);
    return mapDecodedToken(decoded);
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/id-token-expired') {
      throw new AppError(401, 'Your verification session has expired. Please sign in or verify again.', 'FIREBASE_TOKEN_EXPIRED');
    }
    if (code === 'auth/id-token-revoked') {
      throw new AppError(401, 'This authentication session has been revoked. Please sign in again.', 'FIREBASE_TOKEN_REVOKED');
    }
    if (code === 'auth/user-disabled') {
      throw new AppError(403, 'This account has been disabled.', 'FIREBASE_USER_DISABLED');
    }
    throw new AppError(401, 'Firebase authentication token could not be verified.', 'FIREBASE_TOKEN_INVALID');
  }
}
