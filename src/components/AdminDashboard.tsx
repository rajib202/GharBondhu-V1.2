import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Briefcase,
  Building2,
  ClipboardCheck,
  FileText,
  Globe,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquareCode,
  Palette,
  Percent,
  Plus,
  Receipt,
  RefreshCw,
  Repeat,
  Search,
  ShieldCheck,
  Star,
  UserCog,
  Users,
  Wrench,
} from 'lucide-react';
import {
  MARKETPLACE_CATEGORIES,
  type AdminActivityLogRecord,
  type AdminOverviewStats,
  type BookingRecord,
  type BookingStatus,
  type CatalogResponse,
  type CityAdminRecord,
  type CityRecord,
  type CityRevenueSummary,
  type CityServicePricingRecord,
  type CommissionRuleRecord,
  type CommissionScope,
  type ComplaintRecord,
  type ComplaintStatus,
  type FinanceDashboardOverview,
  type InspectionReportRecord,
  type InvoiceRecord,
  type NotificationRecord,
  type PartnerApprovalStatus,
  type PartnerCommissionRecord,
  type PricingType,
  type PropertyRecord,
  type ProviderEarningRecord,
  type ProviderPayoutRecord,
  type ProviderSuggestion,
  type SafeUser,
  type ServiceAreaRequestRecord,
  type ServiceAreaRequestStatus,
  type ServiceRecord,
  type SubscriptionPlanRecord,
  type SubscriptionRecord,
  type SubscriptionStatus,
} from '../shared/types.ts';
import { apiFetch, formatDateTimeShort, formatINR } from '../lib/api.ts';
import { PWAInstallButton } from '../lib/pwa.tsx';
import { CreateInspectionForm, InspectionReportCard } from './InspectionReportView.tsx';
import { AdminBookingsTab } from './admin/AdminBookingsTab.tsx';
import { AdminCityAdminsTab } from './admin/AdminCityAdminsTab.tsx';
import {
  AdminComplaintsTab,
  AdminCustomersTab,
  AdminInvoicesTab,
  AdminLogsTab,
  AdminPropertiesTab,
} from './admin/AdminDirectoryTabs.tsx';
import { AdminFinanceTab } from './admin/AdminFinanceTab.tsx';
import { AdminOverviewSection } from './admin/AdminOverviewSection.tsx';
import { AdminProvidersTab } from './admin/AdminProvidersTab.tsx';
import { AdminReviewsTab } from './admin/AdminReviewsTab.tsx';
import { AdminWebsiteTab } from './admin/AdminWebsiteTab.tsx';
import { AdminOtpSettingsTab } from './admin/AdminOtpSettingsTab.tsx';
import { AdminPhase3Panel } from './phase3/AdminPhase3Panel.tsx';
import {
  Button,
  DashboardShell,
  DataTableShell,
  EmptyState,
  ErrorBanner,
  FormField,
  Modal,
  NoticeBanner,
  StatusLabel,
  SurfaceCard,
  inputClassName,
  selectClassName,
  textareaClassName,
} from './ui/index.ts';

type AdminTab =
  | 'overview'
  | 'cities'
  | 'city_admins'
  | 'bookings'
  | 'partners'
  | 'customers'
  | 'properties'
  | 'services'
  | 'city_pricing'
  | 'subscriptions'
  | 'inspections'
  | 'reviews'
  | 'invoices'
  | 'commissions'
  | 'finance'
  | 'area_requests'
  | 'complaints'
  | 'website'
  | 'otp_sms'
  | 'operations'
  | 'logs';

interface AdminOverviewPayload {
  isSuperAdmin: boolean;
  scopedCityId: number | null;
  scopedCityName: string | null;
  stats: AdminOverviewStats;
  cities: CityRecord[];
  cityAdmins: CityAdminRecord[];
  cityPricing: CityServicePricingRecord[];
  cityRevenue: CityRevenueSummary[];
  commissionRules: CommissionRuleRecord[];
  providerEarnings: ProviderEarningRecord[];
  providerPayouts: ProviderPayoutRecord[];
  areaRequests: ServiceAreaRequestRecord[];
  customers: SafeUser[];
  partners: SafeUser[];
  properties: PropertyRecord[];
  bookings: BookingRecord[];
  services: ServiceRecord[];
  plans: SubscriptionPlanRecord[];
  subscriptions: SubscriptionRecord[];
  inspections: InspectionReportRecord[];
  invoices: InvoiceRecord[];
  commissions: PartnerCommissionRecord[];
  complaints: ComplaintRecord[];
  logs: AdminActivityLogRecord[];
}

