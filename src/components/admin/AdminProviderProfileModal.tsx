import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  CreditCard,
  Eye,
  FileCheck,
  History,
  IndianRupee,
  MapPin,
  Percent,
  ShieldAlert,
  Star,
  Wrench,
} from 'lucide-react';
import type { PartnerApprovalStatus, ProviderFullProfileDetail } from '../../shared/types.ts';
import { apiFetch, formatDateShort, formatDateTimeShort, formatINR } from '../../lib/api.ts';
import {
  Button,
  Modal,
  NoticeBanner,
  SafeImage,
  StatusLabel,
  SurfaceCard,
  inputClassName,
} from '../ui/index.ts';

export const AdminProviderProfileModal: React.FC<{
  partnerId: number | null;
  isSuperAdmin: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ partnerId, isSuperAdmin, onClose, onRefresh, onNotify, onError }) => {
  const [detail, setDetail] = useState<ProviderFullProfileDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewImg, setPreviewImg] = useState<string | null>(null);

  useEffect(() => {
    if (!partnerId) {
      setDetail(null);
      return;
    }
    let active = true;
    setLoading(true);
    apiFetch<{ detail: ProviderFullProfileDetail }>(`/api/admin/providers/${partnerId}/profile`)
      .then((res) => {
        if (!active) return;
        setDetail(res.detail);
        setRemarks(res.detail.provider.partnerProfile?.statusRemarks || '');
      })
      .catch((err) => {
        if (!active) return;
        onError(err instanceof Error ? err.message : 'Unable to load provider profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [partnerId, onError]);

  const handleStatusChange = async (status: PartnerApprovalStatus) => {
    if (!partnerId) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/partners/${partnerId}/approval`, {
        method: 'POST',
        body: JSON.stringify({ status, remarks }),
      });
      onNotify(`Provider status updated to ${status}.`);
      const res = await apiFetch<{ detail: ProviderFullProfileDetail }>(`/api/admin/providers/${partnerId}/profile`);
      setDetail(res.detail);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update provider status.');
    } finally {
      setSubmitting(false);
    }
  };

  const p = detail?.provider;
  const pp = p?.partnerProfile;
  const fin = detail?.financialSummary;

  return (
    <>
      <Modal
        open={Boolean(partnerId)}
        onClose={onClose}
        title={p ? `Provider Profile — ${p.fullName}` : 'Provider Profile'}
        maxWidth="max-w-5xl"
      >
        {loading && !detail ? (
          <div className="h-64 rounded-xl bg-slate-100 animate-pulse" aria-busy="true" aria-label="Loading provider profile" />
        ) : !detail || !p || !pp || !fin ? (
          <p className="text-sm text-slate-500">Provider profile not available.</p>
        ) : (
          <div className="space-y-5 text-xs">
            {/* 1. Identity & Business Info */}
            <SurfaceCard className="bg-slate-50/80" padded={false}>
              <div className="p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <div className="h-16 w-16 rounded-xl overflow-hidden border border-slate-200 bg-white shrink-0">
                    <SafeImage src={pp.profilePhotoUrl} alt={p.fullName} fallbackTitle={p.fullName.slice(0, 2).toUpperCase()} />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display text-lg font-bold text-[#0F2342]">{p.fullName}</h4>
                      <StatusLabel status={pp.approvalStatus} />
                      <StatusLabel status={pp.availabilityStatus} />
                    </div>
                    {pp.businessName && (
                      <p className="text-slate-700 font-semibold flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" /> {pp.businessName}
                      </p>
                    )}
                    <p className="text-slate-600">
                      {pp.cityName || 'Unassigned City'} · {pp.primarySkill} · {pp.experienceYears} yrs · {pp.workingHours}
                    </p>
                    <p className="font-mono text-slate-500 tabular-nums">
                      {p.email} · {p.phone} · Joined {formatDateShort(p.createdAt)}
                    </p>
                    {pp.bio && <p className="text-slate-600 pt-1 max-w-2xl">{pp.bio}</p>}
                  </div>
                </div>
                <div className="text-left sm:text-right space-y-1 shrink-0">
                  <div className="font-display text-2xl font-bold text-[#0F2342] tabular-nums">
                    {pp.ratingAvg ? `${pp.ratingAvg.toFixed(1)} / 5` : 'New'}
                  </div>
                  <div className="text-slate-500">{pp.ratingCount || 0} approved review(s)</div>
                  <div className="text-slate-500 font-mono tabular-nums">{detail.jobs.length} total job(s)</div>
                </div>
              </div>
            </SurfaceCard>

            {/* 2. KYC, Payout Details & 5. Effective Commission */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <SurfaceCard padded={false}>
                <div className="p-4 space-y-1.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <FileCheck className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> KYC &amp; Identity
                  </p>
                  <p className="text-slate-700">
                    {pp.idProofType} (••••{pp.idProofLast4})
                  </p>
                  <p className="text-slate-500 font-mono tabular-nums">
                    Verified: {pp.verifiedAt ? formatDateShort(pp.verifiedAt) : 'Not verified'}
                  </p>
                  {pp.idProofDocUrl && (
                    <button
                      type="button"
                      onClick={() => setPreviewImg(pp.idProofDocUrl!)}
                      className="inline-flex items-center gap-1 text-[#EA580C] font-semibold hover:underline"
                    >
                      <Eye className="h-3 w-3" aria-hidden="true" /> View ID Document
                    </button>
                  )}
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-1.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Payout Account
                  </p>
                  <p className="text-slate-700">UPI: <span className="font-mono">{pp.upiId || '—'}</span></p>
                  <p className="text-slate-700">
                    Bank: {pp.bankAccountLast4 ? `${pp.bankAccountName} (••••${pp.bankAccountLast4})` : '—'}
                  </p>
                  {pp.ifscCode && <p className="font-mono text-slate-500">IFSC: {pp.ifscCode}</p>}
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-1.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <Percent className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Active Commission Split
                  </p>
                  {pp.effectiveCommission ? (
                    <>
                      <p className="font-mono text-sm font-bold text-[#0F2342] tabular-nums">
                        {pp.effectiveCommission.providerPercent}% Provider / {pp.effectiveCommission.platformPercent}% Platform
                      </p>
                      <p className="text-slate-500">{pp.effectiveCommission.description}</p>
                    </>
                  ) : (
                    <p className="text-slate-500">Governed by active platform rules (default 80/20)</p>
                  )}
                </div>
              </SurfaceCard>
            </div>

            {/* 3. Service Areas & 4. Services Offered */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <SurfaceCard padded={false}>
                <div className="p-4 space-y-2.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Assigned Service Areas ({pp.serviceAreas?.length || 0})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(pp.serviceAreas || []).length === 0 ? (
                      <span className="text-slate-500">{pp.serviceArea || 'No areas assigned'}</span>
                    ) : (
                      pp.serviceAreas!.map((a) => (
                        <div key={a.serviceAreaId} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 flex items-center gap-2">
                          <span className="font-medium text-[#0F2342]">{a.serviceAreaName}</span>
                          <StatusLabel status={a.approvalStatus} />
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-2.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <Wrench className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Services &amp; Pricing ({pp.servicesOffered?.length || 0})
                  </p>
                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto pr-1">
                    {(pp.servicesOffered || []).length === 0 ? (
                      <span className="text-slate-500">No service rates configured yet.</span>
                    ) : (
                      pp.servicesOffered!.map((s) => (
                        <div key={s.serviceId} className="flex items-center justify-between py-1.5 gap-2">
                          <span className="text-slate-700 truncate">
                            {s.serviceName} <span className="text-slate-400">({s.category})</span>
                          </span>
                          <span className="font-mono font-semibold text-[#0F2342] tabular-nums shrink-0">
                            {s.customPrice !== null ? formatINR(s.customPrice) : 'City Base'} · {s.pricingType}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </SurfaceCard>
            </div>

            {/* 6. Financial Summary & Available Balance */}
            <SurfaceCard padded={false}>
              <div className="p-4 space-y-3">
                <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                  <IndianRupee className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Provider Financial Summary
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    { label: 'Gross Value', val: formatINR(fin.grossBookingValue) },
                    { label: 'Platform Comm.', val: formatINR(fin.totalPlatformCommission) },
                    { label: 'Provider Share', val: formatINR(fin.totalProviderShare) },
                    { label: 'UPI Paid Out', val: formatINR(fin.paidOutTotal) },
                    { label: 'Cash Liability Due', val: formatINR(fin.outstandingCashLiability), warn: fin.outstandingCashLiability > 0 },
                    { label: 'Available Balance', val: formatINR(fin.availableBalance), highlight: true },
                  ].map((k) => (
                    <div
                      key={k.label}
                      className={`rounded-lg border p-3 ${
                        k.highlight
                          ? 'border-emerald-200 bg-emerald-50/50'
                          : k.warn
                            ? 'border-rose-200 bg-rose-50/40'
                            : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <p className="text-[11px] text-slate-500">{k.label}</p>
                      <p
                        className={`mt-1 font-mono text-sm font-bold tabular-nums ${
                          k.highlight ? 'text-emerald-700' : k.warn ? 'text-rose-700' : 'text-[#0F2342]'
                        }`}
                      >
                        {k.val}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </SurfaceCard>

            {/* 7. Jobs & 8/9. Reviews & Complaints */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SurfaceCard padded={false}>
                <div className="p-4 space-y-2.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Recent Jobs ({detail.jobs.length})
                  </p>
                  {detail.jobs.length === 0 ? (
                    <p className="text-slate-500">No assigned bookings yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                      {detail.jobs.slice(0, 12).map((j) => (
                        <div key={j.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-[#0F2342] truncate">{j.bookingCode} · {j.serviceName}</div>
                            <div className="text-slate-500 font-mono tabular-nums">{formatDateShort(j.preferredDate)} · {j.customerName}</div>
                          </div>
                          <div className="text-right shrink-0">
                            <StatusLabel status={j.status} />
                            <div className="font-mono text-[#0F2342] tabular-nums mt-0.5">{formatINR(j.quotedAmount)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-2.5">
                  <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                    <Star className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Reviews ({detail.reviews.length}) &amp; Complaints ({detail.complaints.length})
                  </p>
                  {detail.reviews.length === 0 && detail.complaints.length === 0 ? (
                    <p className="text-slate-500">No reviews or complaints linked to this provider yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto">
                      {detail.reviews.map((r) => (
                        <div key={r.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F2342] tabular-nums">{r.rating}/5 · {r.bookingCode}</span>
                            <StatusLabel status={r.moderationStatus} />
                          </div>
                          <p className="text-slate-700">{r.comment}</p>
                        </div>
                      ))}
                      {detail.complaints.map((c) => (
                        <div key={c.id} className="rounded-lg border border-rose-200 bg-rose-50/40 p-2.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-rose-900 flex items-center gap-1">
                              <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" /> {c.subject}
                            </span>
                            <StatusLabel status={c.status} />
                          </div>
                          <p className="text-slate-700">{c.description}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </SurfaceCard>
            </div>

            {/* 10 & 11. Cash Liabilities / Collections / Payout Requests */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SurfaceCard padded={false}>
                <div className="p-4 space-y-2.5">
                  <p className="font-semibold text-[#0F2342]">Cash Commission Liabilities &amp; Collections</p>
                  {detail.cashLiabilities.length === 0 && detail.cashCollections.length === 0 ? (
                    <p className="text-slate-500">No direct cash liabilities recorded.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {detail.cashLiabilities.map((l) => (
                        <div key={l.id} className="flex items-center justify-between py-1.5 gap-2">
                          <span className="font-mono text-[#0F2342] tabular-nums">{l.bookingCode} (Due {formatINR(l.remainingDue)})</span>
                          <StatusLabel status={l.status} />
                        </div>
                      ))}
                      {detail.cashCollections.map((c) => (
                        <div key={c.id} className="flex items-center justify-between text-emerald-700 py-1.5 gap-2">
                          <span className="font-mono tabular-nums">Collected {formatINR(c.amount)} · {c.receiptNumber}</span>
                          <button type="button" onClick={() => setPreviewImg(c.receiptUrl)} className="font-semibold hover:underline">
                            Receipt
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-2.5">
                  <p className="font-semibold text-[#0F2342]">Payout Requests &amp; Settlements</p>
                  {detail.payoutRequests.length === 0 && detail.payouts.length === 0 ? (
                    <p className="text-slate-500">No payout requests or transfers yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {detail.payoutRequests.map((req) => (
                        <div key={req.id} className="flex items-center justify-between py-1.5 gap-2">
                          <span className="font-mono tabular-nums">{formatDateShort(req.createdAt)} · {formatINR(req.requestedAmount)} ({req.paymentMethod})</span>
                          <StatusLabel status={req.status} />
                        </div>
                      ))}
                      {detail.payouts.map((po) => (
                        <div key={po.id} className="flex items-center justify-between text-emerald-700 py-1.5 gap-2">
                          <span className="font-mono tabular-nums">{formatDateShort(po.paidAt)} · {formatINR(po.amount)} · {po.paymentReference}</span>
                          {po.receiptUrl && (
                            <button type="button" onClick={() => setPreviewImg(po.receiptUrl!)} className="font-semibold hover:underline">
                              Proof
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </SurfaceCard>
            </div>

            {/* 12. Approval Control & Audit History */}
            <SurfaceCard padded={false}>
              <div className="p-4 sm:p-5 space-y-3">
                <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" /> Approval Decision &amp; Audit History
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Approval / suspension remarks..."
                    aria-label="Approval or suspension remarks"
                    className={`${inputClassName} flex-1 min-w-[220px]`}
                  />
                  <Button
                    variant="navy"
                    size="sm"
                    disabled={submitting}
                    onClick={() => handleStatusChange('approved')}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={submitting}
                    onClick={() => handleStatusChange('rejected')}
                  >
                    Reject
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={submitting}
                    onClick={() => handleStatusChange('suspended')}
                  >
                    Suspend
                  </Button>
                </div>
                {!isSuperAdmin && (
                  <NoticeBanner tone="info">
                    Approval actions are strictly scoped to your assigned city permissions.
                  </NoticeBanner>
                )}
                {detail.approvalHistory.length > 0 && (
                  <div className="divide-y divide-slate-100 pt-1">
                    {detail.approvalHistory.map((h) => (
                      <div key={h.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong className="text-[#0F2342] capitalize">{h.previousStatus || 'new'} → {h.newStatus}</strong>{' '}
                          <span className="text-slate-600">by {h.changedByName}{h.remarks ? ` — "${h.remarks}"` : ''}</span>
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums">{formatDateTimeShort(h.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </SurfaceCard>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(previewImg)} onClose={() => setPreviewImg(null)} title="Document / Receipt Preview" maxWidth="max-w-3xl">
        {previewImg && (
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
            <SafeImage src={previewImg} alt="Document preview" className="max-h-[75vh] w-full object-contain" />
          </div>
        )}
      </Modal>
    </>
  );
};
