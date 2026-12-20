import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  Home,
  Info,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { CityRecord, FirebaseAuthStatus, OtpSmsPublicStatus, SafeUser } from '../shared/types.ts';
import { apiFetch, ApiError } from '../lib/api.ts';
import {
  clearRecaptchaVerifier,
  hasClientFirebaseEnv,
  signInWithFirebaseGoogle,
  startFirebasePhoneOtp,
  type PendingPhoneOtpSession,
} from '../lib/firebaseClient.ts';
import { LanguageSwitcher, useI18n } from '../lib/i18n.tsx';
import {
  BrandMark,
  Button,
  DemoModeNotice,
  ErrorBanner,
  FilterSegmentedControl,
  FormField,
  SurfaceCard,
  inputClassName,
  selectClassName,
} from './ui/index.ts';

export type CustomerAuthMode = 'login' | 'register';

interface AuthViewProps {
  dataMode: 'live' | 'demo';
  cities: CityRecord[];
  defaultCityId: number | null;
  initialMode?: CustomerAuthMode;
  demoHints?: { customerEmail: string; note: string };
  firebaseAuth?: FirebaseAuthStatus;
  otpSettings?: OtpSmsPublicStatus;
  embedded?: boolean;
  onSkip?: () => void;
  onAuthenticated: (user: SafeUser) => void;
  onBack: () => void;
  onModeChange?: (mode: CustomerAuthMode) => void;
  onOpenProviderRegister: () => void;
  onOpenProfessionalPortal: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  dataMode,
  cities,
  defaultCityId,
  initialMode = 'login',
  demoHints,
  firebaseAuth,
  otpSettings,
  embedded = false,
  onSkip,
  onAuthenticated,
  onBack,
  onModeChange,
  onOpenProviderRegister,
  onOpenProfessionalPortal,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<CustomerAuthMode>(initialMode);
  const [step, setStep] = useState<'lookup' | 'not_found' | 'login' | 'register'>(
    initialMode === 'register' ? 'register' : 'lookup'
  );
  const [lookupInput, setLookupInput] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupMethods, setLookupMethods] = useState<{ password: boolean; otp: boolean; google: boolean } | null>(null);
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [loading, setLoading] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoNotice, setInfoNotice] = useState('');

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [emailOptional, setEmailOptional] = useState('');
  const [city, setCity] = useState(
    cities.find((c) => c.id === defaultCityId)?.name || cities[0]?.name || 'Dibrugarh'
  );
  const [isNri, setIsNri] = useState(false);

  // Real Firebase Phone OTP state (never fakes external SMS delivery)
  const [otpSession, setOtpSession] = useState<PendingPhoneOtpSession | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [firebasePhoneIdToken, setFirebasePhoneIdToken] = useState<string | null>(null);

  // Quick Firebase OTP sign-in state (in login tab)
  const [loginPhone, setLoginPhone] = useState('');
  const [loginOtpSession, setLoginOtpSession] = useState<PendingPhoneOtpSession | null>(null);
  const [loginOtpInput, setLoginOtpInput] = useState('');

  // Pending Google Sign-In requiring mobile OTP completion for new users
  const [pendingGoogleToken, setPendingGoogleToken] = useState<{
    idToken: string;
    email: string | null;
    displayName: string | null;
  } | null>(null);

  // Fast2SMS backend SMS OTP challenge state (when enabled by Super Admin)
  const [smsRegChallengeId, setSmsRegChallengeId] = useState<string | null>(null);
  const [smsRegToken, setSmsRegToken] = useState<string | null>(null);
  const [smsLoginChallengeId, setSmsLoginChallengeId] = useState<string | null>(null);

  const firebaseEnabled = Boolean(
    firebaseAuth?.enabled && hasClientFirebaseEnv() && (otpSettings?.firebaseEnabled ?? true)
  );
  const backendSmsEnabled = Boolean(otpSettings?.supportsBackendSmsOtp);
  const preferBackendSms = Boolean(
    backendSmsEnabled && (otpSettings?.primaryProvider === 'fast2sms' || !firebaseEnabled)
  );
  const anyOtpEnabled = firebaseEnabled || backendSmsEnabled;

  useEffect(() => {
    setMode(initialMode);
    setStep(initialMode === 'register' ? 'register' : 'lookup');
    setError('');
    setInfoNotice('');
  }, [initialMode]);

  useEffect(() => {
    return () => clearRecaptchaVerifier();
  }, []);

  const switchMode = (next: CustomerAuthMode) => {
    setMode(next);
    setStep(next === 'register' ? 'register' : 'lookup');
    setError('');
    setInfoNotice('');
    setPendingGoogleToken(null);
    onModeChange?.(next);
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoNotice('');
    const raw = lookupInput.trim();
    if (!raw) {
      setError('Please enter your mobile number or email address.');
      return;
    }
    setLookupLoading(true);
    try {
      const res = await apiFetch<{
        found: boolean;
        identifierType: 'email' | 'phone';
        normalizedIdentifier: string;
        methods: { password: boolean; otp: boolean; google: boolean };
      }>('/api/auth/lookup', {
        method: 'POST',
        body: JSON.stringify({ identifier: raw }),
      });
      setLookupMethods(res.methods);
      if (res.identifierType === 'phone') {
        setIdentifier(res.normalizedIdentifier);
        setLoginPhone(res.normalizedIdentifier);
        setPhone(res.normalizedIdentifier);
      } else {
        setIdentifier(res.normalizedIdentifier);
        setEmailOptional(res.normalizedIdentifier);
      }
      if (res.found) {
        setMode('login');
        setLoginMethod(res.methods.otp && !res.methods.password ? 'otp' : 'password');
        setStep('login');
      } else {
        setStep('not_found');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check account status.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleSendRegisterOtp = async () => {
    setError('');
    setInfoNotice('');
    setOtpSending(true);
    try {
      if (preferBackendSms) {
        const res = await apiFetch<{
          mode: 'backend_otp' | 'fallback_firebase';
          challengeId?: string;
          maskedPhone: string;
          message: string;
        }>('/api/auth/sms-otp/send', {
          method: 'POST',
          body: JSON.stringify({ phone, purpose: 'customer_register' }),
        });
        if (res.mode === 'backend_otp' && res.challengeId) {
          setSmsRegChallengeId(res.challengeId);
          setSmsRegToken(null);
          setOtpInput('');
          setInfoNotice(res.message);
          return;
        }
        if (!firebaseEnabled) {
          throw new Error('SMS provider unavailable and Firebase fallback is not configured.');
        }
      }
      try {
        const session = await startFirebasePhoneOtp(phone, 'gb-customer-recaptcha');
        setSmsRegChallengeId(null);
        setOtpSession(session);
        setOtpInput('');
        setFirebasePhoneIdToken(null);
        setInfoNotice(`6-digit SMS OTP requested for ${session.e164Phone} via Firebase.`);
      } catch (fbErr) {
        if (otpSettings?.fallbackProvider === 'fast2sms' && backendSmsEnabled) {
          const fbRes = await apiFetch<{
            mode: 'backend_otp' | 'fallback_firebase';
            challengeId?: string;
            message: string;
          }>('/api/auth/sms-otp/send', {
            method: 'POST',
            body: JSON.stringify({ phone, purpose: 'customer_register' }),
          });
          if (fbRes.mode === 'backend_otp' && fbRes.challengeId) {
            setSmsRegChallengeId(fbRes.challengeId);
            setOtpSession(null);
            setOtpInput('');
            setInfoNotice(`Firebase unavailable — ${fbRes.message}`);
            return;
          }
        }
        throw fbErr;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleConfirmRegisterOtp = async () => {
    if (!otpSession && !smsRegChallengeId) return;
    setError('');
    setOtpVerifying(true);
    try {
      if (smsRegChallengeId) {
        const res = await apiFetch<{ phoneVerificationToken: string }>('/api/auth/sms-otp/verify', {
          method: 'POST',
          body: JSON.stringify({
            challengeId: smsRegChallengeId,
            phone,
            otp: otpInput,
            purpose: 'customer_register',
          }),
        });
        setSmsRegToken(res.phoneVerificationToken);
        setSmsRegChallengeId(null);
        setOtpInput('');
        setInfoNotice('Mobile number verified via SMS OTP.');
        return;
      }
      if (!otpSession) return;
      const idToken = await otpSession.confirm(otpInput);
      setFirebasePhoneIdToken(idToken);
      setOtpSession(null);
      setOtpInput('');
      setInfoNotice('Mobile number verified with Firebase.');

      // If completing a new Google sign-in, immediately finalize backend auth
      if (pendingGoogleToken) {
        setLoading(true);
        const res = await apiFetch<{ user: SafeUser }>('/api/auth/firebase/customer', {
          method: 'POST',
          body: JSON.stringify({
            idToken: pendingGoogleToken.idToken,
            phoneIdToken: idToken,
            fullName: fullName.trim() || pendingGoogleToken.displayName || undefined,
            city,
            isNriOrOutstation: isNri,
          }),
        });
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setOtpVerifying(false);
      setLoading(false);
    }
  };

  const handleSendLoginOtp = async () => {
    setError('');
    setInfoNotice('');
    setOtpSending(true);
    try {
      if (preferBackendSms) {
        const res = await apiFetch<{
          mode: 'backend_otp' | 'fallback_firebase';
          challengeId?: string;
          maskedPhone: string;
          message: string;
        }>('/api/auth/sms-otp/send', {
          method: 'POST',
          body: JSON.stringify({ phone: loginPhone, purpose: 'customer_login' }),
        });
        if (res.mode === 'backend_otp' && res.challengeId) {
          setSmsLoginChallengeId(res.challengeId);
          setLoginOtpSession(null);
          setLoginOtpInput('');
          setInfoNotice(res.message);
          return;
        }
        if (!firebaseEnabled) {
          throw new Error('SMS provider unavailable and Firebase fallback is not configured.');
        }
      }
      try {
        const session = await startFirebasePhoneOtp(loginPhone, 'gb-customer-recaptcha');
        setSmsLoginChallengeId(null);
        setLoginOtpSession(session);
        setLoginOtpInput('');
        setInfoNotice(`6-digit login OTP requested for ${session.e164Phone}.`);
      } catch (fbErr) {
        if (otpSettings?.fallbackProvider === 'fast2sms' && backendSmsEnabled) {
          const fbRes = await apiFetch<{
            mode: 'backend_otp' | 'fallback_firebase';
            challengeId?: string;
            message: string;
          }>('/api/auth/sms-otp/send', {
            method: 'POST',
            body: JSON.stringify({ phone: loginPhone, purpose: 'customer_login' }),
          });
          if (fbRes.mode === 'backend_otp' && fbRes.challengeId) {
            setSmsLoginChallengeId(fbRes.challengeId);
            setLoginOtpSession(null);
            setLoginOtpInput('');
            setInfoNotice(`Firebase unavailable — ${fbRes.message}`);
            return;
          }
        }
        throw fbErr;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send login OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleConfirmLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginOtpSession && !smsLoginChallengeId) return;
    setError('');
    setLoading(true);
    try {
      if (smsLoginChallengeId) {
        const verified = await apiFetch<{ phoneVerificationToken: string }>('/api/auth/sms-otp/verify', {
          method: 'POST',
          body: JSON.stringify({
            challengeId: smsLoginChallengeId,
            phone: loginPhone,
            otp: loginOtpInput,
            purpose: 'customer_login',
          }),
        });
        const res = await apiFetch<{ user: SafeUser }>('/api/auth/sms-otp/customer-login', {
          method: 'POST',
          body: JSON.stringify({ phoneVerificationToken: verified.phoneVerificationToken }),
        });
        onAuthenticated(res.user);
        return;
      }
      if (!loginOtpSession) return;
      const idToken = await loginOtpSession.confirm(loginOtpInput);
      const res = await apiFetch<{ user: SafeUser }>('/api/auth/firebase/customer', {
        method: 'POST',
        body: JSON.stringify({ idToken, city }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setInfoNotice('');
    setGoogleLoading(true);
    try {
      const googleCred = await signInWithFirebaseGoogle();
      try {
        const res = await apiFetch<{ user: SafeUser }>('/api/auth/firebase/customer', {
          method: 'POST',
          body: JSON.stringify({
            idToken: googleCred.idToken,
            city,
            isNriOrOutstation: isNri,
          }),
        });
        onAuthenticated(res.user);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'VERIFIED_PHONE_REQUIRED') {
          setPendingGoogleToken(googleCred);
          if (googleCred.displayName && !fullName) setFullName(googleCred.displayName);
          if (googleCred.email && !emailOptional) setEmailOptional(googleCred.email);
          setMode('register');
          setStep('register');
          setInfoNotice(
            'Google account confirmed. Verify your 10-digit mobile number via OTP below to finish setting up your customer account.'
          );
          return;
        }
        throw err;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'register') {
      const digits = phone.replace(/\D/g, '');
      if (digits.length < 10) {
        setError('Please enter a valid 10-digit mobile number.');
        return;
      }
      if ((firebaseEnabled || backendSmsEnabled) && !firebasePhoneIdToken && !smsRegToken) {
        setError('Please verify your mobile number via SMS OTP first.');
        return;
      }
    }
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ user: SafeUser }>('/api/auth/customer/login', {
          method: 'POST',
          body: JSON.stringify({ email: identifier, password }),
        });
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ user: SafeUser }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            phone,
            email: emailOptional.trim() || undefined,
            password,
            city,
            isNriOrOutstation: isNri,
            ...(firebasePhoneIdToken ? { firebaseIdToken: firebasePhoneIdToken } : {}),
            ...(smsRegToken ? { smsVerificationToken: smsRegToken } : {}),
          }),
        });
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete your request.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={embedded ? 'flex flex-col' : 'min-h-screen bg-[#F4F6F9] text-[#0F172A] flex flex-col'}>
      {!embedded && <DemoModeNotice dataMode={dataMode} />}

      {!embedded && (
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0F2342] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t('nav.backHome')}
            </button>
            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden sm:block">
                <LanguageSwitcher compact />
              </div>
              <button type="button" onClick={onBack} aria-label="GharBondhu Home" className="shrink-0">
                <BrandMark />
              </button>
            </div>
          </div>
        </header>
      )}

      <main className={embedded ? 'w-full' : 'flex-1 flex items-center justify-center p-4 sm:p-8'}>
        <div className={embedded ? 'w-full max-w-lg mx-auto' : 'w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch'}>
          {/* Calm Editorial Light Summary Column (hidden in embedded mobile onboarding) */}
          <div className={embedded ? 'hidden' : 'lg:col-span-5 rounded-xl border border-slate-200 bg-white p-7 sm:p-8 flex flex-col justify-between'}>
            <div>
              <p className="text-xs font-semibold text-[#EA580C]">{t('auth.customerBadge')}</p>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#0F2342] text-balance">
                {t('auth.customerHeroTitle')}
              </h1>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                {t('auth.customerHeroBody')}
              </p>

              <ul className="mt-8 space-y-4 text-sm text-slate-700 border-t border-slate-100 pt-6">
                <li className="flex items-start gap-3">
                  <CalendarCheck className="h-4 w-4 text-[#EA580C] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t('how.step2Desc')}</span>
                </li>
                <li className="flex items-start gap-3">
                  <Home className="h-4 w-4 text-[#EA580C] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t('how.step3Desc')}</span>
                </li>
                <li className="flex items-start gap-3">
                  <ShieldCheck className="h-4 w-4 text-[#EA580C] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t('how.step4Desc')}</span>
                </li>
              </ul>
            </div>

            <div className="mt-8 border-t border-slate-100 pt-5 space-y-3 text-xs text-slate-600">
              <div className="flex items-center justify-between gap-3">
                <span>{t('auth.wantOfferServices')}</span>
                <button
                  type="button"
                  onClick={onOpenProviderRegister}
                  className="font-semibold text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap"
                >
                  {t('nav.becomeProvider')}
                </button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>{t('auth.staffQuestion')}</span>
                <button
                  type="button"
                  onClick={onOpenProfessionalPortal}
                  className="font-semibold text-[#0F2342] hover:underline whitespace-nowrap"
                >
                  {t('nav.portalLogin')}
                </button>
              </div>
            </div>
          </div>

          {/* Customer Login / Register Form */}
          <SurfaceCard className="lg:col-span-7 flex flex-col justify-center">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div>
                <h2 className="font-display text-xl font-bold text-[#0F2342]" style={{ color: 'var(--gb-primary, #0F2342)' }}>
                  {step === 'lookup'
                    ? 'Sign in / Continue'
                    : step === 'not_found'
                      ? 'Account Not Found'
                      : mode === 'login'
                        ? t('auth.signInTitle')
                        : t('auth.registerTitle')}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {step === 'lookup'
                    ? 'Enter your mobile number or email to continue.'
                    : step === 'not_found'
                      ? 'You are not registered yet. Register now to book services.'
                      : mode === 'login'
                        ? t('auth.signInSubtitle')
                        : t('auth.registerSubtitle')}
                </p>
              </div>
              <FilterSegmentedControl<CustomerAuthMode>
                ariaLabel="Customer authentication mode"
                value={mode}
                onChange={switchMode}
                options={[
                  { value: 'login', label: t('auth.signInTab') },
                  { value: 'register', label: t('auth.registerTab') },
                ]}
              />
            </div>

            {/* Invisible reCAPTCHA mount point for Firebase Phone OTP */}
            <div id="gb-customer-recaptcha" />

            {step === 'lookup' && (
              <form onSubmit={handleLookupSubmit} className="mt-6 space-y-4">
                <FormField label={t('auth.emailOrMobile')} htmlFor="cust-lookup" required>
                  <input
                    id="cust-lookup"
                    type="text"
                    required
                    autoFocus
                    autoComplete="username"
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    placeholder="+91 98640 00000 or email@example.com"
                    className={`${inputClassName} min-h-[48px]`}
                  />
                </FormField>

                {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  fullWidth
                  className="min-h-[48px]"
                  style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
                  disabled={lookupLoading}
                >
                  {lookupLoading ? 'Checking account…' : 'Continue'}
                </Button>

                {firebaseEnabled && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    fullWidth
                    className="min-h-[44px]"
                    disabled={googleLoading || lookupLoading}
                    onClick={handleGoogleSignIn}
                  >
                    {googleLoading ? 'Connecting Google…' : 'Continue with Google'}
                  </Button>
                )}

                {dataMode === 'demo' && demoHints && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                    <span>
                      Preview account: <code className="font-mono">{demoHints.customerEmail}</code> · Password:{' '}
                      <code className="font-mono">Demo@1234</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLookupInput(demoHints.customerEmail);
                        setIdentifier(demoHints.customerEmail);
                        setPassword('Demo@1234');
                        setMode('login');
                        setStep('login');
                        setError('');
                      }}
                      className="font-semibold text-[#0F2342] underline whitespace-nowrap"
                    >
                      Fill credentials
                    </button>
                  </div>
                )}
              </form>
            )}

            {step === 'not_found' && (
              <div className="mt-6 space-y-5">
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-5 text-center space-y-2">
                  <p className="font-display text-base font-bold text-[#0F2342]">
                    You are not registered yet. Register now.
                  </p>
                  <p className="text-xs text-slate-600">
                    No customer account found for <strong className="text-[#0F2342]">{identifier || lookupInput}</strong>.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    fullWidth
                    className="min-h-[48px]"
                    style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
                    onClick={() => {
                      setMode('register');
                      setStep('register');
                      setError('');
                    }}
                  >
                    Register now
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    fullWidth
                    className="min-h-[48px]"
                    onClick={() => {
                      setStep('lookup');
                      setError('');
                    }}
                  >
                    Use another mobile / email
                  </Button>
                </div>
              </div>
            )}

            {(step === 'login' || step === 'register') && (
              <>
                {step === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setStep('lookup');
                      setError('');
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0F2342]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Change mobile or email ({identifier})
                  </button>
                )}

            {anyOtpEnabled ? (
              <div className="mt-5 space-y-3">
                {firebaseEnabled && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    fullWidth
                    disabled={googleLoading || loading}
                    onClick={handleGoogleSignIn}
                  >
                    {googleLoading ? 'Connecting Google…' : 'Continue with Google'}
                  </Button>
                )}

                {mode === 'login' && (lookupMethods === null || lookupMethods.otp) && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs font-medium text-slate-500">Or sign in using</span>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setLoginMethod('password');
                          setError('');
                        }}
                        className={`rounded-md px-3 py-1 font-medium transition-colors ${
                          loginMethod === 'password'
                            ? 'bg-white text-[#0F2342] shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Password
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginMethod('otp');
                          setError('');
                        }}
                        className={`rounded-md px-3 py-1 font-medium transition-colors ${
                          loginMethod === 'otp'
                            ? 'bg-white text-[#0F2342] shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Mobile OTP
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-slate-600">
                <Info className="h-4 w-4 text-slate-500 mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  Live SMS OTP activates once Firebase or Fast2SMS is configured by the administrator. Password login and registration remain fully operational.
                </span>
              </div>
            )}

            {infoNotice && (
              <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                {infoNotice}
              </div>
            )}

            {mode === 'login' && loginMethod === 'otp' && anyOtpEnabled ? (
              <form onSubmit={handleConfirmLoginOtp} className="mt-5 space-y-4">
                <FormField label={t('auth.mobileNumber')} htmlFor="cust-login-phone" required>
                  <div className="flex gap-2">
                    <input
                      id="cust-login-phone"
                      type="tel"
                      required
                      value={loginPhone}
                      onChange={(e) => {
                        setLoginPhone(e.target.value);
                        setLoginOtpSession(null);
                        setSmsLoginChallengeId(null);
                      }}
                      placeholder="+91 98640 00000"
                      className={inputClassName}
                    />
                    <Button
                      type="button"
                      variant="navy"
                      size="sm"
                      disabled={otpSending}
                      onClick={handleSendLoginOtp}
                    >
                      {otpSending ? 'Sending…' : loginOtpSession || smsLoginChallengeId ? 'Resend OTP' : 'Send OTP'}
                    </Button>
                  </div>
                </FormField>

                {(loginOtpSession || smsLoginChallengeId) && (
                  <FormField label="6-Digit SMS OTP" htmlFor="cust-login-otp" required>
                    <input
                      id="cust-login-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={loginOtpInput}
                      onChange={(e) => setLoginOtpInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className={`${inputClassName} font-mono tracking-widest`}
                    />
                  </FormField>
                )}

                {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

                {(loginOtpSession || smsLoginChallengeId) && (
                  <Button type="submit" variant="primary" size="lg" fullWidth disabled={loading || loginOtpInput.length < 6}>
                    {loading ? 'Verifying…' : 'Verify & Sign In'}
                  </Button>
                )}
              </form>
            ) : (
              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                {mode === 'register' ? (
                  <>
                    <FormField label={t('auth.fullName')} htmlFor="cust-name" required>
                      <input
                        id="cust-name"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Your full name"
                        className={inputClassName}
                      />
                    </FormField>

                    <div className="space-y-2">
                      <FormField
                        label={t('auth.mobileNumber')}
                        htmlFor="cust-phone"
                        required
                        hint={
                          anyOtpEnabled
                            ? 'Verified via SMS OTP before account activation.'
                            : t('auth.mobileRequiredNote')
                        }
                      >
                        <div className="flex gap-2">
                          <input
                            id="cust-phone"
                            type="tel"
                            required
                            value={phone}
                            onChange={(e) => {
                              setPhone(e.target.value);
                              setFirebasePhoneIdToken(null);
                              setSmsRegToken(null);
                              setSmsRegChallengeId(null);
                              setOtpSession(null);
                            }}
                            placeholder="+91 98640 00000"
                            className={inputClassName}
                          />
                          {anyOtpEnabled && (
                            firebasePhoneIdToken || smsRegToken ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 shrink-0">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {t('auth.mobileVerified')}
                              </span>
                            ) : (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={otpSending}
                                onClick={handleSendRegisterOtp}
                              >
                                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                                {otpSending ? 'Sending…' : 'Send OTP'}
                              </Button>
                            )
                          )}
                        </div>
                      </FormField>

                      {(otpSession || smsRegChallengeId) && !firebasePhoneIdToken && !smsRegToken && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                          <p className="text-xs text-slate-600">
                            Enter the 6-digit SMS verification code sent to{' '}
                            <span className="font-mono font-semibold text-[#0F2342]">
                              {otpSession?.e164Phone || phone}
                            </span>.
                          </p>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={otpInput}
                              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                              placeholder="6-digit OTP"
                              className={`${inputClassName} font-mono tracking-widest`}
                            />
                            <Button
                              type="button"
                              variant="navy"
                              size="sm"
                              disabled={otpVerifying || otpInput.length < 6}
                              onClick={handleConfirmRegisterOtp}
                            >
                              {otpVerifying ? 'Checking…' : 'Confirm OTP'}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>

                    {!pendingGoogleToken && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <FormField label={t('auth.emailOptional')} htmlFor="cust-email-opt">
                          <input
                            id="cust-email-opt"
                            type="email"
                            autoComplete="email"
                            value={emailOptional}
                            onChange={(e) => setEmailOptional(e.target.value)}
                            placeholder="you@example.com"
                            className={inputClassName}
                          />
                        </FormField>
                        <FormField
                          label={t('auth.password')}
                          htmlFor="cust-password"
                          required
                          hint={t('auth.passwordHint')}
                        >
                          <input
                            id="cust-password"
                            type="password"
                            required
                            autoComplete="new-password"
                            minLength={8}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            className={inputClassName}
                          />
                        </FormField>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center pt-1">
                      <FormField label={t('auth.primaryCity')} htmlFor="cust-city">
                        <select
                          id="cust-city"
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className={selectClassName}
                        >
                          {cities.map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}, {c.stateName}
                            </option>
                          ))}
                          <option value="Other">Other City</option>
                        </select>
                      </FormField>
                      <label className="flex items-start gap-2.5 text-xs font-medium text-slate-700 sm:pt-5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isNri}
                          onChange={(e) => setIsNri(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0F2342] focus:ring-[#0F2342]"
                        />
                        <span>{t('auth.nriCheckbox')}</span>
                      </label>
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <FormField label={t('auth.emailOrMobile')} htmlFor="cust-identifier" required>
                      <input
                        id="cust-identifier"
                        type="text"
                        required
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="+91 98640 00000 or email"
                        className={inputClassName}
                      />
                    </FormField>
                    <FormField label={t('auth.password')} htmlFor="cust-password-login" required>
                      <input
                        id="cust-password-login"
                        type="password"
                        required
                        autoComplete="current-password"
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className={inputClassName}
                      />
                    </FormField>
                  </div>
                )}

                {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

                {!pendingGoogleToken && (
                  <Button type="submit" variant="primary" size="lg" fullWidth disabled={loading}>
                    {loading
                      ? t('booking.submitting')
                      : mode === 'login'
                        ? t('auth.signInBtn')
                        : t('auth.registerBtn')}
                  </Button>
                )}
              </form>
            )}

            {dataMode === 'demo' && demoHints && mode === 'login' && (
              <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                <span>
                  Preview account: <code className="font-mono">{demoHints.customerEmail}</code> · Password:{' '}
                  <code className="font-mono">Demo@1234</code>
                </span>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('password');
                      setIdentifier(demoHints.customerEmail);
                      setPassword('Demo@1234');
                      setError('');
                    }}
                    className="font-semibold text-[#0F2342] underline whitespace-nowrap"
                  >
                    Fill credentials
                  </button>
                </div>
              )}
              </>
            )}
            {embedded && onSkip && (
              <div className="mt-5 border-t border-slate-100 pt-4 text-center">
                <button
                  type="button"
                  onClick={onSkip}
                  className="min-h-[44px] w-full rounded-lg text-sm font-semibold text-slate-600 hover:text-[#0F2342] hover:bg-slate-50 transition-colors"
                >
                  Skip for now
                </button>
              </div>
            )}
          </SurfaceCard>
        </div>
      </main>
    </div>
  );
};
