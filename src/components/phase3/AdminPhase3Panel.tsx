import React, { useEffect, useState } from 'react';
import type {
  CancellationPolicyRule,
  CouponRecord,
  DiscountFundedBy,
  NoShowReportRecord,
  ProviderDocumentRecord,
  RefundDisputeRecord,
  RefundLedgerEntryRecord,
} from '../../shared/types.ts';
import {
  Button,
  ErrorBanner,
  FormField,
  NoticeBanner,
  SurfaceCard,
  inputClassName,
  selectClassName,
} from '../ui/index.ts';

interface Props {
  isSuperAdmin: boolean;
}

type SubTab = 'policies' | 'noshows' | 'disputes' | 'docs' | 'coupons' | 'deletions';

export function AdminPhase3Panel({ isSuperAdmin }: Props) {
  const [subTab, setSubTab] = useState<SubTab>('disputes');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [policies, setPolicies] = useState<CancellationPolicyRule[]>([]);
  const [noShows, setNoShows] = useState<NoShowReportRecord[]>([]);
  const [disputes, setDisputes] = useState<RefundDisputeRecord[]>([]);
  const [ledger, setLedger] = useState<RefundLedgerEntryRecord[]>([]);
  const [docs, setDocs] = useState<ProviderDocumentRecord[]>([]);
  const [docNotifs, setDocNotifs] = useState<Array<{
    id: number;
    documentId: number;
    documentLabel?: string;
    providerName?: string;
    milestone: string;
    targetExpiryDate: string;
    channel: string;
    status: string;
    detail: string | null;
    attemptedAt: string;
  }>>([]);
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [deletions, setDeletions] = useState<Array<{ id: number; userId: number; role: string; reason: string; status: string; requestedAt: string }>>([]);

  // New coupon form
  const [cCode, setCCode] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cType, setCType] = useState<'flat' | 'percent'>('flat');
  const [cValue, setCValue] = useState('100');
  const [cFunded, setCFunded] = useState<DiscountFundedBy>('platform');
  const [cShare, setCShare] = useState('100');

  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'GharBondhu' };

  const loadAll = async () => {
    setError('');
    try {
      const reqs = [
        fetch('/api/cancellation-policies'),
        fetch('/api/no-shows'),
        fetch('/api/disputes'),
        fetch('/api/admin/refund-ledger'),
        fetch('/api/provider-documents'),
        fetch('/api/coupons'),
        fetch('/api/admin/provider-documents/notifications'),
      ];
      if (isSuperAdmin) reqs.push(fetch('/api/admin/account-deletions'));
      const [pRes, nRes, dRes, lRes, docRes, cRes, dnRes, delRes] = await Promise.all(reqs);
      if (pRes.ok) setPolicies(((await pRes.json()) as { rules: CancellationPolicyRule[] }).rules || []);
      if (nRes.ok) setNoShows(((await nRes.json()) as { reports: NoShowReportRecord[] }).reports || []);
      if (dRes.ok) setDisputes(((await dRes.json()) as { disputes: RefundDisputeRecord[] }).disputes || []);
      if (lRes.ok) setLedger(((await lRes.json()) as { entries: RefundLedgerEntryRecord[] }).entries || []);
      if (docRes.ok) setDocs(((await docRes.json()) as { documents: ProviderDocumentRecord[] }).documents || []);
      if (cRes.ok) setCoupons(((await cRes.json()) as { coupons: CouponRecord[] }).coupons || []);
      if (dnRes.ok) setDocNotifs(((await dnRes.json()) as { notifications: typeof docNotifs }).notifications || []);
      if (delRes && delRes.ok) setDeletions(((await delRes.json()) as { requests: typeof deletions }).requests || []);
    } catch {
      setError('Failed to load operations console.');
    }
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin]);

  const decideDispute = async (d: RefundDisputeRecord, status: 'approved_full' | 'rejected') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/disputes/${d.id}/decide`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          status,
          approvedAmount: status === 'approved_full' ? d.requestedAmount : 0,
          commissionAdjustment: 0,
          providerWalletAdjustment: 0,
          resolutionNotes: status === 'approved_full' ? 'Approved via Operations Console.' : 'Rejected after review.',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Decision failed.');
      setNotice(`Dispute #${d.id} updated (${status}).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    } finally {
      setBusy(false);
    }
  };

  const reviewNoShow = async (r: NoShowReportRecord, status: 'confirmed' | 'dismissed') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/no-shows/${r.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          status,
          consequenceType: status === 'confirmed' ? 'warning' : 'none',
          penaltyAmount: 0,
          adminNotes: status === 'confirmed' ? 'Confirmed by admin.' : 'Dismissed after review.',
        }),
      });
      if (!res.ok) throw new Error('Update failed.');
      setNotice(`No-show #${r.id} marked ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const reviewDoc = async (doc: ProviderDocumentRecord, status: 'verified' | 'rejected' | 'expired') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/provider-documents/${doc.id}/review`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ status, remarks: `Marked ${status} by admin.` }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document update failed.');
      setNotice(`Document #${doc.id} marked ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document update failed.');
    } finally {
      setBusy(false);
    }
  };

  const runExpirySweep = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/provider-documents/run-expiry-sweep', {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sweep failed.');
      const r = data.result as {
        scannedDocuments: number;
        sent: number;
        skippedDuplicate: number;
        skippedUnconfigured: number;
        skippedOptedOut: number;
        failed: number;
      };
      setNotice(
        `Scanned ${r.scannedDocuments} doc(s): ${r.sent} sent in-app, ${r.skippedDuplicate} duplicate skipped, ${r.skippedUnconfigured} unconfigured channel skipped, ${r.skippedOptedOut} opted out, ${r.failed} failed.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const now = new Date();
      const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const res = await fetch('/api/admin/coupons', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: cCode,
          title: cTitle,
          discountType: cType,
          discountValue: Number(cValue),
          discountFundedBy: cFunded,
          platformSharePercent: cFunded === 'platform' ? 100 : cFunded === 'provider' ? 0 : Number(cShare),
          validFrom: now.toISOString(),
          validUntil: nextMonth.toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Coupon creation failed.');
      setCCode('');
      setCTitle('');
      setNotice(`Coupon ${data.coupon.code} created.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coupon creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const nav: Array<{ id: SubTab; label: string }> = [
    { id: 'disputes', label: `Disputes & Ledger (${disputes.length})` },
    { id: 'noshows', label: `No-Shows (${noShows.length})` },
    { id: 'docs', label: `Provider Docs (${docs.length})` },
    { id: 'policies', label: 'Cancellation Policies' },
    { id: 'coupons', label: `Coupons (${coupons.length})` },
    ...(isSuperAdmin ? [{ id: 'deletions' as SubTab, label: `Account Deletions (${deletions.length})` }] : []),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {nav.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              subTab === t.id ? 'bg-[#0F2342] text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} />}
      {notice && <NoticeBanner tone="success">{notice}</NoticeBanner>}

      {subTab === 'disputes' && (
        <div className="space-y-4">
          <SurfaceCard className="p-4 space-y-3">
            <h3 className="font-display text-base font-bold text-[#0F2342]">Refund & Dispute Queue</h3>
            {disputes.length === 0 ? <p className="text-sm text-slate-500">No disputes filed yet.</p> : disputes.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <p className="font-semibold text-[#0F2342]">#{d.id} · Booking {d.bookingCode || d.bookingId} · {d.disputeType}</p>
                  <p className="text-slate-600">{d.reason}</p>
                  <p className="mt-0.5 text-slate-700">Requested: ₹{d.requestedAmount} · Status: <strong>{d.status}</strong></p>
                </div>
                {['open', 'under_review'].includes(d.status) && (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => decideDispute(d, 'approved_full')}>Approve Full</Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => decideDispute(d, 'rejected')}>Reject</Button>
                  </div>
                )}
              </div>
            ))}
          </SurfaceCard>
          <SurfaceCard className="p-4 space-y-2">
            <h3 className="font-display text-base font-bold text-[#0F2342]">Immutable Refund Ledger</h3>
            {ledger.length === 0 ? <p className="text-sm text-slate-500">No ledger entries recorded yet.</p> : ledger.map((e) => (
              <div key={e.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                <span><strong>{e.entryType}</strong> · Booking #{e.bookingId} · {e.referenceNote}</span>
                <span className="font-semibold text-[#0F2342]">{e.direction === 'credit' ? '+' : '-'}₹{e.amount}</span>
              </div>
            ))}
          </SurfaceCard>
        </div>
      )}

      {subTab === 'noshows' && (
        <SurfaceCard className="p-4 space-y-3">
          <h3 className="font-display text-base font-bold text-[#0F2342]">No-Show Reports</h3>
          {noShows.length === 0 ? <p className="text-sm text-slate-500">No no-show reports filed.</p> : noShows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div>
                <p className="font-semibold text-[#0F2342]">#{r.id} · Booking #{r.bookingId} · Absent: {r.absentParty}</p>
                <p className="text-slate-600">{r.description}</p>
                <p className="mt-0.5">Status: <strong>{r.status}</strong></p>
              </div>
              {r.status === 'open' && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => reviewNoShow(r, 'confirmed')}>Confirm</Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => reviewNoShow(r, 'dismissed')}>Dismiss</Button>
                </div>
              )}
            </div>
          ))}
        </SurfaceCard>
      )}

      {subTab === 'docs' && (
        <div className="space-y-4">
          <SurfaceCard className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#0F2342]">Provider Document Verification & Expiry Alerts</h3>
              <Button size="sm" variant="secondary" disabled={busy} onClick={runExpirySweep}>
                Run Expiry Check
              </Button>
            </div>
            {docs.length === 0 ? <p className="text-sm text-slate-500">No provider documents uploaded yet.</p> : docs.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <p className="font-semibold text-[#0F2342]">{d.providerName || `Provider #${d.providerId}`} — {d.documentLabel}</p>
                  <p className="text-slate-600">
                    Type: {d.docType} · Expiry: {d.expiryDate || 'None'} · Status: <strong>{d.verificationStatus}</strong> · Alert: <strong>{d.alertLevel}</strong>
                    {d.documentUrl && (
                      <a href={d.documentUrl} target="_blank" rel="noopener noreferrer" className="ml-2 font-semibold text-[#0F2342] underline">
                        View file
                      </a>
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy || d.alertLevel === 'expired'} onClick={() => reviewDoc(d, 'verified')}>Verify</Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => reviewDoc(d, 'rejected')}>Reject</Button>
                </div>
              </div>
            ))}
          </SurfaceCard>
          <SurfaceCard className="p-4 space-y-2">
            <h3 className="font-display text-base font-bold text-[#0F2342]">Expiry Notification Dispatch Log</h3>
            {docNotifs.length === 0 ? (
              <p className="text-sm text-slate-500">No expiry reminders dispatched yet.</p>
            ) : (
              docNotifs.map((n) => (
                <div key={n.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                  <span>
                    <strong>{n.milestone.toUpperCase()}</strong> · {n.documentLabel || `Doc #${n.documentId}`} ({n.providerName || 'Provider'}) · <em>{n.channel}</em> — {n.detail}
                  </span>
                  <span className={`font-semibold uppercase ${n.status === 'sent' ? 'text-emerald-700' : n.status === 'failed' ? 'text-rose-700' : 'text-amber-700'}`}>
                    {n.status.replace('_', ' ')}
                  </span>
                </div>
              ))
            )}
          </SurfaceCard>
        </div>
      )}

      {subTab === 'policies' && (
        <SurfaceCard className="p-4 space-y-3">
          <h3 className="font-display text-base font-bold text-[#0F2342]">Cancellation Policy Rules</h3>
          {policies.map((p) => (
            <div key={p.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="font-semibold text-[#0F2342]">{p.name} ({p.appliesToStatus})</p>
              <p className="text-slate-600">{p.description}</p>
              <p className="mt-1">Fee: {p.feePercent}% + ₹{p.flatFee} · Refund: {p.refundPercent}% · Provider comp: {p.providerCompensationPercent}% · Max reschedules: {p.maxReschedulesPerBooking}</p>
            </div>
          ))}
        </SurfaceCard>
      )}

      {subTab === 'coupons' && (
        <div className="space-y-4">
          {isSuperAdmin && (
            <SurfaceCard className="p-4 space-y-3">
              <h3 className="font-display text-base font-bold text-[#0F2342]">Create Coupon (Explicit Funding Rule)</h3>
              <form onSubmit={handleCreateCoupon} className="grid gap-3 sm:grid-cols-3">
                <FormField label="Code" required>
                  <input value={cCode} onChange={(e) => setCCode(e.target.value.toUpperCase())} placeholder="SAVE100" className={inputClassName} required />
                </FormField>
                <FormField label="Title" required>
                  <input value={cTitle} onChange={(e) => setCTitle(e.target.value)} placeholder="Launch Offer" className={inputClassName} required />
                </FormField>
                <FormField label="Type">
                  <select value={cType} onChange={(e) => setCType(e.target.value as 'flat' | 'percent')} className={selectClassName}>
                    <option value="flat">Flat (₹)</option>
                    <option value="percent">Percent (%)</option>
                  </select>
                </FormField>
                <FormField label="Value" required>
                  <input type="number" value={cValue} onChange={(e) => setCValue(e.target.value)} className={inputClassName} required min={1} />
                </FormField>
                <FormField label="Funded By">
                  <select value={cFunded} onChange={(e) => setCFunded(e.target.value as DiscountFundedBy)} className={selectClassName}>
                    <option value="platform">Platform (Provider Protected)</option>
                    <option value="shared">Shared Split</option>
                    <option value="provider">Provider (Explicit)</option>
                  </select>
                </FormField>
                {cFunded === 'shared' && (
                  <FormField label="Platform Share %">
                    <input type="number" value={cShare} onChange={(e) => setCShare(e.target.value)} min={0} max={100} className={inputClassName} />
                  </FormField>
                )}
                <div className="sm:col-span-3">
                  <Button type="submit" disabled={busy || !cCode.trim() || !cTitle.trim()}>Create Coupon</Button>
                </div>
              </form>
            </SurfaceCard>
          )}
          <SurfaceCard className="p-4 space-y-2">
            <h3 className="font-display text-base font-bold text-[#0F2342]">Active Coupons</h3>
            {coupons.length === 0 ? <p className="text-sm text-slate-500">No coupons created yet.</p> : coupons.map((c) => (
              <div key={c.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 text-xs">
                <span><strong>{c.code}</strong> · {c.title} ({c.discountType === 'flat' ? `₹${c.discountValue}` : `${c.discountValue}%`}) · Funded: {c.discountFundedBy}</span>
                <span>Used: {c.usedCount}{c.usageLimitTotal ? `/${c.usageLimitTotal}` : ''}</span>
              </div>
            ))}
          </SurfaceCard>
        </div>
      )}

      {subTab === 'deletions' && isSuperAdmin && (
        <SurfaceCard className="p-4 space-y-2">
          <h3 className="font-display text-base font-bold text-[#0F2342]">Account Deletion Audit Trail</h3>
          {deletions.length === 0 ? <p className="text-sm text-slate-500">No account deletions recorded.</p> : deletions.map((d) => (
            <div key={d.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 text-xs">
              <span><strong>#{d.id}</strong> · User #{d.userId} ({d.role}) — {d.reason}</span>
              <span>{d.status} · {new Date(d.requestedAt).toLocaleString()}</span>
            </div>
          ))}
        </SurfaceCard>
      )}
    </div>
  );
}