export const AdminDashboard: React.FC<{
  user: SafeUser;
  catalog: CatalogResponse;
  onCatalogRefresh: () => void;
  onLogout: () => void;
  onHome: () => void;
}> = ({ user, catalog, onCatalogRefresh, onLogout, onHome }) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Shell UI state: quick search, notifications, profile menu (sidebar collapse & drawer handled by DashboardShell)
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);

  // Overview finance data (from existing /api/admin/finance endpoint)
  const [financeOverview, setFinanceOverview] = useState<FinanceDashboardOverview | null>(null);
  const [financeLoading, setFinanceLoading] = useState(false);
  const [financeError, setFinanceError] = useState('');

  const searchRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  // Booking assignment
  const [assigningBooking, setAssigningBooking] = useState<BookingRecord | null>(null);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [suggestions, setSuggestions] = useState<ProviderSuggestion[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  // Service modal
  const [editingService, setEditingService] = useState<Partial<ServiceRecord> | null>(null);

  // Complaint modal
  const [editingComplaint, setEditingComplaint] = useState<ComplaintRecord | null>(null);
  const [compStatus, setCompStatus] = useState<ComplaintStatus>('Resolved');
  const [compResp, setCompResp] = useState('');

  // Plan editing state
  const [planDrafts, setPlanDrafts] = useState<Record<number, { min: string; max: string; def: string }>>({});

  // Cities & Areas forms
  const [newCityName, setNewCityName] = useState('');
  const [selectedCityForArea, setSelectedCityForArea] = useState<number>(1);
  const [newAreaName, setNewAreaName] = useState('');
  const [newAreaPincodes, setNewAreaPincodes] = useState('');

  // City pricing filter
  const [pricingCityId, setPricingCityId] = useState<string>('');
  const [pricingDrafts, setPricingDrafts] = useState<
    Record<string, { isAvailable: boolean; startingPrice: string; pricingType: PricingType }>
  >({});

  // Commission rule form
  const [ruleScope, setRuleScope] = useState<CommissionScope>('category');
  const [ruleCityId, setRuleCityId] = useState('');
  const [ruleCategory, setRuleCategory] = useState<string>(MARKETPLACE_CATEGORIES[0]);
  const [ruleProviderId, setRuleProviderId] = useState('');
  const [rulePercent, setRulePercent] = useState('20');
  const [ruleLabel, setRuleLabel] = useState('');

  // Legacy location fix state
  const [legacyDrafts, setLegacyDrafts] = useState<Record<string, { cityId: string; areaId: string }>>({});

  const isSuperAdmin = user.role === 'admin' && (data?.isSuperAdmin ?? true);
  const scopedCityName = data?.scopedCityName || user.cityAdminProfile?.cityName || null;
  const canManagePricing =
    isSuperAdmin || Boolean(user.cityAdminProfile?.permissions.canManagePricing);

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }, []);

  const handleErrorMsg = useCallback((msg: string) => {
    setError(msg);
  }, []);

  const loadFinanceOverview = useCallback(async () => {
    setFinanceLoading(true);
    setFinanceError('');
    try {
      const res = await apiFetch<{ finance: FinanceDashboardOverview }>('/api/admin/finance');
      setFinanceOverview(res.finance);
    } catch (err) {
      setFinanceError(err instanceof Error ? err.message : 'Unable to load finance summary.');
    } finally {
      setFinanceLoading(false);
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    setNotifLoading(true);
    try {
      const res = await apiFetch<{ notifications: NotificationRecord[] }>('/api/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // Keep non-blocking
    } finally {
      setNotifLoading(false);
    }
  }, []);

  const handleMarkNotificationsRead = useCallback(async (id?: number) => {
    try {
      await apiFetch('/api/notifications/mark-read', {
        method: 'POST',
        body: JSON.stringify(id ? { id } : {}),
      });
      setNotifications((prev) =>
        prev.map((n) => (!id || n.id === id ? { ...n, isRead: true } : n))
      );
    } catch {
      // Non-blocking
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<AdminOverviewPayload>('/api/admin/overview');
      setData(res);
      const drafts: Record<number, { min: string; max: string; def: string }> = {};
      res.plans.forEach((p) => {
        drafts[p.id] = {
          min: String(p.priceMin),
          max: String(p.priceMax),
          def: String(p.defaultMonthlyPrice),
        };
      });
      setPlanDrafts(drafts);

      if (res.cities.length) {
        setSelectedCityForArea((prev) =>
          res.cities.some((c) => c.id === prev) ? prev : res.cities[0].id
        );
        setPricingCityId((prev) =>
          prev && res.cities.some((c) => String(c.id) === prev) ? prev : String(res.cities[0].id)
        );
      }

      const pDrafts: Record<string, { isAvailable: boolean; startingPrice: string; pricingType: PricingType }> = {};
      res.cityPricing.forEach((row) => {
        pDrafts[`${row.cityId}:${row.serviceId}`] = {
          isAvailable: row.isAvailable,
          startingPrice: String(row.startingPrice),
          pricingType: row.pricingType,
        };
      });
      setPricingDrafts(pDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    loadFinanceOverview();
    loadNotifications();
  }, [loadData, loadFinanceOverview, loadNotifications]);

  // Close top bar popovers on outside click or Escape
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) setSearchOpen(false);
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(target)) setProfileOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const approvedPartners = (data?.partners || []).filter(
    (p) => p.partnerProfile?.approvalStatus === 'approved'
  );

  const openAssignModal = async (booking: BookingRecord) => {
    setAssigningBooking(booking);
    setSelectedPartnerId(booking.assignedPartnerId ? String(booking.assignedPartnerId) : '');
    setSuggestions([]);
    setLoadingSuggestions(true);
    try {
      const res = await apiFetch<{ suggestions: ProviderSuggestion[] }>(
        `/api/admin/bookings/${booking.id}/suggestions`
      );
      setSuggestions(res.suggestions);
      if (!booking.assignedPartnerId && res.suggestions[0]) {
        setSelectedPartnerId(String(res.suggestions[0].providerId));
      }
    } catch {
      setSuggestions([]);
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const handleAssignPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningBooking || !selectedPartnerId) return;
    try {
      await apiFetch(`/api/admin/bookings/${assigningBooking.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({ partnerId: Number(selectedPartnerId) }),
      });
      setAssigningBooking(null);
      setSelectedPartnerId('');
      showNotice('Local provider assigned successfully.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assignment failed.');
    }
  };

  const handleBookingStatus = async (bookingId: number, status: BookingStatus) => {
    try {
      await apiFetch(`/api/admin/bookings/${bookingId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      showNotice(`Booking moved to ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handlePartnerApproval = useCallback(async (
    partnerId: number,
    status: PartnerApprovalStatus,
    commissionRate?: number,
    remarks?: string
  ) => {
    try {
      await apiFetch(`/api/admin/partners/${partnerId}/approval`, {
        method: 'POST',
        body: JSON.stringify({ status, commissionRate, remarks }),
      });
      showNotice(`Provider updated to ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update provider.');
    }
  }, [loadData, showNotice]);

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService) return;
    try {
      await apiFetch('/api/admin/services', {
        method: 'POST',
        body: JSON.stringify({
          id: editingService.id || null,
          name: editingService.name,
          category: editingService.category || MARKETPLACE_CATEGORIES[0],
          summary: editingService.summary,
          description: editingService.description || editingService.summary,
          basePrice: Number(editingService.basePrice),
          priceUnit: editingService.priceUnit || 'starting',
          pricingType: editingService.pricingType || 'fixed',
          durationLabel: editingService.durationLabel || '2 hrs',
          isActive: editingService.isActive ?? true,
          sortOrder: Number(editingService.sortOrder ?? 10),
          imageUrl: editingService.imageUrl || null,
        }),
      });
      setEditingService(null);
      showNotice('Service saved.');
      await loadData();
      onCatalogRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save service.');
    }
  };

  const handleAddCity = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/cities', {
        method: 'POST',
        body: JSON.stringify({
          name: newCityName.trim(),
          isActive: true,
          launchOrder: (data?.cities.length || 0) + 1,
        }),
      });
      setNewCityName('');
      showNotice('City added and activated.');
      await loadData();
      onCatalogRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add city.');
    }
  };

  const handleToggleCity = async (city: CityRecord) => {
    try {
      await apiFetch('/api/admin/cities', {
        method: 'POST',
        body: JSON.stringify({
          id: city.id,
          stateId: city.stateId,
          name: city.name,
          isActive: !city.isActive,
          launchOrder: city.launchOrder,
        }),
      });
      showNotice(`${city.name} ${city.isActive ? 'paused' : 'activated'}.`);
      await loadData();
      onCatalogRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update city.');
    }
  };

  const handleAddArea = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const pincodes = newAreaPincodes
        .split(',')
        .map((p) => p.trim())
        .filter((p) => /^\d{6}$/.test(p));
      await apiFetch(`/api/admin/cities/${selectedCityForArea}/areas`, {
        method: 'POST',
        body: JSON.stringify({ name: newAreaName.trim(), pincodes, isActive: true }),
      });
      setNewAreaName('');
      setNewAreaPincodes('');
      showNotice('Service area added.');
      await loadData();
      onCatalogRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add area.');
    }
  };

  const handleSaveCityPricing = async (cityId: number, serviceId: number) => {
    const draft = pricingDrafts[`${cityId}:${serviceId}`];
    if (!draft) return;
    try {
      await apiFetch('/api/admin/city-pricing', {
        method: 'PUT',
        body: JSON.stringify({
          cityId,
          serviceId,
          isAvailable: draft.isAvailable,
          startingPrice: Number(draft.startingPrice),
          pricingType: draft.pricingType,
        }),
      });
      showNotice('City pricing updated.');
      await loadData();
      onCatalogRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update city pricing.');
    }
  };

  const handleAddCommissionRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/commission-rules', {
        method: 'POST',
        body: JSON.stringify({
          scope: ruleScope,
          cityId: ruleScope === 'city' || (ruleScope === 'category' && ruleCityId) ? Number(ruleCityId) || null : null,
          category: ruleScope === 'category' ? ruleCategory : null,
          providerId: ruleScope === 'provider' ? Number(ruleProviderId) || null : null,
          platformPercent: Number(rulePercent),
          label: ruleLabel.trim() || `${ruleScope} rule (${100 - Number(rulePercent)}%/${rulePercent}%)`,
          isActive: true,
        }),
      });
      setRuleLabel('');
      showNotice('Commission rule saved.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save commission rule.');
    }
  };

  const handleDeleteCommissionRule = async (id: number) => {
    try {
      await apiFetch(`/api/admin/commission-rules/${id}`, { method: 'DELETE' });
      showNotice('Commission rule removed.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete rule.');
    }
  };


  const handleAreaRequestStatus = async (id: number, status: ServiceAreaRequestStatus) => {
    try {
      await apiFetch(`/api/admin/area-requests/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      showNotice(`Area request marked ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update request.');
    }
  };

  const handleAssignLegacyLocation = async (entityType: 'property' | 'booking' | 'partner', entityId: number) => {
    const draft = legacyDrafts[`${entityType}:${entityId}`];
    if (!draft?.cityId) return;
    try {
      await apiFetch('/api/admin/legacy-location', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          entityId,
          cityId: Number(draft.cityId),
          serviceAreaId: draft.areaId ? Number(draft.areaId) : null,
        }),
      });
      showNotice(`Mapped legacy ${entityType} #${entityId}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not map legacy location.');
    }
  };

  const handleSavePlanPrice = async (planId: number) => {
    const draft = planDrafts[planId];
    if (!draft) return;
    try {
      await apiFetch(`/api/admin/plans/${planId}`, {
        method: 'PUT',
        body: JSON.stringify({
          priceMin: Number(draft.min),
          priceMax: Number(draft.max),
          defaultMonthlyPrice: Number(draft.def),
        }),
      });
      showNotice('Subscription pricing updated.');
      await loadData();
      onCatalogRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update plan.');
    }
  };

  const handleSubStatus = async (subId: number, status: SubscriptionStatus) => {
    try {
      await apiFetch(`/api/admin/subscriptions/${subId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      showNotice(`Subscription set to ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed.');
    }
  };

  const handleVerifyPayment = async (invoiceId: number, paymentId: number, approve: boolean) => {
    try {
      await apiFetch(`/api/admin/invoices/${invoiceId}/payments/${paymentId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ approve, notes: approve ? 'Verified by admin' : 'Reference mismatch' }),
      });
      showNotice(approve ? 'Payment verified and invoice marked Paid.' : 'Payment rejected.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const handleResolveComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingComplaint) return;
    try {
      await apiFetch(`/api/admin/complaints/${editingComplaint.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: compStatus, adminResponse: compResp }),
      });
      setEditingComplaint(null);
      setCompResp('');
      showNotice('Complaint updated.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed.');
    }
  };

  const navItems = useMemo(() => {
    const items: {
      id: AdminTab;
      label: string;
      group: 'Workspace' | 'Operations' | 'Marketplace' | 'Finance';
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
    }[] = [
      { id: 'overview', label: 'Overview', group: 'Workspace', icon: LayoutDashboard },
      { id: 'bookings', label: 'Bookings', group: 'Operations', icon: FileText, badge: data?.stats.pendingBookings || undefined },
      { id: 'partners', label: 'Local Providers', group: 'Operations', icon: ShieldCheck, badge: data?.stats.pendingPartnerApprovals || undefined },
      { id: 'customers', label: 'Customers', group: 'Operations', icon: Users },
      { id: 'properties', label: 'Properties', group: 'Operations', icon: Building2 },
      { id: 'area_requests', label: 'Area Requests', group: 'Operations', icon: MapPin, badge: data?.stats.openAreaRequests || undefined },
      { id: 'complaints', label: 'Complaints', group: 'Operations', icon: HelpCircle, badge: data?.stats.openComplaints || undefined },
      ...(isSuperAdmin
        ? [
            { id: 'cities' as const, label: 'Cities & Areas', group: 'Marketplace' as const, icon: Globe },
            { id: 'city_admins' as const, label: 'City Admins', group: 'Marketplace' as const, icon: UserCog },
            { id: 'services' as const, label: 'Services & Plans', group: 'Marketplace' as const, icon: Wrench },
          ]
        : []),
      ...(canManagePricing ? [{ id: 'city_pricing' as const, label: 'City Pricing', group: 'Marketplace' as const, icon: MapPin }] : []),
      { id: 'subscriptions', label: 'Subscriptions', group: 'Marketplace', icon: Repeat },
      { id: 'inspections', label: 'Inspections', group: 'Marketplace', icon: ClipboardCheck },
      { id: 'reviews', label: 'Reviews', group: 'Marketplace', icon: Star, badge: data?.stats.pendingReviews || undefined },
      { id: 'finance', label: 'Finance & Payouts', group: 'Finance', icon: IndianRupee, badge: data?.stats.pendingPayoutRequests || undefined },
      { id: 'invoices', label: 'Invoices & Payments', group: 'Finance', icon: Receipt, badge: data?.stats.pendingPayments || undefined },
      ...(isSuperAdmin
        ? [
            { id: 'commissions' as const, label: 'Commission Rules', group: 'Finance' as const, icon: Percent },
            { id: 'website' as const, label: 'Website & Themes', group: 'Marketplace' as const, icon: Palette },
            { id: 'otp_sms' as const, label: 'OTP & SMS Settings', group: 'Finance' as const, icon: MessageSquareCode },
          ]
        : []),
      { id: 'operations', label: 'Operations & Disputes', group: 'Finance', icon: ShieldCheck },
      { id: 'logs', label: 'Activity Logs', group: 'Finance', icon: Activity },
    ];
    return items;
  }, [isSuperAdmin, canManagePricing, data?.stats]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const userInitials = useMemo(
    () =>
      user.fullName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || 'A',
    [user.fullName]
  );

  // Client-side global quick search across real loaded entities and sections
  const quickSearchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    const results: {
      id: string;
      kind: string;
      title: string;
      subtitle: string;
      onSelect: () => void;
    }[] = [];

    navItems
      .filter((item) => item.label.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((item) => {
        results.push({
          id: `nav-${item.id}`,
          kind: 'Section',
          title: item.label,
          subtitle: `${item.group} workspace`,
          onSelect: () => {
            setTab(item.id);
            setGlobalSearch('');
            setSearchOpen(false);
          },
        });
      });

    if (data) {
      data.bookings
        .filter(
          (b) =>
            b.bookingCode.toLowerCase().includes(q) ||
            b.customerName.toLowerCase().includes(q) ||
            b.serviceName.toLowerCase().includes(q) ||
            (b.cityName || '').toLowerCase().includes(q)
        )
        .slice(0, 4)
        .forEach((b) => {
          results.push({
            id: `bk-${b.id}`,
            kind: 'Booking',
            title: `${b.bookingCode} · ${b.serviceName}`,
            subtitle: `${b.customerName} · ${b.cityName || 'Assam'} · ${b.status}`,
            onSelect: () => {
              setTab('bookings');
              setGlobalSearch('');
              setSearchOpen(false);
            },
          });
        });

      data.partners
        .filter(
          (p) =>
            p.fullName.toLowerCase().includes(q) ||
            p.email.toLowerCase().includes(q) ||
            (p.partnerProfile?.primarySkill || '').toLowerCase().includes(q)
        )
        .slice(0, 3)
        .forEach((p) => {
          results.push({
            id: `pt-${p.id}`,
            kind: 'Provider',
            title: p.fullName,
            subtitle: `${p.partnerProfile?.primarySkill || 'Provider'} · ${p.partnerProfile?.cityName || 'Assam'} · ${p.partnerProfile?.approvalStatus || ''}`,
            onSelect: () => {
              setTab('partners');
              setGlobalSearch('');
              setSearchOpen(false);
            },
          });
        });

      data.customers
        .filter(
          (c) =>
            c.fullName.toLowerCase().includes(q) ||
            c.email.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q)
        )
        .slice(0, 3)
        .forEach((c) => {
          results.push({
            id: `cu-${c.id}`,
            kind: 'Customer',
            title: c.fullName,
            subtitle: `${c.email} · ${c.phone}`,
            onSelect: () => {
              setTab('customers');
              setGlobalSearch('');
              setSearchOpen(false);
            },
          });
        });
    }

    return results.slice(0, 10);
  }, [globalSearch, navItems, data]);

  const activeTabLabel = navItems.find((i) => i.id === tab)?.label || 'Overview';

  const legacyProperties = (data?.properties || []).filter((p) => p.needsLocationReview || !p.cityId);
  const legacyBookings = (data?.bookings || []).filter((b) => b.needsLocationReview || !b.cityId);
  const legacyPartners = (data?.partners || []).filter((p) => p.partnerProfile?.needsLocationReview || !p.partnerProfile?.cityId);

  const cityPricingRows = (data?.cityPricing || []).filter(
    (row) => !pricingCityId || String(row.cityId) === pricingCityId
  );

  const selectedCityObjForAreas = data?.cities.find((c) => c.id === selectedCityForArea) || null;

  return (
    <DashboardShell<AdminTab>
      dataMode={catalog.dataMode}
      storageKey="gb_admin_sidebar_collapsed"
      workspaceLabel={isSuperAdmin ? 'Super Admin' : scopedCityName || 'City Admin'}
      pageTitle={activeTabLabel}
      navAriaLabel="Admin navigation"
      navItems={navItems}
      navGroupOrder={['Workspace', 'Operations', 'Marketplace', 'Finance']}
      activeTab={tab}
      onSelectTab={setTab}
      userName={user.fullName}
      userSubtitle={isSuperAdmin ? 'Super Admin · All Cities' : `City Admin · ${scopedCityName || 'Scoped'}`}
      onHome={onHome}
      onLogout={onLogout}
      mobileQuickItems={[
        { id: 'overview', label: 'Home', icon: LayoutDashboard },
        { id: 'bookings', label: 'Bookings', icon: Briefcase },
        { id: 'partners', label: 'Providers', icon: ShieldCheck },
        { id: 'invoices', label: 'Invoices', icon: Receipt },
        { id: 'finance', label: 'Finance', icon: IndianRupee },
      ]}
      topBarRight={
        <>
              {/* Global Quick Search */}
              <div ref={searchRef} className="relative hidden md:block">
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <input
                    type="search"
                    value={globalSearch}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setGlobalSearch(e.target.value);
                      setSearchOpen(true);
                    }}
                    placeholder="Search bookings, pros, sections…"
                    aria-label="Quick search"
                    className="w-56 xl:w-72 rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs text-[#0F2342] placeholder:text-slate-400 focus:border-[#0F2342] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F2342]/10 transition-colors"
                  />
                </div>
                {searchOpen && globalSearch.trim().length > 0 && (
                  <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden z-40">
                    {quickSearchResults.length === 0 ? (
                      <div className="px-4 py-5 text-center text-xs text-slate-500">
                        No matches for &ldquo;{globalSearch.trim()}&rdquo;.
                      </div>
                    ) : (
                      <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                        {quickSearchResults.map((res) => (
                          <button
                            key={res.id}
                            type="button"
                            onClick={res.onSelect}
                            className="w-full text-left px-4 py-2.5 hover:bg-slate-50 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#0F2342] truncate">{res.title}</span>
                              <span className="text-[10px] font-medium text-slate-400 shrink-0">{res.kind}</span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500 truncate">{res.subtitle}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="hidden xl:block">
                <PWAInstallButton variant="light" />
              </div>

              {/* Refresh Button */}
              <button
                type="button"
                onClick={() => {
                  loadData();
                  loadFinanceOverview();
                  loadNotifications();
                }}
                title="Refresh dashboard data"
                aria-label="Refresh dashboard data"
                className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100 hover:text-[#0F2342] transition-colors shrink-0"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              {/* Notifications Dropdown */}
              <div ref={notifRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen((prev) => !prev);
                    setProfileOpen(false);
                    if (!notifOpen) loadNotifications();
                  }}
                  title="Notifications"
                  aria-label="Notifications"
                  className="relative rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 hover:text-[#0F2342] transition-colors shrink-0"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EA580C] px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden z-40">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
                      <p className="text-xs font-semibold text-[#0F2342]">
                        Notifications {unreadCount > 0 ? `(${unreadCount} unread)` : ''}
                      </p>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleMarkNotificationsRead()}
                          className="text-[11px] font-semibold text-[#EA580C] hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {notifLoading && notifications.length === 0 ? (
                        <div className="p-4 space-y-2">
                          <div className="h-10 rounded bg-slate-100 animate-pulse" />
                          <div className="h-10 rounded bg-slate-100 animate-pulse" />
                        </div>
                      ) : notifications.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-slate-500">
                          No notifications right now.
                        </div>
                      ) : (
                        notifications.slice(0, 12).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => !n.isRead && handleMarkNotificationsRead(n.id)}
                            className={`w-full text-left px-4 py-3 transition-colors hover:bg-slate-50 ${
                              n.isRead ? 'bg-white' : 'bg-slate-50/80'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className={`text-xs ${n.isRead ? 'font-medium text-slate-700' : 'font-semibold text-[#0F2342]'}`}>
                                {n.title}
                              </p>
                              {!n.isRead && (
                                <span className="text-[10px] font-semibold text-[#EA580C] shrink-0">New</span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500 line-clamp-2">{n.message}</p>
                            <p className="mt-1 font-mono text-[10px] text-slate-400 tabular-nums">
                              {formatDateTimeShort(n.createdAt)}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Admin Profile Menu */}
              <div ref={profileRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen((prev) => !prev);
                    setNotifOpen(false);
                  }}
                  aria-label="Admin profile menu"
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white pl-1.5 pr-2.5 py-1 hover:bg-slate-50 transition-colors shrink-0"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0F2342] text-[11px] font-bold text-white">
                    {userInitials}
                  </span>
                  <span className="hidden sm:flex flex-col items-start leading-tight max-w-[130px]">
                    <span className="text-xs font-semibold text-[#0F2342] truncate w-full">{user.fullName}</span>
                    <span className="text-[10px] text-slate-500">
                      {isSuperAdmin ? 'Super Admin' : 'City Admin'}
                    </span>
                  </span>
                </button>
                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden z-40">
                    <div className="px-4 py-3 border-b border-slate-100">
                      <p className="text-xs font-semibold text-[#0F2342] truncate">{user.fullName}</p>
                      <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                    </div>
                    <div className="p-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => { setTab('overview'); setProfileOpen(false); }}
                        className="w-full text-left rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Dashboard Overview
                      </button>
                      <button
                        type="button"
                        onClick={() => { setTab('logs'); setProfileOpen(false); }}
                        className="w-full text-left rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Activity Logs
                      </button>
                      <button
                        type="button"
                        onClick={() => { setProfileOpen(false); onHome(); }}
                        className="w-full text-left rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Public Marketplace
                      </button>
                    </div>
                    <div className="border-t border-slate-100 p-1.5">
                      <button
                        type="button"
                        onClick={onLogout}
                        className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                )}
              </div>
        </>
      }
    >
            {!isSuperAdmin && scopedCityName && (
              <NoticeBanner tone="info">
                You are operating strictly within <strong>{scopedCityName}</strong>. Access to other cities, master catalog, commission rules, and global payouts is restricted by server-side RBAC.
              </NoticeBanner>
            )}

            {toast && <NoticeBanner tone="success">{toast}</NoticeBanner>}
            {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

            {loading && !data ? (
              <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                    <div key={i} className="h-[108px] rounded-xl border border-slate-200 bg-white animate-pulse" />
                  ))}
                </div>
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                  <div className="xl:col-span-7 h-[320px] rounded-xl border border-slate-200 bg-white animate-pulse" />
                  <div className="xl:col-span-5 h-[320px] rounded-xl border border-slate-200 bg-white animate-pulse" />
                </div>
              </div>
            ) : !data ? (
              <EmptyState
                title="Unable to load admin data"
                description={error || 'The dashboard overview could not be retrieved from the server.'}
                actionLabel="Retry"
                onAction={loadData}
              />
            ) : (
              <>
                {tab === 'overview' && (
                  <div className="space-y-6">
                    {!isSuperAdmin && (
                      <SurfaceCard className="p-5">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                          <div className="space-y-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="font-display text-sm sm:text-base font-bold text-[#0F2342]">
                                Area Manager Scope — {scopedCityName || 'Assigned City'}
                              </h2>
                              <StatusLabel status="Active" />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1.5 text-xs">
                              <p className="text-slate-600">
                                <span className="font-semibold text-[#0F2342]">Enabled:</span>{' '}
                                {[
                                  'Bookings & Provider Assignment',
                                  'Cash Commission Collection',
                                  'Review Moderation',
                                  user.cityAdminProfile?.permissions.canApproveProviders ? 'Approve City Providers' : null,
                                  user.cityAdminProfile?.permissions.canManagePricing ? 'Edit City Pricing' : null,
                                  user.cityAdminProfile?.permissions.canManageComplaints ? 'Handle Complaints' : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                              <p className="text-slate-600">
                                <span className="font-semibold text-slate-500">Super Admin Only:</span>{' '}
                                Other Cities · Master Catalog · Commission Rules · Global Payouts · Area Manager Accounts
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 pt-4 lg:pt-0 lg:pl-5">
                            {(() => {
                              const mgr = financeOverview?.managerSummaries[0];
                              return (
                                <>
                                  <div>
                                    <p className="text-[11px] text-slate-500">Earned ({mgr ? `${mgr.effectiveRate}%` : '—'})</p>
                                    <p className="font-mono text-sm font-bold text-[#0F2342] tabular-nums">
                                      {mgr ? formatINR(mgr.totalEarned) : '—'}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] text-slate-500">Settled</p>
                                    <p className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                                      {mgr ? formatINR(mgr.totalSettled) : '—'}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] text-slate-500">Remaining Payable</p>
                                    <p className="font-mono text-sm font-bold text-[#EA580C] tabular-nums">
                                      {mgr ? formatINR(mgr.remainingPayable) : '—'}
                                    </p>
                                  </div>
                                  <Button variant="secondary" size="sm" onClick={() => setTab('finance')}>
                                    Open Ledger
                                  </Button>
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      </SurfaceCard>
                    )}

                    <AdminOverviewSection
                      stats={data.stats}
                      bookings={data.bookings}
                      customers={data.customers}
                      partners={data.partners}
                      invoices={data.invoices}
                      providerPayouts={data.providerPayouts}
                      cityRevenue={data.cityRevenue}
                      finance={financeOverview}
                      financeLoading={financeLoading}
                      financeError={financeError}
                      onRetryFinance={loadFinanceOverview}
                      onNavigate={(target) => setTab(target)}
                      onOpenAssign={openAssignModal}
                      onPartnerApproval={handlePartnerApproval}
                      isSuperAdmin={isSuperAdmin}
                    />
                  </div>
                )}

                {tab === 'cities' && isSuperAdmin && (
                  <div className="space-y-6">
                    <SurfaceCard className="p-5">
                      <form onSubmit={handleAddCity} className="flex flex-wrap items-end gap-3">
                        <FormField label="Add New Launch City (Assam)" htmlFor="new-city-name" className="flex-1 min-w-[220px]">
                          <input
                            id="new-city-name"
                            required
                            value={newCityName}
                            onChange={(e) => setNewCityName(e.target.value)}
                            placeholder="e.g. Silchar, Bongaigaon, Lakhimpur"
                            className={inputClassName}
                          />
                        </FormField>
                        <Button type="submit" variant="primary">
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          Add City
                        </Button>
                      </form>
                    </SurfaceCard>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                      <SurfaceCard className="lg:col-span-5 divide-y divide-slate-100 overflow-hidden" padded={false}>
                        {data.cities.map((c) => (
                          <div
                            key={c.id}
                            className={`p-4 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                              selectedCityForArea === c.id ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                            }`}
                            onClick={() => setSelectedCityForArea(c.id)}
                          >
                            <div>
                              <p className="font-semibold text-[#0F2342]">{c.name}</p>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {c.areas.length} service areas · {c.activeProvidersCount ?? 0} pros
                              </p>
                            </div>
                            <Button
                              variant={c.isActive ? 'secondary' : 'ghost'}
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleCity(c);
                              }}
                              className={c.isActive ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border border-slate-300 bg-slate-100 text-slate-600'}
                            >
                              {c.isActive ? 'Active' : 'Paused'}
                            </Button>
                          </div>
                        ))}
                      </SurfaceCard>

                      <SurfaceCard className="lg:col-span-7 space-y-4">
                        <h3 className="font-display text-base font-bold text-[#0F2342]">
                          Service Areas &amp; Pincodes — {selectedCityObjForAreas?.name || ''}
                        </h3>
                        <form onSubmit={handleAddArea} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                          <input
                            required
                            value={newAreaName}
                            onChange={(e) => setNewAreaName(e.target.value)}
                            placeholder="Area / Neighborhood name"
                            aria-label="Service area name"
                            className={`${inputClassName} sm:col-span-5`}
                          />
                          <input
                            value={newAreaPincodes}
                            onChange={(e) => setNewAreaPincodes(e.target.value)}
                            placeholder="Pincodes (comma-separated)"
                            aria-label="Service area pincodes"
                            className={`${inputClassName} sm:col-span-4 font-mono`}
                          />
                          <Button type="submit" variant="navy" className="sm:col-span-3">
                            Add Area
                          </Button>
                        </form>
                        <div className="divide-y divide-slate-100">
                          {(selectedCityObjForAreas?.areas || []).map((a) => (
                            <div key={a.id} className="py-2.5 flex items-center justify-between text-sm">
                              <span className="font-medium text-[#0F2342]">{a.name}</span>
                              <span className="font-mono text-xs text-slate-500 tabular-nums">PIN: {a.pincodes.join(', ') || '—'}</span>
                            </div>
                          ))}
                        </div>
                      </SurfaceCard>
                    </div>
                  </div>
                )}

                {tab === 'city_admins' && isSuperAdmin && (
                  <AdminCityAdminsTab
                    cityAdmins={data.cityAdmins}
                    cities={data.cities}
                    onRefresh={loadData}
                    onNotify={showNotice}
                    onError={handleErrorMsg}
                  />
                )}

                {tab === 'bookings' && (
                  <AdminBookingsTab
                    bookings={data.bookings}
                    cities={data.cities}
                    services={data.services}
                    partners={data.partners}
                    earnings={data.providerEarnings}
                    isSuperAdmin={isSuperAdmin}
                    onOpenAssign={openAssignModal}
                    onChangeStatus={handleBookingStatus}
                    onRefresh={loadData}
                    onNotify={showNotice}
                    onError={handleErrorMsg}
                  />
                )}

                {tab === 'partners' && (
                  <AdminProvidersTab
                    partners={data.partners}
                    cities={data.cities}
                    isSuperAdmin={isSuperAdmin}
                    onApproval={handlePartnerApproval}
                    onRefresh={loadData}
                    onNotify={showNotice}
                    onError={handleErrorMsg}
                  />
                )}

                {tab === 'customers' && <AdminCustomersTab customers={data.customers} />}

                {tab === 'properties' && (
                  <AdminPropertiesTab properties={data.properties} cities={data.cities} />
                )}

                {tab === 'services' && isSuperAdmin && (
                  <div className="space-y-6">
                    <DataTableShell
                      title="Master Service Catalog"
                      description={`${data.services.length} configured service(s)`}
                      toolbar={
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() =>
                            setEditingService({
                              name: '',
                              category: MARKETPLACE_CATEGORIES[0],
                              summary: '',
                              description: '',
                              basePrice: 599,
                              priceUnit: 'starting',
                              pricingType: 'fixed',
                              durationLabel: '2 hrs',
                              isActive: true,
                              sortOrder: data.services.length + 1,
                            })
                          }
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          Add Service
                        </Button>
                      }
                    >
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-5 py-3 font-semibold">Service</th>
                            <th className="px-5 py-3 font-semibold">Category</th>
                            <th className="px-5 py-3 font-semibold text-right">Base Price</th>
                            <th className="px-5 py-3 font-semibold">Type</th>
                            <th className="px-5 py-3 font-semibold">Status</th>
                            <th className="px-5 py-3 font-semibold text-right">Edit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.services.map((s) => (
                            <tr key={s.id} className="hover:bg-slate-50/70">
                              <td className="px-5 py-3 font-semibold text-[#0F2342]">{s.name}</td>
                              <td className="px-5 py-3 text-slate-600">{s.category}</td>
                              <td className="px-5 py-3 font-mono tabular-nums text-right text-[#0F2342]">
                                {formatINR(s.basePrice)} <span className="font-sans text-slate-400">{s.priceUnit}</span>
                              </td>
                              <td className="px-5 py-3 capitalize text-slate-600">{s.pricingType}</td>
                              <td className="px-5 py-3"><StatusLabel status={s.isActive ? 'Active' : 'Void'} /></td>
                              <td className="px-5 py-3 text-right">
                                <Button variant="ghost" size="sm" onClick={() => setEditingService(s)} className="text-[#EA580C]">
                                  Edit
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </DataTableShell>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {data.plans.map((p) => {
                        const draft = planDrafts[p.id] || { min: String(p.priceMin), max: String(p.priceMax), def: String(p.defaultMonthlyPrice) };
                        return (
                          <SurfaceCard key={p.id} className="space-y-4">
                            <h3 className="font-display text-base font-bold text-[#0F2342]">{p.name} Pricing</h3>
                            <div className="grid grid-cols-3 gap-3">
                              <FormField label="Min (₹)" htmlFor={`plan-min-${p.id}`}>
                                <input id={`plan-min-${p.id}`} type="number" value={draft.min} onChange={(e) => setPlanDrafts((prev) => ({ ...prev, [p.id]: { ...draft, min: e.target.value } }))} className={`${inputClassName} font-mono tabular-nums text-xs py-1.5`} />
                              </FormField>
                              <FormField label="Max (₹)" htmlFor={`plan-max-${p.id}`}>
                                <input id={`plan-max-${p.id}`} type="number" value={draft.max} onChange={(e) => setPlanDrafts((prev) => ({ ...prev, [p.id]: { ...draft, max: e.target.value } }))} className={`${inputClassName} font-mono tabular-nums text-xs py-1.5`} />
                              </FormField>
                              <FormField label="Active Rate (₹)" htmlFor={`plan-def-${p.id}`}>
                                <input id={`plan-def-${p.id}`} type="number" value={draft.def} onChange={(e) => setPlanDrafts((prev) => ({ ...prev, [p.id]: { ...draft, def: e.target.value } }))} className={`${inputClassName} font-mono tabular-nums text-xs py-1.5`} />
                              </FormField>
                            </div>
                            <Button variant="navy" size="sm" onClick={() => handleSavePlanPrice(p.id)}>
                              Update Plan Price
                            </Button>
                          </SurfaceCard>
                        );
                      })}
                    </div>
                  </div>
                )}

                {tab === 'city_pricing' && canManagePricing && (
                  <DataTableShell
                    title="City Service Pricing & Availability"
                    description="Configure city-specific starting prices, fixed/quotation mode, and availability."
                    toolbar={
                      <select
                        value={pricingCityId}
                        onChange={(e) => setPricingCityId(e.target.value)}
                        aria-label="Select city for pricing"
                        className={`${selectClassName} py-1.5 text-xs w-auto`}
                      >
                        {data.cities.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    }
                  >
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Service</th>
                          <th className="px-4 py-3 font-semibold">Available</th>
                          <th className="px-4 py-3 font-semibold">Mode</th>
                          <th className="px-4 py-3 font-semibold">Starting Price (₹)</th>
                          <th className="px-4 py-3 font-semibold text-right">Save</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cityPricingRows.map((row) => {
                          const key = `${row.cityId}:${row.serviceId}`;
                          const draft = pricingDrafts[key] || {
                            isAvailable: row.isAvailable,
                            startingPrice: String(row.startingPrice),
                            pricingType: row.pricingType,
                          };
                          return (
                            <tr key={key} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3">
                                <div className="font-semibold text-[#0F2342]">{row.serviceName}</div>
                                <div className="text-[11px] text-slate-500">{row.category}</div>
                              </td>
                              <td className="px-4 py-3">
                                <input
                                  type="checkbox"
                                  aria-label={`Available in city for ${row.serviceName}`}
                                  checked={draft.isAvailable}
                                  onChange={(e) =>
                                    setPricingDrafts((prev) => ({
                                      ...prev,
                                      [key]: { ...draft, isAvailable: e.target.checked },
                                    }))
                                  }
                                  className="h-4 w-4 rounded"
                                />
                              </td>
                              <td className="px-4 py-3">
                                <select
                                  value={draft.pricingType}
                                  aria-label={`Pricing mode for ${row.serviceName}`}
                                  onChange={(e) =>
                                    setPricingDrafts((prev) => ({
                                      ...prev,
                                      [key]: { ...draft, pricingType: e.target.value as PricingType },
                                    }))
                                  }
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                                >
                                  <option value="fixed">Fixed Price</option>
                                  <option value="minimum">Minimum / Starting</option>
                                  <option value="quotation">Quotation</option>
                                </select>
                              </td>
                              <td className="px-4 py-3">
                                <input
                                  type="number"
                                  min={0}
                                  aria-label={`Starting price for ${row.serviceName}`}
                                  value={draft.startingPrice}
                                  onChange={(e) =>
                                    setPricingDrafts((prev) => ({
                                      ...prev,
                                      [key]: { ...draft, startingPrice: e.target.value },
                                    }))
                                  }
                                  className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-4 py-3 text-right">
                                <Button variant="navy" size="sm" onClick={() => handleSaveCityPricing(row.cityId, row.serviceId)}>
                                  Save
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </DataTableShell>
                )}

                {tab === 'subscriptions' && (
                  <DataTableShell title="Customer Care Subscriptions" description={`${data.subscriptions.length} subscription(s)`}>
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="px-5 py-3 font-semibold">Customer</th>
                          <th className="px-5 py-3 font-semibold">Plan &amp; Property</th>
                          <th className="px-5 py-3 font-semibold text-right">Fee</th>
                          <th className="px-5 py-3 font-semibold">Status</th>
                          <th className="px-5 py-3 font-semibold text-right">Change</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.subscriptions.map((s) => (
                          <tr key={s.id} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 font-semibold text-[#0F2342]">{s.customerName}</td>
                            <td className="px-5 py-3 text-slate-600">{s.planName} · {s.propertyLabel}</td>
                            <td className="px-5 py-3 font-mono tabular-nums text-right text-[#0F2342]">{formatINR(s.monthlyFee)}</td>
                            <td className="px-5 py-3"><StatusLabel status={s.status} /></td>
                            <td className="px-5 py-3 text-right">
                              <select
                                value={s.status}
                                aria-label={`Subscription status for ${s.customerName}`}
                                onChange={(e) => handleSubStatus(s.id, e.target.value as SubscriptionStatus)}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                              >
                                <option value="Pending Payment">Pending Payment</option>
                                <option value="Active">Active</option>
                                <option value="Paused">Paused</option>
                                <option value="Cancelled">Cancelled</option>
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </DataTableShell>
                )}

                {tab === 'inspections' && (
                  <div className="space-y-6">
                    {data.properties.length > 0 && (
                      <SurfaceCard>
                        <h2 className="font-display text-base font-bold text-[#0F2342] mb-4">Create Inspection Report</h2>
                        <CreateInspectionForm
                          properties={data.properties}
                          onCreated={() => { showNotice('Inspection report published.'); loadData(); }}
                        />
                      </SurfaceCard>
                    )}
                    <div className="space-y-4">
                      {data.inspections.map((r) => <InspectionReportCard key={r.id} report={r} />)}
                    </div>
                  </div>
                )}

                {tab === 'reviews' && (
                  <AdminReviewsTab
                    cities={data.cities}
                    onRefreshOverview={loadData}
                    onNotify={showNotice}
                    onError={handleErrorMsg}
                  />
                )}

                {tab === 'invoices' && (
                  <AdminInvoicesTab
                    invoices={data.invoices}
                    onVerifyPayment={handleVerifyPayment}
                  />
                )}

                {tab === 'commissions' && isSuperAdmin && (
                  <div className="space-y-6">
                    <SurfaceCard>
                      <form onSubmit={handleAddCommissionRule} className="space-y-4">
                        <div>
                          <h2 className="font-display text-base font-bold text-[#0F2342]">Platform Commission Rules</h2>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Precedence order: Provider override &gt; City + Category &gt; Category &gt; City &gt; Active Global rule (fallback 80% provider / 20% platform). All new booking earnings use these rules rather than the legacy partner profile rate; existing completed earnings and payouts remain preserved.
                          </p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <FormField label="Scope" htmlFor="comm-scope">
                            <select id="comm-scope" value={ruleScope} onChange={(e) => setRuleScope(e.target.value as CommissionScope)} className={selectClassName}>
                              <option value="global">Global</option>
                              <option value="city">City</option>
                              <option value="category">Category (opt. City)</option>
                              <option value="provider">Specific Provider</option>
                            </select>
                          </FormField>
                          {(ruleScope === 'city' || ruleScope === 'category') && (
                            <FormField label="City" htmlFor="comm-city">
                              <select id="comm-city" value={ruleCityId} onChange={(e) => setRuleCityId(e.target.value)} className={selectClassName}>
                                <option value="">All cities</option>
                                {data.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                              </select>
                            </FormField>
                          )}
                          {ruleScope === 'category' && (
                            <FormField label="Category" htmlFor="comm-cat">
                              <select id="comm-cat" value={ruleCategory} onChange={(e) => setRuleCategory(e.target.value)} className={selectClassName}>
                                {MARKETPLACE_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                              </select>
                            </FormField>
                          )}
                          {ruleScope === 'provider' && (
                            <FormField label="Provider" htmlFor="comm-provider">
                              <select id="comm-provider" value={ruleProviderId} onChange={(e) => setRuleProviderId(e.target.value)} className={selectClassName}>
                                <option value="">Select provider...</option>
                                {data.partners.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                              </select>
                            </FormField>
                          )}
                          <FormField label="Platform %" htmlFor="comm-percent" required>
                            <input
                              id="comm-percent"
                              type="number"
                              min={0}
                              max={60}
                              required
                              value={rulePercent}
                              onChange={(e) => setRulePercent(e.target.value)}
                              placeholder="20"
                              className={`${inputClassName} font-mono tabular-nums`}
                            />
                          </FormField>
                          <FormField label="Rule Label" htmlFor="comm-label" className="sm:col-span-2">
                            <input
                              id="comm-label"
                              value={ruleLabel}
                              onChange={(e) => setRuleLabel(e.target.value)}
                              placeholder="Optional description"
                              className={inputClassName}
                            />
                          </FormField>
                        </div>
                        <Button type="submit" variant="primary">
                          Save Commission Rule
                        </Button>
                      </form>
                    </SurfaceCard>

                    <DataTableShell title="Active Commission Rules" description={`${data.commissionRules.length} configured rule(s)`}>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-5 py-3 font-semibold">Scope</th>
                            <th className="px-5 py-3 font-semibold">Target</th>
                            <th className="px-5 py-3 font-semibold text-right">Split (Platform / Provider)</th>
                            <th className="px-5 py-3 font-semibold">Label</th>
                            <th className="px-5 py-3 font-semibold text-right">Remove</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.commissionRules.map((r) => (
                            <tr key={r.id} className="hover:bg-slate-50/70">
                              <td className="px-5 py-3 font-semibold uppercase text-[#0F2342]">{r.scope}</td>
                              <td className="px-5 py-3 text-slate-600">
                                {[r.cityName, r.category, r.providerName].filter(Boolean).join(' · ') || 'All orders'}
                              </td>
                              <td className="px-5 py-3 font-mono font-semibold tabular-nums text-right">
                                <span className="text-[#EA580C]">{r.platformPercent}%</span> / <span className="text-emerald-700">{r.providerPercent}%</span>
                              </td>
                              <td className="px-5 py-3 text-slate-700">{r.label}</td>
                              <td className="px-5 py-3 text-right">
                                {r.scope !== 'global' && (
                                  <Button variant="ghost" size="sm" onClick={() => handleDeleteCommissionRule(r.id)} className="text-rose-700 hover:bg-rose-50 hover:text-rose-800">
                                    Delete
                                  </Button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </DataTableShell>
                  </div>
                )}

                {tab === 'finance' && (
                  <AdminFinanceTab
                    isSuperAdmin={isSuperAdmin}
                    partners={data.partners}
                    providerEarnings={data.providerEarnings}
                    providerPayouts={data.providerPayouts}
                    onRefreshOverview={() => {
                      loadData();
                      loadFinanceOverview();
                    }}
                    onNotify={showNotice}
                    onError={handleErrorMsg}
                  />
                )}

                {tab === 'area_requests' && (
                  <div className="space-y-6">
                    <DataTableShell title="Customer Service Area Expansion Requests" description={`${data.areaRequests.length} request(s)`}>
                      {data.areaRequests.length === 0 ? (
                        <p className="p-5 text-xs text-slate-500">No expansion requests yet.</p>
                      ) : (
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3 font-semibold">Requester</th>
                              <th className="px-4 py-3 font-semibold">City / Area</th>
                              <th className="px-4 py-3 font-semibold">Service Needed</th>
                              <th className="px-4 py-3 font-semibold">Status</th>
                              <th className="px-4 py-3 font-semibold text-right">Triage</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {data.areaRequests.map((r) => (
                              <tr key={r.id} className="hover:bg-slate-50/70">
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-[#0F2342]">{r.requesterName}</div>
                                  <div className="font-mono text-slate-500">{r.requesterPhone}</div>
                                </td>
                                <td className="px-4 py-3 text-slate-700">{r.cityName} — {r.areaName}</td>
                                <td className="px-4 py-3 text-slate-700">{r.serviceName}</td>
                                <td className="px-4 py-3"><StatusLabel status={r.status} /></td>
                                <td className="px-4 py-3 text-right">
                                  <select
                                    value={r.status}
                                    aria-label={`Triage status for ${r.areaName}`}
                                    onChange={(e) => handleAreaRequestStatus(r.id, e.target.value as ServiceAreaRequestStatus)}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                                  >
                                    <option value="Open">Open</option>
                                    <option value="Reviewed">Reviewed</option>
                                    <option value="Launched">Launched</option>
                                  </select>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </DataTableShell>

                    {isSuperAdmin && (legacyProperties.length > 0 || legacyBookings.length > 0 || legacyPartners.length > 0) && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-5 space-y-4">
                        <h3 className="font-display text-sm font-bold text-amber-950">
                          Legacy Records Requiring Location Assignment
                        </h3>
                        {([
                          ...legacyProperties.map((p) => ({ type: 'property' as const, id: p.id, label: `Property: ${p.label} (${p.locality})` })),
                          ...legacyBookings.map((b) => ({ type: 'booking' as const, id: b.id, label: `Booking: ${b.bookingCode} (${b.propertyLocality})` })),
                          ...legacyPartners.map((p) => ({ type: 'partner' as const, id: p.id, label: `Provider: ${p.fullName}` })),
                        ]).map((item) => {
                          const key = `${item.type}:${item.id}`;
                          const draft = legacyDrafts[key] || { cityId: String(data.cities[0]?.id || 1), areaId: '' };
                          const selectedC = data.cities.find((c) => String(c.id) === draft.cityId);
                          return (
                            <div key={key} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white border border-amber-200 p-3 text-xs">
                              <span className="font-semibold text-[#0F2342]">{item.label}</span>
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={draft.cityId}
                                  onChange={(e) => setLegacyDrafts((prev) => ({ ...prev, [key]: { cityId: e.target.value, areaId: '' } }))}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                                >
                                  {data.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                                <select
                                  value={draft.areaId}
                                  onChange={(e) => setLegacyDrafts((prev) => ({ ...prev, [key]: { ...draft, areaId: e.target.value } }))}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                                >
                                  <option value="">Area (optional)</option>
                                  {(selectedC?.areas || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                                </select>
                                <Button variant="navy" size="sm" onClick={() => handleAssignLegacyLocation(item.type, item.id)}>
                                  Assign
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {tab === 'complaints' && (
                  <AdminComplaintsTab
                    complaints={data.complaints}
                    onRespond={(c) => {
                      setEditingComplaint(c);
                      setCompStatus(c.status);
                      setCompResp(c.adminResponse);
                    }}
                  />
                )}

                {tab === 'website' && isSuperAdmin && (
                  <AdminWebsiteTab onPublished={() => void onCatalogRefresh()} />
                )}
                {tab === 'otp_sms' && isSuperAdmin && (
                  <AdminOtpSettingsTab onMaintenanceChanged={() => void onCatalogRefresh()} />
                )}
                {tab === 'operations' && (
                  <AdminPhase3Panel isSuperAdmin={isSuperAdmin} />
                )}
                {tab === 'logs' && <AdminLogsTab logs={data.logs} />}
              </>
            )}

      {/* Assign Partner Modal with Smart Local Suggestions */}
      <Modal open={Boolean(assigningBooking)} onClose={() => setAssigningBooking(null)} title={`Assign Local Provider — ${assigningBooking?.bookingCode || ''}`}>
        <form onSubmit={handleAssignPartner} className="space-y-4">
          {assigningBooking && (
            <NoticeBanner tone="info">
              <strong>{assigningBooking.serviceName}</strong> in{' '}
              <strong>{assigningBooking.serviceAreaName || assigningBooking.propertyLocality}, {assigningBooking.cityName}</strong>.
              Cross-city and unapproved-area assignments are strictly blocked on the server.
            </NoticeBanner>
          )}
          {loadingSuggestions ? (
            <p className="text-xs text-slate-500">Finding matching local providers...</p>
          ) : suggestions.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#0F2342]">Recommended Local Matches</p>
              {suggestions.map((sg) => (
                <label
                  key={sg.providerId}
                  className={`flex items-center justify-between gap-3 rounded-lg border p-3 text-xs cursor-pointer transition-colors ${
                    selectedPartnerId === String(sg.providerId) ? 'border-[#EA580C] bg-orange-50/40' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      name="suggestedProvider"
                      checked={selectedPartnerId === String(sg.providerId)}
                      onChange={() => setSelectedPartnerId(String(sg.providerId))}
                    />
                    <span>
                      <strong className="text-[#0F2342]">{sg.fullName}</strong> — {sg.primarySkill}
                      <span className="block text-slate-500">
                        Areas: {sg.approvedAreaNames.join(', ')} · {sg.ratingAvg ? `${sg.ratingAvg}/5` : 'New'} · {sg.availabilityStatus}
                      </span>
                    </span>
                  </span>
                  <span className="font-mono text-[#EA580C] font-semibold tabular-nums shrink-0">Match {sg.matchScore}</span>
                </label>
              ))}
            </div>
          ) : (
            <NoticeBanner tone="warning">
              No auto-matched provider found for this exact service &amp; area. You may pick another approved provider from the same city below if eligible.
            </NoticeBanner>
          )}
          <FormField label="Or Select Approved Provider" htmlFor="assign-partner-select" required>
            <select
              id="assign-partner-select"
              required
              value={selectedPartnerId}
              onChange={(e) => setSelectedPartnerId(e.target.value)}
              className={selectClassName}
            >
              <option value="">Select provider...</option>
              {approvedPartners
                .filter((p) => !assigningBooking?.cityId || p.partnerProfile?.cityId === assigningBooking.cityId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} — {p.partnerProfile?.primarySkill} ({p.partnerProfile?.cityName || '—'})
                  </option>
                ))}
            </select>
          </FormField>
          <Button type="submit" variant="primary" fullWidth size="lg">
            Confirm Assignment
          </Button>
        </form>
      </Modal>

      {/* Edit/Create Service Modal */}
      <Modal open={Boolean(editingService)} onClose={() => setEditingService(null)} title={editingService?.id ? 'Edit Service' : 'Add Service'}>
        {editingService && (
          <form onSubmit={handleSaveService} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Service Name" htmlFor="srv-name" required>
                <input id="srv-name" required value={editingService.name || ''} onChange={(e) => setEditingService({ ...editingService, name: e.target.value })} className={inputClassName} />
              </FormField>
              <FormField label="Category" htmlFor="srv-cat">
                <select id="srv-cat" value={editingService.category || MARKETPLACE_CATEGORIES[0]} onChange={(e) => setEditingService({ ...editingService, category: e.target.value })} className={selectClassName}>
                  {MARKETPLACE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </FormField>
              <FormField label="Base Price (₹)" htmlFor="srv-price" required>
                <input id="srv-price" type="number" min={0} required value={editingService.basePrice ?? 0} onChange={(e) => setEditingService({ ...editingService, basePrice: Number(e.target.value) })} className={`${inputClassName} font-mono tabular-nums`} />
              </FormField>
              <FormField label="Pricing Mode" htmlFor="srv-mode">
                <select id="srv-mode" value={editingService.pricingType || 'fixed'} onChange={(e) => setEditingService({ ...editingService, pricingType: e.target.value as PricingType })} className={selectClassName}>
                  <option value="fixed">Fixed Price</option>
                  <option value="minimum">Minimum / Starting Charge</option>
                  <option value="quotation">Inspection Quotation</option>
                </select>
              </FormField>
              <FormField label="Price Unit" htmlFor="srv-unit" required>
                <input id="srv-unit" required value={editingService.priceUnit || ''} onChange={(e) => setEditingService({ ...editingService, priceUnit: e.target.value })} placeholder="per visit / starting / per sq ft" className={inputClassName} />
              </FormField>
              <FormField label="Duration" htmlFor="srv-dur" required>
                <input id="srv-dur" required value={editingService.durationLabel || ''} onChange={(e) => setEditingService({ ...editingService, durationLabel: e.target.value })} placeholder="1–2 hrs" className={inputClassName} />
              </FormField>
            </div>
            <FormField label="Short Summary" htmlFor="srv-summary" required>
              <input id="srv-summary" required value={editingService.summary || ''} onChange={(e) => setEditingService({ ...editingService, summary: e.target.value })} className={inputClassName} />
            </FormField>
            <FormField label="Full Description" htmlFor="srv-desc" required>
              <textarea id="srv-desc" rows={3} required value={editingService.description || ''} onChange={(e) => setEditingService({ ...editingService, description: e.target.value })} className={textareaClassName} />
            </FormField>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input type="checkbox" checked={editingService.isActive ?? true} onChange={(e) => setEditingService({ ...editingService, isActive: e.target.checked })} className="h-4 w-4 rounded" />
              Active (visible on customer marketplace)
            </label>
            <Button type="submit" variant="primary" fullWidth size="lg">
              Save Service
            </Button>
          </form>
        )}
      </Modal>

      {/* Respond Complaint Modal */}
      <Modal open={Boolean(editingComplaint)} onClose={() => setEditingComplaint(null)} title="Respond to Complaint">
        <form onSubmit={handleResolveComplaint} className="space-y-4">
          <FormField label="Status" htmlFor="comp-status">
            <select id="comp-status" value={compStatus} onChange={(e) => setCompStatus(e.target.value as ComplaintStatus)} className={selectClassName}>
              <option value="Open">Open</option>
              <option value="In Review">In Review</option>
              <option value="Resolved">Resolved</option>
              <option value="Closed">Closed</option>
            </select>
          </FormField>
          <FormField label="Admin Response" htmlFor="comp-resp" required>
            <textarea id="comp-resp" rows={3} required value={compResp} onChange={(e) => setCompResp(e.target.value)} className={textareaClassName} />
          </FormField>
          <Button type="submit" variant="navy" fullWidth size="lg">
            Save Update
          </Button>
        </form>
      </Modal>

    </DashboardShell>
  );
};
