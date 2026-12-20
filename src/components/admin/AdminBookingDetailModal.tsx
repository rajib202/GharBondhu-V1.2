import React, { useEffect, useState } from 'react';
import {
  Camera,
  Clock,
  Eye,
  History,
  Lock,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type {
  BookingRecord,
  BookingStatus,
  ProviderEarningRecord,
} from '../../shared/types.ts';
import { apiFetch, formatDateShort, formatDateTimeShort, formatINR } from '../../lib/api.ts';
import {
  PROVIDER_PREP_LABELS,
  formatPricingTypeShort,
} from '../../shared/pricing.ts';
import {
  CustomerRequirementsCard,
  EstimateRevisionSummary,
} from '../pricing/EstimateWorkflowComponents.tsx';
import {
  Button,
  FormField,
  Modal,
  NoticeBanner,
  SafeImage,
  StatusLabel,
  SurfaceCard,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';

export const AdminBookingDetailModal: React.FC<{
  bookingId: number | null;
  initialBooking?: BookingRecord | null;
  earnings: ProviderEarningRecord[];
  isSuperAdmin: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({
  bookingId,
  initialBooking,
  earnings,
  isSuperAdmin,
  onClose,
  onRefresh,
  onNotify,
  onError,
}) => {
  const [booking, setBooking] = useState<BookingRecord | null>(initialBooking || null);
  const [loading, setLoading] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  // Super Admin Exceptional Correction form state
  const [correctionType, setCorrectionType] = useState<
    'notes_correction' | 'metadata_correction' | 'amount_adjustment' | 'status_reopen'
  >('notes_correction');
  const [reason, setReason] = useState('');
  const [newStatus, setNewStatus] = useState<BookingStatus>('In Progress');
  const [quotedAmount, setQuotedAmount] = useState('');
  const [completionNotes, setCompletionNotes] = useState('');
  const [preferredDate, setPreferredDate] = useState('');
  const [preferredSlot, setPreferredSlot] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!bookingId) {
      setBooking(null);
      return;
    }
    setBooking(initialBooking || null);
    let active = true;
    setLoading(true);
    apiFetch<{ booking: BookingRecord }>(`/api/admin/bookings/${bookingId}`)
      .then((res) => {
        if (!active) return;
        setBooking(res.booking);
        setQuotedAmount(String(res.booking.quotedAmount));
        setCompletionNotes(res.booking.completionNotes || '');
        setPreferredDate(res.booking.preferredDate || '');
        setPreferredSlot(res.booking.preferredSlot || '');
      })
      .catch((err) => {
        if (!active) return;
        onError(err instanceof Error ? err.message : 'Unable to load booking detail.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [bookingId, initialBooking, onError]);

  const earning = booking ? earnings.find((e) => e.bookingId === booking.id) : undefined;
  const isCompleted = booking?.status === 'Completed';

  const handleApplyCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking || !isSuperAdmin) return;
    if (reason.trim().length < 5) {
      onError('A clear correction reason (minimum 5 characters) is mandatory.');
      return;
    }
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        correctionType,
        reason: reason.trim(),
      };
      if (correctionType === 'status_reopen') {
        payload.newStatus = newStatus;
      } else if (correctionType === 'amount_adjustment') {
        payload.quotedAmount = Number(quotedAmount);
      } else if (correctionType === 'notes_correction') {
        payload.completionNotes = completionNotes;
      } else if (correctionType === 'metadata_correction') {
        if (preferredDate) payload.preferredDate = preferredDate;
        if (preferredSlot) payload.preferredSlot = preferredSlot;
        payload.completionNotes = completionNotes;
      }

      const res = await apiFetch<{ booking: BookingRecord }>(`/api/admin/bookings/${booking.id}/correct`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setBooking(res.booking);
      setReason('');
      onNotify(`Booking ${booking.bookingCode} correction logged and applied.`);
      onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not apply booking correction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Modal
        open={Boolean(bookingId)}
        onClose={onClose}
        title={booking ? `Booking Details — ${booking.bookingCode}` : 'Booking Details'}
        maxWidth="max-w-4xl"
      >
        {loading && !booking ? (
          <div className="h-48 rounded-xl bg-slate-100 animate-pulse" aria-busy="true" aria-label="Loading booking details" />
        ) : !booking ? (
          <p className="text-sm text-slate-500">Booking record unavailable.</p>
        ) : (
          <div className="space-y-5">
            {/* Header Summary */}
            <SurfaceCard className="bg-slate-50/80" padded={false}>
              <div className="flex flex-wrap items-start justify-between gap-4 p-4 sm:p-5">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-bold text-[#0F2342]">{booking.bookingCode}</span>
                    <StatusLabel status={booking.status} />
                    {isCompleted && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                        <Lock className="h-3 w-3" aria-hidden="true" /> Immutable Record
                      </span>
                    )}
                  </div>
                  <h4 className="font-display text-lg font-bold text-[#0F2342]">{booking.serviceName}</h4>
                  <p className="text-xs text-slate-600">
                    Category: <strong className="text-[#0F2342]">{booking.serviceCategory}</strong> · Scheduled{' '}
                    <span className="font-mono tabular-nums">{formatDateShort(booking.preferredDate)}</span> ({booking.preferredSlot})
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <p className="text-xs text-slate-500">
                    Booking Value ({formatPricingTypeShort(booking.pricingType)})
                  </p>
                  <p className="font-mono text-xl font-bold text-[#0F2342] tabular-nums">
                    {booking.pricingType === 'quotation' && booking.quotedAmount === 0
                      ? 'On Quote'
                      : formatINR(booking.quotedAmount)}
                  </p>
                  {(booking.approvedAdditionalAmount || 0) > 0 && (
                    <p className="text-[11px] text-emerald-700 font-mono tabular-nums">
                      Base {formatINR(booking.baseAmount ?? booking.quotedAmount)} + {formatINR(booking.approvedAdditionalAmount!)} approved
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                    Created {formatDateTimeShort(booking.createdAt)}
                  </p>
                </div>
              </div>
            </SurfaceCard>

            {/* Customer, Property & Provider Info */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <SurfaceCard padded={false}>
                <div className="p-4 space-y-1">
                  <p className="font-semibold text-slate-500 text-[11px]">Customer</p>
                  <p className="text-sm font-bold text-[#0F2342]">{booking.customerName}</p>
                  <p className="font-mono text-slate-600 tabular-nums">{booking.customerPhone}</p>
                  {booking.customerNotes && (
                    <p className="mt-2 rounded-lg bg-slate-50 p-2.5 text-slate-700 border border-slate-100">
                      &ldquo;{booking.customerNotes}&rdquo;
                    </p>
                  )}
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-1">
                  <p className="font-semibold text-slate-500 text-[11px]">Property Location</p>
                  <p className="text-sm font-bold text-[#0F2342]">{booking.propertyLabel}</p>
                  <p className="text-slate-600">{booking.propertyAddress}</p>
                  <p className="text-slate-600">
                    {booking.serviceAreaName || booking.propertyLocality}
                    {booking.cityName ? `, ${booking.cityName}` : ''}
                  </p>
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 space-y-1">
                  <p className="font-semibold text-slate-500 text-[11px]">Assigned Provider &amp; Split</p>
                  <p className="text-sm font-bold text-[#0F2342]">
                    {booking.assignedPartnerName || 'Unassigned'}
                  </p>
                  {earning ? (
                    <div className="pt-1 space-y-0.5 text-slate-600">
                      <p>
                        Provider Net:{' '}
                        <strong className="font-mono text-emerald-700 tabular-nums">{formatINR(earning.providerEarning)}</strong>
                      </p>
                      <p>
                        Platform Fee:{' '}
                        <strong className="font-mono text-[#EA580C] tabular-nums">
                          {formatINR(earning.platformCommission)} ({earning.platformPercent}%)
                        </strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Mode: {earning.customerPaymentMode === 'cash_provider' ? 'Cash to Provider' : earning.customerPaymentMode === 'upi_platform' ? 'UPI to Platform' : 'Unsettled'} · Fee: {earning.platformFeeStatus || 'unsettled'}
                      </p>
                      {(earning.passThroughPartsAmount ?? 0) > 0 && (
                        <p className="text-[11px] text-emerald-700">
                          Includes <span className="font-mono tabular-nums">{formatINR(earning.passThroughPartsAmount!)}</span> pass-through parts (0% fee)
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-slate-500 pt-1">Commission split generates upon verified completion.</p>
                  )}
                </div>
              </SurfaceCard>
            </div>

            {/* Stage 3: Customer Requirements & Preparation Status */}
            <CustomerRequirementsCard booking={booking} />
            {booking.providerPrepStatus && (
              <div className="text-xs text-slate-600 px-1">
                Provider Preparation Status:{' '}
                <strong className="text-[#0F2342]">
                  {PROVIDER_PREP_LABELS[booking.providerPrepStatus]}
                </strong>
                {booking.providerPrepNotes ? ` — ${booking.providerPrepNotes}` : ''}
                {booking.unresolvedReason ? (
                  <span className="ml-2 text-rose-700 font-semibold">
                    (Unresolved: {booking.unresolvedReason})
                  </span>
                ) : null}
              </div>
            )}

            {/* Stage 3: Estimate Revisions & High-Variance Oversight */}
            {(booking.estimates || []).length > 0 && (
              <SurfaceCard padded={false}>
                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 className="font-display text-sm font-bold text-[#0F2342]">
                      Flexible Pricing &amp; Estimate Revisions ({booking.estimates!.length})
                    </h5>
                    <span className="text-[11px] text-slate-500">
                      Read-only oversight (estimates ≥ +50% over base are flagged)
                    </span>
                  </div>
                  <div className="space-y-3">
                    {[...booking.estimates!]
                      .sort((a, b) => b.revisionNumber - a.revisionNumber)
                      .map((est) => (
                        <EstimateRevisionSummary key={est.id} estimate={est} showAdminVarianceFlag />
                      ))}
                  </div>
                  {(booking.estimateHistory || []).length > 0 && (
                    <details className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs">
                      <summary className="cursor-pointer font-semibold text-[#0F2342]">
                        Estimate Audit Trail ({booking.estimateHistory!.length} events)
                      </summary>
                      <ol className="mt-2 divide-y divide-slate-200/70">
                        {booking.estimateHistory!.map((eh) => (
                          <li key={eh.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-slate-700">
                              <strong className="text-[#0F2342] capitalize">{eh.action.replace(/_/g, ' ')}</strong> by {eh.actorName} ({eh.actorRole})
                              {eh.comment ? ` — ${eh.comment}` : ''}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatDateTimeShort(eh.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
              </SurfaceCard>
            )}

            {/* Completion Notes & Media Evidence */}
            <SurfaceCard padded={false}>
              <div className="p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="font-display text-sm font-bold text-[#0F2342] flex items-center gap-2">
                    <Camera className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
                    Before &amp; After Work Verification Media
                  </h5>
                  {booking.completionNotes && (
                    <span className="text-xs text-slate-500">Completion notes attached</span>
                  )}
                </div>

                {booking.completionNotes && (
                  <p className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700">
                    <strong className="text-[#0F2342]">Provider Completion Summary:</strong> {booking.completionNotes}
                  </p>
                )}

                {(booking.media && booking.media.length > 0) || booking.beforePhotoUrl || booking.afterPhotoUrl ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {(booking.media && booking.media.length > 0
                      ? booking.media
                      : [
                          ...(booking.beforePhotoUrl
                            ? [{ id: 1, bookingId: booking.id, mediaType: 'before' as const, photoUrl: booking.beforePhotoUrl, uploadedBy: 0, uploadedByName: booking.assignedPartnerName || 'Provider', notes: '', uploadedAt: booking.updatedAt }]
                            : []),
                          ...(booking.afterPhotoUrl
                            ? [{ id: 2, bookingId: booking.id, mediaType: 'after' as const, photoUrl: booking.afterPhotoUrl, uploadedBy: 0, uploadedByName: booking.assignedPartnerName || 'Provider', notes: '', uploadedAt: booking.updatedAt }]
                            : []),
                        ]
                    ).map((m) => (
                      <div key={`${m.id}-${m.mediaType}`} className="rounded-lg border border-slate-200 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setPreviewPhoto(m.photoUrl)}
                          className="relative block w-full aspect-[16/10] bg-slate-100 group focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#0F2342]"
                        >
                          <SafeImage src={m.photoUrl} alt={`${m.mediaType} photo`} />
                          <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-[#0F2342]/80 px-2 py-1 text-[11px] font-semibold text-white">
                            <Eye className="h-3 w-3" aria-hidden="true" /> Enlarge
                          </span>
                        </button>
                        <div className="px-3 py-2 bg-slate-50 text-xs flex items-center justify-between gap-2">
                          <span className="font-semibold capitalize text-[#0F2342]">{m.mediaType} Photo</span>
                          <span className="text-slate-500 font-mono text-[11px] tabular-nums">
                            {m.uploadedByName} · {formatDateTimeShort(m.uploadedAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No Before/After photos uploaded yet.</p>
                )}
              </div>
            </SurfaceCard>

            {/* Chronological Status & Assignment Timelines */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SurfaceCard padded={false}>
                <div className="p-4 sm:p-5 space-y-3">
                  <h5 className="font-display text-sm font-bold text-[#0F2342] flex items-center gap-2">
                    <Clock className="h-4 w-4 text-slate-500" aria-hidden="true" /> Status Timeline
                  </h5>
                  <ol className="divide-y divide-slate-100 text-xs">
                    {booking.history.map((h) => (
                      <li key={h.id} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F2342]">
                            {h.fromStatus ? `${h.fromStatus} → ` : ''}
                            {h.toStatus}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                            {formatDateTimeShort(h.changedAt)}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          By {h.changedByName} ({h.changedByRole}){h.note ? ` — ${h.note}` : ''}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              </SurfaceCard>

              <SurfaceCard padded={false}>
                <div className="p-4 sm:p-5 space-y-3">
                  <h5 className="font-display text-sm font-bold text-[#0F2342] flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-slate-500" aria-hidden="true" /> Provider Assignment History
                  </h5>
                  {(booking.assignments || []).length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {booking.assignedPartnerName
                        ? `Currently assigned to ${booking.assignedPartnerName}.`
                        : 'No assignment events recorded yet.'}
                    </p>
                  ) : (
                    <ol className="divide-y divide-slate-100 text-xs">
                      {booking.assignments!.map((a) => (
                        <li key={a.id} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F2342]">{a.partnerName}</span>
                            <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                              {formatDateTimeShort(a.assignedAt)}
                            </span>
                          </div>
                          <p className="text-slate-600">
                            Assigned by {a.assignedByName} · <span className="capitalize font-semibold text-slate-700">{a.assignmentStatus}</span>
                            {a.rejectionReason ? ` — ${a.rejectionReason}` : ''}
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </SurfaceCard>
            </div>

            {/* Correction Audit History */}
            {(booking.corrections || []).length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 sm:p-5 space-y-3">
                <h5 className="font-display text-sm font-bold text-amber-950 flex items-center gap-2">
                  <History className="h-4 w-4 text-amber-700" aria-hidden="true" /> Super Admin Exceptional Correction Audit Log
                </h5>
                <div className="space-y-2.5">
                  {booking.corrections!.map((c) => (
                    <div key={c.id} className="rounded-lg bg-white border border-amber-200 p-3 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F2342] capitalize">{c.correctionType.replace(/_/g, ' ')}</span>
                        <span className="font-mono text-slate-500 tabular-nums">{c.adminName} · {formatDateTimeShort(c.createdAt)}</span>
                      </div>
                      <p className="text-slate-700"><strong>Reason:</strong> {c.reason}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 font-mono text-[11px] text-slate-600">
                        <div className="rounded-md bg-slate-50 border border-slate-100 p-2 overflow-x-auto">Before: {JSON.stringify(c.previousSnapshot)}</div>
                        <div className="rounded-md bg-slate-50 border border-slate-100 p-2 overflow-x-auto">After: {JSON.stringify(c.newSnapshot)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Exceptional Correction Section (Super Admin ONLY) */}
            {isSuperAdmin ? (
              <form onSubmit={handleApplyCorrection} className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 sm:p-5 space-y-4">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="h-4 w-4 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h5 className="font-display text-sm font-bold text-rose-950">
                      Super Admin Exceptional Correction
                    </h5>
                    <p className="text-xs text-rose-800 mt-0.5">
                      Completed bookings are immutable for regular operations and Area Managers. Only Super Admin can apply audited adjustments below (financial reopen or amount changes require no settled payouts or collections).
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="Correction Action" htmlFor="bk-corr-type">
                    <select
                      id="bk-corr-type"
                      value={correctionType}
                      onChange={(e) =>
                        setCorrectionType(
                          e.target.value as 'notes_correction' | 'metadata_correction' | 'amount_adjustment' | 'status_reopen'
                        )
                      }
                      className={selectClassName}
                    >
                      <option value="notes_correction">Correct Completion Notes</option>
                      <option value="metadata_correction">Correct Date / Slot / Notes</option>
                      <option value="amount_adjustment">Adjust Booking Amount (unsettled only)</option>
                      <option value="status_reopen">Reopen Completed Booking (unsettled only)</option>
                    </select>
                  </FormField>

                  {correctionType === 'status_reopen' && (
                    <FormField label="Target Status" htmlFor="bk-corr-status">
                      <select
                        id="bk-corr-status"
                        value={newStatus}
                        onChange={(e) => setNewStatus(e.target.value as BookingStatus)}
                        className={selectClassName}
                      >
                        <option value="In Progress">In Progress</option>
                        <option value="Accepted">Accepted</option>
                        <option value="Partner Assigned">Partner Assigned</option>
                      </select>
                    </FormField>
                  )}

                  {correctionType === 'amount_adjustment' && (
                    <FormField label="New Booking Amount (₹)" htmlFor="bk-corr-amount">
                      <input
                        id="bk-corr-amount"
                        type="number"
                        min={0}
                        step="0.01"
                        required
                        value={quotedAmount}
                        onChange={(e) => setQuotedAmount(e.target.value)}
                        className={`${inputClassName} font-mono tabular-nums`}
                      />
                    </FormField>
                  )}

                  {correctionType === 'metadata_correction' && (
                    <>
                      <FormField label="Preferred Date" htmlFor="bk-corr-date">
                        <input
                          id="bk-corr-date"
                          type="date"
                          value={preferredDate}
                          onChange={(e) => setPreferredDate(e.target.value)}
                          className={inputClassName}
                        />
                      </FormField>
                      <FormField label="Preferred Slot" htmlFor="bk-corr-slot">
                        <input
                          id="bk-corr-slot"
                          value={preferredSlot}
                          onChange={(e) => setPreferredSlot(e.target.value)}
                          className={inputClassName}
                        />
                      </FormField>
                    </>
                  )}
                </div>

                {(correctionType === 'notes_correction' || correctionType === 'metadata_correction') && (
                  <FormField label="Completion Notes" htmlFor="bk-corr-notes">
                    <textarea
                      id="bk-corr-notes"
                      rows={2}
                      value={completionNotes}
                      onChange={(e) => setCompletionNotes(e.target.value)}
                      className={textareaClassName}
                    />
                  </FormField>
                )}

                <FormField label="Mandatory Audit Reason" htmlFor="bk-corr-reason" required>
                  <input
                    id="bk-corr-reason"
                    required
                    minLength={5}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Explain why this exceptional correction is authorized..."
                    className={inputClassName}
                  />
                </FormField>

                <div className="flex justify-end">
                  <Button type="submit" variant="danger" size="sm" disabled={submitting}>
                    {submitting ? 'Applying...' : 'Apply Audited Correction'}
                  </Button>
                </div>
              </form>
            ) : isCompleted ? (
              <NoticeBanner tone="warning">
                This booking is Completed and locked. Contact a Super Admin if an exceptional post-completion correction is required.
              </NoticeBanner>
            ) : null}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(previewPhoto)} onClose={() => setPreviewPhoto(null)} title="Booking Photo Evidence" maxWidth="max-w-3xl">
        {previewPhoto && (
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
            <SafeImage src={previewPhoto} alt="Booking evidence preview" className="max-h-[75vh] w-full object-contain" />
          </div>
        )}
      </Modal>
    </>
  );
};
