import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  HelpCircle,
  Plus,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  BookingEstimateRecord,
  BookingRecord,
  EstimateChargeType,
  InvoiceRecord,
  ProviderPrepStatus,
} from '../../shared/types.ts';
import {
  ESTIMATE_CHARGE_LABELS,
  ESTIMATE_STATUS_LABELS,
  PARTS_EXPECTATION_LABELS,
  PROVIDER_PREP_LABELS,
  buildInvoiceBreakdown,
  calculateEstimateTotals,
  formatPricingTypeShort,
  getLatestActiveEstimate,
  getLatestApprovedEstimate,
  getPriceIncreasePercent,
  type EstimateItemInput,
} from '../../shared/pricing.ts';
import { apiFetch, formatDateTimeShort, formatINR } from '../../lib/api.ts';
import {
  Button,
  ErrorBanner,
  FormField,
  Modal,
  NoticeBanner,
  SafeImage,
  SurfaceCard,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';

export const PricingTypeTag: React.FC<{ pricingType: BookingRecord['pricingType'] }> = ({
  pricingType,
}) => (
  <span className="text-[11px] font-semibold text-slate-600">
    {formatPricingTypeShort(pricingType)}
  </span>
);

export const CustomerRequirementsCard: React.FC<{
  booking: BookingRecord;
  compact?: boolean;
}> = ({ booking, compact = false }) => {
  const hasAny =
    Boolean(booking.problemDescription) ||
    Boolean(booking.knownPartName) ||
    Boolean(booking.requirementPhotoUrl) ||
    Boolean(booking.customerNotes) ||
    Boolean(booking.partsExpectation);

  if (!hasAny) return null;

  return (
    <div className={`rounded-xl border border-slate-200 bg-slate-50/70 ${compact ? 'p-3.5' : 'p-4'} space-y-2.5 text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-[#0F2342] flex items-center gap-1.5">
          <Wrench className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" />
          Customer Requirement Notes
        </p>
        <span className="text-[11px] font-medium text-slate-600">
          {formatPricingTypeShort(booking.pricingType)} · Base{' '}
          <strong className="font-mono text-[#0F2342] tabular-nums">
            {formatINR(booking.baseAmount ?? booking.quotedAmount)}
          </strong>
        </span>
      </div>

      {booking.problemDescription && (
        <p className="text-slate-700 leading-relaxed">
          <strong className="text-[#0F2342]">Issue:</strong> {booking.problemDescription}
        </p>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-1 text-slate-600">
        <span>
          <strong className="text-[#0F2342]">Parts:</strong>{' '}
          {PARTS_EXPECTATION_LABELS[booking.partsExpectation || 'unsure']}
        </span>
        {booking.knownPartName && (
          <span>
            <strong className="text-[#0F2342]">Known part:</strong> {booking.knownPartName}
          </span>
        )}
      </div>

      {booking.customerNotes && (
        <p className="text-slate-600">
          <strong className="text-[#0F2342]">Instructions:</strong> {booking.customerNotes}
        </p>
      )}

      {booking.requirementPhotoUrl && (
        <div className="pt-1">
          <div className="w-40 aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-white">
            <SafeImage src={booking.requirementPhotoUrl} alt="Customer reported issue" />
          </div>
        </div>
      )}
    </div>
  );
};

export const ProviderPrepControls: React.FC<{
  booking: BookingRecord;
  onUpdated: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ booking, onUpdated, onNotify, onError }) => {
  const [prepStatus, setPrepStatus] = useState<ProviderPrepStatus>(
    booking.providerPrepStatus || 'inspection_required'
  );
  const [prepNotes, setPrepNotes] = useState(booking.providerPrepNotes || '');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/partner/jobs/${booking.id}/prep-status`, {
        method: 'POST',
        body: JSON.stringify({ prepStatus, prepNotes }),
      });
      onNotify(`Preparation status updated for ${booking.bookingCode}. Booking price unchanged.`);
      onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update preparation status.');
    } finally {
      setSaving(false);
    }
  };

  if (booking.status === 'Completed' || booking.status === 'Cancelled') {
    return (
      <div className="text-xs text-slate-600">
        Preparation status: <strong className="text-[#0F2342]">{PROVIDER_PREP_LABELS[booking.providerPrepStatus || 'inspection_required']}</strong>
        {booking.providerPrepNotes ? ` — ${booking.providerPrepNotes}` : ''}
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-[#0F2342]">Before Visiting — Parts Preparation</p>
        <span className="text-[11px] text-slate-500">Does not change booking price</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <select
          aria-label="Preparation status"
          value={prepStatus}
          onChange={(e) => setPrepStatus(e.target.value as ProviderPrepStatus)}
          className={selectClassName}
        >
          {Object.entries(PROVIDER_PREP_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <input
          value={prepNotes}
          onChange={(e) => setPrepNotes(e.target.value)}
          placeholder="Optional note (e.g. carrying standard valves)"
          className={inputClassName}
        />
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="secondary" size="sm" disabled={saving}>
          {saving ? 'Saving...' : 'Update Preparation Status'}
        </Button>
      </div>
    </form>
  );
};

interface DraftItemRow {
  chargeType: EstimateChargeType;
  description: string;
  quantity: string;
  unitPrice: string;
  reason: string;
  isUnavailable: boolean;
  isUnused: boolean;
}

const emptyItem = (chargeType: EstimateChargeType = 'replacement_part'): DraftItemRow => ({
  chargeType,
  description: '',
  quantity: '1',
  unitPrice: '',
  reason: '',
  isUnavailable: false,
  isUnused: false,
});

export const ProviderEstimateFormModal: React.FC<{
  booking: BookingRecord | null;
  onClose: () => void;
  onSubmitted: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ booking, onClose, onSubmitted, onNotify, onError }) => {
  const [inspectionSummary, setInspectionSummary] = useState('');
  const [providerNotes, setProviderNotes] = useState('');
  const [originalScopeSafe, setOriginalScopeSafe] = useState<'yes' | 'no' | 'unsure'>('yes');
  const [items, setItems] = useState<DraftItemRow[]>([emptyItem('replacement_part')]);
  const [submitting, setSubmitting] = useState(false);

  const baseAmount = booking ? (booking.baseAmount ?? booking.quotedAmount) : 0;
  const latestRev = booking ? getLatestActiveEstimate(booking.estimates) : null;

  const preview = useMemo(() => {
    try {
      const parsed: EstimateItemInput[] = items
        .filter((r) => r.description.trim().length >= 2 && Number(r.quantity) > 0 && Number(r.unitPrice || 0) >= 0)
        .map((r) => ({
          chargeType: r.chargeType,
          description: r.description,
          quantity: Number(r.quantity),
          unitPrice: Number(r.unitPrice || 0),
          reason: r.reason,
          isUnavailable: r.isUnavailable,
          isUnused: r.isUnused,
        }));
      if (parsed.length === 0) return { error: null, totals: null };
      return { error: null, totals: calculateEstimateTotals(baseAmount, parsed) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Invalid item entry.', totals: null };
    }
  }, [items, baseAmount]);

  const updateRow = (idx: number, patch: Partial<DraftItemRow>) => {
    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;
    if (preview.error) {
      onError(preview.error);
      return;
    }
    const payloadItems = items.map((r) => ({
      chargeType: r.chargeType,
      description: r.description.trim(),
      quantity: Number(r.quantity),
      unitPrice: Number(r.unitPrice || 0),
      reason: r.reason.trim(),
      isUnavailable: r.isUnavailable,
      isUnused: r.isUnused,
    }));
    setSubmitting(true);
    try {
      await apiFetch(`/api/partner/jobs/${booking.id}/estimates`, {
        method: 'POST',
        body: JSON.stringify({
          inspectionSummary: inspectionSummary.trim(),
          providerNotes: providerNotes.trim(),
          originalScopeSafe:
            originalScopeSafe === 'yes' ? true : originalScopeSafe === 'no' ? false : null,
          items: payloadItems,
        }),
      });
      onNotify(`Estimate sent to ${booking.customerName}. Wait for customer approval before extra work.`);
      setInspectionSummary('');
      setProviderNotes('');
      setItems([emptyItem('replacement_part')]);
      onSubmitted();
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not submit estimate.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={Boolean(booking)}
      onClose={onClose}
      title={
        booking
          ? `${latestRev ? 'Submit Revised Estimate' : 'Create On-Site Estimate'} — ${booking.bookingCode}`
          : 'Create Estimate'
      }
      maxWidth="max-w-3xl"
    >
      {booking && (
        <form onSubmit={handleSubmit} className="space-y-5">
          {latestRev && (
            <NoticeBanner tone="warning">
              Previous estimate (Rev {latestRev.revisionNumber}) is{' '}
              <strong>{ESTIMATE_STATUS_LABELS[latestRev.status] || latestRev.status}</strong>. Submitting creates a new revision — approved history is never overwritten.
              {latestRev.customerComment ? ` Customer note: "${latestRev.customerComment}"` : ''}
            </NoticeBanner>
          )}

          <FormField label="On-site inspection summary" htmlFor="est-summary" required>
            <textarea
              id="est-summary"
              required
              minLength={5}
              rows={2}
              value={inspectionSummary}
              onChange={(e) => setInspectionSummary(e.target.value)}
              placeholder="Describe what you inspected and why additional work or parts are needed..."
              className={textareaClassName}
            />
          </FormField>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#0F2342]">Itemized Additional Work &amp; Parts</p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setItems((prev) => [...prev, emptyItem()])}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Line Item
              </Button>
            </div>

            {items.map((row, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-4">
                    <select
                      aria-label="Charge type"
                      value={row.chargeType}
                      onChange={(e) => updateRow(idx, { chargeType: e.target.value as EstimateChargeType })}
                      className={selectClassName}
                    >
                      {Object.entries(ESTIMATE_CHARGE_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-8 flex gap-2">
                    <input
                      required
                      value={row.description}
                      onChange={(e) => updateRow(idx, { description: e.target.value })}
                      placeholder="Item or task description (e.g. Brass angle valve)"
                      className={inputClassName}
                    />
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 shrink-0"
                        aria-label="Remove item"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-2">
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      value={row.quantity}
                      onChange={(e) => updateRow(idx, { quantity: e.target.value })}
                      placeholder="Qty"
                      aria-label="Quantity"
                      className={`${inputClassName} font-mono tabular-nums`}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={row.unitPrice}
                      onChange={(e) => updateRow(idx, { unitPrice: e.target.value })}
                      placeholder="Unit ₹"
                      aria-label="Unit price in INR"
                      className={`${inputClassName} font-mono tabular-nums`}
                    />
                  </div>
                  <div className="sm:col-span-7">
                    <input
                      value={row.reason}
                      onChange={(e) => updateRow(idx, { reason: e.target.value })}
                      placeholder="Why needed? (helps customer approve quickly)"
                      className={inputClassName}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 pt-0.5">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.isUnavailable}
                      onChange={(e) => updateRow(idx, { isUnavailable: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    Part currently unavailable (waiting / sourcing)
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.isUnused}
                      onChange={(e) => updateRow(idx, { isUnused: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    Prepared part unused (charged ₹0)
                  </label>
                </div>
              </div>
            ))}
          </div>

          {preview.error && <ErrorBanner message={preview.error} />}

          {/* Live Estimate Summary */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-600">Original Service Charge ({formatPricingTypeShort(booking.pricingType)})</span>
              <span className="font-mono font-semibold text-[#0F2342] tabular-nums">{formatINR(baseAmount)}</span>
            </div>
            {preview.totals && (
              <>
                {preview.totals.additionalLabourAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Additional Labour</span>
                    <span className="font-mono tabular-nums">{formatINR(preview.totals.additionalLabourAmount)}</span>
                  </div>
                )}
                {preview.totals.additionalServiceAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Additional Services</span>
                    <span className="font-mono tabular-nums">{formatINR(preview.totals.additionalServiceAmount)}</span>
                  </div>
                )}
                {preview.totals.partsAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Replacement Parts (0% platform commission)</span>
                    <span className="font-mono tabular-nums">{formatINR(preview.totals.partsAmount)}</span>
                  </div>
                )}
                {preview.totals.materialsAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Materials (0% platform commission)</span>
                    <span className="font-mono tabular-nums">{formatINR(preview.totals.materialsAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-[#0F2342]">
                  <span>Proposed Total Payable</span>
                  <span className="font-mono tabular-nums">{formatINR(preview.totals.proposedTotal)}</span>
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField
              label="If customer declines extra work, can original job still be done safely?"
              htmlFor="est-safe"
            >
              <select
                id="est-safe"
                value={originalScopeSafe}
                onChange={(e) => setOriginalScopeSafe(e.target.value as 'yes' | 'no' | 'unsure')}
                className={selectClassName}
              >
                <option value="yes">Yes — original scope is safe</option>
                <option value="no">No — unsafe / impossible without repair</option>
                <option value="unsure">Unsure — requires discussion</option>
              </select>
            </FormField>
            <FormField label="Additional notes for customer (optional)" htmlFor="est-notes">
              <input
                id="est-notes"
                value={providerNotes}
                onChange={(e) => setProviderNotes(e.target.value)}
                placeholder="Expected time, warranty, part availability..."
                className={inputClassName}
              />
            </FormField>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || Boolean(preview.error)}>
              {submitting ? 'Sending Estimate...' : 'Send Estimate for Customer Approval'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export const EstimateRevisionSummary: React.FC<{
  estimate: BookingEstimateRecord;
  showAdminVarianceFlag?: boolean;
}> = ({ estimate, showAdminVarianceFlag = false }) => {
  const increasePct = getPriceIncreasePercent(estimate.baseServiceAmount, estimate.proposedTotal);
  const statusTone =
    estimate.status === 'approved'
      ? 'text-emerald-700'
      : estimate.status === 'rejected'
        ? 'text-rose-700'
        : estimate.status === 'pending_approval' || estimate.status === 'clarification_requested'
          ? 'text-amber-700'
          : 'text-slate-500';

  const Icon =
    estimate.status === 'approved'
      ? CheckCircle2
      : estimate.status === 'rejected'
        ? XCircle
        : estimate.status === 'clarification_requested'
          ? HelpCircle
          : Clock;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-bold text-[#0F2342]">Rev {estimate.revisionNumber}</span>
          <span className={`inline-flex items-center gap-1 font-semibold ${statusTone}`}>
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {ESTIMATE_STATUS_LABELS[estimate.status] || estimate.status}
          </span>
          {showAdminVarianceFlag && increasePct !== null && increasePct >= 50 && (
            <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              +{increasePct}% above base
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          {formatDateTimeShort(estimate.createdAt)}
        </span>
      </div>

      <p className="text-slate-700">
        <strong className="text-[#0F2342]">Inspection findings:</strong> {estimate.inspectionSummary}
      </p>

      {estimate.providerNotes && (
        <p className="text-slate-600">
          <strong className="text-[#0F2342]">Provider note:</strong> {estimate.providerNotes}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="px-3 py-2">Charge Item</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Unit Price</th>
              <th className="px-3 py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr className="bg-slate-50/40">
              <td className="px-3 py-2 font-medium text-[#0F2342]">Original Base Service Charge</td>
              <td className="px-3 py-2 text-slate-500">Base scope</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">1</td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(estimate.baseServiceAmount)}</td>
              <td className="px-3 py-2 text-right font-mono font-semibold text-[#0F2342] tabular-nums">
                {formatINR(estimate.baseServiceAmount)}
              </td>
            </tr>
            {estimate.items.map((item, i) => (
              <tr key={item.id ?? i}>
                <td className="px-3 py-2">
                  <p className="font-medium text-[#0F2342]">
                    {item.description}
                    {item.isUnavailable && <span className="ml-1.5 text-[11px] font-semibold text-amber-700">(Unavailable)</span>}
                    {item.isUnused && <span className="ml-1.5 text-[11px] font-semibold text-slate-500">(Unused — ₹0)</span>}
                  </p>
                  {item.reason && <p className="text-[11px] text-slate-500 mt-0.5">{item.reason}</p>}
                </td>
                <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                  {ESTIMATE_CHARGE_LABELS[item.chargeType]}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">{item.quantity}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(item.unitPrice)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold text-[#0F2342] tabular-nums">
                  {formatINR(item.totalAmount)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-50 border-t border-slate-200">
            <tr>
              <td colSpan={4} className="px-3 py-2.5 text-right font-bold text-[#0F2342]">
                Proposed Revised Total
              </td>
              <td className="px-3 py-2.5 text-right font-mono text-sm font-bold text-[#0F2342] tabular-nums">
                {formatINR(estimate.proposedTotal)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {estimate.originalScopeSafe === false && (
        <NoticeBanner tone="warning">
          Provider noted the original job cannot be safely completed without these additional repairs.
        </NoticeBanner>
      )}

      {estimate.customerComment && (
        <p className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-slate-700">
          <strong className="text-[#0F2342]">Customer response:</strong> {estimate.customerComment}
        </p>
      )}
    </div>
  );
};

export const CustomerEstimateApprovalPanel: React.FC<{
  booking: BookingRecord;
  onUpdated: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ booking, onUpdated, onNotify, onError }) => {
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState<string | null>(null);

  const estimates = booking.estimates || [];
  if (estimates.length === 0) return null;

  const latest = getLatestActiveEstimate(estimates)!;
  const canRespond =
    (latest.status === 'pending_approval' || latest.status === 'clarification_requested') &&
    booking.status !== 'Completed' &&
    booking.status !== 'Cancelled';

  const respond = async (decision: 'approve' | 'reject' | 'clarify') => {
    if (decision === 'clarify' && comment.trim().length < 3) {
      onError('Please enter your question before requesting clarification.');
      return;
    }
    setSubmitting(decision);
    try {
      await apiFetch(`/api/customer/bookings/${booking.id}/estimates/${latest.id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment: comment.trim() }),
      });
      setComment('');
      onNotify(
        decision === 'approve'
          ? `Estimate Rev ${latest.revisionNumber} approved. Your provider can now proceed.`
          : decision === 'reject'
            ? `Estimate Rev ${latest.revisionNumber} declined. Your original agreed price is protected.`
            : `Clarification question sent to ${booking.assignedPartnerName || 'your provider'}.`
      );
      onUpdated();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to submit your response.');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="font-display text-sm font-bold text-[#0F2342] flex items-center gap-1.5">
          <FileText className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
          Itemized Additional Work Estimate
        </h5>
        <span className="text-[11px] font-medium text-slate-500">
          {estimates.length} revision{estimates.length === 1 ? '' : 's'}
        </span>
      </div>

      {canRespond && (
        <NoticeBanner tone="warning">
          Review every line item carefully. Your technician will NOT perform additional work or charge beyond{' '}
          <strong className="font-mono tabular-nums">{formatINR(booking.baseAmount ?? booking.quotedAmount)}</strong>{' '}
          unless you click Approve below.
        </NoticeBanner>
      )}

      <EstimateRevisionSummary estimate={latest} />

      {canRespond && (
        <SurfaceCard padded={false} className="bg-slate-50/70">
          <div className="p-4 space-y-3">
            <FormField label="Optional note or clarification question" htmlFor={`est-cust-comment-${booking.id}`}>
              <textarea
                id={`est-cust-comment-${booking.id}`}
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Ask about part brand/warranty, or confirm approval..."
                className={textareaClassName}
              />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={submitting !== null}
                onClick={() => respond('approve')}
              >
                {submitting === 'approve' ? 'Approving...' : `Approve ${formatINR(latest.proposedTotal)}`}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting !== null}
                onClick={() => respond('clarify')}
              >
                {submitting === 'clarify' ? 'Sending...' : 'Request Clarification'}
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={submitting !== null}
                onClick={() => respond('reject')}
              >
                {submitting === 'reject' ? 'Declining...' : 'Reject Extra Charges'}
              </Button>
            </div>
          </div>
        </SurfaceCard>
      )}

      {estimates.length > 1 && (
        <details className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs">
          <summary className="cursor-pointer font-semibold text-[#0F2342]">
            View previous estimate revisions ({estimates.length - 1})
          </summary>
          <div className="mt-3 space-y-3">
            {estimates
              .filter((e) => e.id !== latest.id)
              .sort((a, b) => b.revisionNumber - a.revisionNumber)
              .map((prev) => (
                <EstimateRevisionSummary key={prev.id} estimate={prev} />
              ))}
          </div>
        </details>
      )}
    </div>
  );
};

export const ItemizedInvoiceBreakdown: React.FC<{
  invoice: InvoiceRecord;
  booking?: BookingRecord | null;
}> = ({ invoice, booking }) => {
  const breakdown = buildInvoiceBreakdown(booking, invoice);
  const approved = booking ? getLatestApprovedEstimate(booking.estimates) : null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 sm:p-4 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-[#0F2342]">Itemized Invoice Breakdown</p>
        {approved && (
          <span className="text-[11px] font-semibold text-emerald-700">
            Matches Approved Rev {approved.revisionNumber}
          </span>
        )}
      </div>
      <div className="divide-y divide-slate-200/80">
        {breakdown.sections.map((sec) => (
          <div key={sec.key} className="py-2 first:pt-0 last:pb-0 space-y-1">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold text-slate-700">{sec.label}</span>
              <span className="font-mono font-semibold text-[#0F2342] tabular-nums">
                {formatINR(sec.amount)}
              </span>
            </div>
            {sec.items.length > 0 && sec.key !== 'base' && (
              <ul className="pl-3 space-y-0.5 text-[11px] text-slate-500">
                {sec.items.map((item, idx) => (
                  <li key={idx} className="flex justify-between gap-3">
                    <span>
                      {item.description} × {item.quantity} ({formatINR(item.unitPrice)})
                    </span>
                    <span className="font-mono tabular-nums">{formatINR(item.totalAmount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-slate-300 pt-2 text-sm font-bold text-[#0F2342]">
        <span>Final Payable Amount</span>
        <span className="font-mono tabular-nums">{formatINR(breakdown.finalTotal)}</span>
      </div>
    </div>
  );
};
