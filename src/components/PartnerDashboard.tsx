import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  Camera,
  ClipboardCheck,
  Eye,
  FilePlus2,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  Lock,
  MapPin,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  Upload,
  User,
  Wallet,
} from 'lucide-react';
import type {
  BookingCompletionOtpSummary,
  BookingRecord,
  CatalogResponse,
  EffectiveCommissionInfo,
  InspectionReportRecord,
  NotificationRecord,
  PartnerCommissionRecord,
  PricingType,
  ProviderAvailabilityStatus,
  ProviderCashCollectionRecord,
  ProviderCashLiabilityRecord,
  ProviderEarningRecord,
  ProviderFinancialSummary,
  ProviderPayoutRecord,
  ProviderPayoutRequestRecord,
  SafeUser,
} from '../shared/types.ts';
import {
  formatPricingTypeShort,
  getLatestActiveEstimate,
} from '../shared/pricing.ts';
import {
  apiFetch,
  formatDateShort,
  formatDateTimeShort,
  formatINR,
  uploadSinglePhoto,
} from '../lib/api.ts';
import { PWAInstallButton } from '../lib/pwa.tsx';
import { CreateInspectionForm, InspectionReportCard } from './InspectionReportView.tsx';
import {
  CustomerRequirementsCard,
  EstimateRevisionSummary,
  ProviderEstimateFormModal,
  ProviderPrepControls,
} from './pricing/EstimateWorkflowComponents.tsx';
import {
  Button,
  DashboardShell,
  EmptyState,
  ErrorBanner,
  FilterSegmentedControl,
  FormField,
  KpiMetricCard,
  Modal,
  NoticeBanner,
  SafeImage,
  SectionHeader,
  StatusLabel,
  SurfaceCard,
  WhatsAppLink,
  inputClassName,
  selectClassName,
  textareaClassName,
  type DashboardMobileNavItem,
  type DashboardNavItem,
} from './ui/index.ts';

import { BookingActionsDrawer } from './phase3/BookingActionsDrawer.tsx';
import { ProviderOperationsPanel } from './phase3/ProviderOperationsPanel.tsx';

type PartnerTab =
  | 'overview'
  | 'jobs'
  | 'coverage'
  | 'operations'
  | 'inspections'
  | 'earnings'
  | 'reviews'
  | 'profile';

