import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  AdminOverviewStats,
  BookingRecord,
  CityRevenueSummary,
  FinanceDashboardOverview,
  InvoiceRecord,
  PartnerApprovalStatus,
  ProviderPayoutRecord,
  SafeUser,
} from '../../shared/types.ts';
import { formatDateShort, formatDateTimeShort, formatINR } from '../../lib/api.ts';
import { StatusLabel } from '../ui/Primitives.tsx';

export type OverviewNavTarget =
  | 'bookings'
  | 'partners'
  | 'customers'
  | 'invoices'
  | 'reviews'
  | 'finance'
  | 'area_requests'
  | 'complaints';

interface AdminOverviewSectionProps {
  stats: AdminOverviewStats;
  bookings: BookingRecord[];
  customers: SafeUser[];
  partners: SafeUser[];
  invoices: InvoiceRecord[];
  providerPayouts: ProviderPayoutRecord[];
  cityRevenue: CityRevenueSummary[];
  finance: FinanceDashboardOverview | null;
  financeLoading: boolean;
  financeError: string;
  onRetryFinance: () => void;
  onNavigate: (tab: OverviewNavTarget) => void;
  onOpenAssign: (booking: BookingRecord) => void;
  onPartnerApproval: (
    partnerId: number,
    status: PartnerApprovalStatus,
    commissionRate?: number,
    remarks?: string
  ) => void;
  isSuperAdmin: boolean;
}

const ACTIVE_BOOKING_STATUSES = new Set([
  'Pending',
  'Confirmed',
  'Partner Assigned',
  'Accepted',
  'In Progress',
]);

