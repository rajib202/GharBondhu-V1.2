import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type Auth,
  type ConfirmationResult,
} from 'firebase/auth';

import type { FirebasePublicClientConfig } from '../shared/types.ts';

const BUILD_CLIENT_CONFIG: FirebasePublicClientConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
};

let runtimeClientConfig: FirebasePublicClientConfig | null = null;
let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let activeRecaptcha: RecaptchaVerifier | null = null;

function getEffectiveClientConfig(): FirebasePublicClientConfig {
  if (
    BUILD_CLIENT_CONFIG.apiKey &&
    BUILD_CLIENT_CONFIG.authDomain &&
    BUILD_CLIENT_CONFIG.projectId &&
    BUILD_CLIENT_CONFIG.appId
  ) {
    return BUILD_CLIENT_CONFIG;
  }
  return runtimeClientConfig || BUILD_CLIENT_CONFIG;
}

export function configureFirebaseClient(config?: FirebasePublicClientConfig | null): void {
  if (!config || !config.apiKey || !config.authDomain || !config.projectId || !config.appId) {
    return;
  }
  if (
    runtimeClientConfig?.apiKey !== config.apiKey ||
    runtimeClientConfig?.projectId !== config.projectId
  ) {
    runtimeClientConfig = config;
    cachedApp = null;
    cachedAuth = null;
  }
}

export function hasClientFirebaseEnv(): boolean {
  const cfg = getEffectiveClientConfig();
  return Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

function getFirebaseClientAuth(): Auth {
  const cfg = getEffectiveClientConfig();
  if (!hasClientFirebaseEnv()) {
    throw new Error(
      'Firebase client environment variables (VITE_FIREBASE_*) are not configured.'
    );
  }
  if (!cachedApp) {
    cachedApp = getApps().length ? getApp() : initializeApp(cfg);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  return cachedAuth;
}

export function formatIndianE164(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  let tenDigits = '';
  if (digits.length === 10) tenDigits = digits;
  else if (digits.length === 11 && digits.startsWith('0')) tenDigits = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith('91')) tenDigits = digits.slice(2);
  if (!/^[6-9]\d{9}$/.test(tenDigits)) {
    throw new Error('Enter a valid 10-digit Indian mobile number.');
  }
  return `+91${tenDigits}`;
}

function mapFirebaseClientError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Invalid mobile number format. Use a 10-digit Indian mobile number.';
    case 'auth/too-many-requests':
      return 'Too many OTP requests right now. Please wait a few minutes before retrying.';
    case 'auth/invalid-verification-code':
      return 'The 6-digit OTP code you entered is incorrect.';
    case 'auth/code-expired':
      return 'This OTP has expired. Request a new code.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Authentication Console yet.';
    case 'auth/billing-not-enabled':
    case 'auth/quota-exceeded':
      return 'Firebase SMS quota/billing is not enabled on the Firebase project.';
    default:
      return err instanceof Error && err.message
        ? err.message
        : 'Firebase authentication failed. Please try again.';
  }
}

export function clearRecaptchaVerifier() {
  if (activeRecaptcha) {
    try {
      activeRecaptcha.clear();
    } catch {
      // ignore cleanup error
    }
    activeRecaptcha = null;
  }
}

export interface PendingPhoneOtpSession {
  e164Phone: string;
  confirm: (otpCode: string) => Promise<string>;
}

export async function startFirebasePhoneOtp(
  rawPhone: string,
  recaptchaContainerId: string
): Promise<PendingPhoneOtpSession> {
  try {
    const auth = getFirebaseClientAuth();
    const e164Phone = formatIndianE164(rawPhone);
    clearRecaptchaVerifier();
    activeRecaptcha = new RecaptchaVerifier(auth, recaptchaContainerId, {
      size: 'invisible',
    });
    const confirmation: ConfirmationResult = await signInWithPhoneNumber(
      auth,
      e164Phone,
      activeRecaptcha
    );
    return {
      e164Phone,
      confirm: async (otpCode: string) => {
        try {
          const cred = await confirmation.confirm(otpCode.trim());
          return await cred.user.getIdToken(true);
        } catch (err) {
          throw new Error(mapFirebaseClientError(err));
        }
      },
    };
  } catch (err) {
    clearRecaptchaVerifier();
    throw new Error(mapFirebaseClientError(err));
  }
}

export async function signInWithFirebaseGoogle(): Promise<{
  idToken: string;
  email: string | null;
  displayName: string | null;
}> {
  try {
    const auth = getFirebaseClientAuth();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(auth, provider);
    const idToken = await cred.user.getIdToken(true);
    return {
      idToken,
      email: cred.user.email,
      displayName: cred.user.displayName,
    };
  } catch (err) {
    throw new Error(mapFirebaseClientError(err));
  }
}

export async function signOutFirebaseClient(): Promise<void> {
  if (!hasClientFirebaseEnv() || !cachedAuth) return;
  await signOut(cachedAuth).catch(() => {});
}
