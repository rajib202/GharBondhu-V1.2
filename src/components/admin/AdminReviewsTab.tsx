import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, EyeOff, History, Search, Star, X } from 'lucide-react';
import type { AdminReviewRecord, CityRecord, ReviewModerationStatus } from '../../shared/types.ts';
import { apiFetch, formatDateTimeShort } from '../../lib/api.ts';
import {
  Button,
  EmptyState,
  FormField,
  KpiMetricCard,
  Modal,
  StatusLabel,
  SurfaceCard,
  TableSkeleton,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';

export const AdminReviewsTab: React.FC<{
  cities: CityRecord[];
  onRefreshOverview: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ cities, onRefreshOverview, onNotify, onError }) => {
  const [reviews, setReviews] = useState<AdminReviewRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewModerationStatus>('all');
  const [cityFilter, setCityFilter] = useState('all');
  const [ratingFilter, setRatingFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [moderating, setModerating] = useState<{ review: AdminReviewRecord; action: 'approve' | 'hide' | 'reject' } | null>(null);
  const [remarks, setRemarks] = useState('');
  const [historyReview, setHistoryReview] = useState<AdminReviewRecord | null>(null);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ reviews: AdminReviewRecord[] }>('/api/admin/reviews');
      setReviews(res.reviews);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load reviews.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reviews.filter((r) => {
      if (statusFilter !== 'all' && r.moderationStatus !== statusFilter) return false;
      if (cityFilter !== 'all' && String(r.cityId) !== cityFilter) return false;
      if (ratingFilter !== 'all' && String(r.rating) !== ratingFilter) return false;
      if (q) {
        const hay = `${r.bookingCode} ${r.customerName} ${r.providerName} ${r.serviceName} ${r.comment}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reviews, search, statusFilter, cityFilter, ratingFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleModerateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderating) return;
    try {
      await apiFetch(`/api/admin/reviews/${moderating.review.id}/moderate`, {
        method: 'POST',
        body: JSON.stringify({ action: moderating.action, remarks }),
      });
      setModerating(null);
      setRemarks('');
      onNotify(`Review updated (${moderating.action}). Provider public rating recalculated.`);
      await loadReviews();
      onRefreshOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Moderation failed.');
    }
  };

  const pendingCount = reviews.filter((r) => r.moderationStatus === 'pending').length;
  const approvedCount = reviews.filter((r) => r.moderationStatus === 'approved').length;
  const hiddenOrRejectedCount = reviews.filter(
    (r) => r.moderationStatus === 'hidden' || r.moderationStatus === 'rejected'
  ).length;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiMetricCard label="Total Reviews" value={reviews.length} />
        <KpiMetricCard label="Pending Moderation" value={pendingCount} helper="Awaiting review" />
        <KpiMetricCard label="Published (Approved)" value={approvedCount} />
        <KpiMetricCard label="Hidden / Rejected" value={hiddenOrRejectedCount} />
      </div>

      <SurfaceCard className="p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="relative sm:col-span-2">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search booking, customer, provider, comment…"
            aria-label="Search reviews"
            className={`${inputClassName} pl-9 py-2 text-xs`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value as 'all' | ReviewModerationStatus); setPage(1); }}
          aria-label="Filter by moderation status"
          className={`${selectClassName} py-2 text-xs`}
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending Moderation</option>
          <option value="approved">Approved</option>
          <option value="hidden">Hidden</option>
          <option value="rejected">Rejected</option>
        </select>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={cityFilter}
            onChange={(e) => { setCityFilter(e.target.value); setPage(1); }}
            aria-label="Filter by city"
            className={`${selectClassName} py-2 text-xs`}
          >
            <option value="all">All Cities</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select
            value={ratingFilter}
            onChange={(e) => { setRatingFilter(e.target.value); setPage(1); }}
            aria-label="Filter by rating"
            className={`${selectClassName} py-2 text-xs`}
          >
            <option value="all">All Ratings</option>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} Star</option>)}
          </select>
        </div>
      </SurfaceCard>

      {loading ? (
        <SurfaceCard padded={false}>
          <TableSkeleton rows={4} cols={3} />
        </SurfaceCard>
      ) : pageRows.length === 0 ? (
        <EmptyState title="No customer reviews found" description="Reviews submitted on completed bookings appear here for moderation." />
      ) : (
        <div className="space-y-3">
          {pageRows.map((r) => (
            <SurfaceCard key={r.id} className="p-5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-bold text-[#0F2342]">{r.bookingCode}</span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#EA580C] tabular-nums">
                      <Star className="h-3.5 w-3.5 fill-[#EA580C]" aria-hidden="true" /> {r.rating}/5
                    </span>
                    <StatusLabel
                      status={
                        r.moderationStatus === 'pending'
                          ? 'Pending'
                          : r.moderationStatus === 'approved'
                            ? 'Approved'
                            : r.moderationStatus === 'hidden'
                              ? 'Hidden'
                              : 'Rejected'
                      }
                    />
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    <strong className="text-[#0F2342]">{r.customerName}</strong> reviewed{' '}
                    <strong className="text-[#0F2342]">{r.providerName}</strong> ({r.serviceName}
                    {r.cityName ? ` · ${r.cityName}` : ''}) · {formatDateTimeShort(r.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {r.moderationStatus !== 'approved' && (
                    <Button variant="navy" size="sm" onClick={() => { setModerating({ review: r, action: 'approve' }); setRemarks(''); }}>
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Approve
                    </Button>
                  )}
                  {r.moderationStatus !== 'hidden' && (
                    <Button variant="secondary" size="sm" onClick={() => { setModerating({ review: r, action: 'hide' }); setRemarks(''); }}>
                      <EyeOff className="h-3 w-3" aria-hidden="true" />
                      Hide
                    </Button>
                  )}
                  {r.moderationStatus !== 'rejected' && (
                    <Button variant="ghost" size="sm" onClick={() => { setModerating({ review: r, action: 'reject' }); setRemarks(''); }}>
                      <X className="h-3 w-3" aria-hidden="true" />
                      Reject
                    </Button>
                  )}
                  {r.history.length > 0 && (
                    <Button variant="secondary" size="sm" onClick={() => setHistoryReview(r)}>
                      <History className="h-3 w-3" aria-hidden="true" />
                      Audit ({r.history.length})
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                {r.comment || <span className="italic text-slate-400">No text comment provided.</span>}
              </p>
              {r.adminRemarks && (
                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                  Moderation note ({r.moderatedByName || 'Admin'}): {r.adminRemarks}
                </p>
              )}
            </SurfaceCard>
          ))}
        </div>
      )}

      {filtered.length > pageSize && (
        <SurfaceCard className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span className="tabular-nums">
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of {filtered.length} review(s)
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Prev
            </Button>
            <span className="font-mono text-xs tabular-nums">Page {safePage} / {totalPages}</span>
            <Button variant="secondary" size="sm" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </SurfaceCard>
      )}

      <Modal
        open={Boolean(moderating)}
        onClose={() => setModerating(null)}
        title={`Confirm Review ${moderating?.action ? moderating.action.charAt(0).toUpperCase() + moderating.action.slice(1) : ''}`}
      >
        <form onSubmit={handleModerateSubmit} className="space-y-4">
          {moderating && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <strong className="font-mono text-[#0F2342]">{moderating.review.bookingCode}</strong> — {moderating.review.rating}/5: &ldquo;{moderating.review.comment}&rdquo;
            </div>
          )}
          <FormField label="Moderation Remarks (Optional)" htmlFor="rev-remarks">
            <textarea
              id="rev-remarks"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Reason or internal audit note…"
              className={textareaClassName}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setModerating(null)}>Cancel</Button>
            <Button type="submit" variant="navy">Save Moderation Decision</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(historyReview)} onClose={() => setHistoryReview(null)} title="Review Moderation Audit History">
        {historyReview && (
          <div className="space-y-3 text-xs">
            {historyReview.history.map((h) => (
              <div key={h.id} className="rounded-lg border border-slate-200 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F2342] capitalize">
                    {h.previousStatus || 'new'} → {h.newStatus} ({h.action})
                  </span>
                  <span className="font-mono text-slate-500 tabular-nums">{formatDateTimeShort(h.createdAt)}</span>
                </div>
                <p className="text-slate-600">Moderator: {h.moderatorName}{h.remarks ? ` — ${h.remarks}` : ''}</p>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
};
