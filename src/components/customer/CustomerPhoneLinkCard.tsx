import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, ShieldCheck, Smartphone } from 'lucide-react';
import type { SafeUser } from '../../shared/types.ts';
import {
  clearRecaptchaVerifier,
  hasClientFirebaseEnv,
  startFirebasePhoneOtp,
  type PendingPhoneOtpSession,
} from '../../lib/firebaseClient.ts';
import {
  Button,
  ErrorBanner,
  FormField,
  NoticeBanner,
  SurfaceCard,
  inputClassName,
} from '../ui/index.ts';

interface Props {
  user: SafeUser;
  onUserUpdated: (user: SafeUser) => void;
}

const RECAPTCHA_CONTAINER_ID = 'gb-customer-phone-link-recaptcha';

export function CustomerPhoneLinkCard({ user, onUserUpdated }: Props) {
  const [phoneInput, setPhoneInput] = useState(user.phone || '');
  const [otpCode, setOtpCode] = useState('');
  const [confirmation, setConfirmation] = useState<PendingPhoneOtpSession | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [firebaseReady, setFirebaseReady] = useState(hasClientFirebaseEnv());

  useEffect(() => {
    setFirebaseReady(hasClientFirebaseEnv());
    return () => {
      clearRecaptchaVerifier();
    };
  }, []);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!firebaseReady) {
      setError('Firebase Phone OTP is not configured in this environment. Your password login remains active.');
      return;
    }
    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length < 10) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    setSending(true);
    try {
      const result = await startFirebasePhoneOtp(phoneInput, RECAPTCHA_CONTAINER_ID);
      setConfirmation(result);
      setNotice('OTP sent to your mobile number. Enter the 6-digit code below to verify and link it.');
    } catch (err) {
      clearRecaptchaVerifier();
      const msg = err instanceof Error ? err.message : 'Unable to send verification OTP.';
      setError(msg);
    } finally {
      setSending(false);
    }
  };

  const handleVerifyAndLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation) return;
    setError('');
    setNotice('');
    const code = otpCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit OTP code received via SMS.');
      return;
    }
    setVerifying(true);
    try {
      const idToken = await confirmation.confirm(code);
      const res = await fetch('/api/auth/firebase/link-phone', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'GharBondhu',
        },
        body: JSON.stringify({ idToken }),
      });
      const data = (await res.json()) as { user?: SafeUser; error?: string; code?: string };
      if (!res.ok) {
        if (res.status === 409) {
          throw new Error(data.error || 'This phone number is already linked to another GharBondhu account.');
        }
        throw new Error(data.error || 'Unable to link verified phone number.');
      }
      setConfirmation(null);
      setOtpCode('');
      clearRecaptchaVerifier();
      setNotice('Mobile number verified and linked. Your existing email & password login continues to work.');
      if (data.user) {
        onUserUpdated(data.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed. Check the OTP and try again.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <SurfaceCard className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-base font-bold text-[#0F2342]">
          <Smartphone className="h-5 w-5 text-[#E8832A]" />
          Mobile Number Verification (Firebase OTP)
        </h3>
        {user.phoneVerified ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" /> Verified
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
            <ShieldCheck className="h-3.5 w-3.5" /> Unverified
          </span>
        )}
      </div>

      <p className="text-xs text-slate-600">
        {user.phoneVerified
          ? `Your verified mobile number (${user.phone}) is linked for faster OTP sign-in and booking alerts. Your password login stays active.`
          : 'Verify your mobile number via SMS OTP to enable one-tap phone sign-in. Your existing password login remains active.'}
      </p>

      {!firebaseReady && (
        <NoticeBanner tone="warning">
          Firebase Phone Authentication is not configured in this environment. You can still update your password and sign in with email & password normally.
        </NoticeBanner>
      )}

      {error && <ErrorBanner message={error} />}
      {notice && <NoticeBanner tone="success">{notice}</NoticeBanner>}

      <div id={RECAPTCHA_CONTAINER_ID} />

      {!confirmation ? (
        <form onSubmit={handleSendOtp} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <FormField label={user.phoneVerified ? 'Update / Re-verify Mobile Number' : 'Mobile Number'} required>
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="10-digit mobile number"
                className={inputClassName}
                disabled={sending || !firebaseReady}
                required
              />
            </FormField>
          </div>
          <Button type="submit" disabled={sending || !firebaseReady}>
            {sending ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Sending OTP...
              </>
            ) : (
              'Send Verification OTP'
            )}
          </Button>
        </form>
      ) : (
        <form onSubmit={handleVerifyAndLink} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[180px] flex-1">
            <FormField label={`Enter 6-digit OTP sent to ${phoneInput}`} required>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit OTP"
                className={inputClassName}
                disabled={verifying}
                required
              />
            </FormField>
          </div>
          <Button type="submit" disabled={verifying || otpCode.length !== 6}>
            {verifying ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Verifying...
              </>
            ) : (
              'Verify & Link Number'
            )}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={verifying}
            onClick={() => {
              setConfirmation(null);
              setOtpCode('');
              clearRecaptchaVerifier();
            }}
          >
            Cancel
          </Button>
        </form>
      )}
    </SurfaceCard>
  );
}