interface PartnerReviewRow {
  bookingCode: string;
  serviceName: string;
  customerName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

interface PartnerOverviewPayload {
  profile: SafeUser;
  effectiveCommission?: EffectiveCommissionInfo;
  jobs: BookingRecord[];
  commissions: PartnerCommissionRecord[];
  earnings: ProviderEarningRecord[];
  payouts: ProviderPayoutRecord[];
  inspections: InspectionReportRecord[];
  notifications: NotificationRecord[];
  reviews: PartnerReviewRow[];
}

interface PartnerFinancePayload {
  summary: ProviderFinancialSummary;
  earnings: ProviderEarningRecord[];
  cashLiabilities: ProviderCashLiabilityRecord[];
  cashCollections: ProviderCashCollectionRecord[];
  payoutRequests: ProviderPayoutRequestRecord[];
  payouts: ProviderPayoutRecord[];
}

export const PartnerDashboard: React.FC<{
  user: SafeUser;
  catalog: CatalogResponse;
  onUserUpdated: (user: SafeUser) => void;
  onLogout: () => void;
  onHome: () => void;
}> = ({ user, catalog, onUserUpdated, onLogout, onHome }) => {
  const [tab, setTab] = useState<PartnerTab>('overview');
  const [data, setData] = useState<PartnerOverviewPayload | null>(null);
  const [finance, setFinance] = useState<PartnerFinancePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [jobFilter, setJobFilter] = useState<'active' | 'pending' | 'completed' | 'all'>('active');

  // Estimate modal
  const [estimateJob, setEstimateJob] = useState<BookingRecord | null>(null);

  // Unresolved modal (when customer declined required repair)
  const [unresolvedJob, setUnresolvedJob] = useState<BookingRecord | null>(null);
  const [unresolvedReason, setUnresolvedReason] = useState('');

  // Complete job modal (Mandatory Before/After Photos + Customer Completion OTP)
  const [completingJob, setCompletingJob] = useState<BookingRecord | null>(null);
  const [completionNotes, setCompletionNotes] = useState('');
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null);
  const [afterUrl, setAfterUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState<'before' | 'after' | null>(null);
  const [otpSummary, setOtpSummary] = useState<BookingCompletionOtpSummary | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [requestingOtp, setRequestingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  // Reject modal
  const [rejectingJob, setRejectingJob] = useState<BookingRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [actionsBooking, setActionsBooking] = useState<BookingRecord | null>(null);

  // Withdrawal request form
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawMethod, setWithdrawMethod] = useState<'upi' | 'bank_transfer'>(
    user.partnerProfile?.upiId ? 'upi' : 'bank_transfer'
  );
  const [withdrawDest, setWithdrawDest] = useState(
    user.partnerProfile?.upiId ||
      (user.partnerProfile?.bankAccountLast4
        ? `${user.partnerProfile.bankAccountName || user.fullName} (••••${user.partnerProfile.bankAccountLast4}, ${user.partnerProfile.ifscCode})`
        : '')
  );
  const [withdrawNotes, setWithdrawNotes] = useState('');
  const [submittingWithdraw, setSubmittingWithdraw] = useState(false);

  // Profile form
  const [businessName, setBusinessName] = useState(user.partnerProfile?.businessName || '');
  const [skill, setSkill] = useState(user.partnerProfile?.primarySkill || '');
  const [area, setArea] = useState(user.partnerProfile?.serviceArea || '');
  const [bio, setBio] = useState(user.partnerProfile?.bio || '');

  // Marketplace coverage & pricing state
  const [availabilityStatus, setAvailabilityStatus] = useState<ProviderAvailabilityStatus>(
    user.partnerProfile?.availabilityStatus || 'available'
  );
  const [workingHours, setWorkingHours] = useState(
    user.partnerProfile?.workingHours || '09:00 AM – 06:00 PM'
  );
  const [selectedAreaIds, setSelectedAreaIds] = useState<number[]>(
    user.partnerProfile?.serviceAreas?.map((a) => a.serviceAreaId) || []
  );
  const [serviceDrafts, setServiceDrafts] = useState<
    Record<number, { enabled: boolean; customPrice: string; pricingType: PricingType }>
  >({});

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  }, []);

  const syncDraftsFromProfile = useCallback(
    (profile: SafeUser) => {
      const pp = profile.partnerProfile;
      setBusinessName(pp?.businessName || '');
      setSkill(pp?.primarySkill || '');
      setArea(pp?.serviceArea || '');
      setBio(pp?.bio || '');
      setAvailabilityStatus(pp?.availabilityStatus || 'available');
      setWorkingHours(pp?.workingHours || '09:00 AM – 06:00 PM');
      setSelectedAreaIds(pp?.serviceAreas?.map((a) => a.serviceAreaId) || []);

      const next: Record<number, { enabled: boolean; customPrice: string; pricingType: PricingType }> = {};
      catalog.services.forEach((s) => {
        const existing = pp?.servicesOffered?.find((o) => o.serviceId === s.id);
        next[s.id] = {
          enabled: Boolean(existing?.isActive),
          customPrice:
            existing?.customPrice !== null && existing?.customPrice !== undefined
              ? String(existing.customPrice)
              : String(s.basePrice),
          pricingType: existing?.pricingType || s.pricingType,
        };
      });
      setServiceDrafts(next);
    },
    [catalog.services]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, fin] = await Promise.all([
        apiFetch<PartnerOverviewPayload>('/api/partner/overview'),
        apiFetch<PartnerFinancePayload>('/api/partner/finance'),
      ]);
      setData(res);
      setFinance(fin);
      onUserUpdated(res.profile);
      syncDraftsFromProfile(res.profile);
      if (fin.summary.availableBalance > 0) {
        setWithdrawAmount((prev) => prev || String(fin.summary.availableBalance));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load provider dashboard.');
    } finally {
      setLoading(false);
    }
  }, [onUserUpdated, syncDraftsFromProfile]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const profile = data?.profile || user;
  const pp = profile.partnerProfile;
  const approvalStatus = pp?.approvalStatus || 'pending';
  const isApproved = approvalStatus === 'approved';
  const providerCity = useMemo(
    () => catalog.cities.find((c) => c.id === pp?.cityId) || null,
    [catalog.cities, pp?.cityId]
  );

  const handleAccept = async (jobId: number) => {
    try {
      await apiFetch(`/api/partner/jobs/${jobId}/accept`, { method: 'POST', body: '{}' });
      showNotice('Job accepted. Update your parts preparation status before visiting.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept job.');
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingJob) return;
    try {
      await apiFetch(`/api/partner/jobs/${rejectingJob.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason }),
      });
      setRejectingJob(null);
      setRejectReason('');
      showNotice('Job declined and returned for reassignment.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decline job.');
    }
  };

  const handleMarkUnresolved = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unresolvedJob) return;
    try {
      await apiFetch(`/api/partner/jobs/${unresolvedJob.id}/unresolved`, {
        method: 'POST',
        body: JSON.stringify({ reason: unresolvedReason }),
      });
      setUnresolvedJob(null);
      setUnresolvedReason('');
      showNotice('Job closed as unresolved with audit note.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close job as unresolved.');
    }
  };

  const handleStartJob = async (jobId: number) => {
    try {
      await apiFetch(`/api/partner/jobs/${jobId}/status`, {
        method: 'POST',
        body: JSON.stringify({
          status: 'In Progress',
          note: 'Provider arrived on site and began work',
        }),
      });
      showNotice('Job marked In Progress.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update job.');
    }
  };

  const handlePhotoUpload = async (which: 'before' | 'after', file: File) => {
    setUploading(which);
    try {
      const url = await uploadSinglePhoto(file);
      if (which === 'before') setBeforeUrl(url);
      else setAfterUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(null);
    }
  };

  const handleRequestCompletionOtp = async () => {
    if (!completingJob) return;
    if (!beforeUrl || !afterUrl) {
      setError(
        'Both Before Work Photo and After Work Photo are mandatory before requesting completion OTP.'
      );
      return;
    }
    setError('');
    setRequestingOtp(true);
    try {
      const res = await apiFetch<{ job: BookingRecord; otpSummary: BookingCompletionOtpSummary }>(
        `/api/partner/jobs/${completingJob.id}/completion-otp/request`,
        {
          method: 'POST',
          body: JSON.stringify({
            beforePhotoUrl: beforeUrl,
            afterPhotoUrl: afterUrl,
            completionNotes,
          }),
        }
      );
      setCompletingJob(res.job);
      setOtpSummary(res.otpSummary);
      setOtpInput('');
      showNotice(
        `Completion OTP issued to customer for ${completingJob.bookingCode}. Ask the customer for the 6-digit code shown in their app.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request completion OTP.');
    } finally {
      setRequestingOtp(false);
    }
  };

  const handleCompleteJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingJob) return;
    if (!beforeUrl || !afterUrl) {
      setError(
        'Both Before Work Photo and After Work Photo are mandatory before marking a job Completed.'
      );
      return;
    }
    const cleanOtp = otpInput.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Enter the 6-digit completion OTP shared by the customer.');
      return;
    }
    setError('');
    setVerifyingOtp(true);
    try {
      await apiFetch(`/api/partner/jobs/${completingJob.id}/completion-otp/verify`, {
        method: 'POST',
        body: JSON.stringify({
          otpCode: cleanOtp,
          completionNotes,
          beforePhotoUrl: beforeUrl,
          afterPhotoUrl: afterUrl,
        }),
      });
      setCompletingJob(null);
      setOtpSummary(null);
      setOtpInput('');
      setCompletionNotes('');
      setBeforeUrl(null);
      setAfterUrl(null);
      showNotice('Customer OTP verified. Job completed and earning recorded under platform commission split.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
      await loadData();
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleSubmitWithdrawRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(withdrawAmount);
    if (!amt || amt <= 0) {
      setError('Enter a valid withdrawal amount.');
      return;
    }
    setSubmittingWithdraw(true);
    try {
      await apiFetch('/api/partner/payout-requests', {
        method: 'POST',
        body: JSON.stringify({
          requestedAmount: amt,
          paymentMethod: withdrawMethod,
          payoutDestination: withdrawDest.trim(),
          providerNotes: withdrawNotes.trim(),
        }),
      });
      setWithdrawNotes('');
      setWithdrawAmount('');
      showNotice('Withdrawal request submitted for Super Admin review.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit withdrawal request.');
    } finally {
      setSubmittingWithdraw(false);
    }
  };

  const handleSaveMarketplaceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const services = Object.entries(serviceDrafts)
        .filter(([, draft]) => draft.enabled)
        .map(([serviceId, draft]) => ({
          serviceId: Number(serviceId),
          customPrice: draft.customPrice.trim() === '' ? null : Number(draft.customPrice),
          pricingType: draft.pricingType,
          isActive: true,
        }));
      const res = await apiFetch<{ profile: SafeUser }>('/api/partner/marketplace-settings', {
        method: 'PUT',
        body: JSON.stringify({
          availabilityStatus,
          workingHours,
          serviceAreaIds: selectedAreaIds,
          services,
        }),
      });
      onUserUpdated(res.profile);
      showNotice('Availability, services, and service area coverage saved.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save coverage settings.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: SafeUser }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ businessName, primarySkill: skill, serviceArea: area, bio }),
      });
      onUserUpdated(res.user);
      showNotice('Provider profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    }
  };

  const toggleArea = (areaId: number) => {
    setSelectedAreaIds((prev) =>
      prev.includes(areaId) ? prev.filter((id) => id !== areaId) : [...prev, areaId]
    );
  };

  const jobs = data?.jobs || [];
  const activeJobs = jobs.filter((j) => ['Partner Assigned', 'Accepted', 'In Progress'].includes(j.status));
  const pendingAcceptJobs = jobs.filter((j) => j.status === 'Partner Assigned');
  const completedJobs = jobs.filter((j) => j.status === 'Completed');
  const clarificationJobs = jobs.filter(
    (j) => j.activeEstimateStatus === 'clarification_requested'
  );

  const filteredJobs = useMemo(() => {
    if (jobFilter === 'active') return activeJobs;
    if (jobFilter === 'pending') return pendingAcceptJobs;
    if (jobFilter === 'completed') return completedJobs;
    return jobs;
  }, [jobFilter, jobs, activeJobs, pendingAcceptJobs, completedJobs]);

  const earningsList = finance?.earnings || data?.earnings || [];
  const summary = finance?.summary;
  const totalGross = summary?.grossBookingValue ?? earningsList.reduce((s, e) => s + e.grossAmount, 0);
  const totalEarned = summary?.totalProviderShare ?? earningsList.reduce((s, e) => s + e.providerEarning, 0);
  const totalPlatformFee =
    summary?.totalPlatformCommission ?? earningsList.reduce((s, e) => s + e.platformCommission, 0);
  const availableBalance = summary?.availableBalance ?? 0;

  const assignedPropertyChoices = Array.from(
    new Map(
      jobs.map((j) => [
        j.propertyId,
        { id: j.propertyId, label: `${j.propertyLabel} (${j.propertyLocality})` },
      ])
    ).values()
  );

  const navItems: DashboardNavItem<PartnerTab>[] = [
    { id: 'overview', label: 'Overview', group: 'Work', icon: LayoutDashboard },
    {
      id: 'jobs',
      label: 'Assigned Jobs',
      group: 'Work',
      icon: Briefcase,
      badge: pendingAcceptJobs.length + clarificationJobs.length || undefined,
    },
    { id: 'inspections', label: 'Inspections', group: 'Work', icon: ClipboardCheck },
    { id: 'coverage', label: 'Areas & Pricing', group: 'Business', icon: MapPin },
    { id: 'operations', label: 'Availability & Docs', group: 'Business', icon: CalendarClock },
    { id: 'earnings', label: 'Earnings & Payouts', group: 'Business', icon: IndianRupee },
    { id: 'reviews', label: 'Reviews', group: 'Business', icon: Star },
    { id: 'profile', label: 'Profile', group: 'Account', icon: User },
  ];

  const mobileQuickItems: DashboardMobileNavItem<PartnerTab>[] = [
    { id: 'overview', label: 'Home', icon: LayoutDashboard },
    { id: 'jobs', label: 'Jobs', icon: Briefcase },
    { id: 'earnings', label: 'Earnings', icon: IndianRupee },
    { id: 'coverage', label: 'Pricing', icon: MapPin },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <>
      <DashboardShell<PartnerTab>
        dataMode={catalog.dataMode}
        storageKey="gb_partner_sidebar"
        workspaceLabel="Provider Portal"
        pageTitle={navItems.find((i) => i.id === tab)?.label || 'Overview'}
        navAriaLabel="Provider navigation"
        navItems={navItems}
        navGroupOrder={['Work', 'Business', 'Account']}
        activeTab={tab}
        onSelectTab={setTab}
        mobileQuickItems={mobileQuickItems}
        userName={profile.fullName}
        userSubtitle={pp?.cityName ? `Service Provider · ${pp.cityName}` : 'Service Provider'}
        onHome={onHome}
        onLogout={onLogout}
        maxWidthClass="max-w-6xl"
        topBarRight={
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton variant="light" />
            </div>
            <WhatsAppLink
              phone={catalog.whatsappNumber}
              message={`Hello GharBondhu Ops, Provider ${profile.fullName} checking in.`}
              label="Ops Help"
            />
          </div>
        }
      >
        <div className="space-y-6">
          {/* Verification Status Banner */}
          <NoticeBanner tone={isApproved ? 'success' : 'warning'}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {isApproved ? (
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isApproved
                    ? data?.effectiveCommission
                      ? `Verified Provider${pp?.cityName ? ` · ${pp.cityName}` : ''} · Split: ${data.effectiveCommission.providerPercent}% you / ${data.effectiveCommission.platformPercent}% platform on labour/services (0% commission on approved parts & materials).`
                      : `Verified GharBondhu Provider${pp?.cityName ? ` · ${pp.cityName}` : ''}`
                    : `Verification Status: ${approvalStatus}. Admin approval is required before jobs are assigned.`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <StatusLabel status={pp?.availabilityStatus || 'available'} />
                <StatusLabel status={approvalStatus} />
              </div>
            </div>
          </NoticeBanner>

          {toast && <NoticeBanner tone="success">{toast}</NoticeBanner>}
          {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

          {loading || !data ? (
            <div className="h-40 rounded-xl border border-slate-200 bg-white animate-pulse" />
          ) : (
            <>
              {tab === 'overview' && (
                <div className="space-y-6">
                  {clarificationJobs.length > 0 && (
                    <NoticeBanner tone="warning">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span>
                          <strong>{clarificationJobs.length}</strong> job
                          {clarificationJobs.length === 1 ? ' has' : 's have'} a customer clarification request on an estimate.
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setJobFilter('active');
                            setTab('jobs');
                          }}
                        >
                          Open Jobs
                        </Button>
                      </div>
                    </NoticeBanner>
                  )}

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <KpiMetricCard
                      label="New Job Requests"
                      value={pendingAcceptJobs.length}
                      icon={Briefcase}
                    />
                    <KpiMetricCard
                      label="Active Jobs"
                      value={activeJobs.length}
                      icon={ClipboardCheck}
                    />
                    <KpiMetricCard
                      label="Completed Jobs"
                      value={completedJobs.length}
                      icon={ShieldCheck}
                    />
                    <KpiMetricCard
                      label="Withdrawable Balance"
                      value={formatINR(availableBalance)}
                      icon={Wallet}
                    />
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <SurfaceCard className="lg:col-span-7">
                      <SectionHeader
                        title="Active & Assigned Jobs"
                        action={
                          <Button type="button" size="sm" variant="secondary" onClick={() => setTab('jobs')}>
                            View All Jobs
                          </Button>
                        }
                      />
                      {activeJobs.length === 0 ? (
                        <p className="text-sm text-slate-500 py-6">
                          No active visits right now. New assignments will appear here immediately.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 mt-3">
                          {activeJobs.slice(0, 5).map((j) => (
                            <div key={j.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#0F2342] truncate">{j.serviceName}</p>
                                <p className="text-xs text-slate-500 truncate">
                                  <span className="font-mono">{j.bookingCode}</span> · {j.serviceAreaName || j.propertyLocality} ·{' '}
                                  {formatDateShort(j.preferredDate)}
                                </p>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="font-mono text-xs font-bold text-[#0F2342] tabular-nums">
                                  {formatINR(j.quotedAmount)}
                                </span>
                                <StatusLabel status={j.status} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </SurfaceCard>

                    <SurfaceCard className="lg:col-span-5">
                      <SectionHeader
                        title="Financial Summary"
                        action={
                          <Button type="button" size="sm" variant="secondary" onClick={() => setTab('earnings')}>
                            Manage Payouts
                          </Button>
                        }
                      />
                      <dl className="mt-3 divide-y divide-slate-100 text-xs">
                        <div className="py-2.5 flex justify-between">
                          <dt className="text-slate-600">Gross Completed Value</dt>
                          <dd className="font-mono font-semibold text-[#0F2342] tabular-nums">{formatINR(totalGross)}</dd>
                        </div>
                        <div className="py-2.5 flex justify-between">
                          <dt className="text-slate-600">Your Total Net Share</dt>
                          <dd className="font-mono font-semibold text-emerald-700 tabular-nums">{formatINR(totalEarned)}</dd>
                        </div>
                        <div className="py-2.5 flex justify-between">
                          <dt className="text-slate-600">Cash Commission Owed</dt>
                          <dd className="font-mono font-semibold text-rose-700 tabular-nums">
                            {formatINR(summary?.outstandingCashLiability ?? 0)}
                          </dd>
                        </div>
                        <div className="py-2.5 flex justify-between">
                          <dt className="text-slate-600">Locked in Pending Payouts</dt>
                          <dd className="font-mono font-semibold text-[#0F2342] tabular-nums">
                            {formatINR(summary?.lockedInRequests ?? 0)}
                          </dd>
                        </div>
                      </dl>
                    </SurfaceCard>
                  </div>
                </div>
              )}

              {tab === 'jobs' && (
                <div className="space-y-4">
                  <FilterSegmentedControl<'active' | 'pending' | 'completed' | 'all'>
                    value={jobFilter}
                    onChange={setJobFilter}
                    options={[
                      { value: 'active', label: 'Active', count: activeJobs.length },
                      { value: 'pending', label: 'New Requests', count: pendingAcceptJobs.length },
                      { value: 'completed', label: 'Completed', count: completedJobs.length },
                      { value: 'all', label: 'All', count: jobs.length },
                    ]}
                  />

                  {filteredJobs.length === 0 ? (
                    <EmptyState
                      title="No jobs in this view"
                      description={`When a GharBondhu ${pp?.cityName || 'local'} coordinator assigns a visit matching your approved area and skills, it appears here.`}
                    />
                  ) : (
                    filteredJobs.map((job) => {
                      const latestEst = getLatestActiveEstimate(job.estimates);
                      const estimateBlocksCompletion =
                        job.activeEstimateStatus === 'pending_approval' ||
                        job.activeEstimateStatus === 'clarification_requested';
                      const rejectedUnsafe =
                        job.activeEstimateStatus === 'rejected' && job.originalScopeSafe === false;

                      return (
                        <SurfaceCard key={job.id} className="space-y-4">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <p className="font-mono text-xs text-slate-500">
                                {job.bookingCode} · {formatDateShort(job.preferredDate)} · {job.preferredSlot}
                              </p>
                              <h3 className="mt-1 font-display text-lg font-bold text-[#0F2342]">
                                {job.serviceName}
                              </h3>
                              <p className="text-sm text-slate-600">
                                {job.propertyLabel} — {job.propertyAddress},{' '}
                                {job.serviceAreaName || job.propertyLocality}
                                {job.cityName ? `, ${job.cityName}` : ''}
                              </p>
                              <p className="mt-1 text-xs text-slate-500">
                                Customer: <strong className="text-[#0F2342]">{job.customerName}</strong>{' '}
                                (<span className="font-mono tabular-nums">{job.customerPhone}</span>)
                              </p>
                            </div>
                            <div className="text-left sm:text-right space-y-1">
                              <StatusLabel status={job.status} />
                              <p className="font-mono text-base font-bold text-[#0F2342] tabular-nums">
                                {formatINR(job.quotedAmount)}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {formatPricingTypeShort(job.pricingType)} · Base{' '}
                                <span className="font-mono tabular-nums">
                                  {formatINR(job.baseAmount ?? job.quotedAmount)}
                                </span>
                              </p>
                            </div>
                          </div>

                          {/* Customer problem description, parts expectation, known part, photo */}
                          <CustomerRequirementsCard booking={job} />

                          {/* Provider Preparation Status (never changes booking price) */}
                          <ProviderPrepControls
                            booking={job}
                            onUpdated={loadData}
                            onNotify={showNotice}
                            onError={(msg) => setError(msg)}
                          />

                          {/* Latest Estimate Status & Breakdown */}
                          {latestEst && (
                            <div className="space-y-2">
                              {estimateBlocksCompletion && (
                                <NoticeBanner tone="warning">
                                  {latestEst.status === 'clarification_requested'
                                    ? `Customer requested clarification: "${latestEst.customerComment}". Submit a revised estimate or reply before proceeding with extra work.`
                                    : 'Estimate submitted — do NOT start extra chargeable work or complete this job until the customer approves or rejects.'}
                                </NoticeBanner>
                              )}
                              {rejectedUnsafe && (
                                <ErrorBanner message="Customer declined the extra repair marked unsafe to skip. Do NOT perform unapproved work or mark this job Completed — use “Mark Unresolved” below." />
                              )}
                              <EstimateRevisionSummary estimate={latestEst} />
                            </div>
                          )}

                          {job.unresolvedReason && (
                            <NoticeBanner tone="warning">
                              <strong>Closed Unresolved:</strong> {job.unresolvedReason}
                            </NoticeBanner>
                          )}

                          {(job.beforePhotoUrl || job.afterPhotoUrl) && (
                            <div className="grid grid-cols-2 gap-3 max-w-sm">
                              {job.beforePhotoUrl && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewUrl(job.beforePhotoUrl)}
                                  className="text-left overflow-hidden rounded-lg border border-slate-200 hover:border-[#0F2342]"
                                >
                                  <div className="aspect-[4/3]">
                                    <SafeImage src={job.beforePhotoUrl} alt="Before work" />
                                  </div>
                                  <p className="px-2 py-1 text-[10px] font-semibold text-slate-600 flex items-center justify-between">
                                    <span>Before Photo</span>
                                    <Eye className="h-3 w-3" aria-hidden="true" />
                                  </p>
                                </button>
                              )}
                              {job.afterPhotoUrl && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewUrl(job.afterPhotoUrl)}
                                  className="text-left overflow-hidden rounded-lg border border-slate-200 hover:border-[#0F2342]"
                                >
                                  <div className="aspect-[4/3]">
                                    <SafeImage src={job.afterPhotoUrl} alt="After work" />
                                  </div>
                                  <p className="px-2 py-1 text-[10px] font-semibold text-slate-600 flex items-center justify-between">
                                    <span>After Photo</span>
                                    <Eye className="h-3 w-3" aria-hidden="true" />
                                  </p>
                                </button>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap gap-2.5 pt-1">
                            {job.status === 'Partner Assigned' && (
                              <>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={!isApproved}
                                  onClick={() => handleAccept(job.id)}
                                >
                                  Accept Job
                                </Button>
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  onClick={() => setRejectingJob(job)}
                                >
                                  Reject Job
                                </Button>
                              </>
                            )}
                            {job.status === 'Accepted' && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => handleStartJob(job.id)}
                              >
                                Start Work (In Progress)
                              </Button>
                            )}
                            {['Accepted', 'In Progress'].includes(job.status) && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => setEstimateJob(job)}
                              >
                                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {latestEst ? 'Submit Revised Estimate' : 'Propose Extra Work / Parts'}
                              </Button>
                            )}
                            {job.status === 'In Progress' && (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={estimateBlocksCompletion || rejectedUnsafe}
                                onClick={() => {
                                  setCompletingJob(job);
                                  setCompletionNotes(job.completionNotes || '');
                                  setBeforeUrl(job.beforePhotoUrl);
                                  setAfterUrl(job.afterPhotoUrl);
                                  setOtpSummary(job.completionOtp ?? null);
                                  setOtpInput('');
                                }}
                              >
                                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                                {job.completionOtp?.status === 'active'
                                  ? 'Enter Customer Completion OTP'
                                  : 'Photos & Completion OTP'}
                              </Button>
                            )}
                            {rejectedUnsafe && job.status !== 'Cancelled' && (
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                onClick={() => setUnresolvedJob(job)}
                              >
                                Mark Unresolved / Cancel
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => setActionsBooking(job)}
                            >
                              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                              Chat & Actions
                            </Button>
                          </div>
                        </SurfaceCard>
                      );
                    })
                  )}
                </div>
              )}

              {tab === 'operations' && (
                <ProviderOperationsPanel providerId={user.id} onAccountDeleted={onLogout} />
              )}

              {tab === 'coverage' && (
                <form onSubmit={handleSaveMarketplaceSettings} className="space-y-6">
                  <SurfaceCard className="space-y-4">
                    <h2 className="font-display text-base font-bold text-[#0F2342]">
                      Availability &amp; Working Hours
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField label="Availability Status" htmlFor="cov-avail">
                        <select
                          id="cov-avail"
                          value={availabilityStatus}
                          onChange={(e) =>
                            setAvailabilityStatus(e.target.value as ProviderAvailabilityStatus)
                          }
                          className={selectClassName}
                        >
                          <option value="available">Available for bookings</option>
                          <option value="busy">Busy (temporarily full)</option>
                          <option value="offline">Offline</option>
                        </select>
                      </FormField>
                      <FormField label="Working Hours" htmlFor="cov-hours">
                        <input
                          id="cov-hours"
                          required
                          value={workingHours}
                          onChange={(e) => setWorkingHours(e.target.value)}
                          placeholder="09:00 AM – 06:00 PM"
                          className={inputClassName}
                        />
                      </FormField>
                    </div>
                  </SurfaceCard>

                  <SurfaceCard className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-display text-base font-bold text-[#0F2342]">
                        Service Areas {providerCity ? `in ${providerCity.name}` : ''}
                      </h2>
                      <span className="text-xs text-slate-500">
                        New areas require admin approval before live dispatch
                      </span>
                    </div>
                    {providerCity ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {providerCity.areas.map((a) => {
                          const checked = selectedAreaIds.includes(a.id);
                          const existing = pp?.serviceAreas?.find((sa) => sa.serviceAreaId === a.id);
                          return (
                            <label
                              key={a.id}
                              className={`flex items-start justify-between gap-2 rounded-xl border p-3 text-xs cursor-pointer ${
                                checked ? 'border-[#0F2342] bg-slate-50' : 'border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <span className="flex items-start gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleArea(a.id)}
                                  className="mt-0.5 h-4 w-4 rounded"
                                />
                                <span>
                                  <span className="font-semibold text-[#0F2342] block">{a.name}</span>
                                  <span className="text-slate-500 font-mono">
                                    {a.pincodes.join(', ')}
                                  </span>
                                </span>
                              </span>
                              {existing && <StatusLabel status={existing.approvalStatus} />}
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">
                        Your account is pending city assignment by a Super Admin.
                      </p>
                    )}
                  </SurfaceCard>

                  <SurfaceCard className="space-y-4">
                    <SectionHeader
                      title="Services Offered & Pricing Model"
                      subtitle="Choose Fixed Price, Minimum / Starting Charge, or Inspection Quote for each service."
                    />
                    <div className="divide-y divide-slate-100 max-h-[26rem] overflow-y-auto pr-1">
                      {catalog.services.map((s) => {
                        const draft = serviceDrafts[s.id] || {
                          enabled: false,
                          customPrice: String(s.basePrice),
                          pricingType: s.pricingType,
                        };
                        return (
                          <div
                            key={s.id}
                            className="py-3 flex flex-wrap items-center justify-between gap-3"
                          >
                            <label className="flex items-center gap-2.5 min-w-[220px] flex-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={draft.enabled}
                                onChange={(e) =>
                                  setServiceDrafts((prev) => ({
                                    ...prev,
                                    [s.id]: { ...draft, enabled: e.target.checked },
                                  }))
                                }
                                className="h-4 w-4 rounded"
                              />
                              <span>
                                <span className="text-sm font-semibold text-[#0F2342] block">
                                  {s.name}
                                </span>
                                <span className="text-[11px] text-slate-500">{s.category}</span>
                              </span>
                            </label>
                            {draft.enabled && (
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label={`Pricing model for ${s.name}`}
                                  value={draft.pricingType}
                                  onChange={(e) =>
                                    setServiceDrafts((prev) => ({
                                      ...prev,
                                      [s.id]: {
                                        ...draft,
                                        pricingType: e.target.value as PricingType,
                                      },
                                    }))
                                  }
                                  className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                                >
                                  <option value="fixed">Fixed Price</option>
                                  <option value="minimum">Minimum / Starting</option>
                                  <option value="quotation">Inspection Quote</option>
                                </select>
                                <input
                                  type="number"
                                  min={0}
                                  value={draft.customPrice}
                                  onChange={(e) =>
                                    setServiceDrafts((prev) => ({
                                      ...prev,
                                      [s.id]: { ...draft, customPrice: e.target.value },
                                    }))
                                  }
                                  placeholder="₹"
                                  className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </SurfaceCard>

                  <Button type="submit">Save Coverage &amp; Pricing</Button>
                </form>
              )}

              {tab === 'inspections' && (
                <div className="space-y-6">
                  {isApproved && assignedPropertyChoices.length > 0 && (
                    <SurfaceCard>
                      <h2 className="font-display text-base font-bold text-[#0F2342] mb-4">
                        Submit New Property Inspection Report
                      </h2>
                      <CreateInspectionForm
                        properties={assignedPropertyChoices}
                        onCreated={() => {
                          showNotice('Inspection report published to customer.');
                          loadData();
                        }}
                      />
                    </SurfaceCard>
                  )}
                  <div className="space-y-4">
                    <h2 className="font-display text-base font-bold text-[#0F2342]">
                      Submitted Reports
                    </h2>
                    {data.inspections.length === 0 ? (
                      <EmptyState
                        title="No inspection reports yet"
                        description="Reports you submit for assigned properties appear here."
                      />
                    ) : (
                      data.inspections.map((r) => <InspectionReportCard key={r.id} report={r} />)
                    )}
                  </div>
                </div>
              )}

              {tab === 'earnings' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <KpiMetricCard label="Gross Job Value" value={formatINR(totalGross)} />
                    <KpiMetricCard
                      label="Your Total Net Share"
                      value={formatINR(totalEarned)}
                      helper={`Platform fee: ${formatINR(totalPlatformFee)}`}
                    />
                    <KpiMetricCard
                      label="Cash Comm. Owed"
                      value={formatINR(summary?.outstandingCashLiability ?? 0)}
                      helper={`Paid out: ${formatINR(summary?.paidOutTotal ?? 0)} · Locked: ${formatINR(summary?.lockedInRequests ?? 0)}`}
                    />
                    <KpiMetricCard
                      label="Available Withdrawable"
                      value={formatINR(availableBalance)}
                      helper={`UPI Share: ${formatINR(summary?.upiPlatformShare ?? 0)}`}
                    />
                  </div>

                  {/* Withdrawal Request Form */}
                  <SurfaceCard>
                    <form onSubmit={handleSubmitWithdrawRequest} className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="font-display text-base font-bold text-[#0F2342]">
                            Request Payout Withdrawal
                          </h2>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Available balance equals unpaid verified UPI earnings minus outstanding cash commission liabilities and pending requests.
                          </p>
                        </div>
                        <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                          Max eligible: {formatINR(availableBalance)}
                        </span>
                      </div>
                      {(summary?.outstandingCashLiability ?? 0) > 0 && (
                        <NoticeBanner tone="warning">
                          <span className="inline-flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>
                              You owe <strong>{formatINR(summary!.outstandingCashLiability)}</strong> in platform commission from cash jobs. That amount is offset until collected by your city team.
                            </span>
                          </span>
                        </NoticeBanner>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <FormField label="Amount (₹)" htmlFor="wd-amt" required>
                          <input
                            id="wd-amt"
                            type="number"
                            min={1}
                            max={Math.max(1, availableBalance)}
                            step="0.01"
                            required
                            disabled={availableBalance <= 0}
                            value={withdrawAmount}
                            onChange={(e) => setWithdrawAmount(e.target.value)}
                            className={`${inputClassName} font-mono tabular-nums`}
                          />
                        </FormField>
                        <FormField label="Transfer Method" htmlFor="wd-method">
                          <select
                            id="wd-method"
                            value={withdrawMethod}
                            onChange={(e) =>
                              setWithdrawMethod(e.target.value as 'upi' | 'bank_transfer')
                            }
                            className={selectClassName}
                          >
                            <option value="upi">UPI Transfer</option>
                            <option value="bank_transfer">Bank Transfer (IMPS/NEFT)</option>
                          </select>
                        </FormField>
                        <div className="sm:col-span-2">
                          <FormField label="Destination UPI ID / Bank Account" htmlFor="wd-dest" required>
                            <input
                              id="wd-dest"
                              required
                              value={withdrawDest}
                              onChange={(e) => setWithdrawDest(e.target.value)}
                              placeholder="e.g. bikash@okicici or A/C ••••1234"
                              className={inputClassName}
                            />
                          </FormField>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          value={withdrawNotes}
                          onChange={(e) => setWithdrawNotes(e.target.value)}
                          placeholder="Optional note for finance review..."
                          className={`${inputClassName} flex-1 min-w-[200px]`}
                        />
                        <Button
                          type="submit"
                          disabled={availableBalance <= 0 || submittingWithdraw || !isApproved}
                        >
                          {submittingWithdraw ? 'Submitting...' : 'Submit Withdrawal Request'}
                        </Button>
                      </div>
                    </form>
                  </SurfaceCard>

                  {/* Payout Requests Table */}
                  <div className="space-y-3">
                    <h2 className="font-display text-base font-bold text-[#0F2342]">
                      Your Payout Requests
                    </h2>
                    {(finance?.payoutRequests || []).length === 0 ? (
                      <SurfaceCard>
                        <p className="text-sm text-slate-500">No withdrawal requests submitted yet.</p>
                      </SurfaceCard>
                    ) : (
                      <SurfaceCard padded={false} className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-50 text-xs text-slate-500">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Date</th>
                              <th className="px-4 py-3 font-semibold">Amount</th>
                              <th className="px-4 py-3 font-semibold">Method &amp; Destination</th>
                              <th className="px-4 py-3 font-semibold">Status</th>
                              <th className="px-4 py-3 font-semibold">Reference / Remarks</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {finance!.payoutRequests.map((req) => (
                              <tr key={req.id}>
                                <td className="px-4 py-3 font-mono text-xs">{formatDateShort(req.createdAt)}</td>
                                <td className="px-4 py-3 font-mono font-bold text-[#0F2342] tabular-nums">
                                  {formatINR(req.requestedAmount)}
                                </td>
                                <td className="px-4 py-3 text-xs text-slate-600">
                                  <span className="uppercase font-semibold">
                                    {req.paymentMethod.replace('_', ' ')}
                                  </span>{' '}
                                  · {req.payoutDestination}
                                </td>
                                <td className="px-4 py-3">
                                  <StatusLabel status={req.status} />
                                </td>
                                <td className="px-4 py-3 text-xs">
                                  {req.paymentReference && (
                                    <div className="font-mono text-[#0F2342]">Ref: {req.paymentReference}</div>
                                  )}
                                  {req.adminRemarks && (
                                    <div className="text-slate-500">{req.adminRemarks}</div>
                                  )}
                                  {req.receiptUrl && (
                                    <button
                                      type="button"
                                      onClick={() => setPreviewUrl(req.receiptUrl)}
                                      className="text-[#EA580C] font-semibold hover:underline"
                                    >
                                      View Receipt
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </SurfaceCard>
                    )}
                  </div>

                  {/* Cash Liabilities & Collections */}
                  {((finance?.cashLiabilities || []).length > 0 ||
                    (finance?.cashCollections || []).length > 0) && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      <SurfaceCard padded={false} className="overflow-hidden">
                        <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold text-[#0F2342]">
                          Cash Jobs — Platform Commission Liabilities
                        </div>
                        <div className="divide-y divide-slate-100">
                          {(finance?.cashLiabilities || []).map((l) => (
                            <div
                              key={l.id}
                              className="p-4 flex items-center justify-between gap-3 text-xs"
                            >
                              <div>
                                <div className="font-mono font-semibold text-[#0F2342]">
                                  {l.bookingCode}
                                </div>
                                <div className="text-slate-500">
                                  Cash collected: {formatINR(l.grossCashReceived)} · Platform comm:{' '}
                                  {formatINR(l.platformCommissionDue)}
                                </div>
                              </div>
                              <div className="text-right space-y-1">
                                <StatusLabel status={l.status} />
                                <div className="font-mono font-bold text-rose-700 tabular-nums">
                                  Due: {formatINR(l.remainingDue)}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </SurfaceCard>

                      <SurfaceCard padded={false} className="overflow-hidden">
                        <div className="px-5 py-3 border-b border-slate-200 font-display text-sm font-bold text-[#0F2342]">
                          Confirmed Commission Collections
                        </div>
                        {(finance?.cashCollections || []).length === 0 ? (
                          <p className="p-4 text-xs text-slate-500">
                            No cash collections recorded yet.
                          </p>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {finance!.cashCollections.map((c) => (
                              <div
                                key={c.id}
                                className="p-4 flex items-center justify-between gap-3 text-xs"
                              >
                                <div>
                                  <div className="font-mono font-semibold text-[#0F2342]">
                                    {formatINR(c.amount)} · {c.receiptNumber}
                                  </div>
                                  <div className="text-slate-500">
                                    {formatDateShort(c.collectedAt)} · By {c.collectedByName}
                                  </div>
                                </div>
                                {c.receiptUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewUrl(c.receiptUrl)}
                                    className="text-[#EA580C] font-semibold hover:underline"
                                  >
                                    Receipt
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </SurfaceCard>
                    </div>
                  )}

                  {/* Job Earnings Breakdown */}
                  <div className="space-y-3">
                    <div>
                      <h2 className="font-display text-base font-bold text-[#0F2342]">
                        Job Earnings Breakdown
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Platform commission applies to base service, approved labour, and additional services. Approved replacement parts and materials are reimbursed 100% (0% commission).
                      </p>
                    </div>
                    {earningsList.length === 0 ? (
                      <EmptyState
                        title="No earnings recorded yet"
                        description="Completed jobs automatically calculate your net payout using active platform commission rules."
                      />
                    ) : (
                      <SurfaceCard padded={false} className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-50 text-xs text-slate-500">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Booking</th>
                              <th className="px-4 py-3 font-semibold">Service &amp; Collection</th>
                              <th className="px-4 py-3 font-semibold">Gross</th>
                              <th className="px-4 py-3 font-semibold">Parts (0% Fee)</th>
                              <th className="px-4 py-3 font-semibold">Commission</th>
                              <th className="px-4 py-3 font-semibold">Net Earning</th>
                              <th className="px-4 py-3 font-semibold">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {earningsList.map((e) => (
                              <tr key={e.id}>
                                <td className="px-4 py-3 font-mono text-xs">{e.bookingCode}</td>
                                <td className="px-4 py-3">
                                  <div className="text-slate-800">{e.serviceName}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {e.customerPaymentMode === 'cash_provider'
                                      ? 'Direct Cash (Comm. owed)'
                                      : e.customerPaymentMode === 'upi_platform'
                                        ? 'Verified UPI via Platform'
                                        : 'Awaiting Customer Settlement'}
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-mono tabular-nums">
                                  {formatINR(e.grossAmount)}
                                </td>
                                <td className="px-4 py-3 font-mono tabular-nums text-emerald-700">
                                  {formatINR(e.passThroughPartsAmount ?? 0)}
                                </td>
                                <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                                  {formatINR(e.platformCommission)} ({e.platformPercent}%)
                                </td>
                                <td className="px-4 py-3 font-mono tabular-nums font-bold text-[#0F2342]">
                                  {formatINR(e.providerEarning)}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex flex-col gap-1 items-start">
                                    <StatusLabel status={e.paymentStatus} />
                                    <span className="text-[10px] text-slate-500">
                                      {e.commissionStatus}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </SurfaceCard>
                    )}
                  </div>

                  {/* Confirmed Payout History */}
                  <div className="space-y-3">
                    <h2 className="font-display text-base font-bold text-[#0F2342]">
                      Confirmed Payout History
                    </h2>
                    {(finance?.payouts || data.payouts || []).length === 0 ? (
                      <SurfaceCard>
                        <p className="text-sm text-slate-500">
                          No payouts settled yet. Payouts appear after Super Admin confirms transfer with UTR/receipt.
                        </p>
                      </SurfaceCard>
                    ) : (
                      <SurfaceCard padded={false} className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-50 text-xs text-slate-500">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Date</th>
                              <th className="px-4 py-3 font-semibold">Method</th>
                              <th className="px-4 py-3 font-semibold">Reference</th>
                              <th className="px-4 py-3 font-semibold">Amount</th>
                              <th className="px-4 py-3 font-semibold">Confirmed By / Proof</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(finance?.payouts || data.payouts).map((po) => (
                              <tr key={po.id}>
                                <td className="px-4 py-3 font-mono text-xs">{formatDateShort(po.paidAt)}</td>
                                <td className="px-4 py-3 uppercase text-xs font-semibold text-slate-700">
                                  {po.paymentMethod.replace('_', ' ')}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-[#0F2342]">
                                  {po.paymentReference}
                                </td>
                                <td className="px-4 py-3 font-mono font-bold text-emerald-700 tabular-nums">
                                  {formatINR(po.amount)}
                                </td>
                                <td className="px-4 py-3 text-xs text-slate-600">
                                  <div>{po.confirmedByName}</div>
                                  {po.receiptUrl && (
                                    <button
                                      type="button"
                                      onClick={() => setPreviewUrl(po.receiptUrl!)}
                                      className="text-[#EA580C] font-semibold hover:underline"
                                    >
                                      View Receipt
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </SurfaceCard>
                    )}
                  </div>
                </div>
              )}

              {tab === 'reviews' && (
                <div className="space-y-4">
                  <SurfaceCard className="flex items-center gap-4">
                    <div className="text-3xl font-display font-bold text-[#0F2342] tabular-nums">
                      {pp?.ratingAvg ? pp.ratingAvg.toFixed(1) : '—'}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-[#0F2342]">Customer Rating</p>
                      <p className="text-xs text-slate-500">
                        {pp?.ratingCount || data.reviews?.length || 0} verified review(s)
                      </p>
                    </div>
                  </SurfaceCard>
                  {(data.reviews || []).length === 0 ? (
                    <EmptyState
                      title="No reviews yet"
                      description="Completed jobs reviewed by customers will show up here."
                    />
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {data.reviews.map((r) => (
                        <SurfaceCard key={`${r.bookingCode}-${r.createdAt}`} className="space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[#0F2342]">{r.customerName}</span>
                            <span className="font-mono font-bold text-[#EA580C]">★ {r.rating}/5</span>
                          </div>
                          <p className="text-xs text-slate-500">
                            {r.serviceName} · <span className="font-mono">{r.bookingCode}</span>
                          </p>
                          <p className="text-sm text-slate-700">
                            {r.comment || 'Rated without comment.'}
                          </p>
                        </SurfaceCard>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'profile' && (
                <SurfaceCard className="max-w-xl">
                  <form onSubmit={handleSaveProfile} className="space-y-4">
                    <h2 className="font-display text-lg font-bold text-[#0F2342]">
                      Provider Profile
                    </h2>
                    <div className="text-xs text-slate-500 space-y-1">
                      <p>
                        City: <strong className="text-[#0F2342]">{pp?.cityName || 'Unassigned'}</strong>
                      </p>
                      <p>
                        ID Proof: {pp?.idProofType} (••••{pp?.idProofLast4}) · {pp?.experienceYears} yrs experience
                      </p>
                      {(pp?.bankAccountLast4 || pp?.upiId) && (
                        <p>
                          Payout details:{' '}
                          {pp?.bankAccountLast4 ? `Bank ••••${pp.bankAccountLast4} (${pp.ifscCode})` : ''}
                          {pp?.bankAccountLast4 && pp?.upiId ? ' · ' : ''}
                          {pp?.upiId ? `UPI ${pp.upiId}` : ''}
                        </p>
                      )}
                    </div>
                    <FormField label="Business / Trade Name (Optional)" htmlFor="pp-biz">
                      <input
                        id="pp-biz"
                        value={businessName}
                        onChange={(e) => setBusinessName(e.target.value)}
                        placeholder="e.g. Kalita Electricals & Plumbing"
                        className={inputClassName}
                      />
                    </FormField>
                    <FormField label="Primary Skill" htmlFor="pp-skill">
                      <input
                        id="pp-skill"
                        value={skill}
                        onChange={(e) => setSkill(e.target.value)}
                        className={inputClassName}
                      />
                    </FormField>
                    <FormField label="Service Locality Summary" htmlFor="pp-area">
                      <input
                        id="pp-area"
                        value={area}
                        onChange={(e) => setArea(e.target.value)}
                        className={inputClassName}
                      />
                    </FormField>
                    <FormField label="Bio" htmlFor="pp-bio">
                      <textarea
                        id="pp-bio"
                        rows={3}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        className={textareaClassName}
                      />
                    </FormField>
                    <Button type="submit" variant="secondary">
                      Save Changes
                    </Button>
                  </form>
                </SurfaceCard>
              )}
            </>
          )}
        </div>
      </DashboardShell>

      {/* Stage 3: Provider On-Site Estimate Builder Modal */}
      <ProviderEstimateFormModal
        booking={estimateJob}
        onClose={() => setEstimateJob(null)}
        onSubmitted={loadData}
        onNotify={showNotice}
        onError={(msg) => setError(msg)}
      />

      {/* Complete Job Modal (Mandatory Before & After Photos + Customer 6-Digit Completion OTP) */}
      <Modal
        open={Boolean(completingJob)}
        onClose={() => {
          setCompletingJob(null);
          setOtpSummary(null);
          setOtpInput('');
        }}
        title={`Complete ${completingJob?.bookingCode || ''}`}
      >
        <form onSubmit={handleCompleteJob} className="space-y-4">
          <NoticeBanner tone="warning">
            <strong>2-Step Completion Verification:</strong> Upload mandatory <strong>Before &amp; After Photos</strong>, request the customer&apos;s completion OTP, and enter the 6-digit code shared by the customer.
          </NoticeBanner>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">
                Before Photo <span className="text-rose-600">*</span>
              </p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600 hover:bg-slate-100">
                <Upload className="h-4 w-4 mb-1" aria-hidden="true" />
                {uploading === 'before'
                  ? 'Uploading...'
                  : beforeUrl
                    ? 'Replace Before photo'
                    : 'Upload Before'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) =>
                    e.target.files?.[0] && handlePhotoUpload('before', e.target.files[0])
                  }
                />
              </label>
              {beforeUrl ? (
                <div className="aspect-[4/3] overflow-hidden rounded-lg border border-emerald-300">
                  <SafeImage src={beforeUrl} alt="Before" />
                </div>
              ) : (
                <p className="text-[11px] text-rose-600 font-medium">Required before completion</p>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">
                After Photo <span className="text-rose-600">*</span>
              </p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600 hover:bg-slate-100">
                <Upload className="h-4 w-4 mb-1" aria-hidden="true" />
                {uploading === 'after'
                  ? 'Uploading...'
                  : afterUrl
                    ? 'Replace After photo'
                    : 'Upload After'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) =>
                    e.target.files?.[0] && handlePhotoUpload('after', e.target.files[0])
                  }
                />
              </label>
              {afterUrl ? (
                <div className="aspect-[4/3] overflow-hidden rounded-lg border border-emerald-300">
                  <SafeImage src={afterUrl} alt="After" />
                </div>
              ) : (
                <p className="text-[11px] text-rose-600 font-medium">Required before completion</p>
              )}
            </div>
          </div>

          <FormField label="Work Completion Notes" htmlFor="comp-notes" required>
            <textarea
              id="comp-notes"
              required
              rows={3}
              value={completionNotes}
              onChange={(e) => setCompletionNotes(e.target.value)}
              placeholder="Summarize work done, parts replaced, or follow-up needed..."
              className={textareaClassName}
            />
          </FormField>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
                <span className="text-xs font-bold text-[#0F2342]">
                  Customer Completion OTP
                </span>
              </div>
              <Button
                type="button"
                variant={otpSummary?.status === 'active' ? 'secondary' : 'navy'}
                size="sm"
                disabled={!beforeUrl || !afterUrl || uploading !== null || requestingOtp}
                onClick={handleRequestCompletionOtp}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {requestingOtp
                  ? 'Requesting…'
                  : otpSummary?.status === 'active'
                    ? 'Resend / Regenerate OTP'
                    : 'Request Completion OTP'}
              </Button>
            </div>

            {otpSummary?.status === 'active' && (
              <div className="space-y-2.5 pt-1">
                <p className="text-xs text-slate-600">
                  Active OTP delivered to customer&apos;s app. Expires{' '}
                  <span className="font-mono font-semibold">
                    {formatDateTimeShort(otpSummary.expiresAt || '')}
                  </span>{' '}
                  · Attempts used:{' '}
                  <span className="font-mono font-semibold">
                    {otpSummary.attemptsUsed}/{otpSummary.maxAttempts}
                  </span>
                </p>
                <FormField label="Enter 6-Digit Customer OTP" htmlFor="partner-otp-code" required>
                  <input
                    id="partner-otp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Ask customer for 6-digit OTP"
                    className={`${inputClassName} font-mono text-base tracking-[0.25em]`}
                  />
                </FormField>
              </div>
            )}

            {otpSummary?.status === 'locked' && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <Lock className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Verification locked due to too many wrong attempts
                  {otpSummary.lockedUntil ? ` until ${formatDateTimeShort(otpSummary.lockedUntil)}` : ''}.
                </span>
              </div>
            )}

            {otpSummary?.status === 'expired' && (
              <p className="text-xs text-amber-800">
                Previous OTP expired. Click &ldquo;Request Completion OTP&rdquo; above to issue a fresh 6-digit code to the customer.
              </p>
            )}
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={
              !beforeUrl ||
              !afterUrl ||
              uploading !== null ||
              otpSummary?.status !== 'active' ||
              otpInput.length !== 6 ||
              verifyingOtp
            }
          >
            {verifyingOtp
              ? 'Verifying OTP & Completing…'
              : uploading
                ? 'Uploading Photo...'
                : !beforeUrl || !afterUrl
                  ? 'Upload Before & After Photos First'
                  : otpSummary?.status !== 'active'
                    ? 'Request Customer OTP Above First'
                    : 'Verify OTP & Mark Job Completed'}
          </Button>
        </form>
      </Modal>

      {/* Unresolved Job Modal */}
      <Modal
        open={Boolean(unresolvedJob)}
        onClose={() => setUnresolvedJob(null)}
        title={`Mark ${unresolvedJob?.bookingCode || ''} Unresolved`}
      >
        <form onSubmit={handleMarkUnresolved} className="space-y-4">
          <NoticeBanner tone="warning">
            Use this only when the customer declined additional repair work and the original agreed job cannot be completed safely. This closes the booking as Cancelled with an audit record.
          </NoticeBanner>
          <FormField label="Reason" htmlFor="unres-reason" required>
            <textarea
              id="unres-reason"
              required
              minLength={5}
              rows={3}
              value={unresolvedReason}
              onChange={(e) => setUnresolvedReason(e.target.value)}
              placeholder="Explain clearly why completing the original scope alone is unsafe or impossible..."
              className={textareaClassName}
            />
          </FormField>
          <Button type="submit" variant="danger" className="w-full">
            Close Job as Unresolved
          </Button>
        </form>
      </Modal>

      {/* Reject Job Modal */}
      <Modal
        open={Boolean(rejectingJob)}
        onClose={() => setRejectingJob(null)}
        title="Reject Job Assignment"
      >
        <form onSubmit={handleReject} className="space-y-4">
          <FormField label="Reason" htmlFor="rej-reason" required>
            <textarea
              id="rej-reason"
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason (e.g. out of area today, schedule conflict)..."
              className={textareaClassName}
            />
          </FormField>
          <Button type="submit" variant="danger" className="w-full">
            Confirm Reject
          </Button>
        </form>
      </Modal>

      {/* Image / Receipt Preview Modal */}
      <Modal open={Boolean(previewUrl)} onClose={() => setPreviewUrl(null)} title="Attachment Preview">
        {previewUrl && (
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
            <SafeImage
              src={previewUrl}
              alt="Attachment preview"
              className="max-h-[70vh] w-full object-contain"
            />
          </div>
        )}
      </Modal>

      {actionsBooking && (
        <BookingActionsDrawer
          open={Boolean(actionsBooking)}
          onClose={() => setActionsBooking(null)}
          bookingId={actionsBooking.id}
          bookingCode={actionsBooking.bookingCode}
          bookingStatus={actionsBooking.status}
          quotedAmount={actionsBooking.quotedAmount}
          userRole="partner"
          onChanged={() => void loadData()}
        />
      )}
    </>
  );
};
