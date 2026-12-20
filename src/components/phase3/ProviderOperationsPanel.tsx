import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bell, Calendar, FileCheck2, Trash2 } from 'lucide-react';
import type {
  ProviderAvailabilityRule,
  ProviderBlockedDate,
  ProviderDocType,
  ProviderDocumentRecord,
} from '../../shared/types.ts';
import {
  Button,
  ErrorBanner,
  FormField,
  Modal,
  NoticeBanner,
  SurfaceCard,
  inputClassName,
  selectClassName,
} from '../ui/index.ts';
import { AttachmentUploadField } from './AttachmentUploadField.tsx';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface Props {
  providerId: number;
  onAccountDeleted?: () => void;
}

export function ProviderOperationsPanel({ providerId, onAccountDeleted }: Props) {
  const [rules, setRules] = useState<ProviderAvailabilityRule[]>([]);
  const [blockedDates, setBlockedDates] = useState<ProviderBlockedDate[]>([]);
  const [docs, setDocs] = useState<ProviderDocumentRecord[]>([]);
  const [blockDate, setBlockDate] = useState('');
  const [blockReason, setBlockReason] = useState('');

  const [docType, setDocType] = useState<ProviderDocType>('trade_licence');
  const [docLabel, setDocLabel] = useState('');
  const [docLast4, setDocLast4] = useState('');
  const [docExpiry, setDocExpiry] = useState('');
  const [docUrl, setDocUrl] = useState<string | null>(null);

  const [prefs, setPrefs] = useState({ inAppEnabled: true, emailEnabled: true, smsEnabled: false });

  const [delOpen, setDelOpen] = useState(false);
  const [eligibility, setEligibility] = useState<{
    eligible: boolean;
    blockers: string[];
    retentionNotice: string;
  } | null>(null);
  const [delPassword, setDelPassword] = useState('');
  const [delConfirm, setDelConfirm] = useState('');
  const [delReason, setDelReason] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'GharBondhu' };

  const loadData = async () => {
    try {
      const [aRes, dRes, pRes] = await Promise.all([
        fetch(`/api/providers/${providerId}/availability`),
        fetch('/api/provider-documents'),
        fetch('/api/partner/notification-prefs'),
      ]);
      if (aRes.ok) {
        const aData = await aRes.json();
        setRules(aData.rules || []);
        setBlockedDates(aData.blockedDates || []);
      }
      if (dRes.ok) {
        const dData = await dRes.json();
        setDocs(dData.documents || []);
      }
      if (pRes.ok) {
        const pData = await pRes.json();
        if (pData.prefs) {
          setPrefs({
            inAppEnabled: Boolean(pData.prefs.inAppEnabled),
            emailEnabled: Boolean(pData.prefs.emailEnabled),
            smsEnabled: Boolean(pData.prefs.smsEnabled),
          });
        }
      }
    } catch {
      setError('Failed to load availability or document records.');
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  const handleSaveRules = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/partner/availability', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ rules }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save schedule.');
      setNotice('Weekly availability saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save schedule.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/partner/availability/blocked-dates', {
        method: 'POST',
        headers,
        body: JSON.stringify({ blockedDate: blockDate, reason: blockReason || 'Unavailable' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to block date.');
      setBlockDate('');
      setBlockReason('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to block date.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveBlock = async (id: number) => {
    await fetch(`/api/partner/availability/blocked-dates/${id}`, { method: 'DELETE', headers });
    await loadData();
  };

  const handleAddDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/provider-documents', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          docType,
          documentLabel: docLabel,
          documentNumberLast4: docLast4 || null,
          documentUrl: docUrl,
          expiryDate: docExpiry || null,
          isMandatory: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add document.');
      setDocLabel('');
      setDocLast4('');
      setDocExpiry('');
      setDocUrl(null);
      setNotice('Document submitted for verification.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add document.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePrefs = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/partner/notification-prefs', {
        method: 'PUT',
        headers,
        body: JSON.stringify(prefs),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update preferences.');
      setNotice('Expiry alert notification preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update preferences.');
    } finally {
      setBusy(false);
    }
  };

  const openDeletionModal = async () => {
    setError('');
    setDelOpen(true);
    const res = await fetch('/api/auth/account/deletion-eligibility');
    if (res.ok) {
      const data = await res.json();
      setEligibility(data.eligibility);
    }
  };

  const handleDeletePartnerAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/account/delete', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          password: delPassword,
          confirmationText: delConfirm,
          reason: delReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Deletion failed.');
      setDelOpen(false);
      onAccountDeleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deletion failed.');
    } finally {
      setBusy(false);
    }
  };

  const alertDocs = docs.filter((d) => d.alertLevel !== 'ok');

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} />}
      {notice && <NoticeBanner tone="success">{notice}</NoticeBanner>}

      <SurfaceCard className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-display text-lg font-bold text-[#0F2342]">
            <Calendar className="h-5 w-5 text-amber-600" /> Weekly Availability Schedule
          </h3>
          <Button size="sm" disabled={busy} onClick={handleSaveRules}>Save Schedule</Button>
        </div>
        <div className="grid gap-2">
          {rules.map((r, idx) => (
            <div key={r.dayOfWeek} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <label className="flex w-20 items-center gap-2 font-semibold text-[#0F2342]">
                <input
                  type="checkbox"
                  checked={r.isWorking}
                  onChange={(e) => {
                    const next = [...rules];
                    next[idx] = { ...r, isWorking: e.target.checked };
                    setRules(next);
                  }}
                />
                {DAY_NAMES[r.dayOfWeek]}
              </label>
              <input
                type="time"
                value={r.startTime}
                disabled={!r.isWorking}
                onChange={(e) => {
                  const next = [...rules];
                  next[idx] = { ...r, startTime: e.target.value };
                  setRules(next);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
              />
              <span className="text-xs text-slate-500">to</span>
              <input
                type="time"
                value={r.endTime}
                disabled={!r.isWorking}
                onChange={(e) => {
                  const next = [...rules];
                  next[idx] = { ...r, endTime: e.target.value };
                  setRules(next);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
              />
            </div>
          ))}
        </div>
        <form onSubmit={handleAddBlock} className="grid gap-2 pt-2 sm:grid-cols-3">
          <input type="date" value={blockDate} onChange={(e) => setBlockDate(e.target.value)} className={inputClassName} required />
          <input value={blockReason} onChange={(e) => setBlockReason(e.target.value)} placeholder="Reason (leave / festival)" className={inputClassName} />
          <Button type="submit" variant="secondary" disabled={busy || !blockDate}>Block Date</Button>
        </form>
        {blockedDates.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {blockedDates.map((b) => (
              <div key={b.id} className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1 text-xs text-rose-800">
                <span>{b.blockedDate}: {b.reason}</span>
                <button type="button" onClick={() => handleRemoveBlock(b.id)} className="font-bold hover:text-rose-950">×</button>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      <SurfaceCard className="p-5 space-y-4">
        <h3 className="flex items-center gap-2 font-display text-lg font-bold text-[#0F2342]">
          <FileCheck2 className="h-5 w-5 text-emerald-600" /> Compliance Documents & Expiry Alerts
        </h3>
        {alertDocs.length > 0 && (
          <NoticeBanner tone="warning">
            {alertDocs.length} document{alertDocs.length === 1 ? '' : 's'} expiring soon or expired. Expired mandatory documents are not treated as valid.
          </NoticeBanner>
        )}
        <form onSubmit={handleAddDoc} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Document Type">
            <select value={docType} onChange={(e) => setDocType(e.target.value as ProviderDocType)} className={selectClassName}>
              <option value="trade_licence">Trade Licence</option>
              <option value="police_verification">Police Verification</option>
              <option value="aadhaar_kyc">Aadhaar KYC</option>
              <option value="pan_card">PAN Card</option>
              <option value="insurance">Insurance</option>
              <option value="skill_certificate">Skill Certificate</option>
            </select>
          </FormField>
          <FormField label="Label" required>
            <input value={docLabel} onChange={(e) => setDocLabel(e.target.value)} placeholder="e.g. Assam Trade Licence" className={inputClassName} required />
          </FormField>
          <FormField label="Last 4 Digits">
            <input value={docLast4} onChange={(e) => setDocLast4(e.target.value)} maxLength={8} className={inputClassName} />
          </FormField>
          <FormField label="Expiry Date">
            <input type="date" value={docExpiry} onChange={(e) => setDocExpiry(e.target.value)} className={inputClassName} />
          </FormField>
          <div className="sm:col-span-2 lg:col-span-4">
            <AttachmentUploadField
              label="Document Scan / Photo (optional)"
              value={docUrl}
              onChange={setDocUrl}
              disabled={busy}
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <Button type="submit" disabled={busy || !docLabel.trim()}>Submit Document</Button>
          </div>
        </form>
        {docs.length > 0 && (
          <div className="space-y-2">
            {docs.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div>
                  <span className="font-semibold text-[#0F2342]">{d.documentLabel}</span>{' '}
                  <span className="text-slate-500">({d.docType.replace('_', ' ')})</span>
                  {d.expiryDate && <span className="ml-2 text-slate-600">Exp: {d.expiryDate}</span>}
                  {d.documentUrl && (
                    <a href={d.documentUrl} target="_blank" rel="noopener noreferrer" className="ml-2 font-semibold text-[#0F2342] underline">
                      View scan
                    </a>
                  )}
                </div>
                <span className={`font-semibold uppercase ${d.alertLevel === 'expired' ? 'text-rose-700' : d.effectiveValid ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {d.verificationStatus}{d.alertLevel === 'expired' ? ' · EXPIRED' : d.alertLevel === 'expiring_7d' ? ' · <7D' : d.alertLevel === 'expiring_30d' ? ' · <30D' : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      <SurfaceCard className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-[#0F2342]">
            <Bell className="h-4 w-4 text-[#E8832A]" /> Document Expiry Reminder Preferences
          </h3>
          <Button size="sm" variant="secondary" disabled={busy} onClick={handleSavePrefs}>
            Save Preferences
          </Button>
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.inAppEnabled}
              onChange={(e) => setPrefs((p) => ({ ...p, inAppEnabled: e.target.checked }))}
            />
            In-app reminders (active)
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.emailEnabled}
              onChange={(e) => setPrefs((p) => ({ ...p, emailEnabled: e.target.checked }))}
            />
            Email reminders (when SMTP configured)
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.smsEnabled}
              onChange={(e) => setPrefs((p) => ({ ...p, smsEnabled: e.target.checked }))}
            />
            SMS alerts (when enabled)
          </label>
        </div>
      </SurfaceCard>

      <SurfaceCard className="border-rose-200 bg-rose-50/40 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 font-semibold text-rose-900">
              <AlertTriangle className="h-4 w-4" /> Provider Account Deletion
            </h3>
            <p className="mt-1 text-xs text-rose-800">
              Safely anonymizes your KYC, bank, UPI, and contact PII once active bookings, disputes, and financial obligations are settled.
            </p>
          </div>
          <Button variant="danger" size="sm" onClick={openDeletionModal}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete Provider Account
          </Button>
        </div>
      </SurfaceCard>

      <Modal open={delOpen} onClose={() => setDelOpen(false)} title="Delete Provider Account">
        <div className="space-y-3">
          {eligibility && (
            <>
              <NoticeBanner tone={eligibility.eligible ? 'info' : 'warning'}>
                {eligibility.retentionNotice}
              </NoticeBanner>
              {!eligibility.eligible && (
                <ErrorBanner message={eligibility.blockers.join(' ')} />
              )}
            </>
          )}
          <form onSubmit={handleDeletePartnerAccount} className="space-y-3">
            <FormField label="Current Password" required>
              <input type="password" value={delPassword} onChange={(e) => setDelPassword(e.target.value)} className={inputClassName} required />
            </FormField>
            <FormField label="Type DELETE to confirm" required>
              <input value={delConfirm} onChange={(e) => setDelConfirm(e.target.value)} className={inputClassName} placeholder="DELETE" required />
            </FormField>
            <FormField label="Reason (optional)">
              <input value={delReason} onChange={(e) => setDelReason(e.target.value)} className={inputClassName} />
            </FormField>
            <Button type="submit" variant="danger" disabled={busy || delConfirm.trim().toUpperCase() !== 'DELETE' || Boolean(eligibility && !eligibility.eligible)}>
              Permanently Anonymize Provider Account
            </Button>
          </form>
        </div>
      </Modal>
    </div>
  );
}
