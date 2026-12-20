import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Eye,
  IndianRupee,
  Percent,
  TrendingUp,
  Upload,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  FinanceDashboardOverview,
  PayoutMethod,
  PayoutRequestStatus,
  ProviderEarningRecord,
  ProviderPayoutRecord,
  ProviderPayoutRequestRecord,
  SafeUser,
} from '../../shared/types.ts';
import { apiFetch, formatDateShort, formatINR, uploadSinglePhoto } from '../../lib/api.ts';
import {
  Button,
  DataTableShell,
  EmptyState,
  FilterSegmentedControl,
  FormField,
  KpiMetricCard,
  Modal,
  NoticeBanner,
  SafeImage,
  StatusLabel,
  SurfaceCard,
  TableSkeleton,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';

type FinanceSection = 'overview' | 'payouts' | 'cash' | 'managers';

export const AdminFinanceTab: React.FC<{
  isSuperAdmin: boolean;
  partners: SafeUser[];
  providerEarnings: ProviderEarningRecord[];
  providerPayouts: ProviderPayoutRecord[];
  onRefreshOverview: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({
  isSuperAdmin,
  partners,
  providerEarnings,
  providerPayouts,
  onRefreshOverview,
  onNotify,
  onError,
}) => {
  const [section, setSection] = useState<FinanceSection>('overview');
  const [finance, setFinance] = useState<FinanceDashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Payout request action modal (Mark Paid requires ref + receiptUrl; Approve/Process/Reject/Fail take remarks)
  const [payoutActionTarget, setPayoutActionTarget] = useState<{
    req: ProviderPayoutRequestRecord;
    action: 'approve' | 'processing' | 'mark_paid' | 'reject' | 'fail';
  } | null>(null);
  const [prRef, setPrRef] = useState('');
  const [prReceiptUrl, setPrReceiptUrl] = useState('');
  const [prRemarks, setPrRemarks] = useState('');
  const [uploadingPrReceipt, setUploadingPrReceipt] = useState(false);

  // Cash Collection form
  const [ccProviderId, setCcProviderId] = useState('');
  const [ccAmount, setCcAmount] = useState('');
  const [ccMethod, setCcMethod] = useState<'cash' | 'upi' | 'bank_transfer'>('cash');
  const [ccReceiptNo, setCcReceiptNo] = useState('');
  const [ccReceiptUrl, setCcReceiptUrl] = useState('');
  const [ccNotes, setCcNotes] = useState('');
  const [uploadingCcReceipt, setUploadingCcReceipt] = useState(false);

  // Manager commission rate drafts
  const [cityRateDrafts, setCityRateDrafts] = useState<Record<number, string>>({});
  const [managerRateDrafts, setManagerRateDrafts] = useState<Record<number, string>>({});

  // Manager Commission Settlement form
  const [msCityAdminId, setMsCityAdminId] = useState('');
  const [msAmount, setMsAmount] = useState('');
  const [msMethod, setMsMethod] = useState<PayoutMethod>('bank_transfer');
  const [msRef, setMsRef] = useState('');
  const [msReceiptUrl, setMsReceiptUrl] = useState('');
  const [msNotes, setMsNotes] = useState('');
  const [uploadingMsReceipt, setUploadingMsReceipt] = useState(false);

  // Payout Request Status filter
  const [prStatusFilter, setPrStatusFilter] = useState<'All' | PayoutRequestStatus>('All');

  // Direct manual payout form (verified UPI earnings)
  const [manualProviderId, setManualProviderId] = useState('');
  const [manualEarningIds, setManualEarningIds] = useState<number[]>([]);
  const [manualMethod, setManualMethod] = useState<PayoutMethod>('upi');
  const [manualRef, setManualRef] = useState('');
  const [manualReceiptUrl, setManualReceiptUrl] = useState('');
  const [uploadingManualReceipt, setUploadingManualReceipt] = useState(false);
  const [manualNotes, setManualNotes] = useState('');

  const loadFinance = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ finance: FinanceDashboardOverview }>('/api/admin/finance');
      setFinance(res.finance);
      const cDrafts: Record<number, string> = {};
      res.finance.cityManagerRates.forEach((c) => {
        cDrafts[c.cityId] = String(c.commissionPercent);
      });
      setCityRateDrafts(cDrafts);
      const mDrafts: Record<number, string> = {};
      res.finance.managerSummaries.forEach((m) => {
        mDrafts[m.cityAdminId] = m.configuredRate === null ? '' : String(m.configuredRate);
      });
      setManagerRateDrafts(mDrafts);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load financial dashboard.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    loadFinance();
  }, [loadFinance]);

  const handleUploadReceipt = async (
    target: 'pr' | 'cc' | 'ms' | 'manual',
    file: File
  ) => {
    if (target === 'pr') setUploadingPrReceipt(true);
    if (target === 'cc') setUploadingCcReceipt(true);
    if (target === 'ms') setUploadingMsReceipt(true);
    if (target === 'manual') setUploadingManualReceipt(true);
    try {
      const url = await uploadSinglePhoto(file);
      if (target === 'pr') setPrReceiptUrl(url);
      if (target === 'cc') setCcReceiptUrl(url);
      if (target === 'ms') setMsReceiptUrl(url);
      if (target === 'manual') setManualReceiptUrl(url);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Receipt upload failed.');
    } finally {
      setUploadingPrReceipt(false);
      setUploadingCcReceipt(false);
      setUploadingMsReceipt(false);
      setUploadingManualReceipt(false);
    }
  };

  const handlePayoutActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutActionTarget) return;
    try {
      await apiFetch(`/api/admin/payout-requests/${payoutActionTarget.req.id}/action`, {
        method: 'POST',
        body: JSON.stringify({
          action: payoutActionTarget.action,
          paymentReference: payoutActionTarget.action === 'mark_paid' ? prRef.trim() : undefined,
          receiptUrl: payoutActionTarget.action === 'mark_paid' ? prReceiptUrl.trim() : undefined,
          adminRemarks: prRemarks.trim(),
        }),
      });
      setPayoutActionTarget(null);
      setPrRef('');
      setPrReceiptUrl('');
      setPrRemarks('');
      onNotify('Payout request updated.');
      await loadFinance();
      onRefreshOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Payout request action failed.');
    }
  };

  const handleRecordCashCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ccReceiptUrl) {
      onError('Please upload payment proof / receipt before confirming collection.');
      return;
    }
    try {
      await apiFetch('/api/admin/cash-collections', {
        method: 'POST',
        body: JSON.stringify({
          providerId: Number(ccProviderId),
          amount: Number(ccAmount),
          paymentMethod: ccMethod,
          receiptNumber: ccReceiptNo.trim(),
          receiptUrl: ccReceiptUrl.trim(),
          notes: ccNotes.trim(),
        }),
      });
      setCcAmount('');
      setCcReceiptNo('');
      setCcReceiptUrl('');
      setCcNotes('');
      onNotify('Cash commission collection confirmed & provider liability updated.');
      await loadFinance();
      onRefreshOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not record cash collection.');
    }
  };

  const handleSaveCityManagerRate = async (cityId: number) => {
    try {
      await apiFetch(`/api/admin/manager-commission/city/${cityId}`, {
        method: 'PUT',
        body: JSON.stringify({ commissionPercent: Number(cityRateDrafts[cityId] ?? 0) }),
      });
      onNotify('City default Area Manager commission rate updated.');
      await loadFinance();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update city manager rate.');
    }
  };

  const handleSaveIndividualManagerRate = async (cityAdminId: number, clearToDefault: boolean) => {
    try {
      const val = clearToDefault ? null : Number(managerRateDrafts[cityAdminId] || 0);
      await apiFetch(`/api/admin/manager-commission/manager/${cityAdminId}`, {
        method: 'PUT',
        body: JSON.stringify({ commissionPercent: val }),
      });
      onNotify(clearToDefault ? 'Manager rate reset to City Default.' : 'Individual Area Manager rate saved.');
      await loadFinance();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update manager rate.');
    }
  };

  const handleRecordManagerSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msReceiptUrl) {
      onError('Upload payment proof / receipt to confirm Area Manager settlement.');
      return;
    }
    try {
      await apiFetch('/api/admin/manager-commission/settlements', {
        method: 'POST',
        body: JSON.stringify({
          cityAdminId: Number(msCityAdminId),
          amount: Number(msAmount),
          paymentMethod: msMethod,
          paymentReference: msRef.trim(),
          receiptUrl: msReceiptUrl.trim(),
          notes: msNotes.trim(),
        }),
      });
      setMsAmount('');
      setMsRef('');
      setMsReceiptUrl('');
      setMsNotes('');
      onNotify('Area Manager commission settlement recorded.');
      await loadFinance();
      onRefreshOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Settlement failed.');
    }
  };

  const handleDirectManualPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/payouts', {
        method: 'POST',
        body: JSON.stringify({
          providerId: Number(manualProviderId),
          earningIds: manualEarningIds,
          paymentMethod: manualMethod,
          paymentReference: manualRef.trim(),
          receiptUrl: manualReceiptUrl.trim(),
          notes: manualNotes.trim(),
        }),
      });
      setManualEarningIds([]);
      setManualRef('');
      setManualReceiptUrl('');
      setManualNotes('');
      onNotify('Manual payout settled.');
      await loadFinance();
      onRefreshOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not record payout.');
    }
  };

  if (loading && !finance) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-[104px] rounded-xl border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
        <DataTableShell title="Loading finance ledger">
          <TableSkeleton rows={6} cols={6} />
        </DataTableShell>
      </div>
    );
  }
  if (!finance) {
    return (
      <EmptyState
        title="Finance overview unavailable"
        description="Retry to reload ledger balances, payouts, and cash collection records."
        actionLabel="Retry"
        onAction={loadFinance}
      />
    );
  }

  const activePayoutCount = finance.payoutRequests.filter((r) =>
    ['Pending', 'Approved', 'Processing'].includes(r.status)
  ).length;
  const openCashCount = finance.cashLiabilities.filter((l) => l.status !== 'settled').length;
  const providersWithCashDue = finance.providerSummaries.filter((p) => p.outstandingCashLiability > 0);
  const filteredRequests = finance.payoutRequests.filter((r) => prStatusFilter === 'All' || r.status === prStatusFilter);
  const manualEligibleEarnings = providerEarnings.filter(
    (e) =>
      String(e.providerId) === manualProviderId &&
      e.paymentStatus === 'Pending' &&
      e.customerPaymentMode === 'upi_platform'
  );

  return (
    <div className="space-y-6">
      <FilterSegmentedControl<FinanceSection>
        ariaLabel="Finance workspace sections"
        value={section}
        onChange={setSection}
        options={[
          { value: 'overview', label: 'Overview & Reports' },
          { value: 'payouts', label: 'Provider Payouts', count: activePayoutCount },
          { value: 'cash', label: 'Cash Collections', count: openCashCount },
          { value: 'managers', label: isSuperAdmin ? 'Manager Commissions' : 'My Commission' },
        ]}
      />

      {/* SECTION 1: OVERVIEW & REPORTS */}
      {section === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetricCard
              label="Completed Booking Value"
              value={formatINR(finance.totalCompletedBookingValue)}
              helper="Verified completed jobs"
              icon={IndianRupee}
            />
            <KpiMetricCard
              label="Platform Commission"
              value={formatINR(finance.totalPlatformCommission)}
              helper={`Settled: ${formatINR(finance.settledPlatformCommission)} · Due: ${formatINR(finance.unsettledPlatformCommission)}`}
              icon={TrendingUp}
            />
            <KpiMetricCard
              label="Provider Earnings"
              value={formatINR(finance.totalProviderEarnings)}
              helper={`Paid: ${formatINR(finance.totalProviderPayouts)} · Locked: ${formatINR(finance.lockedPayoutRequests)}`}
              icon={Wallet}
            />
            <KpiMetricCard
              label="Withdrawable Liabilities"
              value={formatINR(finance.pendingPayoutLiabilities)}
              helper={`Cash owed by pros: ${formatINR(finance.outstandingCashCollection)}`}
              icon={Banknote}
            />
            <KpiMetricCard
              label="Cash Commission Collected"
              value={formatINR(finance.totalCashCollected)}
              helper="Confirmed receipts"
              icon={CheckCircle2}
            />
            <KpiMetricCard
              label="Outstanding Cash Due"
              value={formatINR(finance.outstandingCashCollection)}
              helper={providersWithCashDue.length ? `${providersWithCashDue.length} provider(s) due` : 'All settled'}
              icon={AlertTriangle}
            />
            <KpiMetricCard
              label="Manager Commission Earned"
              value={formatINR(finance.totalManagerCommissionEarned)}
              helper={`Settled: ${formatINR(finance.totalManagerCommissionSettled)}`}
              icon={Percent}
            />
            <KpiMetricCard
              label="Manager Commission Payable"
              value={formatINR(finance.remainingManagerCommissionPayable)}
              helper="Independent of provider payouts"
              icon={UserCheck}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <DataTableShell title="Monthly Financial Summary" description="Chronological booking value, platform fee, payouts, and cash collections.">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Month</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Jobs</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Gross</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Platform</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Payouts</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Cash Coll.</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Mgr Comm.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.monthlySummary.map((m) => (
                    <tr key={m.month} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F2342] whitespace-nowrap">{m.month}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-700">{m.bookingsCount}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-[#0F2342]">{formatINR(m.bookingValue)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-[#EA580C]">{formatINR(m.platformCommission)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-emerald-700">{formatINR(m.providerPayouts)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-700">{formatINR(m.cashCollected)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-700">{formatINR(m.managerCommission)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTableShell>

            <DataTableShell title="Yearly Financial Summary" description="Annual totals for completed jobs and platform splits.">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Year</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Jobs</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Gross Value</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Platform</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Provider Share</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Cash Coll.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.yearlySummary.map((y) => (
                    <tr key={y.year} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F2342]">{y.year}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-700">{y.bookingsCount}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-[#0F2342]">{formatINR(y.bookingValue)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-[#EA580C]">{formatINR(y.platformCommission)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-emerald-700">{formatINR(y.providerEarnings)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-700">{formatINR(y.cashCollected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTableShell>
          </div>

          <DataTableShell title="Provider Balance Sheet Overview" description="Live ledger snapshot reconciling UPI earnings, cash shares, liabilities, and locked requests.">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Provider</th>
                  <th className="px-4 py-3 font-semibold text-right">Gross</th>
                  <th className="px-4 py-3 font-semibold text-right">UPI Share</th>
                  <th className="px-4 py-3 font-semibold text-right">Direct Cash Share</th>
                  <th className="px-4 py-3 font-semibold text-right">Paid Out</th>
                  <th className="px-4 py-3 font-semibold text-right">Cash Comm. Owed</th>
                  <th className="px-4 py-3 font-semibold text-right">Locked Req.</th>
                  <th className="px-4 py-3 font-semibold text-right">Available Withdrawable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {finance.providerSummaries.map((ps) => (
                  <tr key={ps.providerId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F2342]">{ps.providerName}</div>
                      <div className="text-[11px] text-slate-500">{ps.cityName || '—'} · {ps.completedBookingsCount} jobs</div>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-[#0F2342]">{formatINR(ps.grossBookingValue)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-700">{formatINR(ps.upiPlatformShare)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-700">{formatINR(ps.cashCollectedDirectShare)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-700">{formatINR(ps.paidOutTotal)}</td>
                    <td className={`px-4 py-3 font-mono tabular-nums text-right font-semibold ${ps.outstandingCashLiability > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
                      {formatINR(ps.outstandingCashLiability)}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-slate-700">{formatINR(ps.lockedInRequests)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right font-bold text-emerald-700">{formatINR(ps.availableBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>
        </div>
      )}

      {/* SECTION 2: PROVIDER PAYOUT REQUESTS & PAYOUTS */}
      {section === 'payouts' && (
        <div className="space-y-6">
          {!isSuperAdmin && (
            <NoticeBanner tone="info">
              Viewing provider payout requests and confirmed settlements in your assigned city. Only Super Admin can approve or disburse provider payouts.
            </NoticeBanner>
          )}

          <DataTableShell
            title="Provider Payout Requests Queue"
            description="Review, process, and settle withdrawal requests with mandatory UTR and receipt proof."
            toolbar={
              <select
                value={prStatusFilter}
                onChange={(e) => setPrStatusFilter(e.target.value as 'All' | PayoutRequestStatus)}
                aria-label="Filter payout requests by status"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0F2342]"
              >
                <option value="All">All Statuses</option>
                {(['Pending', 'Approved', 'Processing', 'Paid', 'Rejected', 'Failed'] as const).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            }
          >
            {filteredRequests.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No provider payout requests match this filter.</div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Provider &amp; City</th>
                    <th className="px-4 py-3 font-semibold text-right">Requested</th>
                    <th className="px-4 py-3 font-semibold">Destination</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Reference / Proof</th>
                    {isSuperAdmin && <th className="px-4 py-3 font-semibold text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRequests.map((req) => (
                    <tr key={req.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0F2342]">{req.providerName}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">{req.cityName || '—'} · {formatDateShort(req.createdAt)}</div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="font-mono font-bold text-[#0F2342] tabular-nums">{formatINR(req.requestedAmount)}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">Bal: {formatINR(req.availableSnapshot)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="uppercase font-semibold text-slate-700">{req.paymentMethod.replace('_', ' ')}</div>
                        <div className="font-mono text-[11px] text-slate-600">{req.payoutDestination}</div>
                      </td>
                      <td className="px-4 py-3"><StatusLabel status={req.status} /></td>
                      <td className="px-4 py-3">
                        {req.paymentReference && <div className="font-mono text-[#0F2342]">{req.paymentReference}</div>}
                        {req.adminRemarks && <div className="text-slate-500">{req.adminRemarks}</div>}
                        {req.receiptUrl && (
                          <button type="button" onClick={() => setPreviewUrl(req.receiptUrl)} className="inline-flex items-center gap-1 text-[#EA580C] font-semibold hover:underline">
                            <Eye className="h-3 w-3" aria-hidden="true" /> View Receipt
                          </button>
                        )}
                      </td>
                      {isSuperAdmin && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {req.status === 'Pending' && (
                              <Button variant="navy" size="sm" onClick={() => setPayoutActionTarget({ req, action: 'approve' })}>
                                Approve
                              </Button>
                            )}
                            {(req.status === 'Pending' || req.status === 'Approved') && (
                              <Button variant="secondary" size="sm" onClick={() => setPayoutActionTarget({ req, action: 'processing' })}>
                                Processing
                              </Button>
                            )}
                            {['Pending', 'Approved', 'Processing'].includes(req.status) && (
                              <Button variant="primary" size="sm" onClick={() => setPayoutActionTarget({ req, action: 'mark_paid' })}>
                                Mark Paid
                              </Button>
                            )}
                            {(req.status === 'Pending' || req.status === 'Approved') && (
                              <Button variant="ghost" size="sm" onClick={() => setPayoutActionTarget({ req, action: 'reject' })} className="text-rose-700 hover:bg-rose-50 hover:text-rose-800">
                                Reject
                              </Button>
                            )}
                            {(req.status === 'Approved' || req.status === 'Processing') && (
                              <Button variant="ghost" size="sm" onClick={() => setPayoutActionTarget({ req, action: 'fail' })} className="text-amber-800 hover:bg-amber-50 hover:text-amber-900">
                                Fail
                              </Button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </DataTableShell>

          {isSuperAdmin && (
            <SurfaceCard>
              <form onSubmit={handleDirectManualPayout} className="space-y-4">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#0F2342]">Direct Manual Provider Payout (UPI-Platform Earnings)</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Settles selected verified UPI-platform job earnings directly, subject to cash liability and locked-request checks.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <FormField label="Provider" htmlFor="manual-payout-provider" required>
                    <select
                      id="manual-payout-provider"
                      required
                      value={manualProviderId}
                      onChange={(e) => { setManualProviderId(e.target.value); setManualEarningIds([]); }}
                      className={selectClassName}
                    >
                      <option value="">Select provider...</option>
                      {partners.map((p) => (
                        <option key={p.id} value={p.id}>{p.fullName} ({p.partnerProfile?.cityName || '—'})</option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Payment Method" htmlFor="manual-payout-method">
                    <select
                      id="manual-payout-method"
                      value={manualMethod}
                      onChange={(e) => setManualMethod(e.target.value as PayoutMethod)}
                      className={selectClassName}
                    >
                      <option value="upi">UPI Transfer</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="cash">Cash Handover</option>
                    </select>
                  </FormField>
                  <FormField label="UTR / Reference" htmlFor="manual-payout-ref" required>
                    <input
                      id="manual-payout-ref"
                      required
                      minLength={4}
                      value={manualRef}
                      onChange={(e) => setManualRef(e.target.value)}
                      placeholder="UTR / Transfer Ref / Receipt #"
                      className={`${inputClassName} font-mono`}
                    />
                  </FormField>
                </div>

                {manualProviderId && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-xs">
                    {manualEligibleEarnings.length === 0 ? (
                      <p className="text-slate-500">No unsettled verified UPI-platform earnings for this provider.</p>
                    ) : (
                      manualEligibleEarnings.map((e) => (
                        <label key={e.id} className="flex items-center justify-between gap-2 cursor-pointer">
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={manualEarningIds.includes(e.id)}
                              onChange={(ev) =>
                                setManualEarningIds((prev) => ev.target.checked ? [...prev, e.id] : prev.filter((id) => id !== e.id))
                              }
                            />
                            <span className="font-mono text-[#0F2342]">{e.bookingCode}</span>
                            <span className="text-slate-700">{e.serviceName}</span>
                          </span>
                          <span className="font-mono font-bold text-[#0F2342] tabular-nums">{formatINR(e.providerEarning)}</span>
                        </label>
                      ))
                    )}
                  </div>
                )}

                <div className="space-y-2 text-xs">
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 font-semibold text-[#0F2342] hover:bg-slate-100 transition-colors">
                    <Upload className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    {uploadingManualReceipt
                      ? 'Uploading receipt...'
                      : manualReceiptUrl
                        ? 'Replace Payment Receipt Proof'
                        : 'Upload Payment Receipt Proof (Required)'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && handleUploadReceipt('manual', e.target.files[0])}
                    />
                  </label>
                  {manualReceiptUrl && (
                    <div className="aspect-[16/9] max-h-32 overflow-hidden rounded-lg border border-emerald-300 bg-slate-50">
                      <SafeImage src={manualReceiptUrl} alt="Direct payout receipt preview" className="w-full h-full object-contain" />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    value={manualNotes}
                    onChange={(e) => setManualNotes(e.target.value)}
                    placeholder="Optional settlement note"
                    aria-label="Optional settlement note"
                    className={`${inputClassName} flex-1 min-w-[200px]`}
                  />
                  <Button
                    type="submit"
                    variant="navy"
                    disabled={manualEarningIds.length === 0 || !manualReceiptUrl || uploadingManualReceipt || manualRef.trim().length < 4}
                  >
                    Confirm Direct Payout
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}

          <DataTableShell title={`Confirmed Provider Payouts History (${providerPayouts.length})`}>
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Provider</th>
                  <th className="px-4 py-3 font-semibold">Method</th>
                  <th className="px-4 py-3 font-semibold">Reference</th>
                  <th className="px-4 py-3 font-semibold text-right">Amount</th>
                  <th className="px-4 py-3 font-semibold text-right">Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {providerPayouts.map((po) => (
                  <tr key={po.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">{formatDateShort(po.paidAt)}</td>
                    <td className="px-4 py-3 font-semibold text-[#0F2342]">{po.providerName}</td>
                    <td className="px-4 py-3 uppercase text-slate-700">{po.paymentMethod.replace('_', ' ')}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{po.paymentReference}</td>
                    <td className="px-4 py-3 font-mono font-bold text-emerald-700 tabular-nums text-right">{formatINR(po.amount)}</td>
                    <td className="px-4 py-3 text-right">
                      {po.receiptUrl ? (
                        <button type="button" onClick={() => setPreviewUrl(po.receiptUrl!)} className="text-[#EA580C] font-semibold hover:underline">
                          Receipt
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>
        </div>
      )}

      {/* SECTION 3: CASH COMMISSION COLLECTIONS */}
      {section === 'cash' && (
        <div className="space-y-6">
          <SurfaceCard>
            <form onSubmit={handleRecordCashCollection} className="space-y-4">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-[#0F2342] flex items-center gap-2">
                  <Banknote className="h-4 w-4 text-[#EA580C]" aria-hidden="true" /> Record Provider Cash Commission Collection
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  When customers pay cash directly to providers, providers owe GharBondhu only its platform commission. Recording a receipt settles the platform fee and accrues eligible Area Manager commission.
                </p>
              </div>

              {providersWithCashDue.length === 0 ? (
                <NoticeBanner tone="success">
                  All providers in scope have zero outstanding cash commission liabilities.
                </NoticeBanner>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <FormField label="Provider Owing Commission" htmlFor="cc-provider" required>
                      <select
                        id="cc-provider"
                        required
                        value={ccProviderId}
                        onChange={(e) => {
                          setCcProviderId(e.target.value);
                          const found = providersWithCashDue.find((p) => String(p.providerId) === e.target.value);
                          if (found) setCcAmount(String(found.outstandingCashLiability));
                        }}
                        className={selectClassName}
                      >
                        <option value="">Select provider...</option>
                        {providersWithCashDue.map((p) => (
                          <option key={p.providerId} value={p.providerId}>
                            {p.providerName} — Owes {formatINR(p.outstandingCashLiability)}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Amount Collected (₹)" htmlFor="cc-amount" required>
                      <input
                        id="cc-amount"
                        type="number"
                        min={1}
                        step="0.01"
                        required
                        value={ccAmount}
                        onChange={(e) => setCcAmount(e.target.value)}
                        placeholder="0.00"
                        className={`${inputClassName} font-mono tabular-nums`}
                      />
                    </FormField>
                    <FormField label="Method" htmlFor="cc-method">
                      <select
                        id="cc-method"
                        value={ccMethod}
                        onChange={(e) => setCcMethod(e.target.value as 'cash' | 'upi' | 'bank_transfer')}
                        className={selectClassName}
                      >
                        <option value="cash">Cash Collected</option>
                        <option value="upi">UPI Settlement</option>
                        <option value="bank_transfer">Bank Transfer</option>
                      </select>
                    </FormField>
                    <FormField label="Receipt / UTR Number" htmlFor="cc-receipt-no" required>
                      <input
                        id="cc-receipt-no"
                        required
                        minLength={3}
                        value={ccReceiptNo}
                        onChange={(e) => setCcReceiptNo(e.target.value)}
                        placeholder="Unique receipt / UTR"
                        className={`${inputClassName} font-mono`}
                      />
                    </FormField>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-[#0F2342] hover:bg-slate-100 transition-colors">
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      {uploadingCcReceipt ? 'Uploading...' : ccReceiptUrl ? 'Replace Receipt Proof' : 'Upload Payment Receipt *'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => e.target.files?.[0] && handleUploadReceipt('cc', e.target.files[0])}
                      />
                    </label>
                    {ccReceiptUrl && (
                      <button type="button" onClick={() => setPreviewUrl(ccReceiptUrl)} className="text-xs font-semibold text-emerald-700 hover:underline">
                        Receipt attached (Preview)
                      </button>
                    )}
                    <input
                      value={ccNotes}
                      onChange={(e) => setCcNotes(e.target.value)}
                      placeholder="Collection remarks (optional)"
                      aria-label="Collection remarks"
                      className={`${inputClassName} flex-1 min-w-[200px]`}
                    />
                    <Button type="submit" variant="primary" disabled={!ccReceiptUrl || uploadingCcReceipt}>
                      Confirm Cash Collection
                    </Button>
                  </div>
                </>
              )}
            </form>
          </SurfaceCard>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <DataTableShell title={`Provider Cash Commission Liabilities (${finance.cashLiabilities.length})`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Booking / Provider</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Gross Cash</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Comm. Due</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Remaining</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.cashLiabilities.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold text-[#0F2342]">{l.bookingCode}</div>
                        <div className="text-[11px] text-slate-500">{l.providerName}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right">{formatINR(l.grossCashReceived)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right">{formatINR(l.platformCommissionDue)}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right font-bold text-rose-700">{formatINR(l.remainingDue)}</td>
                      <td className="px-4 py-2.5"><StatusLabel status={l.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTableShell>

            <DataTableShell title={`Confirmed Collections History (${finance.cashCollections.length})`}>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Date / Receipt</th>
                    <th className="px-4 py-2.5 font-semibold">Provider</th>
                    <th className="px-4 py-2.5 font-semibold">Collected By</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Proof</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.cashCollections.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold text-[#0F2342]">{c.receiptNumber}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">{formatDateShort(c.collectedAt)}</div>
                      </td>
                      <td className="px-4 py-2.5 text-[#0F2342]">{c.providerName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{c.collectedByName}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-right font-bold text-emerald-700">{formatINR(c.amount)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button type="button" onClick={() => setPreviewUrl(c.receiptUrl)} className="inline-flex items-center gap-1 text-[#EA580C] font-semibold hover:underline">
                          <Eye className="h-3 w-3" aria-hidden="true" /> Receipt
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTableShell>
          </div>
        </div>
      )}

      {/* SECTION 4: AREA MANAGER COMMISSIONS & SETTLEMENTS */}
      {section === 'managers' && (
        <div className="space-y-6">
          <NoticeBanner tone="info">
            <strong>Commission Rule:</strong> Area Manager commissions default to <strong>0%</strong> until configured by Super Admin, calculate strictly on <strong>settled/collected platform commission</strong> (never gross booking value), and settle independently of provider collections.
          </NoticeBanner>

          {isSuperAdmin && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              <SurfaceCard>
                <h3 className="font-display text-sm sm:text-base font-bold text-[#0F2342] flex items-center gap-2 mb-3">
                  <Percent className="h-4 w-4 text-[#EA580C]" aria-hidden="true" /> City Default Manager Commission Rates
                </h3>
                <div className="divide-y divide-slate-100 text-xs">
                  {finance.cityManagerRates.map((cr) => (
                    <div key={cr.cityId} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="font-semibold text-[#0F2342]">{cr.cityName}</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step="0.5"
                          aria-label={`Default commission rate for ${cr.cityName}`}
                          value={cityRateDrafts[cr.cityId] ?? String(cr.commissionPercent)}
                          onChange={(e) => setCityRateDrafts((prev) => ({ ...prev, [cr.cityId]: e.target.value }))}
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums focus:border-[#0F2342] focus:outline-none focus:ring-2 focus:ring-[#0F2342]/12"
                        />
                        <span className="text-slate-500">%</span>
                        <Button variant="navy" size="sm" onClick={() => handleSaveCityManagerRate(cr.cityId)}>
                          Save
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </SurfaceCard>

              <SurfaceCard>
                <form onSubmit={handleRecordManagerSettlement} className="space-y-3">
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#0F2342] flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-[#EA580C]" aria-hidden="true" /> Record Area Manager Commission Settlement
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FormField label="Area Manager" htmlFor="ms-manager" required>
                      <select
                        id="ms-manager"
                        required
                        value={msCityAdminId}
                        onChange={(e) => {
                          setMsCityAdminId(e.target.value);
                          const found = finance.managerSummaries.find((m) => String(m.cityAdminId) === e.target.value);
                          if (found && found.remainingPayable > 0) setMsAmount(String(found.remainingPayable));
                        }}
                        className={selectClassName}
                      >
                        <option value="">Select Area Manager...</option>
                        {finance.managerSummaries.map((m) => (
                          <option key={m.cityAdminId} value={m.cityAdminId}>
                            {m.managerName} ({m.cityName}) — Payable {formatINR(m.remainingPayable)}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Settlement Amount (₹)" htmlFor="ms-amount" required>
                      <input
                        id="ms-amount"
                        type="number"
                        min={1}
                        step="0.01"
                        required
                        value={msAmount}
                        onChange={(e) => setMsAmount(e.target.value)}
                        placeholder="0.00"
                        className={`${inputClassName} font-mono tabular-nums`}
                      />
                    </FormField>
                    <FormField label="Method" htmlFor="ms-method">
                      <select
                        id="ms-method"
                        value={msMethod}
                        onChange={(e) => setMsMethod(e.target.value as PayoutMethod)}
                        className={selectClassName}
                      >
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="upi">UPI Transfer</option>
                        <option value="cash">Cash</option>
                      </select>
                    </FormField>
                    <FormField label="Payment Reference / UTR" htmlFor="ms-ref" required>
                      <input
                        id="ms-ref"
                        required
                        minLength={4}
                        value={msRef}
                        onChange={(e) => setMsRef(e.target.value)}
                        placeholder="UTR / Reference"
                        className={`${inputClassName} font-mono`}
                      />
                    </FormField>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 text-xs pt-1">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-semibold text-[#0F2342] hover:bg-slate-100">
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      {uploadingMsReceipt ? 'Uploading...' : msReceiptUrl ? 'Replace Proof' : 'Upload Receipt *'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && handleUploadReceipt('ms', e.target.files[0])} />
                    </label>
                    {msReceiptUrl && (
                      <button type="button" onClick={() => setPreviewUrl(msReceiptUrl)} className="text-emerald-700 font-semibold hover:underline">
                        Receipt Attached
                      </button>
                    )}
                    <input
                      value={msNotes}
                      onChange={(e) => setMsNotes(e.target.value)}
                      placeholder="Notes (optional)"
                      aria-label="Settlement notes"
                      className={`${inputClassName} flex-1 min-w-[160px]`}
                    />
                  </div>
                  <div className="pt-1">
                    <Button type="submit" variant="navy" disabled={!msReceiptUrl || uploadingMsReceipt}>
                      Confirm Manager Settlement
                    </Button>
                  </div>
                </form>
              </SurfaceCard>
            </div>
          )}

          <DataTableShell
            title={isSuperAdmin ? 'All Area Managers — Rates & Commission Balances' : 'Your Area Manager Commission Summary'}
          >
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Manager / City</th>
                  <th className="px-4 py-3 font-semibold">Rate (% of Platform Comm.)</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Earned</th>
                  <th className="px-4 py-3 font-semibold text-right">Settled</th>
                  <th className="px-4 py-3 font-semibold text-right">Remaining Payable</th>
                  {isSuperAdmin && <th className="px-4 py-3 font-semibold text-right">Individual Override</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {finance.managerSummaries.map((m) => (
                  <tr key={m.cityAdminId} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F2342]">{m.managerName}</div>
                      <div className="text-[11px] text-slate-500">{m.cityName} · {m.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-[#0F2342] tabular-nums">{m.effectiveRate}%</div>
                      <div className="text-[11px] text-slate-500">
                        {m.configuredRate !== null ? `Override (City default ${m.cityDefaultRate}%)` : `City default (${m.cityDefaultRate}%)`}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-[#0F2342]">{formatINR(m.totalEarned)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right text-emerald-700">{formatINR(m.totalSettled)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums text-right font-bold text-[#EA580C]">{formatINR(m.remainingPayable)}</td>
                    {isSuperAdmin && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="number"
                            min={0}
                            max={50}
                            step="0.5"
                            aria-label={`Override commission rate for ${m.managerName}`}
                            placeholder={`${m.cityDefaultRate}%`}
                            value={managerRateDrafts[m.cityAdminId] ?? ''}
                            onChange={(e) => setManagerRateDrafts((prev) => ({ ...prev, [m.cityAdminId]: e.target.value }))}
                            className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums focus:border-[#0F2342] focus:outline-none focus:ring-2 focus:ring-[#0F2342]/12"
                          />
                          <Button variant="navy" size="sm" onClick={() => handleSaveIndividualManagerRate(m.cityAdminId, false)}>
                            Set
                          </Button>
                          {m.configuredRate !== null && (
                            <Button variant="secondary" size="sm" onClick={() => handleSaveIndividualManagerRate(m.cityAdminId, true)}>
                              Reset
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <DataTableShell title={`Manager Booking-Level Commission Ledger (${finance.managerLedger.length})`}>
              {finance.managerLedger.length === 0 ? (
                <p className="p-5 text-xs text-slate-500">No manager commission accruals yet (requires rate &gt; 0% and settled platform fee).</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Month / Booking</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Platform Comm. Base</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Mgr Share</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {finance.managerLedger.map((ml) => (
                      <tr key={ml.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-semibold text-[#0F2342]">{ml.bookingCode} · {ml.ledgerMonth}</div>
                          <div className="text-[11px] text-slate-500">{ml.managerName} ({ml.cityName})</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right text-slate-700">
                          {formatINR(ml.platformCommissionBase)} ({ml.managerPercent}%)
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right font-bold text-[#0F2342]">
                          {formatINR(ml.managerCommission)}
                        </td>
                        <td className="px-4 py-2.5"><StatusLabel status={ml.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DataTableShell>

            <DataTableShell title={`Manager Settlements History (${finance.managerSettlements.length})`}>
              {finance.managerSettlements.length === 0 ? (
                <p className="p-5 text-xs text-slate-500">No manager settlements recorded yet.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Date / Manager</th>
                      <th className="px-4 py-2.5 font-semibold">Reference</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Proof</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {finance.managerSettlements.map((ms) => (
                      <tr key={ms.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#0F2342]">{ms.managerName}</div>
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">{formatDateShort(ms.settledAt)} · {ms.paymentMethod}</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{ms.paymentReference}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right font-bold text-emerald-700">{formatINR(ms.amount)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button type="button" onClick={() => setPreviewUrl(ms.receiptUrl)} className="text-[#EA580C] font-semibold hover:underline">
                            Receipt
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DataTableShell>
          </div>
        </div>
      )}

      {/* Payout Request Action Modal */}
      <Modal
        open={Boolean(payoutActionTarget)}
        onClose={() => setPayoutActionTarget(null)}
        title={
          payoutActionTarget
            ? payoutActionTarget.action === 'mark_paid'
              ? 'Confirm Paid & Upload Proof'
              : `Update Payout Request (${payoutActionTarget.action.toUpperCase()})`
            : 'Update Payout Request'
        }
      >
        {payoutActionTarget && (
          <form onSubmit={handlePayoutActionSubmit} className="space-y-4 text-xs">
            <SurfaceCard className="bg-slate-50" padded={false}>
              <div className="p-3.5 space-y-1">
                <div className="font-semibold text-[#0F2342]">
                  {payoutActionTarget.req.providerName} — <span className="font-mono tabular-nums">{formatINR(payoutActionTarget.req.requestedAmount)}</span>
                </div>
                <div className="font-mono text-slate-600">
                  {payoutActionTarget.req.paymentMethod.toUpperCase()} · {payoutActionTarget.req.payoutDestination}
                </div>
                {payoutActionTarget.req.currentAvailableBalance !== undefined && (
                  <div className="text-slate-600">
                    Live Remaining Eligible Balance: <strong className="font-mono tabular-nums">{formatINR(payoutActionTarget.req.currentAvailableBalance)}</strong>
                  </div>
                )}
              </div>
            </SurfaceCard>

            {payoutActionTarget.action === 'mark_paid' && (
              <>
                <NoticeBanner tone="warning">
                  Marking a payout <strong>Paid</strong> requires both a confirmed bank/UPI transaction reference and an uploaded receipt screenshot.
                </NoticeBanner>
                <FormField label="Payment Reference / UTR" htmlFor="pr-ref" required>
                  <input
                    id="pr-ref"
                    required
                    minLength={4}
                    value={prRef}
                    onChange={(e) => setPrRef(e.target.value)}
                    placeholder="e.g. UTR-50492019384"
                    className={`${inputClassName} font-mono`}
                  />
                </FormField>
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Uploaded Transfer Receipt <span className="text-rose-600">*</span>
                  </label>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 font-semibold text-[#0F2342] hover:bg-slate-100 transition-colors">
                    <Upload className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    {uploadingPrReceipt ? 'Uploading receipt...' : prReceiptUrl ? 'Replace Receipt Image' : 'Upload Payment Receipt Screenshot'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && handleUploadReceipt('pr', e.target.files[0])}
                    />
                  </label>
                  {prReceiptUrl && (
                    <div className="aspect-[16/9] max-h-44 overflow-hidden rounded-lg border border-emerald-300 bg-slate-50">
                      <SafeImage src={prReceiptUrl} alt="Payout receipt preview" className="w-full h-full object-contain" />
                    </div>
                  )}
                </div>
              </>
            )}

            <FormField label="Admin Remarks" htmlFor="pr-remarks">
              <textarea
                id="pr-remarks"
                rows={2}
                value={prRemarks}
                onChange={(e) => setPrRemarks(e.target.value)}
                placeholder="Optional audit remarks..."
                className={textareaClassName}
              />
            </FormField>

            <Button
              type="submit"
              variant="primary"
              fullWidth
              size="lg"
              disabled={payoutActionTarget.action === 'mark_paid' && (!prReceiptUrl || uploadingPrReceipt || prRef.trim().length < 4)}
            >
              {payoutActionTarget.action === 'mark_paid' ? 'Confirm Paid & Record Payout' : 'Save Decision'}
            </Button>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(previewUrl)} onClose={() => setPreviewUrl(null)} title="Payment Receipt Preview" maxWidth="max-w-3xl">
        {previewUrl && (
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
            <SafeImage src={previewUrl} alt="Receipt preview" className="max-h-[75vh] w-full object-contain" />
          </div>
        )}
      </Modal>
    </div>
  );
};
