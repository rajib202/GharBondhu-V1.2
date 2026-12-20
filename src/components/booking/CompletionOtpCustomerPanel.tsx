import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Copy, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type {
  BookingRecord,
  CompletionOtpAuditEntry,
  CustomerCompletionOtpPayload,
} from '../../shared/types.ts';
import { apiFetch, formatDateTimeShort } from '../../lib/api.ts';
import { Button, NoticeBanner, inputClassName } from '../ui/index.ts';

interface CompletionOtpCustomerPanelProps {
  booking: BookingRecord;
  onUpdated: () => Promise<void> | void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}

export const CompletionOtpCustomerPanel: React.FC<CompletionOtpCustomerPanelProps> = ({
  booking,
  onUpdated,
  onNotify,
  onError,
}) => {
  const [payload, setPayload] = useState<CustomerCompletionOtpPayload | null>(null);
  const [loadingOtp, setLoadingOtp] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEntries, setAuditEntries] = useState<CompletionOtpAuditEntry[] | null>(null);

  const summary = booking.completionOtp;
  const shouldFetchOtp =
    booking.status === 'In Progress' &&
    Boolean(summary && ['active', 'locked', 'expired'].includes(summary.status));

  const fetchCustomerOtp = useCallback(async () => {
    if (!shouldFetchOtp) return;
    setLoadingOtp(true);
    try {
      const res = await apiFetch<{ completionOtp: CustomerCompletionOtpPayload }>(
        `/api/customer/bookings/${booking.id}/completion-otp`
      );
      setPayload(res.completionOtp);
      if (res.completionOtp.otpCode && !otpInput) {
        setOtpInput(res.completionOtp.otpCode);
      }
    } catch {
      // ignore passive fetch errors
    } finally {
      setLoadingOtp(false);
    }
  }, [booking.id, shouldFetchOtp, otpInput]);

  useEffect(() => {
    fetchCustomerOtp();
  }, [fetchCustomerOtp]);

  const handleLoadAudit = async () => {
    if (!auditOpen && auditEntries === null) {
      try {
        const res = await apiFetch<{ audit: CompletionOtpAuditEntry[] }>(
          `/api/bookings/${booking.id}/completion-otp/audit`
        );
        setAuditEntries(res.audit);
      } catch {
        setAuditEntries([]);
      }
    }
    setAuditOpen((prev) => !prev);
  };

  const handleCopyOtp = () => {
    if (!payload?.otpCode || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(payload.otpCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  const handleConfirmInApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = otpInput.trim();
    if (!/^\d{6}$/.test(clean)) {
      onError('Enter the 6-digit completion OTP shown above.');
      return;
    }
    setConfirming(true);
    try {
      await apiFetch(`/api/customer/bookings/${booking.id}/completion-otp/confirm`, {
        method: 'POST',
        body: JSON.stringify({ otpCode: clean }),
      });
      onNotify(`Booking ${booking.bookingCode} verified and marked Completed.`);
      await onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to confirm completion OTP.');
      await fetchCustomerOtp();
    } finally {
      setConfirming(false);
    }
  };

  if (booking.status !== 'In Progress' && !summary) {
    return null;
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
          <p className="text-xs font-bold text-[#0F2342]">
            Job Completion OTP Verification
          </p>
        </div>
        {summary && (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              summary.status === 'verified'
                ? 'bg-emerald-100 text-emerald-800'
                : summary.status === 'active'
                  ? 'bg-amber-100 text-amber-800'
                  : summary.status === 'locked'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-slate-200 text-slate-700'
            }`}
          >
            {summary.status === 'verified' && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
            {summary.status === 'locked' && <Lock className="h-3 w-3" aria-hidden="true" />}
            {summary.status === 'active'
              ? 'Active — Awaiting Verification'
              : summary.status === 'verified'
                ? 'Verified & Completed'
                : summary.status === 'locked'
                  ? 'Locked After Failed Attempts'
                  : summary.status === 'expired'
                    ? 'Expired'
                    : summary.status}
          </span>
        )}
      </div>

      {booking.status === 'In Progress' && !summary && (
        <p className="text-xs text-slate-600 leading-relaxed">
          Once the service provider finishes work and uploads Before &amp; After photos, your 6-digit completion OTP will appear here for safe in-app confirmation.
        </p>
      )}

      {loadingOtp && !payload && (
        <p className="text-xs text-slate-500">Loading your completion OTP…</p>
      )}

      {booking.status === 'In Progress' && payload?.status === 'active' && payload.otpCode && (
        <div className="space-y-3">
          <div className="rounded-lg border border-amber-200 bg-white p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Your 6-Digit Completion Code
              </p>
              <p className="mt-1 font-mono text-2xl font-extrabold tracking-[0.25em] text-[#0F2342] tabular-nums">
                {payload.otpCode}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                <Clock className="h-3 w-3" aria-hidden="true" />
                Expires {payload.expiresAt ? formatDateTimeShort(payload.expiresAt) : 'shortly'} · Attempts used:{' '}
                <span className="font-mono font-semibold">{payload.attemptsUsed}/{payload.maxAttempts}</span>
              </p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={handleCopyOtp}>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {copied ? 'Copied' : 'Copy Code'}
            </Button>
          </div>

          <NoticeBanner tone="info">
            <strong>Inspect Before &amp; After photos above first.</strong> Share this 6-digit OTP with your provider or confirm completion below only after verifying the completed work. Delivered via authenticated in-app verification (external SMS delivery is not configured).
          </NoticeBanner>

          <form onSubmit={handleConfirmInApp} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter 6-digit OTP to confirm"
              aria-label="Enter 6-digit completion OTP"
              className={`${inputClassName} font-mono tracking-widest sm:max-w-[220px]`}
            />
            <Button type="submit" variant="primary" size="sm" disabled={confirming || otpInput.length !== 6}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {confirming ? 'Verifying…' : 'Confirm Job Completed'}
            </Button>
          </form>
        </div>
      )}

      {booking.status === 'In Progress' && payload?.status === 'locked' && (
        <NoticeBanner tone="warning">
          Completion OTP is temporarily locked after too many incorrect attempts
          {payload.lockedUntil ? ` (until ${formatDateTimeShort(payload.lockedUntil)})` : ''}.
        </NoticeBanner>
      )}

      {booking.status === 'In Progress' && payload?.status === 'expired' && (
        <NoticeBanner tone="warning">
          This completion OTP expired. Ask your provider to request a fresh verification code from their dashboard.
        </NoticeBanner>
      )}

      {summary && (
        <div className="pt-1">
          <button
            type="button"
            onClick={handleLoadAudit}
            className="text-[11px] font-semibold text-[#0F2342] hover:underline"
          >
            {auditOpen ? 'Hide OTP Verification Log' : 'View OTP Verification Log'}
          </button>
          {auditOpen && (
            <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-white p-3 text-[11px] text-slate-600">
              {!auditEntries || auditEntries.length === 0 ? (
                <p className="text-slate-400">No verification events logged yet.</p>
              ) : (
                auditEntries.map((entry) => (
                  <div key={entry.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#0F2342]">{entry.eventType}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.actorRole}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-400">{formatDateTimeShort(entry.createdAt)}</span>
                    {entry.reason && <span className="text-slate-500">— {entry.reason}</span>}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