function formatMonthLabel(ym: string): string {
  const parts = ym.split('-');
  if (parts.length !== 2) return ym;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!year || !month || month < 1 || month > 12) return ym;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function formatCompactINR(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  if (Math.abs(amount) >= 100000) return `₹${(amount / 100000).toFixed(1)}L`;
  if (Math.abs(amount) >= 1000) return `₹${(amount / 1000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

interface ChartPointTooltip {
  label: string;
  items: { name: string; value: string; color: string }[];
}

export const AdminOverviewSection: React.FC<AdminOverviewSectionProps> = ({
  stats,
  bookings,
  customers,
  partners,
  invoices,
  providerPayouts,
  cityRevenue,
  finance,
  financeLoading,
  financeError,
  onRetryFinance,
  onNavigate,
  onOpenAssign,
  onPartnerApproval,
  isSuperAdmin,
}) => {
  const [bookingChartMode, setBookingChartMode] = useState<'trend' | 'status'>('trend');
  const [revenueChartMode, setRevenueChartMode] = useState<'monthly' | 'city'>('monthly');
  const [growthChartMode, setGrowthChartMode] = useState<'monthly' | 'city'>('monthly');
  const [hoveredBookingIdx, setHoveredBookingIdx] = useState<number | null>(null);
  const [hoveredRevenueIdx, setHoveredRevenueIdx] = useState<number | null>(null);
  const [hoveredGrowthIdx, setHoveredGrowthIdx] = useState<number | null>(null);
  const [approvingId, setApprovingId] = useState<number | null>(null);

  // Derived real KPI metrics from existing backend records
  const activeBookingsCount = useMemo(
    () => bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).length,
    [bookings]
  );

  const completedBookingsCount = useMemo(
    () => bookings.filter((b) => b.status === 'Completed').length,
    [bookings]
  );

  const approvedProvidersCount = useMemo(
    () => partners.filter((p) => p.partnerProfile?.approvalStatus === 'approved').length,
    [partners]
  );

  const pendingPartners = useMemo(
    () =>
      partners
        .filter((p) => p.partnerProfile?.approvalStatus === 'pending')
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [partners]
  );

  const recentBookings = useMemo(
    () =>
      [...bookings]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 6),
    [bookings]
  );

  const pendingPayoutCount = useMemo(() => {
    if (typeof stats.pendingPayoutRequests === 'number') return stats.pendingPayoutRequests;
    if (!finance) return 0;
    return finance.payoutRequests.filter((r) => r.status === 'Pending' || r.status === 'Approved' || r.status === 'Processing').length;
  }, [stats.pendingPayoutRequests, finance]);

  // Booking status distribution (real counts)
  const bookingStatusSeries = useMemo(() => {
    const order = ['Pending', 'Confirmed', 'Partner Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled', 'Rejected'];
    const counts = new Map<string, number>();
    bookings.forEach((b) => {
      counts.set(b.status, (counts.get(b.status) || 0) + 1);
    });
    return order
      .map((status) => ({ status, count: counts.get(status) || 0 }))
      .filter((row) => row.count > 0 || ['Pending', 'In Progress', 'Completed'].includes(row.status));
  }, [bookings]);

  // Monthly booking trend (chronological)
  const bookingMonthlySeries = useMemo(() => {
    const map = new Map<string, { month: string; total: number; completed: number; active: number }>();
    bookings.forEach((b) => {
      const m = (b.createdAt || b.preferredDate || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) return;
      const cur = map.get(m) || { month: m, total: 0, completed: 0, active: 0 };
      cur.total += 1;
      if (b.status === 'Completed') cur.completed += 1;
      else if (ACTIVE_BOOKING_STATUSES.has(b.status)) cur.active += 1;
      map.set(m, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month)).slice(-8);
  }, [bookings]);

  // Revenue & Commission series (monthly chronological or city-wise)
  const revenueMonthlySeries = useMemo(() => {
    if (!finance?.monthlySummary?.length) return [];
    return [...finance.monthlySummary]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-8);
  }, [finance]);

  const effectiveRevenueMode = revenueChartMode === 'monthly' && revenueMonthlySeries.length > 0 ? 'monthly' : 'city';

  // Marketplace growth series (real cumulative customers & providers by month)
  const growthMonthlySeries = useMemo(() => {
    const monthSet = new Set<string>();
    const custByMonth = new Map<string, number>();
    const provByMonth = new Map<string, number>();

    customers.forEach((c) => {
      const m = (c.createdAt || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) return;
      monthSet.add(m);
      custByMonth.set(m, (custByMonth.get(m) || 0) + 1);
    });
    partners.forEach((p) => {
      const m = (p.createdAt || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) return;
      monthSet.add(m);
      provByMonth.set(m, (provByMonth.get(m) || 0) + 1);
    });

    const months = Array.from(monthSet).sort();
    let cumCust = 0;
    let cumProv = 0;
    return months.map((m) => {
      cumCust += custByMonth.get(m) || 0;
      cumProv += provByMonth.get(m) || 0;
      return {
        month: m,
        customers: cumCust,
        providers: cumProv,
        newCustomers: custByMonth.get(m) || 0,
        newProviders: provByMonth.get(m) || 0,
      };
    }).slice(-8);
  }, [customers, partners]);

  const effectiveGrowthMode = growthChartMode === 'monthly' && growthMonthlySeries.length >= 2 ? 'monthly' : 'city';
  const effectiveBookingMode = bookingChartMode === 'trend' && bookingMonthlySeries.length >= 2 ? 'trend' : 'status';

  // Unified Recent Financial Activity table from real backend sources
  const recentFinancialActivity = useMemo(() => {
    type ActivityRow = {
      id: string;
      type: string;
      party: string;
      reference: string;
      amount: number;
      status: string;
      date: string;
      target: OverviewNavTarget;
    };
    const rows: ActivityRow[] = [];

    if (finance) {
      finance.payoutRequests.forEach((r) => {
        rows.push({
          id: `pr-${r.id}`,
          type: 'Payout Request',
          party: r.providerName,
          reference: r.paymentReference || r.payoutDestination || `REQ-${r.id}`,
          amount: r.requestedAmount,
          status: r.status,
          date: r.paidAt || r.reviewedAt || r.createdAt,
          target: 'finance',
        });
      });
      finance.cashCollections.forEach((c) => {
        rows.push({
          id: `cc-${c.id}`,
          type: 'Cash Collection',
          party: c.providerName,
          reference: c.receiptNumber,
          amount: c.amount,
          status: c.status === 'confirmed' ? 'Verified' : c.status,
          date: c.collectedAt,
          target: 'finance',
        });
      });
      finance.managerSettlements.forEach((ms) => {
        rows.push({
          id: `ms-${ms.id}`,
          type: 'Manager Settlement',
          party: ms.managerName,
          reference: ms.paymentReference,
          amount: ms.amount,
          status: 'Settled',
          date: ms.settledAt,
          target: 'finance',
        });
      });
    }

    providerPayouts.forEach((po) => {
      rows.push({
        id: `po-${po.id}`,
        type: 'Provider Payout',
        party: po.providerName,
        reference: po.paymentReference,
        amount: po.amount,
        status: 'Paid',
        date: po.paidAt,
        target: 'finance',
      });
    });

    invoices
      .filter((inv) => inv.status === 'Paid' || inv.status === 'Verification Pending')
      .forEach((inv) => {
        const latestPay = inv.payments[inv.payments.length - 1];
        rows.push({
          id: `inv-${inv.id}`,
          type: 'Customer Invoice',
          party: inv.customerName,
          reference: latestPay?.utrOrReference || inv.invoiceNumber,
          amount: inv.totalAmount,
          status: inv.status,
          date: inv.paidAt || latestPay?.createdAt || inv.createdAt,
          target: 'invoices',
        });
      });

    return rows
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 7);
  }, [finance, providerPayouts, invoices]);

  const handleQuickApproval = async (partnerId: number, status: PartnerApprovalStatus) => {
    setApprovingId(partnerId);
    try {
      await onPartnerApproval(
        partnerId,
        status,
        undefined,
        status === 'approved' ? 'Approved from dashboard overview' : 'Rejected from dashboard overview'
      );
    } finally {
      setApprovingId(null);
    }
  };

  // KPI cards configuration — strictly the 8 requested executive KPIs
  const kpiCards: {
    label: string;
    value: string;
    meta: string;
    mono?: boolean;
    emphasis?: 'accent' | 'default';
    target: OverviewNavTarget;
  }[] = [
    {
      label: 'Total Customers',
      value: stats.totalCustomers.toLocaleString('en-IN'),
      meta: `${stats.totalProperties} properties`,
      target: 'customers',
    },
    {
      label: 'Total Providers',
      value: stats.totalProviders.toLocaleString('en-IN'),
      meta: `${approvedProvidersCount} approved`,
      target: 'partners',
    },
    {
      label: 'Pending Approvals',
      value: stats.pendingPartnerApprovals.toLocaleString('en-IN'),
      meta: stats.pendingPartnerApprovals > 0 ? 'Needs review' : 'All reviewed',
      emphasis: stats.pendingPartnerApprovals > 0 ? 'accent' : 'default',
      target: 'partners',
    },
    {
      label: 'Total Bookings',
      value: stats.totalBookings.toLocaleString('en-IN'),
      meta: `${stats.activeCities} active cities`,
      target: 'bookings',
    },
    {
      label: 'Active Bookings',
      value: activeBookingsCount.toLocaleString('en-IN'),
      meta: `${stats.pendingBookings} pending assignment`,
      target: 'bookings',
    },
    {
      label: 'Completed Bookings',
      value: completedBookingsCount.toLocaleString('en-IN'),
      meta:
        stats.totalBookings > 0
          ? `${Math.round((completedBookingsCount / stats.totalBookings) * 100)}% completion rate`
          : 'No bookings yet',
      target: 'bookings',
    },
    {
      label: 'Platform Revenue',
      value: formatINR(stats.monthlyRevenue),
      meta: `Commission ${formatINR(stats.totalPlatformCommission)}`,
      mono: true,
      target: 'finance',
    },
    {
      label: 'Pending Payout Requests',
      value: pendingPayoutCount.toLocaleString('en-IN'),
      meta: finance
        ? `${formatINR(finance.lockedPayoutRequests)} locked`
        : financeLoading
          ? 'Loading balance…'
          : 'Open finance ledger',
      emphasis: pendingPayoutCount > 0 ? 'accent' : 'default',
      target: 'finance',
    },
  ];

  const queueLinks: { label: string; value: string | number; target: OverviewNavTarget }[] = [
    { label: 'Payments to verify', value: stats.pendingPayments, target: 'invoices' },
    { label: 'Reviews pending', value: stats.pendingReviews ?? 0, target: 'reviews' },
    {
      label: 'Cash commission due',
      value: formatINR(stats.outstandingCashCollection ?? finance?.outstandingCashCollection ?? 0),
      target: 'finance',
    },
    { label: 'Area requests', value: stats.openAreaRequests, target: 'area_requests' },
    { label: 'Open complaints', value: stats.openComplaints, target: 'complaints' },
  ];

  // SVG tooltip helper
  const renderTooltip = (tip: ChartPointTooltip | null) => {
    if (!tip) return null;
    return (
      <div className="pointer-events-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm">
        <p className="font-semibold text-[#0F2342]">{tip.label}</p>
        <div className="mt-1 space-y-0.5">
          {tip.items.map((item) => (
            <div key={item.name} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-600">
                <span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: item.color }} aria-hidden="true" />
                {item.name}
              </span>
              <span className="font-mono font-semibold text-[#0F2342] tabular-nums">{item.value}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Bookings Chart geometry
  const maxBookingTrend = Math.max(1, ...bookingMonthlySeries.map((d) => d.total));
  const maxBookingStatus = Math.max(1, ...bookingStatusSeries.map((d) => d.count));

  // Revenue Chart geometry
  const revenueItems = effectiveRevenueMode === 'monthly'
    ? revenueMonthlySeries.map((m) => ({
        label: formatMonthLabel(m.month),
        gross: m.bookingValue,
        commission: m.platformCommission,
        provider: m.providerEarnings,
      }))
    : cityRevenue.map((c) => ({
        label: c.cityName,
        gross: c.grossRevenue,
        commission: c.platformCommission,
        provider: c.providerEarnings,
      }));
  const maxRevenue = Math.max(1, ...revenueItems.map((r) => r.gross));

  // Growth Chart geometry
  const maxGrowthMonthly = Math.max(
    1,
    ...growthMonthlySeries.map((g) => Math.max(g.customers, g.providers))
  );
  const maxGrowthCity = Math.max(
    1,
    ...cityRevenue.map((c) => Math.max(c.activeCustomers, c.activeProviders))
  );

  return (
    <div className="space-y-6">
      {/* Finance endpoint error banner (non-blocking) */}
      {financeError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>Finance ledger data could not be loaded: {financeError}. Showing core overview figures.</span>
          </div>
          <button
            type="button"
            onClick={onRetryFinance}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Primary 8 Executive KPI Cards */}
      <section aria-label="Key metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {kpiCards.map((kpi) => (
            <button
              key={kpi.label}
              type="button"
              onClick={() => onNavigate(kpi.target)}
              className="group text-left rounded-xl border border-slate-200 bg-white p-5 transition-all duration-150 hover:border-slate-300 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2342]/20"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-slate-500">{kpi.label}</p>
                <ArrowRight
                  className="h-3.5 w-3.5 text-slate-300 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#0F2342] shrink-0"
                  aria-hidden="true"
                />
              </div>
              <p
                className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${
                  kpi.mono ? 'font-mono text-[22px]' : 'font-display'
                } ${kpi.emphasis === 'accent' ? 'text-[#EA580C]' : 'text-[#0F2342]'}`}
              >
                {kpi.value}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 tabular-nums">{kpi.meta}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Quiet Operational Queue Strip */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs">
        <span className="font-semibold text-slate-500 whitespace-nowrap">Operational queues</span>
        {queueLinks.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => onNavigate(q.target)}
            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-[#0F2342] transition-colors whitespace-nowrap"
          >
            <span>{q.label}:</span>
            <strong className="font-mono font-semibold text-[#0F2342] tabular-nums">{q.value}</strong>
          </button>
        ))}
      </div>

      {/* Analytics Charts Grid (Real Backend Data Only) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5" aria-label="Marketplace analytics">
        {/* Revenue & Platform Commission Chart */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 bg-white p-5 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-[15px] font-bold text-[#0F2342]">Revenue &amp; Commission</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Gross booking value vs. platform commission {effectiveRevenueMode === 'monthly' ? 'by month' : 'by city'}
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
              <button
                type="button"
                onClick={() => setRevenueChartMode('monthly')}
                disabled={revenueMonthlySeries.length === 0}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveRevenueMode === 'monthly'
                    ? 'bg-white text-[#0F2342] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F2342] disabled:opacity-40'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setRevenueChartMode('city')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveRevenueMode === 'city'
                    ? 'bg-white text-[#0F2342] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F2342]'
                }`}
              >
                By City
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#0F2342]" aria-hidden="true" />
              Gross Revenue
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#EA580C]" aria-hidden="true" />
              Platform Commission
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" aria-hidden="true" />
              Provider Earnings
            </span>
          </div>

          {financeLoading && effectiveRevenueMode === 'monthly' && !finance ? (
            <div className="mt-4 h-[230px] rounded-lg bg-slate-50 animate-pulse" />
          ) : revenueItems.length === 0 ? (
            <div className="mt-4 flex h-[230px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 text-center px-4">
              <p className="text-sm font-semibold text-[#0F2342]">No revenue records yet</p>
              <p className="mt-1 text-xs text-slate-500">Completed bookings will populate revenue and commission trends automatically.</p>
            </div>
          ) : (
            <div className="mt-4 relative flex-1">
              <svg viewBox="0 0 600 220" className="w-full h-[220px]" role="img" aria-label="Revenue and commission chart">
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = 180 - frac * 150;
                  return (
                    <g key={frac}>
                      <line x1="56" y1={y} x2="588" y2={y} stroke="#E2E8F0" strokeDasharray={frac === 0 ? undefined : '3 3'} />
                      <text x="48" y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
                        {formatCompactINR(maxRevenue * frac)}
                      </text>
                    </g>
                  );
                })}
                {revenueItems.map((item, idx) => {
                  const slotW = (588 - 64) / revenueItems.length;
                  const cx = 64 + slotW * idx + slotW / 2;
                  const barW = Math.min(20, Math.max(8, (slotW - 18) / 3));
                  const hGross = Math.max(item.gross > 0 ? 3 : 0, (item.gross / maxRevenue) * 150);
                  const hComm = Math.max(item.commission > 0 ? 3 : 0, (item.commission / maxRevenue) * 150);
                  const hProv = Math.max(item.provider > 0 ? 3 : 0, (item.provider / maxRevenue) * 150);
                  const isHovered = hoveredRevenueIdx === idx;
                  return (
                    <g
                      key={item.label}
                      onMouseEnter={() => setHoveredRevenueIdx(idx)}
                      onMouseLeave={() => setHoveredRevenueIdx(null)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={64 + slotW * idx + 2}
                        y="24"
                        width={Math.max(12, slotW - 4)}
                        height="162"
                        rx="6"
                        fill={isHovered ? '#F1F5F9' : 'transparent'}
                      />
                      <rect x={cx - barW * 1.5 - 1} y={180 - hGross} width={barW} height={hGross} rx="3" fill="#0F2342" />
                      <rect x={cx - barW / 2} y={180 - hProv} width={barW} height={hProv} rx="3" fill="#059669" />
                      <rect x={cx + barW / 2 + 1} y={180 - hComm} width={barW} height={hComm} rx="3" fill="#EA580C" />
                      <text
                        x={cx}
                        y="200"
                        textAnchor="middle"
                        className={`text-[10.5px] ${isHovered ? 'fill-[#0F2342] font-semibold' : 'fill-slate-500'}`}
                      >
                        {item.label.length > 10 ? `${item.label.slice(0, 9)}…` : item.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {hoveredRevenueIdx !== null && revenueItems[hoveredRevenueIdx] && (
                <div className="absolute right-2 top-0 z-10">
                  {renderTooltip({
                    label: revenueItems[hoveredRevenueIdx].label,
                    items: [
                      { name: 'Gross', value: formatINR(revenueItems[hoveredRevenueIdx].gross), color: '#0F2342' },
                      { name: 'Provider', value: formatINR(revenueItems[hoveredRevenueIdx].provider), color: '#059669' },
                      { name: 'Commission', value: formatINR(revenueItems[hoveredRevenueIdx].commission), color: '#EA580C' },
                    ],
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bookings Analytics Chart */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-5 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-[15px] font-bold text-[#0F2342]">Bookings Overview</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {effectiveBookingMode === 'trend' ? 'Total & completed bookings by month' : 'Distribution by booking status'}
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
              <button
                type="button"
                onClick={() => setBookingChartMode('trend')}
                disabled={bookingMonthlySeries.length < 2}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveBookingMode === 'trend'
                    ? 'bg-white text-[#0F2342] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F2342] disabled:opacity-40'
                }`}
              >
                Trend
              </button>
              <button
                type="button"
                onClick={() => setBookingChartMode('status')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveBookingMode === 'status'
                    ? 'bg-white text-[#0F2342] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F2342]'
                }`}
              >
                By Status
              </button>
            </div>
          </div>

          {bookings.length === 0 ? (
            <div className="mt-6 flex h-[230px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 text-center px-4">
              <p className="text-sm font-semibold text-[#0F2342]">No bookings recorded yet</p>
              <p className="mt-1 text-xs text-slate-500">Customer bookings will appear here by month and status.</p>
            </div>
          ) : effectiveBookingMode === 'trend' ? (
            <div className="mt-4 relative flex-1">
              <div className="mb-2 flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#0F2342]" aria-hidden="true" />
                  Total
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" aria-hidden="true" />
                  Completed
                </span>
              </div>
              <svg viewBox="0 0 420 205" className="w-full h-[205px]" role="img" aria-label="Monthly booking trend">
                {[0, 0.5, 1].map((frac) => {
                  const y = 165 - frac * 135;
                  return (
                    <g key={frac}>
                      <line x1="34" y1={y} x2="408" y2={y} stroke="#E2E8F0" strokeDasharray={frac === 0 ? undefined : '3 3'} />
                      <text x="26" y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
                        {Math.round(maxBookingTrend * frac)}
                      </text>
                    </g>
                  );
                })}
                {bookingMonthlySeries.map((pt, idx) => {
                  const step = bookingMonthlySeries.length > 1 ? (408 - 54) / (bookingMonthlySeries.length - 1) : 0;
                  const x = bookingMonthlySeries.length > 1 ? 54 + step * idx : 220;
                  const next = bookingMonthlySeries[idx + 1];
                  const nx = next ? 54 + step * (idx + 1) : x;
                  const yTot = 165 - (pt.total / maxBookingTrend) * 135;
                  const yComp = 165 - (pt.completed / maxBookingTrend) * 135;
                  const nyTot = next ? 165 - (next.total / maxBookingTrend) * 135 : yTot;
                  const nyComp = next ? 165 - (next.completed / maxBookingTrend) * 135 : yComp;
                  return (
                    <g key={pt.month}>
                      {next && (
                        <>
                          <line x1={x} y1={yTot} x2={nx} y2={nyTot} stroke="#0F2342" strokeWidth="2.2" />
                          <line x1={x} y1={yComp} x2={nx} y2={nyComp} stroke="#059669" strokeWidth="2" />
                        </>
                      )}
                      <circle cx={x} cy={yTot} r={hoveredBookingIdx === idx ? 5 : 3.5} fill="#0F2342" />
                      <circle cx={x} cy={yComp} r={hoveredBookingIdx === idx ? 4.5 : 3} fill="#059669" />
                      <rect
                        x={x - 20}
                        y="20"
                        width="40"
                        height="160"
                        fill="transparent"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredBookingIdx(idx)}
                        onMouseLeave={() => setHoveredBookingIdx(null)}
                      />
                      <text x={x} y="186" textAnchor="middle" className="fill-slate-500 text-[10px]">
                        {formatMonthLabel(pt.month)}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {hoveredBookingIdx !== null && bookingMonthlySeries[hoveredBookingIdx] && (
                <div className="absolute right-2 top-5 z-10">
                  {renderTooltip({
                    label: formatMonthLabel(bookingMonthlySeries[hoveredBookingIdx].month),
                    items: [
                      { name: 'Total', value: String(bookingMonthlySeries[hoveredBookingIdx].total), color: '#0F2342' },
                      { name: 'Active', value: String(bookingMonthlySeries[hoveredBookingIdx].active), color: '#EA580C' },
                      { name: 'Completed', value: String(bookingMonthlySeries[hoveredBookingIdx].completed), color: '#059669' },
                    ],
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-5 space-y-3 flex-1">
              {bookingStatusSeries.map((row) => {
                const pct = Math.round((row.count / maxBookingStatus) * 100);
                const share = bookings.length > 0 ? Math.round((row.count / bookings.length) * 100) : 0;
                const barColor =
                  row.status === 'Completed'
                    ? 'bg-emerald-600'
                    : row.status === 'Pending'
                      ? 'bg-[#EA580C]'
                      : row.status === 'Cancelled' || row.status === 'Rejected'
                        ? 'bg-rose-500'
                        : 'bg-[#0F2342]';
                return (
                  <div key={row.status} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">{row.status}</span>
                      <span className="font-mono text-slate-600 tabular-nums">
                        {row.count} <span className="text-slate-400">({share}%)</span>
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div className={`h-full rounded-full transition-all duration-300 ${barColor}`} style={{ width: `${row.count > 0 ? Math.max(4, pct) : 0}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Marketplace Growth Chart (Full Width Compact Card) */}
        <div className="xl:col-span-12 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-[15px] font-bold text-[#0F2342]">Marketplace Growth</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {effectiveGrowthMode === 'monthly'
                  ? 'Cumulative customers and providers by registration month'
                  : 'Customers and approved providers across active cities'}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <div className="hidden sm:flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#0F2342]" aria-hidden="true" />
                  Customers
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-sky-600" aria-hidden="true" />
                  Providers
                </span>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setGrowthChartMode('monthly')}
                  disabled={growthMonthlySeries.length < 2}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    effectiveGrowthMode === 'monthly'
                      ? 'bg-white text-[#0F2342] shadow-xs'
                      : 'text-slate-600 hover:text-[#0F2342] disabled:opacity-40'
                  }`}
                >
                  Cumulative
                </button>
                <button
                  type="button"
                  onClick={() => setGrowthChartMode('city')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    effectiveGrowthMode === 'city'
                      ? 'bg-white text-[#0F2342] shadow-xs'
                      : 'text-slate-600 hover:text-[#0F2342]'
                  }`}
                >
                  By City
                </button>
              </div>
            </div>
          </div>

          {effectiveGrowthMode === 'monthly' ? (
            <div className="mt-4 relative">
              <svg viewBox="0 0 960 190" className="w-full h-[190px]" role="img" aria-label="Marketplace cumulative growth chart">
                {[0, 0.5, 1].map((frac) => {
                  const y = 152 - frac * 124;
                  return (
                    <g key={frac}>
                      <line x1="42" y1={y} x2="942" y2={y} stroke="#E2E8F0" strokeDasharray={frac === 0 ? undefined : '3 3'} />
                      <text x="34" y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono tabular-nums">
                        {Math.round(maxGrowthMonthly * frac)}
                      </text>
                    </g>
                  );
                })}
                {(() => {
                  const step = growthMonthlySeries.length > 1 ? (924 - 64) / (growthMonthlySeries.length - 1) : 0;
                  const custPath = growthMonthlySeries
                    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${64 + step * i} ${152 - (p.customers / maxGrowthMonthly) * 124}`)
                    .join(' ');
                  const custArea = `${custPath} L ${64 + step * (growthMonthlySeries.length - 1)} 152 L 64 152 Z`;
                  const provPath = growthMonthlySeries
                    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${64 + step * i} ${152 - (p.providers / maxGrowthMonthly) * 124}`)
                    .join(' ');
                  return (
                    <>
                      <path d={custArea} fill="#0F2342" fillOpacity="0.06" />
                      <path d={custPath} fill="none" stroke="#0F2342" strokeWidth="2.2" />
                      <path d={provPath} fill="none" stroke="#0284C7" strokeWidth="2.2" />
                      {growthMonthlySeries.map((pt, i) => {
                        const x = 64 + step * i;
                        const yc = 152 - (pt.customers / maxGrowthMonthly) * 124;
                        const yp = 152 - (pt.providers / maxGrowthMonthly) * 124;
                        return (
                          <g key={pt.month}>
                            <circle cx={x} cy={yc} r={hoveredGrowthIdx === i ? 5 : 3.5} fill="#0F2342" />
                            <circle cx={x} cy={yp} r={hoveredGrowthIdx === i ? 5 : 3.5} fill="#0284C7" />
                            <rect
                              x={x - 32}
                              y="18"
                              width="64"
                              height="152"
                              fill="transparent"
                              className="cursor-pointer"
                              onMouseEnter={() => setHoveredGrowthIdx(i)}
                              onMouseLeave={() => setHoveredGrowthIdx(null)}
                            />
                            <text x={x} y="174" textAnchor="middle" className="fill-slate-500 text-[10.5px]">
                              {formatMonthLabel(pt.month)}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>
              {hoveredGrowthIdx !== null && growthMonthlySeries[hoveredGrowthIdx] && (
                <div className="absolute right-2 top-0 z-10">
                  {renderTooltip({
                    label: formatMonthLabel(growthMonthlySeries[hoveredGrowthIdx].month),
                    items: [
                      { name: 'Customers', value: `${growthMonthlySeries[hoveredGrowthIdx].customers} (+${growthMonthlySeries[hoveredGrowthIdx].newCustomers})`, color: '#0F2342' },
                      { name: 'Providers', value: `${growthMonthlySeries[hoveredGrowthIdx].providers} (+${growthMonthlySeries[hoveredGrowthIdx].newProviders})`, color: '#0284C7' },
                    ],
                  })}
                </div>
              )}
            </div>
          ) : cityRevenue.length === 0 ? (
            <div className="mt-4 flex h-[140px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 text-center px-4">
              <p className="text-sm font-semibold text-[#0F2342]">No city distribution yet</p>
              <p className="mt-1 text-xs text-slate-500">Activate cities and onboard customers/providers to view growth by city.</p>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4">
              {cityRevenue.map((city) => {
                const cPct = Math.round((city.activeCustomers / maxGrowthCity) * 100);
                const pPct = Math.round((city.activeProviders / maxGrowthCity) * 100);
                return (
                  <div key={city.cityId} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#0F2342]">{city.cityName}</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {city.activeCustomers} customers · {city.activeProviders} pros
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full rounded-full bg-[#0F2342]" style={{ width: `${city.activeCustomers > 0 ? Math.max(4, cPct) : 0}%` }} />
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full rounded-full bg-sky-600" style={{ width: `${city.activeProviders > 0 ? Math.max(4, pPct) : 0}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Operational Tables: Recent Bookings + Pending Provider Approvals */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5" aria-label="Operational queues">
        {/* Recent Bookings */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
            <div>
              <h2 className="font-display text-[15px] font-bold text-[#0F2342]">Recent Bookings</h2>
              <p className="text-xs text-slate-500">Latest service requests across your scope</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('bookings')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2342] hover:text-[#EA580C] transition-colors whitespace-nowrap shrink-0"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          {recentBookings.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold text-[#0F2342]">No bookings yet</p>
              <p className="mt-1 text-xs text-slate-500">Incoming customer bookings will appear here in real time.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Booking</th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Service &amp; City</th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Date</th>
                    <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Amount</th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-mono font-semibold text-[#0F2342] whitespace-nowrap">{b.bookingCode}</p>
                        <p className="text-slate-500 truncate max-w-[140px]">{b.customerName}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-800 truncate max-w-[160px]">{b.serviceName}</p>
                        <p className="text-slate-500">{b.cityName || 'Unmapped'}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDateShort(b.preferredDate)}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-[#0F2342] text-right tabular-nums whitespace-nowrap">
                        {formatINR(b.quotedAmount)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel status={b.status} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {(b.status === 'Pending' || b.status === 'Confirmed' || b.status === 'Rejected') ? (
                          <button
                            type="button"
                            onClick={() => onOpenAssign(b)}
                            className="rounded-md bg-[#0F2342] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#17325C] transition-colors"
                          >
                            Assign
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigate('bookings')}
                            className="text-[11px] font-semibold text-slate-600 hover:text-[#0F2342]"
                          >
                            View
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Pending Provider Approvals */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
            <div>
              <h2 className="font-display text-[15px] font-bold text-[#0F2342]">Pending Approvals</h2>
              <p className="text-xs text-slate-500">Providers awaiting verification</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('partners')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2342] hover:text-[#EA580C] transition-colors whitespace-nowrap shrink-0"
            >
              View all ({pendingPartners.length})
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          {pendingPartners.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <p className="text-sm font-semibold text-[#0F2342]">No pending provider approvals</p>
              <p className="mt-1 text-xs text-slate-500">All submitted provider applications have been reviewed.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingPartners.slice(0, 6).map((p) => {
                const prof = p.partnerProfile;
                const busy = approvingId === p.id;
                return (
                  <div key={p.id} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/80 transition-colors">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0F2342] truncate">{p.fullName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {prof?.primarySkill || 'Provider'} · {prof?.cityName || 'Assam'} · {prof?.experienceYears ?? 0} yrs
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                        Applied {formatDateShort(p.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQuickApproval(p.id, 'approved')}
                        title="Approve provider"
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleQuickApproval(p.id, 'rejected')}
                        title="Reject provider"
                        className="inline-flex items-center justify-center rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 transition-colors"
                        aria-label={`Reject ${p.fullName}`}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Recent Financial Activity */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden" aria-label="Recent financial activity">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 className="font-display text-[15px] font-bold text-[#0F2342]">Recent Financial Activity</h2>
            <p className="text-xs text-slate-500">
              {isSuperAdmin
                ? 'Latest payouts, payout requests, cash collections, manager settlements, and invoices'
                : 'Latest scoped invoices, cash collections, and payout activity'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('finance')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2342] hover:text-[#EA580C] transition-colors whitespace-nowrap shrink-0"
          >
            Open Finance
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        {financeLoading && recentFinancialActivity.length === 0 ? (
          <div className="p-5 space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : recentFinancialActivity.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-semibold text-[#0F2342]">No financial activity yet</p>
            <p className="mt-1 text-xs text-slate-500">Verified invoices, cash collections, and provider payouts will appear here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Type</th>
                  <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Party</th>
                  <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Reference</th>
                  <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Date</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Amount</th>
                  <th className="px-5 py-2.5 font-semibold whitespace-nowrap">Status</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentFinancialActivity.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-5 py-3 font-medium text-slate-700 whitespace-nowrap">{row.type}</td>
                    <td className="px-5 py-3 font-semibold text-[#0F2342] whitespace-nowrap">{row.party}</td>
                    <td className="px-5 py-3 font-mono text-slate-500 truncate max-w-[180px]">{row.reference}</td>
                    <td className="px-5 py-3 font-mono text-slate-500 tabular-nums whitespace-nowrap">{formatDateTimeShort(row.date)}</td>
                    <td className="px-5 py-3 font-mono font-semibold text-[#0F2342] text-right tabular-nums whitespace-nowrap">
                      {formatINR(row.amount)}
                    </td>
                    <td className="px-5 py-3">
                      <StatusLabel status={row.status} />
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onNavigate(row.target)}
                        className="font-semibold text-slate-600 hover:text-[#0F2342]"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* City-wise Revenue Summary */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden" aria-label="City-wise marketplace performance">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="font-display text-[15px] font-bold text-[#0F2342]">City-Wise Marketplace Performance</h2>
          <p className="text-xs text-slate-500">Live breakdown across active launch cities</p>
        </div>
        {cityRevenue.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-semibold text-[#0F2342]">No city performance data yet</p>
            <p className="mt-1 text-xs text-slate-500">Revenue figures will populate once bookings are completed in active cities.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-5 py-2.5 font-semibold whitespace-nowrap">City</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Bookings</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Completed</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Active Pros</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Gross Revenue</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Platform Comm.</th>
                  <th className="px-5 py-2.5 font-semibold text-right whitespace-nowrap">Provider Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cityRevenue.map((row) => (
                  <tr key={row.cityId} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-5 py-3 font-semibold text-[#0F2342] whitespace-nowrap">{row.cityName}</td>
                    <td className="px-5 py-3 font-mono text-right tabular-nums text-slate-700">{row.bookingsCount}</td>
                    <td className="px-5 py-3 font-mono text-right tabular-nums text-slate-700">{row.completedBookings}</td>
                    <td className="px-5 py-3 font-mono text-right tabular-nums text-slate-700">{row.activeProviders}</td>
                    <td className="px-5 py-3 font-mono text-right tabular-nums font-semibold text-[#0F2342]">{formatINR(row.grossRevenue)}</td>
                    <td className="px-5 py-3 font-mono text-right tabular-nums text-[#EA580C] font-medium">{formatINR(row.platformCommission)}</td>
                    <td className="px-5 py-3 font-mono text-right tabular-nums text-emerald-700 font-medium">{formatINR(row.providerEarnings)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
