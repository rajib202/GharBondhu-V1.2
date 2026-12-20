import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Building2,
  CalendarPlus,
  ClipboardCheck,
  Copy,
  FileText,
  HelpCircle,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Receipt,
  Repeat,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import {
  MARKETPLACE_CATEGORIES,
  type BookingRecord,
  type CatalogResponse,
  type ComplaintRecord,
  type InspectionReportRecord,
  type InvoiceRecord,
  type LocationPreference,
  type MarketplaceCategory,
  type NotificationRecord,
  type PartsExpectation,
  type PaymentMethod,
  type PropertyRecord,
  type SafeUser,
  type ServiceRecord,
  type SubscriptionRecord,
} from '../shared/types.ts';
import {
  PROVIDER_PREP_LABELS,
  formatPricingModelLabel,
  formatPricingTypeShort,
} from '../shared/pricing.ts';
import { searchCatalogServices } from '../shared/search.ts';
import {
  apiFetch,
  formatDateShort,
  formatDateTimeShort,
  formatINR,
  uploadSinglePhoto,
} from '../lib/api.ts';
import { useI18n } from '../lib/i18n.tsx';
import { PWAInstallButton } from '../lib/pwa.tsx';
import { InspectionReportCard } from './InspectionReportView.tsx';
import { LiveSearchBar } from './LiveSearchBar.tsx';
import { LocationTriggerButton } from './LocationSelector.tsx';
import { PublicProviderProfileModal } from './PublicProviderProfileModal.tsx';
import { BookingRequirementsFields } from './pricing/BookingRequirementsFields.tsx';
import {
  CustomerEstimateApprovalPanel,
  CustomerRequirementsCard,
  ItemizedInvoiceBreakdown,
} from './pricing/EstimateWorkflowComponents.tsx';
import { CustomerPhoneLinkCard } from './customer/CustomerPhoneLinkCard.tsx';
import { CompletionOtpCustomerPanel } from './booking/CompletionOtpCustomerPanel.tsx';
import {
  BookingStepSkeleton,
  BookingsListSkeleton,
  Button,
  CategoryTileCard,
  CustomerDashboardSkeleton,
  DashboardShell,
  EmptyState,
  ErrorBanner,
  FilterSegmentedControl,
  FormField,
  KpiMetricCard,
  MarketplaceEmptyState,
  Modal,
  NoticeBanner,
  PricingLabel,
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

type CustomerTab =
  | 'overview'
  | 'properties'
  | 'book'
  | 'bookings'
  | 'plans'
  | 'inspections'
  | 'invoices'
  | 'support'
  | 'profile';

interface CustomerOverviewPayload {
  properties: PropertyRecord[];
  bookings: BookingRecord[];
  subscriptions: SubscriptionRecord[];
  inspections: InspectionReportRecord[];
  invoices: InvoiceRecord[];
  complaints: ComplaintRecord[];
  notifications: NotificationRecord[];
}

interface CustomerDashboardProps {
  user: SafeUser;
  catalog: CatalogResponse;
  location: LocationPreference | null;
  onOpenLocationModal: () => void;
  initialTab?: CustomerTab;
  initialServiceId?: number | null;
  initialProviderId?: number | null;
  onUserUpdated: (user: SafeUser) => void;
  onLogout: () => void;
  onHome: () => void;
}

export const CustomerDashboard: React.FC<CustomerDashboardProps> = ({
  user,
  catalog,
  location,
  onOpenLocationModal,
  initialTab,
  initialServiceId,
  initialProviderId,
  onUserUpdated,
  onLogout,
  onHome,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = useState<CustomerTab>(initialServiceId ? 'book' : initialTab || 'overview');
  const [data, setData] = useState<CustomerOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [bookingFilter, setBookingFilter] = useState<'all' | 'active' | 'approval' | 'completed'>('all');
  const [bookingStep, setBookingStep] = useState<number>(initialServiceId ? 2 : 1);
  const [bookingServiceQuery, setBookingServiceQuery] = useState('');
  const [bookingCategoryFilter, setBookingCategoryFilter] = useState<'ALL' | MarketplaceCategory>('ALL');
  const [homeSearchQuery, setHomeSearchQuery] = useState('');
  const [propertyCityCatalogLoading, setPropertyCityCatalogLoading] = useState(false);
  const [previewProviderId, setPreviewProviderId] = useState<number | null>(null);

  const defaultCity = useMemo(() => {
    if (location?.cityId) {
      return catalog.cities.find((c) => c.id === location.cityId) || catalog.cities[0];
    }
    return catalog.cities[0];
  }, [catalog.cities, location?.cityId]);

  // Property modal
  const [actionsBooking, setActionsBooking] = useState<BookingRecord | null>(null);
  const [showAddProperty, setShowAddProperty] = useState(false);
  const [propLabel, setPropLabel] = useState('');
  const [propType, setPropType] = useState<PropertyRecord['propertyType']>('independent_house');
  const [propArea, setPropArea] = useState('1400');
  const [propBeds, setPropBeds] = useState('3');
  const [propOcc, setPropOcc] = useState<PropertyRecord['occupancyStatus']>('vacant');
  const [propCityId, setPropCityId] = useState<string>(defaultCity ? String(defaultCity.id) : '');
  const [propServiceAreaId, setPropServiceAreaId] = useState<string>(
    location?.serviceAreaId ? String(location.serviceAreaId) : ''
  );
  const [propAddr, setPropAddr] = useState('');
  const [propLocality, setPropLocality] = useState(
    location?.serviceAreaName || defaultCity?.areas[0]?.name || ''
  );
  const [propPin, setPropPin] = useState(
    location?.pincode || defaultCity?.areas[0]?.pincodes[0] || ''
  );
  const [propNotes, setPropNotes] = useState('');
  const [propPhoto, setPropPhoto] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Saved property edit/delete state
  const [editingProperty, setEditingProperty] = useState<PropertyRecord | null>(null);
  const [editPropLabel, setEditPropLabel] = useState('');
  const [editPropAddr, setEditPropAddr] = useState('');
  const [editPropPin, setEditPropPin] = useState('');
  const [editPropArea, setEditPropArea] = useState('');
  const [editPropOcc, setEditPropOcc] = useState<PropertyRecord['occupancyStatus']>('vacant');
  const [editPropNotes, setEditPropNotes] = useState('');
  const [editPropSaving, setEditPropSaving] = useState(false);
  const [deletingProperty, setDeletingProperty] = useState<PropertyRecord | null>(null);
  const [deletePropBusy, setDeletePropBusy] = useState(false);

  // Self-service account deletion state
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deleteAccountConfirm, setDeleteAccountConfirm] = useState('');
  const [deleteAccountReason, setDeleteAccountReason] = useState('');
  const [deleteAccountBusy, setDeleteAccountBusy] = useState(false);

  // Booking form + Stage 3 optional requirement fields
  const [bookPropId, setBookPropId] = useState('');
  const [bookServiceId, setBookServiceId] = useState(initialServiceId ? String(initialServiceId) : '');
  const [bookProviderId, setBookProviderId] = useState(initialProviderId ? String(initialProviderId) : '');
  const [propertyCityCatalog, setPropertyCityCatalog] = useState<{
    cityId: number;
    services: ServiceRecord[];
  } | null>(null);
  const [bookDate, setBookDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    return d.toISOString().slice(0, 10);
  });
  const [bookSlot, setBookSlot] = useState('10:00 AM – 12:00 PM');
  const [liveSlots, setLiveSlots] = useState<Array<{
    slot: string;
    available: boolean;
    availableProviders: number;
    reason?: string;
  }>>([]);
  const [liveSlotsLoading, setLiveSlotsLoading] = useState(false);
  const [liveSlotsError, setLiveSlotsError] = useState('');
  const [liveSlotsMode, setLiveSlotsMode] = useState<'provider' | 'aggregate'>('aggregate');
  const [liveSlotsProviderCount, setLiveSlotsProviderCount] = useState(0);
  const [bookNotes, setBookNotes] = useState('');
  const [bookProblem, setBookProblem] = useState('');
  const [bookPartsExpectation, setBookPartsExpectation] = useState<PartsExpectation>('unsure');
  const [bookKnownPart, setBookKnownPart] = useState('');
  const [bookReqPhoto, setBookReqPhoto] = useState<string | null>(null);
  const [submittingBooking, setSubmittingBooking] = useState(false);

  // Payment modal
  const [payingInvoice, setPayingInvoice] = useState<InvoiceRecord | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('upi_manual');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  // Subscription modal
  const [subPlanId, setSubPlanId] = useState<number | null>(null);
  const [subPropId, setSubPropId] = useState('');
  const [subMethod, setSubMethod] = useState<PaymentMethod>('upi_manual');
  const [subRef, setSubRef] = useState('');

  // Booking review modal
  const [reviewBooking, setReviewBooking] = useState<BookingRecord | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  // Complaint form
  const [compSubject, setCompSubject] = useState('');
  const [compDesc, setCompDesc] = useState('');
  const [compBookingId, setCompBookingId] = useState('');

  // Profile form
  const [profName, setProfName] = useState(user.fullName);
  const [profPhone, setProfPhone] = useState(user.phone);
  const [profAddr, setProfAddr] = useState(user.customerProfile?.addressLine || '');
  const [profCity, setProfCity] = useState(
    user.customerProfile?.city || location?.cityName || 'Dibrugarh'
  );
  const [profPin, setProfPin] = useState(user.customerProfile?.pincode || '');
  const [profEmergency, setProfEmergency] = useState(user.customerProfile?.emergencyContact || '');

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<CustomerOverviewPayload>('/api/customer/overview');
      setData(res);
      if (res.properties.length && !bookPropId) setBookPropId(String(res.properties[0].id));
      if (res.properties.length && !subPropId) setSubPropId(String(res.properties[0].id));
      if (catalog.services.length && !bookServiceId) {
        const firstAvailable =
          catalog.services.find((s) => s.isAvailableInCity !== false) || catalog.services[0];
        setBookServiceId(String(firstAvailable.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [bookPropId, bookServiceId, subPropId, catalog.services]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedPropCity = useMemo(
    () => catalog.cities.find((c) => String(c.id) === propCityId) || defaultCity,
    [catalog.cities, propCityId, defaultCity]
  );

  const selectedBookingProperty = useMemo(
    () => data?.properties.find((p) => String(p.id) === bookPropId) || null,
    [data?.properties, bookPropId]
  );

  const selectedBookingCityId = selectedBookingProperty?.cityId ?? null;
  const selectedBookingAreaId = selectedBookingProperty?.serviceAreaId ?? null;

  useEffect(() => {
    if (!selectedBookingCityId || selectedBookingCityId === (location?.cityId ?? null)) {
      setPropertyCityCatalog(null);
      setPropertyCityCatalogLoading(false);
      return;
    }
    let cancelled = false;
    setPropertyCityCatalogLoading(true);
    const qs = new URLSearchParams({ cityId: String(selectedBookingCityId) });
    if (selectedBookingAreaId) qs.set('serviceAreaId', String(selectedBookingAreaId));
    apiFetch<CatalogResponse>(`/api/catalog?${qs.toString()}`)
      .then((res) => {
        if (!cancelled) {
          setPropertyCityCatalog({ cityId: selectedBookingCityId, services: res.services });
        }
      })
      .catch(() => {
        if (!cancelled) setPropertyCityCatalog(null);
      })
      .finally(() => {
        if (!cancelled) setPropertyCityCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBookingCityId, selectedBookingAreaId, location?.cityId]);

  useEffect(() => {
    if (!bookDate) return;
    let cancelled = false;
    setLiveSlotsLoading(true);
    setLiveSlotsError('');
    const qs = new URLSearchParams({ date: bookDate });
    if (selectedBookingCityId) qs.set('cityId', String(selectedBookingCityId));
    if (bookServiceId) qs.set('serviceId', String(bookServiceId));
    if (bookProviderId) qs.set('providerId', String(bookProviderId));
    apiFetch<{
      mode: 'provider' | 'aggregate';
      providerCount: number;
      slots: Array<{ slot: string; available: boolean; availableProviders: number; reason?: string }>;
    }>(`/api/availability/slots?${qs.toString()}`)
      .then((res) => {
        if (cancelled) return;
        setLiveSlots(res.slots || []);
        setLiveSlotsMode(res.mode);
        setLiveSlotsProviderCount(res.providerCount || 0);
        // Keep chosen slot only if still valid & available; otherwise nudge to first open slot
        const matching = (res.slots || []).find((s) => s.slot === bookSlot);
        if (!matching || !matching.available) {
          const firstOpen = (res.slots || []).find((s) => s.available);
          if (firstOpen && !matching) {
            setBookSlot(firstOpen.slot);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLiveSlots([]);
          setLiveSlotsError(err instanceof Error ? err.message : 'Unable to check slot availability right now.');
        }
      })
      .finally(() => {
        if (!cancelled) setLiveSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookDate, selectedBookingCityId, bookServiceId, bookProviderId]);

  const bookingServices = useMemo(() => {
    if (propertyCityCatalog && selectedBookingCityId === propertyCityCatalog.cityId) {
      return propertyCityCatalog.services;
    }
    return catalog.services;
  }, [propertyCityCatalog, selectedBookingCityId, catalog.services]);

  const selectedService = bookingServices.find((s) => String(s.id) === bookServiceId);

  const eligibleProviders = useMemo(() => {
    if (!selectedBookingProperty || !bookServiceId) return [];
    const sId = Number(bookServiceId);
    return catalog.providers.filter((pr) => {
      if (selectedBookingProperty.cityId && pr.cityId !== selectedBookingProperty.cityId) return false;
      if (!pr.serviceIds.includes(sId)) return false;
      if (
        selectedBookingProperty.serviceAreaName &&
        pr.approvedAreaNames.length > 0 &&
        !pr.approvedAreaNames.some(
          (n) => n.toLowerCase() === selectedBookingProperty.serviceAreaName?.toLowerCase()
        )
      ) {
        return false;
      }
      return true;
    });
  }, [catalog.providers, selectedBookingProperty, bookServiceId]);

  const handlePropCityChange = (nextCityId: string) => {
    setPropCityId(nextCityId);
    const city = catalog.cities.find((c) => String(c.id) === nextCityId);
    const firstArea = city?.areas[0];
    setPropServiceAreaId(firstArea ? String(firstArea.id) : '');
    setPropLocality(firstArea?.name || '');
    setPropPin(firstArea?.pincodes[0] || '');
  };

  const handlePropAreaChange = (nextAreaId: string) => {
    setPropServiceAreaId(nextAreaId);
    const area = selectedPropCity?.areas.find((a) => String(a.id) === nextAreaId);
    if (area) {
      setPropLocality(area.name);
      if (area.pincodes[0]) setPropPin(area.pincodes[0]);
    }
  };

  const handlePropPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const url = await uploadSinglePhoto(file);
      setPropPhoto(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleAddProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const city = catalog.cities.find((c) => String(c.id) === propCityId);
      await apiFetch('/api/customer/properties', {
        method: 'POST',
        body: JSON.stringify({
          label: propLabel,
          propertyType: propType,
          areaSqft: Number(propArea),
          bedrooms: Number(propBeds),
          occupancyStatus: propOcc,
          addressLine: propAddr,
          locality: propLocality,
          city: city?.name || 'Dibrugarh',
          cityId: city?.id ?? null,
          serviceAreaId: propServiceAreaId ? Number(propServiceAreaId) : null,
          pincode: propPin,
          notes: propNotes,
          photoUrl: propPhoto,
        }),
      });
      setShowAddProperty(false);
      setPropLabel('');
      setPropAddr('');
      setPropNotes('');
      setPropPhoto(null);
      showNotice('Property added successfully.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add property.');
    }
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingBooking(true);
    try {
      await apiFetch('/api/customer/bookings', {
        method: 'POST',
        body: JSON.stringify({
          propertyId: Number(bookPropId),
          serviceId: Number(bookServiceId),
          preferredDate: bookDate,
          preferredSlot: bookSlot,
          customerNotes: bookNotes,
          preferredProviderId: bookProviderId ? Number(bookProviderId) : null,
          problemDescription: bookProblem.trim(),
          partsExpectation: bookPartsExpectation,
          knownPartName: bookKnownPart.trim() || null,
          requirementPhotoUrl: bookReqPhoto,
        }),
      });
      setBookNotes('');
      setBookProblem('');
      setBookPartsExpectation('unsure');
      setBookKnownPart('');
      setBookReqPhoto(null);
      setBookProviderId('');
      setBookingStep(1);
      setTab('bookings');
      showNotice('Service request submitted. We will confirm your local provider shortly.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking failed.');
    } finally {
      setSubmittingBooking(false);
    }
  };

  const handleCancelBooking = async (id: number) => {
    try {
      await apiFetch(`/api/customer/bookings/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Cancelled by homeowner' }),
      });
      showNotice('Booking cancelled.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel booking.');
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInvoice) return;
    try {
      await apiFetch(`/api/customer/invoices/${payingInvoice.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ method: payMethod, utrOrReference: payRef, notes: payNotes }),
      });
      setPayingInvoice(null);
      setPayRef('');
      setPayNotes('');
      showNotice('Payment details submitted for admin verification.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit payment.');
    }
  };

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subPlanId) return;
    try {
      await apiFetch('/api/customer/subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          propertyId: Number(subPropId),
          planId: subPlanId,
          paymentMethod: subMethod,
          paymentReference: subRef,
        }),
      });
      setSubPlanId(null);
      setSubRef('');
      showNotice('Subscription requested. Activates after payment verification.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not subscribe.');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewBooking) return;
    try {
      await apiFetch(`/api/customer/bookings/${reviewBooking.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating: reviewRating, comment: reviewComment }),
      });
      setReviewBooking(null);
      setReviewComment('');
      showNotice('Thank you for rating your service. Your review is queued for moderation.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit review.');
    }
  };

  const handleComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/customer/complaints', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: compBookingId ? Number(compBookingId) : null,
          subject: compSubject,
          description: compDesc,
        }),
      });
      setCompSubject('');
      setCompDesc('');
      setCompBookingId('');
      showNotice('Support request logged.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit support request.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: SafeUser }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: profName,
          phone: profPhone,
          addressLine: profAddr,
          city: profCity,
          pincode: profPin,
          emergencyContact: profEmergency,
        }),
      });
      onUserUpdated(res.user);
      showNotice('Profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    }
  };

  const markAllRead = async () => {
    await apiFetch('/api/notifications/mark-read', { method: 'POST', body: '{}' });
    await loadData();
  };

  const pendingApprovals = useMemo(
    () =>
      (data?.bookings || []).filter(
        (b) =>
          b.activeEstimateStatus === 'pending_approval' ||
          b.activeEstimateStatus === 'clarification_requested'
      ),
    [data?.bookings]
  );

  const unreadCount = data?.notifications.filter((n) => !n.isRead).length || 0;
  const activeBookingsCount = (data?.bookings || []).filter(
    (b) => !['Completed', 'Cancelled', 'Rejected'].includes(b.status)
  ).length;
  const pendingDues = (data?.invoices || [])
    .filter((i) => i.status === 'Unpaid' || i.status === 'Verification Pending')
    .reduce((sum, i) => sum + i.totalAmount, 0);

  const filteredBookings = useMemo(() => {
    const list = data?.bookings || [];
    if (bookingFilter === 'active') {
      return list.filter((b) => !['Completed', 'Cancelled', 'Rejected'].includes(b.status));
    }
    if (bookingFilter === 'approval') {
      return list.filter(
        (b) =>
          b.activeEstimateStatus === 'pending_approval' ||
          b.activeEstimateStatus === 'clarification_requested'
      );
    }
    if (bookingFilter === 'completed') {
      return list.filter((b) => b.status === 'Completed');
    }
    return list;
  }, [data?.bookings, bookingFilter]);

  const navItems: DashboardNavItem<CustomerTab>[] = [
    { id: 'overview', label: 'Overview', group: 'Home', icon: LayoutDashboard },
    { id: 'book', label: 'Book Service', group: 'Services', icon: CalendarPlus },
    {
      id: 'bookings',
      label: 'My Bookings',
      group: 'Services',
      icon: FileText,
      badge: pendingApprovals.length > 0 ? pendingApprovals.length : undefined,
    },
    { id: 'inspections', label: 'Inspections', group: 'Services', icon: ClipboardCheck },
    { id: 'plans', label: 'Care Plans', group: 'Billing', icon: Repeat },
    { id: 'invoices', label: 'Invoices', group: 'Billing', icon: Receipt },
    { id: 'properties', label: 'Properties', group: 'Account', icon: Building2 },
    { id: 'support', label: 'Support', group: 'Account', icon: HelpCircle },
    { id: 'profile', label: 'Profile', group: 'Account', icon: User },
  ];

  const mobileQuickItems: DashboardMobileNavItem<CustomerTab>[] = [
    { id: 'overview', label: t('mobileNav.home'), icon: LayoutDashboard },
    { id: 'bookings', label: t('mobileNav.bookings'), icon: FileText },
    { id: 'support', label: t('mobileNav.help'), icon: HelpCircle },
    { id: 'profile', label: t('mobileNav.profile'), icon: User },
  ];

  const quickBookingDates = useMemo(() => {
    const out: { iso: string; label: string; day: string; dateNum: string }[] = [];
    const base = new Date();
    for (let offset = 0; offset < 7; offset++) {
      const d = new Date(base);
      d.setDate(base.getDate() + offset);
      const iso = d.toISOString().slice(0, 10);
      const label =
        offset === 0
          ? t('booking.today')
          : offset === 1
            ? t('booking.tomorrow')
            : d.toLocaleDateString('en-IN', { weekday: 'short' });
      const day = d.toLocaleDateString('en-IN', { month: 'short' });
      const dateNum = String(d.getDate());
      out.push({ iso, label, day, dateNum });
    }
    return out;
  }, [t]);

  const selectedSlotStatus = liveSlots.find((s) => s.slot === bookSlot);
  const allSlotsUnavailable = !liveSlotsLoading && liveSlots.length > 0 && liveSlots.every((s) => !s.available);

  const effectiveServicePrice = selectedService
    ? (selectedService.cityPrice ?? selectedService.basePrice)
    : 0;

  return (
    <>
      <DashboardShell<CustomerTab>
        dataMode={catalog.dataMode}
        storageKey="gb_customer_sidebar"
        workspaceLabel="Homeowner Portal"
        pageTitle={navItems.find((i) => i.id === tab)?.label || 'Overview'}
        navAriaLabel="Customer navigation"
        navItems={navItems}
        navGroupOrder={['Home', 'Services', 'Billing', 'Account']}
        activeTab={tab}
        onSelectTab={setTab}
        mobileQuickItems={mobileQuickItems}
        userName={user.fullName}
        userSubtitle={user.email}
        onHome={onHome}
        onLogout={onLogout}
        maxWidthClass="max-w-6xl"
        topBarRight={
          <div className="flex items-center gap-2 shrink-0">
            <LocationTriggerButton location={location} onClick={onOpenLocationModal} />
            <div className="hidden sm:block">
              <PWAInstallButton variant="light" />
            </div>
            <WhatsAppLink
              phone={catalog.whatsappNumber}
              message={`Hello GharBondhu, I am ${user.fullName} and need assistance.`}
              label="WhatsApp"
            />
          </div>
        }
      >
        <div className="space-y-6">
          {toast && <NoticeBanner tone="success">{toast}</NoticeBanner>}
          {error && (
            <ErrorBanner
              message={error}
              actionLabel={!data ? t('common.retry') : undefined}
              onAction={!data ? loadData : undefined}
              onDismiss={() => setError('')}
            />
          )}

          {loading ? (
            tab === 'bookings' ? (
              <BookingsListSkeleton count={3} />
            ) : (
              <CustomerDashboardSkeleton />
            )
          ) : !data ? (
            <MarketplaceEmptyState
              title={t('common.catalogError')}
              description={error || 'Unable to load your account overview right now.'}
              retryLabel={t('common.retry')}
              onRetry={loadData}
            />
          ) : (
            <>
              {tab === 'overview' && (
                <div className="space-y-6">
                  {pendingApprovals.length > 0 && (
                    <NoticeBanner tone="warning">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          {pendingApprovals.length} booking
                          {pendingApprovals.length === 1 ? ' has' : 's have'} an itemized estimate waiting for your approval.
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setBookingFilter('approval');
                            setTab('bookings');
                          }}
                        >
                          Review Estimate
                        </Button>
                      </div>
                    </NoticeBanner>
                  )}

                  {/* Mobile-First Home Discovery Strip */}
                  <SurfaceCard className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="hidden sm:block font-display text-lg font-bold text-[#0F2342]">
                          {t('hero.headline')}
                        </h2>
                        <p className="text-xs font-medium text-slate-600 sm:text-slate-500 sm:mt-0.5">
                          {location
                            ? `${t('hero.serving')} ${location.cityName}${
                                location.serviceAreaName ? ` · ${location.serviceAreaName}` : ''
                              }`
                            : t('hero.servingDefault')}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-[40px]"
                        onClick={() => {
                          setBookingStep(1);
                          setTab('book');
                        }}
                      >
                        <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                        Book Service
                      </Button>
                    </div>

                    <LiveSearchBar
                      value={homeSearchQuery}
                      onChange={setHomeSearchQuery}
                      location={location}
                      onSubmitSearch={(query) => {
                        const trimmed = query.trim();
                        if (!trimmed) return;
                        setBookingServiceQuery(trimmed);
                        setBookingCategoryFilter('ALL');
                        setBookingStep(1);
                        setTab('book');
                      }}
                      onClearSearch={() => setBookingServiceQuery('')}
                    />

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      {MARKETPLACE_CATEGORIES.map((cat) => (
                        <CategoryTileCard
                          key={cat}
                          category={cat}
                          count={catalog.services.filter((s) => s.category === cat).length}
                          active={false}
                          onClick={() => {
                            setBookingCategoryFilter(cat);
                            setBookingStep(1);
                            setTab('book');
                          }}
                        />
                      ))}
                    </div>
                  </SurfaceCard>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <KpiMetricCard
                      label="Saved Properties"
                      value={data.properties.length}
                      icon={Building2}
                    />
                    <KpiMetricCard
                      label="Active Bookings"
                      value={activeBookingsCount}
                      icon={FileText}
                    />
                    <KpiMetricCard
                      label="Inspection Reports"
                      value={data.inspections.length}
                      icon={ClipboardCheck}
                    />
                    <KpiMetricCard
                      label="Pending Dues"
                      value={formatINR(pendingDues)}
                      icon={Receipt}
                    />
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <SurfaceCard className="lg:col-span-7">
                      <SectionHeader
                        title="Recent Bookings"
                        subtitle="Track status, preparation updates, and estimate approvals."
                        action={
                          <Button type="button" size="sm" onClick={() => setTab('book')}>
                            Book Service
                          </Button>
                        }
                      />
                      {data.bookings.length === 0 ? (
                        <p className="text-sm text-slate-500 py-6">
                          No bookings yet. Schedule your first home visit anytime.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 mt-3">
                          {data.bookings.slice(0, 5).map((b) => (
                            <div
                              key={b.id}
                              className="py-3 flex flex-wrap items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#0F2342] truncate">
                                  {b.serviceName}
                                </p>
                                <p className="text-xs text-slate-500 truncate">
                                  <span className="font-mono">{b.bookingCode}</span> · {b.propertyLabel} ·{' '}
                                  {formatDateShort(b.preferredDate)}
                                </p>
                                {b.activeEstimateStatus === 'pending_approval' && (
                                  <p className="text-[11px] font-semibold text-amber-700 mt-0.5">
                                    Estimate awaiting your approval
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <span className="font-mono text-xs font-bold text-[#0F2342] tabular-nums">
                                  {b.pricingType === 'quotation' && b.quotedAmount === 0
                                    ? 'On quote'
                                    : formatINR(b.quotedAmount)}
                                </span>
                                <StatusLabel status={b.status} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </SurfaceCard>

                    <SurfaceCard className="lg:col-span-5">
                      <SectionHeader
                        title={`Notifications${unreadCount > 0 ? ` (${unreadCount})` : ''}`}
                        action={
                          unreadCount > 0 ? (
                            <button
                              type="button"
                              onClick={markAllRead}
                              className="text-xs font-semibold text-slate-600 hover:text-[#0F2342]"
                            >
                              Mark all read
                            </button>
                          ) : undefined
                        }
                      />
                      {data.notifications.length === 0 ? (
                        <p className="text-sm text-slate-500 py-6 flex items-center gap-2">
                          <Bell className="h-4 w-4 text-slate-400" aria-hidden="true" />
                          You are all caught up.
                        </p>
                      ) : (
                        <div className="space-y-2.5 mt-3">
                          {data.notifications.slice(0, 5).map((n) => (
                            <div
                              key={n.id}
                              className={`rounded-lg border p-3 text-xs ${
                                n.isRead
                                  ? 'border-slate-100 bg-slate-50/50 text-slate-600'
                                  : 'border-amber-200 bg-amber-50/50 text-slate-800'
                              }`}
                            >
                              <p className="font-semibold text-[#0F2342]">{n.title}</p>
                              <p className="mt-0.5 leading-relaxed">{n.message}</p>
                              <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                                {formatDateTimeShort(n.createdAt)}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </SurfaceCard>
                  </div>
                </div>
              )}

              {tab === 'properties' && (
                <div className="space-y-5">
                  <SectionHeader
                    title="My Properties"
                    subtitle="Manage homes, flats, commercial spaces, and plots across GharBondhu cities."
                    action={
                      <Button
                        type="button"
                        onClick={() => setShowAddProperty(true)}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Add Property
                      </Button>
                    }
                  />
                  {data.properties.length === 0 ? (
                    <EmptyState
                      title="No properties saved yet"
                      description="Add your first property to book inspections, repairs, cleaning, or monthly watch plans."
                      actionLabel="Add Property"
                      onAction={() => setShowAddProperty(true)}
                    />
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {data.properties.map((p) => (
                        <SurfaceCard key={p.id} padded={false} className="overflow-hidden">
                          <div className="aspect-[16/9] bg-slate-100">
                            <SafeImage
                              src={p.photoUrl}
                              alt={p.label}
                              className="h-full w-full object-cover"
                              fallbackTitle={p.label}
                            />
                          </div>
                          <div className="p-5 space-y-1.5">
                            <p className="text-xs text-slate-500 capitalize">
                              {p.propertyType.replace(/_/g, ' ')} · {p.areaSqft} sq ft ·{' '}
                              {p.occupancyStatus.replace(/_/g, ' ')}
                            </p>
                            <h3 className="font-display text-lg font-bold text-[#0F2342]">
                              {p.label}
                            </h3>
                            <p className="text-sm text-slate-600">
                              {p.addressLine}, {p.serviceAreaName || p.locality}, {p.city} –{' '}
                              <span className="font-mono">{p.pincode}</span>
                            </p>
                            {p.notes && (
                              <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-500">
                                {p.notes}
                              </p>
                            )}
                            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="min-h-[38px]"
                                onClick={() => {
                                  setEditingProperty(p);
                                  setEditPropLabel(p.label);
                                  setEditPropAddr(p.addressLine);
                                  setEditPropPin(p.pincode);
                                  setEditPropArea(String(p.areaSqft || ''));
                                  setEditPropOcc(p.occupancyStatus);
                                  setEditPropNotes(p.notes || '');
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="min-h-[38px] text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                onClick={() => setDeletingProperty(p)}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Delete
                              </Button>
                            </div>
                          </div>
                        </SurfaceCard>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'book' && (
                <SurfaceCard>
                  <SectionHeader
                    title="Book a Home Service or Inspection"
                    subtitle="Choose your service, location, requirement details, and preferred provider with transparent upfront pricing."
                  />
                  {data.properties.length === 0 ? (
                    <div className="mt-5">
                      <EmptyState
                        title="Add a property first"
                        description="We need your property city and street address before matching local service professionals."
                        actionLabel="Add Property"
                        onAction={() => {
                          setTab('properties');
                          setShowAddProperty(true);
                        }}
                      />
                    </div>
                  ) : (
                    <form onSubmit={handleCreateBooking} className="mt-6 space-y-6">
                      {/* 6-Step Progress Bar */}
                      <ol className="grid grid-cols-3 sm:grid-cols-6 gap-2" aria-label="Booking steps">
                        {[
                          { num: 1, label: t('booking.stepService') },
                          { num: 2, label: t('booking.stepLocation') },
                          { num: 3, label: t('booking.stepDetails') },
                          { num: 4, label: t('booking.stepProvider') },
                          { num: 5, label: t('booking.stepReview') },
                          { num: 6, label: t('booking.stepConfirm') },
                        ].map((st) => {
                          const active = bookingStep === st.num;
                          const done = bookingStep > st.num;
                          return (
                            <li key={st.num}>
                              <button
                                type="button"
                                onClick={() => setBookingStep(st.num)}
                                className={`w-full rounded-lg border px-2 py-2 text-center text-xs font-semibold transition-colors ${
                                  active
                                    ? 'border-[#0F2342] bg-[#0F2342] text-white'
                                    : done
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                      : 'border-slate-200 bg-slate-50 text-slate-500 hover:text-[#0F2342]'
                                }`}
                              >
                                <span className="font-mono tabular-nums mr-1">{st.num}.</span>
                                <span className="truncate">{st.label}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ol>

                      {/* Step 1: Choose Service */}
                      {bookingStep === 1 && (
                        <div className="space-y-4">
                          <div className="flex items-center gap-2 overflow-x-auto pb-1">
                            <button
                              type="button"
                              onClick={() => setBookingCategoryFilter('ALL')}
                              className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                bookingCategoryFilter === 'ALL'
                                  ? 'border-[#0F2342] bg-[#0F2342] text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                              }`}
                            >
                              {t('booking.allCategories')}
                            </button>
                            {MARKETPLACE_CATEGORIES.map((cat) => {
                              const active = bookingCategoryFilter === cat;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => setBookingCategoryFilter(active ? 'ALL' : cat)}
                                  className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                    active
                                      ? 'border-[#0F2342] bg-[#0F2342] text-white'
                                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                                  }`}
                                >
                                  {cat.charAt(0) + cat.slice(1).toLowerCase()}
                                </button>
                              );
                            })}
                          </div>

                          <input
                            type="text"
                            value={bookingServiceQuery}
                            onChange={(e) => setBookingServiceQuery(e.target.value)}
                            placeholder={t('booking.searchPlaceholder')}
                            className={`${inputClassName} min-h-[44px]`}
                          />

                          {propertyCityCatalogLoading ? (
                            <BookingStepSkeleton variant="services" />
                          ) : (
                            (() => {
                              const matched = searchCatalogServices(
                                bookingServices,
                                bookingServiceQuery,
                                30
                              ).filter(
                                (s) =>
                                  bookingCategoryFilter === 'ALL' ||
                                  s.category === bookingCategoryFilter
                              );
                              if (matched.length === 0) {
                                return (
                                  <MarketplaceEmptyState
                                    title={t('booking.noServicesMatch')}
                                    description={t('booking.noServicesMatchDesc')}
                                    retryLabel={t('cat.clearFilter')}
                                    onRetry={() => {
                                      setBookingServiceQuery('');
                                      setBookingCategoryFilter('ALL');
                                    }}
                                  />
                                );
                              }
                              return (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[24rem] overflow-y-auto pr-1">
                                  {matched.map((s) => {
                                    const price = s.cityPrice ?? s.basePrice;
                                    const avail = s.isAvailableInCity !== false;
                                    const selected = String(s.id) === bookServiceId;
                                    return (
                                      <button
                                        key={s.id}
                                        type="button"
                                        disabled={!avail}
                                        onClick={() => {
                                          setBookServiceId(String(s.id));
                                          setBookProviderId('');
                                        }}
                                        className={`min-h-[48px] rounded-xl border p-4 text-left transition-colors disabled:opacity-50 ${
                                          selected
                                            ? 'border-[#0F2342] bg-[#F8FAFC] ring-1 ring-[#0F2342]'
                                            : 'border-slate-200 bg-white hover:border-slate-300'
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-3">
                                          <div className="min-w-0">
                                            <p className="text-sm font-bold text-[#0F2342]">{s.name}</p>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                              {formatPricingTypeShort(s.pricingType)} · {s.durationLabel}
                                            </p>
                                          </div>
                                          <PricingLabel
                                            pricingType={s.pricingType}
                                            price={price}
                                            compact
                                            className="text-right shrink-0"
                                          />
                                        </div>
                                        {!avail && (
                                          <p className="mt-1.5 text-xs font-medium text-rose-700">
                                            Unavailable in {selectedBookingProperty?.city || 'this city'}
                                          </p>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            })()
                          )}
                        </div>
                      )}

                      {/* Step 2: Select Location & Schedule */}
                      {bookingStep === 2 && (
                        <div className="space-y-5">
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-[#0F2342]">
                                {t('booking.chooseProperty')}
                              </p>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="min-h-[40px]"
                                onClick={() => setShowAddProperty(true)}
                              >
                                + Add Property
                              </Button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {data.properties.map((p) => {
                                const selected = String(p.id) === bookPropId;
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                      setBookPropId(String(p.id));
                                      setBookProviderId('');
                                    }}
                                    className={`min-h-[48px] rounded-xl border p-3.5 text-left transition-colors ${
                                      selected
                                        ? 'border-[#0F2342] bg-[#F8FAFC] ring-1 ring-[#0F2342]'
                                        : 'border-slate-200 bg-white hover:border-slate-300'
                                    }`}
                                  >
                                    <p className="text-sm font-bold text-[#0F2342] truncate">
                                      {p.label}
                                    </p>
                                    <p className="mt-0.5 text-xs text-slate-500 flex items-center gap-1 truncate">
                                      <MapPin className="h-3.5 w-3.5 text-[#EA580C] shrink-0" aria-hidden="true" />
                                      <span>
                                        {p.serviceAreaName || p.locality}, {p.city}
                                      </span>
                                    </p>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-sm font-semibold text-[#0F2342]">
                                {t('booking.chooseDate')}
                              </p>
                              <input
                                id="bk-date"
                                type="date"
                                required
                                value={bookDate}
                                onChange={(e) => setBookDate(e.target.value)}
                                aria-label={t('booking.chooseDate')}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono text-[#0F2342]"
                              />
                            </div>
                            <div className="flex items-center gap-2 overflow-x-auto pb-1">
                              {quickBookingDates.map((d) => {
                                const active = bookDate === d.iso;
                                return (
                                  <button
                                    key={d.iso}
                                    type="button"
                                    onClick={() => setBookDate(d.iso)}
                                    className={`min-h-[60px] min-w-[78px] rounded-xl border px-3 py-2 text-center transition-colors shrink-0 ${
                                      active
                                        ? 'border-[#0F2342] bg-[#0F2342] text-white'
                                        : 'border-slate-200 bg-white text-[#0F2342] hover:border-slate-300'
                                    }`}
                                  >
                                    <span
                                      className={`block text-[10px] font-semibold ${
                                        active ? 'text-slate-300' : 'text-slate-500'
                                      }`}
                                    >
                                      {d.label}
                                    </span>
                                    <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums">
                                      {d.dateNum} {d.day}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-[#0F2342]">
                                {t('booking.chooseSlot')}
                              </p>
                              <span className="text-[11px] font-medium text-slate-500">
                                {liveSlotsLoading
                                  ? 'Checking live availability...'
                                  : liveSlotsMode === 'provider'
                                    ? 'Showing selected provider schedule'
                                    : liveSlotsProviderCount > 0
                                      ? `Across ${liveSlotsProviderCount} approved provider${liveSlotsProviderCount === 1 ? '' : 's'}`
                                      : 'No eligible providers yet'}
                              </span>
                            </div>
                            {liveSlotsError && <ErrorBanner message={liveSlotsError} />}
                            {allSlotsUnavailable ? (
                              <NoticeBanner tone="warning">
                                No time slots are available on {bookDate}
                                {liveSlots[0]?.reason ? ` (${liveSlots[0].reason})` : ''}. Please select another date.
                              </NoticeBanner>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                {liveSlots.map((entry) => {
                                  const active = bookSlot === entry.slot;
                                  return (
                                    <button
                                      key={entry.slot}
                                      type="button"
                                      disabled={!entry.available || liveSlotsLoading}
                                      onClick={() => setBookSlot(entry.slot)}
                                      className={`min-h-[52px] rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                                        !entry.available
                                          ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                                          : active
                                            ? 'border-[#0F2342] bg-[#0F2342] text-white'
                                            : 'border-slate-200 bg-white text-[#0F2342] hover:border-slate-300'
                                      }`}
                                    >
                                      <span className="block font-semibold">{entry.slot}</span>
                                      <span
                                        className={`mt-0.5 block text-[10px] ${
                                          !entry.available
                                            ? 'text-rose-500'
                                            : active
                                              ? 'text-slate-200'
                                              : 'text-emerald-700'
                                        }`}
                                      >
                                        {entry.available
                                          ? liveSlotsMode === 'provider'
                                            ? 'Available'
                                            : `${entry.availableProviders} provider${entry.availableProviders === 1 ? '' : 's'} open`
                                          : entry.reason || 'Unavailable'}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Step 3: Describe Requirement (Stage 3 Component Reused) */}
                      {bookingStep === 3 && (
                        <BookingRequirementsFields
                          problemDescription={bookProblem}
                          onProblemChange={setBookProblem}
                          partsExpectation={bookPartsExpectation}
                          onPartsExpectationChange={setBookPartsExpectation}
                          knownPartName={bookKnownPart}
                          onKnownPartNameChange={setBookKnownPart}
                          requirementPhotoUrl={bookReqPhoto}
                          onRequirementPhotoChange={setBookReqPhoto}
                          customerNotes={bookNotes}
                          onCustomerNotesChange={setBookNotes}
                          onError={(msg) => setError(msg)}
                        />
                      )}

                      {/* Step 4: Provider Selection */}
                      {bookingStep === 4 && (
                        <div className="space-y-3">
                          <button
                            type="button"
                            onClick={() => setBookProviderId('')}
                            className={`min-h-[48px] w-full rounded-xl border p-4 text-left transition-colors ${
                              bookProviderId === ''
                                ? 'border-[#0F2342] bg-[#F8FAFC] ring-1 ring-[#0F2342]'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <p className="text-sm font-bold text-[#0F2342]">{t('booking.autoMatch')}</p>
                            <p className="text-xs text-slate-500 mt-0.5">{t('booking.autoMatchDesc')}</p>
                          </button>

                          {eligibleProviders.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {eligibleProviders.map((pr) => {
                                const selected = bookProviderId === String(pr.id);
                                return (
                                  <div
                                    key={pr.id}
                                    className={`rounded-xl border p-4 space-y-2.5 transition-colors ${
                                      selected
                                        ? 'border-[#0F2342] bg-[#F8FAFC] ring-1 ring-[#0F2342]'
                                        : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setBookProviderId(String(pr.id))}
                                      className="w-full text-left flex items-start gap-3"
                                    >
                                      <div className="h-11 w-11 rounded-xl overflow-hidden shrink-0 bg-slate-100">
                                        <SafeImage
                                          src={pr.profilePhotoUrl}
                                          alt={pr.fullName}
                                          fallbackTitle={pr.fullName[0]}
                                        />
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <p className="text-sm font-bold text-[#0F2342] flex items-center gap-1.5 truncate">
                                          <span className="truncate">{pr.fullName}</span>
                                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                                        </p>
                                        <p className="text-xs text-slate-500 truncate">
                                          {pr.primarySkill} ·{' '}
                                          {pr.ratingCount > 0
                                            ? `${pr.ratingAvg.toFixed(1)} ★ (${pr.ratingCount})`
                                            : t('providers.newProvider')}{' '}
                                          · {pr.availabilityStatus}
                                        </p>
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPreviewProviderId(pr.id)}
                                      className="min-h-[36px] text-xs font-semibold text-[#EA580C] hover:underline"
                                    >
                                      {t('providers.viewProfile')}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {bookProviderId && selectedSlotStatus && !selectedSlotStatus.available && (
                            <NoticeBanner tone="warning">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span>
                                  This provider is unavailable for {bookDate} ({bookSlot}): {selectedSlotStatus.reason || 'conflict'}.
                                </span>
                                <Button size="sm" variant="secondary" type="button" onClick={() => setBookingStep(2)}>
                                  Change Date / Slot
                                </Button>
                              </div>
                            </NoticeBanner>
                          )}
                        </div>
                      )}

                      {/* Step 5: Review Price */}
                      {bookingStep === 5 && selectedService && (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-xs font-medium text-slate-500">{t('booking.originalCharge')}</p>
                              <p className="font-display text-lg font-bold text-[#0F2342]">
                                {selectedService.name}
                              </p>
                              <p className="text-xs text-slate-500">
                                {formatPricingTypeShort(selectedService.pricingType)} · {selectedService.durationLabel}
                              </p>
                            </div>
                            <PricingLabel
                              pricingType={selectedService.pricingType}
                              price={effectiveServicePrice}
                              priceUnit={selectedService.priceUnit}
                              className="text-right"
                            />
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed border-t border-slate-200 pt-3">
                            {selectedService.pricingType === 'fixed'
                              ? t('pricing.partsSeparateNote')
                              : selectedService.pricingType === 'minimum'
                                ? t('pricing.minimumNote')
                                : t('pricing.quotationNote')}
                          </p>
                          <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs text-emerald-900">
                            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{t('booking.trustGuarantee')}</span>
                          </p>
                        </div>
                      )}

                      {/* Step 6: Confirm Booking */}
                      {bookingStep === 6 && selectedService && (
                        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-sm">
                          <h4 className="font-display text-base font-bold text-[#0F2342]">
                            Review Your Booking Summary
                          </h4>
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-slate-100 pt-3">
                            <div>
                              <dt className="text-slate-500">Service</dt>
                              <dd className="font-semibold text-[#0F2342]">{selectedService.name}</dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">{t('booking.originalCharge')}</dt>
                              <dd className="font-mono font-bold text-[#0F2342] tabular-nums">
                                {formatPricingModelLabel(
                                  selectedService.pricingType,
                                  effectiveServicePrice,
                                  selectedService.priceUnit
                                )}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Property &amp; Location</dt>
                              <dd className="font-semibold text-[#0F2342]">
                                {selectedBookingProperty
                                  ? `${selectedBookingProperty.label} (${selectedBookingProperty.serviceAreaName || selectedBookingProperty.locality}, ${selectedBookingProperty.city})`
                                  : '—'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Date &amp; Slot</dt>
                              <dd className="font-semibold text-[#0F2342]">
                                {bookDate} · {bookSlot}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Provider</dt>
                              <dd className="font-semibold text-[#0F2342]">
                                {bookProviderId
                                  ? eligibleProviders.find((p) => String(p.id) === bookProviderId)?.fullName ||
                                    'Selected Provider'
                                  : t('booking.autoMatch')}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Parts Expectation</dt>
                              <dd className="font-semibold text-[#0F2342] capitalize">
                                {bookPartsExpectation}
                                {bookKnownPart ? ` (${bookKnownPart})` : ''}
                              </dd>
                            </div>
                          </dl>
                          {bookProblem && (
                            <p className="text-xs text-slate-600 border-t border-slate-100 pt-2">
                              <strong className="text-[#0F2342]">Problem note:</strong> {bookProblem}
                            </p>
                          )}
                          <p className="flex items-start gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600">
                            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{t('booking.trustGuarantee')}</span>
                          </p>
                        </div>
                      )}

                      {/* Wizard Controls */}
                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                        <Button
                          type="button"
                          variant="secondary"
                          className="min-h-[44px]"
                          disabled={bookingStep === 1}
                          onClick={() => setBookingStep((s) => Math.max(1, s - 1))}
                        >
                          {t('booking.back')}
                        </Button>
                        {bookingStep < 6 ? (
                          <Button
                            type="button"
                            variant="navy"
                            className="min-h-[44px]"
                            disabled={
                              (bookingStep === 1 && (!selectedService || selectedService.isAvailableInCity === false)) ||
                              (bookingStep === 2 && !bookPropId)
                            }
                            onClick={() => setBookingStep((s) => Math.min(6, s + 1))}
                          >
                            {t('booking.next')}
                          </Button>
                        ) : (
                          <Button
                            type="submit"
                            variant="primary"
                            className="min-h-[48px]"
                            disabled={
                              submittingBooking ||
                              !selectedService ||
                              selectedService.isAvailableInCity === false
                            }
                          >
                            {submittingBooking ? t('booking.submitting') : t('booking.confirmBtn')}
                          </Button>
                        )}
                      </div>
                    </form>
                  )}
                </SurfaceCard>
              )}

              {tab === 'bookings' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <FilterSegmentedControl<'all' | 'active' | 'approval' | 'completed'>
                      value={bookingFilter}
                      onChange={setBookingFilter}
                      options={[
                        { value: 'all', label: 'All', count: data.bookings.length },
                        { value: 'active', label: 'Active', count: activeBookingsCount },
                        {
                          value: 'approval',
                          label: 'Needs Approval',
                          count: pendingApprovals.length,
                        },
                        {
                          value: 'completed',
                          label: 'Completed',
                          count: data.bookings.filter((b) => b.status === 'Completed').length,
                        },
                      ]}
                    />
                    <Button type="button" size="sm" onClick={() => setTab('book')}>
                      + New Booking
                    </Button>
                  </div>

                  {filteredBookings.length === 0 ? (
                    <EmptyState
                      title="No matching bookings"
                      description="Switch filters or schedule a new service request."
                      actionLabel="Book a Service"
                      onAction={() => setTab('book')}
                    />
                  ) : (
                    filteredBookings.map((b) => (
                      <SurfaceCard key={b.id} className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="space-y-1">
                            <p className="font-mono text-xs text-slate-500">
                              {b.bookingCode} · {formatDateShort(b.preferredDate)} · {b.preferredSlot}
                            </p>
                            <h3 className="font-display text-lg font-bold text-[#0F2342]">
                              {b.serviceName}
                            </h3>
                            <p className="text-sm text-slate-600">
                              {b.propertyLabel} ({b.serviceAreaName || b.propertyLocality}
                              {b.cityName ? `, ${b.cityName}` : ''}) ·{' '}
                              {b.assignedPartnerName
                                ? `Provider: ${b.assignedPartnerName}`
                                : 'Provider assignment pending'}
                            </p>
                            {b.assignedPartnerName && b.providerPrepStatus && (
                              <p className="text-xs text-slate-500">
                                Preparation:{' '}
                                <strong className="text-[#0F2342]">
                                  {PROVIDER_PREP_LABELS[b.providerPrepStatus]}
                                </strong>
                                {b.providerPrepNotes ? ` — ${b.providerPrepNotes}` : ''}
                              </p>
                            )}
                          </div>
                          <div className="text-left sm:text-right space-y-1">
                            <StatusLabel status={b.status} />
                            <p className="font-mono text-base font-bold text-[#0F2342] tabular-nums">
                              {b.pricingType === 'quotation' && b.quotedAmount === 0
                                ? 'On quote'
                                : formatINR(b.quotedAmount)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {formatPricingTypeShort(b.pricingType)}
                              {(b.approvedAdditionalAmount || 0) > 0
                                ? ` (incl. ${formatINR(b.approvedAdditionalAmount!)} approved extras)`
                                : ''}
                            </p>
                          </div>
                        </div>

                        <CustomerRequirementsCard booking={b} compact />

                        {/* Stage 3: Customer Estimate Approval Panel */}
                        <CustomerEstimateApprovalPanel
                          booking={b}
                          onUpdated={loadData}
                          onNotify={showNotice}
                          onError={(msg) => setError(msg)}
                        />

                        {b.unresolvedReason && (
                          <NoticeBanner tone="warning">
                            <strong>Closed Unresolved:</strong> {b.unresolvedReason}
                          </NoticeBanner>
                        )}

                        {b.completionNotes && (
                          <p className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700">
                            <strong className="text-[#0F2342]">Completion note:</strong>{' '}
                            {b.completionNotes}
                          </p>
                        )}

                        {(b.beforePhotoUrl || b.afterPhotoUrl) && (
                          <div className="grid grid-cols-2 gap-3 max-w-md">
                            {b.beforePhotoUrl && (
                              <div className="overflow-hidden rounded-lg border border-slate-200">
                                <div className="aspect-[4/3]">
                                  <SafeImage src={b.beforePhotoUrl} alt="Before work" />
                                </div>
                                <p className="px-2 py-1 text-[11px] text-slate-500">Before</p>
                              </div>
                            )}
                            {b.afterPhotoUrl && (
                              <div className="overflow-hidden rounded-lg border border-slate-200">
                                <div className="aspect-[4/3]">
                                  <SafeImage src={b.afterPhotoUrl} alt="After work" />
                                </div>
                                <p className="px-2 py-1 text-[11px] text-slate-500">After</p>
                              </div>
                            )}
                          </div>
                        )}

                        <CompletionOtpCustomerPanel
                          booking={b}
                          onUpdated={loadData}
                          onNotify={showNotice}
                          onError={(msg) => setError(msg)}
                        />

                        <details className="border-t border-slate-100 pt-3 text-xs">
                          <summary className="cursor-pointer font-semibold text-slate-600 hover:text-[#0F2342]">
                            Status Timeline ({b.history.length})
                          </summary>
                          <ol className="mt-2 space-y-1.5 text-slate-600">
                            {b.history.map((h) => (
                              <li key={h.id} className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#0F2342]">{h.toStatus}</span>
                                <span aria-hidden="true">·</span>
                                <span>{h.changedByName}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  {formatDateTimeShort(h.changedAt)}
                                </span>
                                {h.note && <span className="text-slate-500">— {h.note}</span>}
                              </li>
                            ))}
                          </ol>
                        </details>

                        <div className="flex flex-wrap items-center gap-3 pt-1">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setActionsBooking(b)}
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            Chat & Actions
                          </Button>
                          {!['Completed', 'Cancelled', 'Rejected'].includes(b.status) && (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              onClick={() => handleCancelBooking(b.id)}
                            >
                              Cancel Booking
                            </Button>
                          )}
                          {b.status === 'Completed' && !b.review && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => setReviewBooking(b)}
                            >
                              <Star className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" />
                              Rate Service
                            </Button>
                          )}
                          {b.review && (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                              <span>
                                Your rating:{' '}
                                <strong className="text-[#0F2342]">{b.review.rating}/5</strong>
                                {b.review.comment ? ` — ${b.review.comment}` : ''}
                              </span>
                              {b.review.moderationStatus && (
                                <StatusLabel
                                  status={
                                    b.review.moderationStatus === 'pending'
                                      ? 'Pending'
                                      : b.review.moderationStatus === 'approved'
                                        ? 'Approved'
                                        : b.review.moderationStatus === 'hidden'
                                          ? 'Hidden'
                                          : 'Rejected'
                                  }
                                />
                              )}
                            </div>
                          )}
                        </div>
                      </SurfaceCard>
                    ))
                  )}
                </div>
              )}

              {tab === 'plans' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {catalog.plans.map((plan) => (
                      <SurfaceCard key={plan.id} className="flex flex-col">
                        <p className="text-xs font-semibold text-[#EA580C]">
                          {formatINR(plan.priceMin)}–{formatINR(plan.priceMax)}/mo range
                        </p>
                        <h3 className="mt-1 font-display text-xl font-bold text-[#0F2342]">
                          {plan.name}
                        </h3>
                        <p className="mt-1 text-sm text-slate-600">{plan.tagline}</p>
                        <p className="mt-4 font-mono text-2xl font-bold text-[#0F2342] tabular-nums">
                          {formatINR(plan.defaultMonthlyPrice)}
                          <span className="font-sans text-xs font-normal text-slate-500">
                            {' '}
                            / month
                          </span>
                        </p>
                        <ul className="mt-4 flex-1 space-y-2 text-xs text-slate-700">
                          {plan.features.map((f) => (
                            <li key={f}>• {f}</li>
                          ))}
                        </ul>
                        <Button
                          type="button"
                          variant="secondary"
                          className="mt-6 w-full"
                          disabled={data.properties.length === 0}
                          onClick={() => {
                            setSubPlanId(plan.id);
                            if (data.properties.length) setSubPropId(String(data.properties[0].id));
                          }}
                        >
                          Subscribe to {plan.name}
                        </Button>
                      </SurfaceCard>
                    ))}
                  </div>

                  <SurfaceCard padded={false} className="overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-3.5">
                      <h3 className="font-display text-sm font-bold text-[#0F2342]">
                        Your Subscriptions
                      </h3>
                    </div>
                    {data.subscriptions.length === 0 ? (
                      <p className="p-5 text-sm text-slate-500">No active subscriptions yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-50 text-xs text-slate-500">
                            <tr>
                              <th className="px-5 py-3 font-semibold">Plan</th>
                              <th className="px-5 py-3 font-semibold">Property</th>
                              <th className="px-5 py-3 font-semibold">Monthly Fee</th>
                              <th className="px-5 py-3 font-semibold">Next Due</th>
                              <th className="px-5 py-3 font-semibold">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {data.subscriptions.map((s) => (
                              <tr key={s.id}>
                                <td className="px-5 py-3 font-semibold text-[#0F2342]">
                                  {s.planName}
                                </td>
                                <td className="px-5 py-3 text-slate-600">{s.propertyLabel}</td>
                                <td className="px-5 py-3 font-mono tabular-nums">
                                  {formatINR(s.monthlyFee)}
                                </td>
                                <td className="px-5 py-3 font-mono text-xs">
                                  {formatDateShort(s.nextDueDate)}
                                </td>
                                <td className="px-5 py-3">
                                  <StatusLabel status={s.status} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </SurfaceCard>
                </div>
              )}

              {tab === 'inspections' && (
                <div className="space-y-5">
                  {data.inspections.length === 0 ? (
                    <EmptyState
                      title="No inspection reports yet"
                      description="Once a GharBondhu inspector completes a site visit, your photo-documented report will appear here."
                    />
                  ) : (
                    data.inspections.map((r) => <InspectionReportCard key={r.id} report={r} />)
                  )}
                </div>
              )}

              {tab === 'invoices' && (
                <div className="space-y-4">
                  <SurfaceCard className="flex flex-wrap items-center justify-between gap-4 text-sm">
                    <div>
                      <p className="font-semibold text-[#0F2342]">
                        Manual UPI / Cash Payment Verification
                      </p>
                      <p className="text-xs text-slate-600">
                        Pay via UPI to{' '}
                        <code className="font-mono font-semibold text-[#0F2342]">
                          {catalog.upiId}
                        </code>{' '}
                        ({catalog.upiMerchantName}) and submit your UTR reference below.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(catalog.upiId);
                        showNotice('UPI ID copied.');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy UPI ID
                    </Button>
                  </SurfaceCard>

                  {data.invoices.length === 0 ? (
                    <EmptyState
                      title="No invoices yet"
                      description="Invoices appear here when you book services or subscribe to a care plan."
                    />
                  ) : (
                    <div className="space-y-4">
                      {data.invoices.map((inv) => {
                        const linkedBooking = inv.bookingId
                          ? data.bookings.find((b) => b.id === inv.bookingId)
                          : null;
                        return (
                          <SurfaceCard key={inv.id} className="space-y-4">
                            <div className="flex flex-wrap items-start justify-between gap-4">
                              <div>
                                <p className="font-mono text-xs font-semibold text-slate-500">
                                  {inv.invoiceNumber} · Due {formatDateShort(inv.dueDate)}
                                </p>
                                <h3 className="font-display text-base font-bold text-[#0F2342] mt-0.5">
                                  {inv.description}
                                </h3>
                              </div>
                              <div className="text-left sm:text-right space-y-1">
                                <StatusLabel status={inv.status} />
                                <p className="font-mono text-lg font-bold text-[#0F2342] tabular-nums">
                                  {formatINR(inv.totalAmount)}
                                </p>
                              </div>
                            </div>

                            {linkedBooking && (
                              <ItemizedInvoiceBreakdown invoice={inv} booking={linkedBooking} />
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                              <span className="text-xs text-slate-500">
                                {inv.status === 'Paid' && inv.paidAt
                                  ? `Paid on ${formatDateShort(inv.paidAt)}`
                                  : inv.status === 'Verification Pending'
                                    ? 'Payment submitted — awaiting admin verification.'
                                    : 'Final payable amount matches latest approved scope.'}
                              </span>
                              {inv.status === 'Unpaid' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => setPayingInvoice(inv)}
                                >
                                  Submit Payment
                                </Button>
                              )}
                            </div>
                          </SurfaceCard>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'support' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <SurfaceCard className="lg:col-span-6">
                    <form onSubmit={handleComplaint} className="space-y-4">
                      <h2 className="font-display text-base font-bold text-[#0F2342]">
                        Raise a Support Request or Complaint
                      </h2>
                      <FormField label="Subject" htmlFor="sup-sub" required>
                        <input
                          id="sup-sub"
                          required
                          value={compSubject}
                          onChange={(e) => setCompSubject(e.target.value)}
                          placeholder="e.g. Question about an estimate or inspection report"
                          className={inputClassName}
                        />
                      </FormField>
                      <FormField label="Related Booking (Optional)" htmlFor="sup-bk">
                        <select
                          id="sup-bk"
                          value={compBookingId}
                          onChange={(e) => setCompBookingId(e.target.value)}
                          className={selectClassName}
                        >
                          <option value="">None</option>
                          {data.bookings.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.bookingCode} — {b.serviceName}
                            </option>
                          ))}
                        </select>
                      </FormField>
                      <FormField label="Details" htmlFor="sup-desc" required>
                        <textarea
                          id="sup-desc"
                          required
                          rows={4}
                          value={compDesc}
                          onChange={(e) => setCompDesc(e.target.value)}
                          placeholder="Describe your request clearly..."
                          className={textareaClassName}
                        />
                      </FormField>
                      <div className="flex flex-wrap items-center gap-3">
                        <Button type="submit" variant="secondary">
                          Submit Ticket
                        </Button>
                        <WhatsAppLink
                          phone={catalog.whatsappNumber}
                          message={`Hello GharBondhu Support, I am ${user.fullName} and need help with my property.`}
                          label="Message on WhatsApp"
                        />
                      </div>
                    </form>
                  </SurfaceCard>

                  <div className="lg:col-span-6 space-y-3">
                    <h2 className="font-display text-base font-bold text-[#0F2342]">Your Tickets</h2>
                    {data.complaints.length === 0 ? (
                      <SurfaceCard>
                        <p className="text-sm text-slate-500">No open support tickets.</p>
                      </SurfaceCard>
                    ) : (
                      data.complaints.map((c) => (
                        <SurfaceCard key={c.id} className="space-y-2">
                          <div className="flex items-start justify-between gap-4">
                            <h3 className="text-sm font-bold text-[#0F2342]">{c.subject}</h3>
                            <StatusLabel status={c.status} />
                          </div>
                          <p className="text-xs text-slate-600">{c.description}</p>
                          {c.adminResponse && (
                            <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700 border border-slate-100">
                              <strong>GharBondhu Response:</strong> {c.adminResponse}
                            </p>
                          )}
                        </SurfaceCard>
                      ))
                    )}
                  </div>
                </div>
              )}

              {tab === 'profile' && (
                <div className="space-y-6 max-w-2xl">
                  <SurfaceCard className="space-y-3">
                    <h2 className="font-display text-sm font-bold text-[#0F2342]">
                      Account Shortcuts
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {[
                        { id: 'properties' as CustomerTab, label: 'Properties', icon: Building2, count: data.properties.length },
                        { id: 'plans' as CustomerTab, label: 'Care Plans', icon: Repeat, count: data.subscriptions.length },
                        { id: 'inspections' as CustomerTab, label: 'Inspections', icon: ClipboardCheck, count: data.inspections.length },
                        { id: 'invoices' as CustomerTab, label: 'Invoices', icon: Receipt, count: data.invoices.length },
                      ].map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setTab(item.id)}
                            className="min-h-[56px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 py-2.5 text-left hover:border-[#0F2342] transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Icon className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
                              <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                                {item.count}
                              </span>
                            </div>
                            <p className="mt-1.5 text-xs font-semibold text-[#0F2342] truncate">
                              {item.label}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </SurfaceCard>

                  <SurfaceCard>
                    <form onSubmit={handleSaveProfile} className="space-y-4">
                      <h2 className="font-display text-lg font-bold text-[#0F2342]">
                        Customer Profile
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <FormField label="Full Name" htmlFor="pr-name">
                          <input
                            id="pr-name"
                            value={profName}
                            onChange={(e) => setProfName(e.target.value)}
                            className={inputClassName}
                          />
                        </FormField>
                        <FormField label="Phone" htmlFor="pr-phone">
                          <input
                            id="pr-phone"
                            value={profPhone}
                            onChange={(e) => setProfPhone(e.target.value)}
                            className={inputClassName}
                          />
                        </FormField>
                        <FormField label="City" htmlFor="pr-city">
                          <input
                            id="pr-city"
                            value={profCity}
                            onChange={(e) => setProfCity(e.target.value)}
                            className={inputClassName}
                          />
                        </FormField>
                        <FormField label="Pincode" htmlFor="pr-pin">
                          <input
                            id="pr-pin"
                            value={profPin}
                            onChange={(e) => setProfPin(e.target.value)}
                            className={`${inputClassName} font-mono`}
                          />
                        </FormField>
                      </div>
                      <FormField label="Mailing Address" htmlFor="pr-addr">
                        <input
                          id="pr-addr"
                          value={profAddr}
                          onChange={(e) => setProfAddr(e.target.value)}
                          className={inputClassName}
                        />
                      </FormField>
                      <FormField label="Local Emergency Contact" htmlFor="pr-emg">
                        <input
                          id="pr-emg"
                          value={profEmergency}
                          onChange={(e) => setProfEmergency(e.target.value)}
                          placeholder="Relative or caretaker name & phone"
                          className={inputClassName}
                        />
                      </FormField>
                      <Button type="submit" variant="secondary" className="min-h-[44px]">
                        Save Profile
                      </Button>
                    </form>
                  </SurfaceCard>

                  <CustomerPhoneLinkCard user={user} onUserUpdated={onUserUpdated} />

                  <SurfaceCard className="border-rose-200/80 space-y-3">
                    <h3 className="font-display text-base font-bold text-rose-900">
                      Account Deletion
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Permanently deactivate and anonymize your customer profile. Existing completed booking and invoice records are preserved for accounting and legal compliance.
                    </p>
                    <div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-[40px] border border-rose-200 text-rose-700 hover:bg-rose-50"
                        onClick={() => {
                          setDeleteAccountPassword('');
                          setDeleteAccountConfirm('');
                          setDeleteAccountReason('');
                          setShowDeleteAccount(true);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete My Account
                      </Button>
                    </div>
                  </SurfaceCard>
                </div>
              )}
            </>
          )}
        </div>
      </DashboardShell>

      {/* Add Property Modal */}
      <Modal open={showAddProperty} onClose={() => setShowAddProperty(false)} title="Add Property">
        <form onSubmit={handleAddProperty} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Property Name / Label" htmlFor="ap-label" required>
              <input
                id="ap-label"
                required
                value={propLabel}
                onChange={(e) => setPropLabel(e.target.value)}
                placeholder="e.g. Boiragimoth Family Home"
                className={inputClassName}
              />
            </FormField>
            <FormField label="Property Type" htmlFor="ap-type">
              <select
                id="ap-type"
                value={propType}
                onChange={(e) => setPropType(e.target.value as PropertyRecord['propertyType'])}
                className={selectClassName}
              >
                <option value="independent_house">Independent House</option>
                <option value="apartment">Apartment / Flat</option>
                <option value="duplex">Duplex</option>
                <option value="commercial">Commercial Space</option>
                <option value="vacant_plot">Vacant Plot</option>
              </select>
            </FormField>
            <FormField label="City" htmlFor="ap-city" required>
              <select
                id="ap-city"
                required
                value={propCityId}
                onChange={(e) => handlePropCityChange(e.target.value)}
                className={selectClassName}
              >
                {catalog.cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.stateName})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Service Area / Locality" htmlFor="ap-area">
              {selectedPropCity && selectedPropCity.areas.length > 0 ? (
                <select
                  id="ap-area"
                  value={propServiceAreaId}
                  onChange={(e) => handlePropAreaChange(e.target.value)}
                  className={selectClassName}
                >
                  <option value="">Select neighborhood...</option>
                  {selectedPropCity.areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} {a.pincodes.length ? `(${a.pincodes[0]})` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="ap-area"
                  required
                  value={propLocality}
                  onChange={(e) => setPropLocality(e.target.value)}
                  placeholder="Locality name"
                  className={inputClassName}
                />
              )}
            </FormField>
            <FormField label="Area (sq ft)" htmlFor="ap-sqft" required>
              <input
                id="ap-sqft"
                type="number"
                required
                min={100}
                value={propArea}
                onChange={(e) => setPropArea(e.target.value)}
                className={`${inputClassName} font-mono`}
              />
            </FormField>
            <FormField label="Bedrooms" htmlFor="ap-beds" required>
              <input
                id="ap-beds"
                type="number"
                required
                min={0}
                value={propBeds}
                onChange={(e) => setPropBeds(e.target.value)}
                className={`${inputClassName} font-mono`}
              />
            </FormField>
            <FormField label="Occupancy Status" htmlFor="ap-occ">
              <select
                id="ap-occ"
                value={propOcc}
                onChange={(e) => setPropOcc(e.target.value as PropertyRecord['occupancyStatus'])}
                className={selectClassName}
              >
                <option value="vacant">Vacant</option>
                <option value="rented">Rented</option>
                <option value="occupied_self">Self Occupied</option>
              </select>
            </FormField>
            <FormField label="Pincode" htmlFor="ap-pin" required>
              <input
                id="ap-pin"
                required
                pattern="\d{6}"
                value={propPin}
                onChange={(e) => setPropPin(e.target.value)}
                placeholder="6-digit PIN"
                className={`${inputClassName} font-mono`}
              />
            </FormField>
          </div>
          <FormField label="Street Address" htmlFor="ap-addr" required>
            <input
              id="ap-addr"
              required
              value={propAddr}
              onChange={(e) => setPropAddr(e.target.value)}
              placeholder="House no, road, landmark"
              className={inputClassName}
            />
          </FormField>
          <FormField label="Access / Key Notes" htmlFor="ap-notes">
            <textarea
              id="ap-notes"
              rows={2}
              value={propNotes}
              onChange={(e) => setPropNotes(e.target.value)}
              className={textareaClassName}
            />
          </FormField>
          <div className="flex items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {uploadingPhoto ? 'Uploading...' : 'Upload Property Photo'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePropPhoto}
                className="hidden"
              />
            </label>
            {propPhoto && <span className="text-xs text-emerald-700 font-medium">Photo attached</span>}
          </div>
          <Button type="submit" className="w-full">
            Save Property
          </Button>
        </form>
      </Modal>

      {/* Payment Modal */}
      <Modal
        open={Boolean(payingInvoice)}
        onClose={() => setPayingInvoice(null)}
        title={`Pay ${payingInvoice?.invoiceNumber || ''}`}
      >
        {payingInvoice && (
          <form onSubmit={handleSubmitPayment} className="space-y-4">
            <p className="text-sm text-slate-600">
              Amount due:{' '}
              <strong className="font-mono text-[#0F2342] tabular-nums">
                {formatINR(payingInvoice.totalAmount)}
              </strong>
            </p>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              UPI ID:{' '}
              <code className="font-mono font-semibold text-[#0F2342]">{catalog.upiId}</code> ·{' '}
              {catalog.upiMerchantName}
            </div>
            <FormField label="Payment Method" htmlFor="pay-method">
              <select
                id="pay-method"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                className={selectClassName}
              >
                <option value="upi_manual">UPI Transfer (Manual Verification)</option>
                <option value="cash">Cash Paid to Partner / Office</option>
              </select>
            </FormField>
            <FormField
              label={
                payMethod === 'upi_manual'
                  ? 'UPI UTR / Transaction Reference'
                  : 'Receipt / Handover Note'
              }
              htmlFor="pay-ref"
              required
            >
              <input
                id="pay-ref"
                required
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="e.g. 435012345678"
                className={`${inputClassName} font-mono`}
              />
            </FormField>
            <FormField label="Optional Note" htmlFor="pay-notes">
              <input
                id="pay-notes"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <Button type="submit" className="w-full">
              Submit for Verification
            </Button>
          </form>
        )}
      </Modal>

      {/* Subscription Modal */}
      <Modal
        open={Boolean(subPlanId)}
        onClose={() => setSubPlanId(null)}
        title="Start Monthly Care Plan"
      >
        <form onSubmit={handleSubscribe} className="space-y-4">
          <FormField label="Select Property" htmlFor="sub-prop">
            <select
              id="sub-prop"
              value={subPropId}
              onChange={(e) => setSubPropId(e.target.value)}
              className={selectClassName}
            >
              {data?.properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} ({p.city})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Payment Method" htmlFor="sub-method">
            <select
              id="sub-method"
              value={subMethod}
              onChange={(e) => setSubMethod(e.target.value as PaymentMethod)}
              className={selectClassName}
            >
              <option value="upi_manual">UPI (Verify Manually)</option>
              <option value="cash">Cash Collection</option>
            </select>
          </FormField>
          <FormField label="UPI UTR Reference (Optional now)" htmlFor="sub-ref">
            <input
              id="sub-ref"
              value={subRef}
              onChange={(e) => setSubRef(e.target.value)}
              placeholder="Pay later from Invoices or enter UTR now"
              className={`${inputClassName} font-mono`}
            />
          </FormField>
          <Button type="submit" variant="secondary" className="w-full">
            Request Plan Activation
          </Button>
        </form>
      </Modal>

      {/* Review Modal */}
      <Modal
        open={Boolean(reviewBooking)}
        onClose={() => setReviewBooking(null)}
        title="Rate Your Service"
      >
        <form onSubmit={handleSubmitReview} className="space-y-4">
          <div>
            <p className="text-xs font-semibold text-slate-700 mb-2">Rating</p>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setReviewRating(n)}
                  className={`rounded-lg border px-3.5 py-2 text-sm font-bold ${
                    reviewRating >= n
                      ? 'border-[#EA580C] bg-orange-50 text-[#EA580C]'
                      : 'border-slate-200 text-slate-400'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <FormField label="Feedback" htmlFor="rev-comment">
            <textarea
              id="rev-comment"
              rows={3}
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              className={textareaClassName}
            />
          </FormField>
          <Button type="submit" className="w-full">
            Submit Review
          </Button>
        </form>
      </Modal>

      <PublicProviderProfileModal
        providerId={previewProviderId}
        onClose={() => setPreviewProviderId(null)}
        onBookProvider={(serviceId, providerId) => {
          setBookServiceId(String(serviceId));
          setBookProviderId(String(providerId));
          setBookingStep(5);
        }}
      />

      {/* Edit Saved Property Modal */}
      <Modal
        open={Boolean(editingProperty)}
        onClose={() => setEditingProperty(null)}
        title="Edit Property"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingProperty) return;
            setEditPropSaving(true);
            setError('');
            try {
              await apiFetch(`/api/customer/properties/${editingProperty.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                  label: editPropLabel.trim(),
                  addressLine: editPropAddr.trim(),
                  pincode: editPropPin.trim(),
                  areaSqft: Number(editPropArea) || editingProperty.areaSqft,
                  occupancyStatus: editPropOcc,
                  notes: editPropNotes.trim(),
                }),
              });
              setEditingProperty(null);
              showNotice('Property updated.');
              await loadData();
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Unable to update property.');
            } finally {
              setEditPropSaving(false);
            }
          }}
          className="space-y-4"
        >
          <FormField label="Property Label" htmlFor="ep-label" required>
            <input
              id="ep-label"
              required
              value={editPropLabel}
              onChange={(e) => setEditPropLabel(e.target.value)}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Street Address" htmlFor="ep-addr" required>
            <input
              id="ep-addr"
              required
              value={editPropAddr}
              onChange={(e) => setEditPropAddr(e.target.value)}
              className={inputClassName}
            />
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Pincode" htmlFor="ep-pin" required>
              <input
                id="ep-pin"
                required
                value={editPropPin}
                onChange={(e) => setEditPropPin(e.target.value)}
                className={`${inputClassName} font-mono`}
              />
            </FormField>
            <FormField label="Area (sq ft)" htmlFor="ep-area">
              <input
                id="ep-area"
                type="number"
                min={100}
                value={editPropArea}
                onChange={(e) => setEditPropArea(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <FormField label="Occupancy" htmlFor="ep-occ">
              <select
                id="ep-occ"
                value={editPropOcc}
                onChange={(e) => setEditPropOcc(e.target.value as PropertyRecord['occupancyStatus'])}
                className={selectClassName}
              >
                <option value="vacant">Vacant</option>
                <option value="occupied_owner">Owner Occupied</option>
                <option value="occupied_tenant">Tenant Occupied</option>
              </select>
            </FormField>
          </div>
          <FormField label="Notes" htmlFor="ep-notes">
            <textarea
              id="ep-notes"
              rows={2}
              value={editPropNotes}
              onChange={(e) => setEditPropNotes(e.target.value)}
              className={textareaClassName}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditingProperty(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={editPropSaving}>
              {editPropSaving ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Property Confirmation Modal */}
      <Modal
        open={Boolean(deletingProperty)}
        onClose={() => setDeletingProperty(null)}
        title="Delete Saved Property"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Remove <strong className="text-[#0F2342]">{deletingProperty?.label}</strong> from your saved properties? Properties linked to active bookings cannot be removed.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDeletingProperty(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="navy"
              className="bg-rose-700 hover:bg-rose-800"
              disabled={deletePropBusy}
              onClick={async () => {
                if (!deletingProperty) return;
                setDeletePropBusy(true);
                setError('');
                try {
                  await apiFetch(`/api/customer/properties/${deletingProperty.id}`, {
                    method: 'DELETE',
                  });
                  setDeletingProperty(null);
                  showNotice('Property removed.');
                  await loadData();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to delete property.');
                } finally {
                  setDeletePropBusy(false);
                }
              }}
            >
              {deletePropBusy ? 'Deleting…' : 'Delete Property'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Self-Service Account Deletion Modal */}
      <Modal
        open={showDeleteAccount}
        onClose={() => setShowDeleteAccount(false)}
        title="Confirm Account Deletion"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setDeleteAccountBusy(true);
            setError('');
            try {
              await apiFetch('/api/auth/account/delete', {
                method: 'POST',
                body: JSON.stringify({
                  password: deleteAccountPassword || undefined,
                  confirmationText: deleteAccountConfirm,
                  reason: deleteAccountReason,
                }),
              });
              setShowDeleteAccount(false);
              onLogout();
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Unable to delete account.');
            } finally {
              setDeleteAccountBusy(false);
            }
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-600 leading-relaxed">
            This action permanently anonymizes your profile and signs you out across all devices. You must have no active bookings before deleting your account.
          </p>
          {(!user.authProvider || user.authProvider === 'password') && (
            <FormField label="Current Password" htmlFor="del-acc-pw" required>
              <input
                id="del-acc-pw"
                type="password"
                required
                autoComplete="current-password"
                value={deleteAccountPassword}
                onChange={(e) => setDeleteAccountPassword(e.target.value)}
                className={inputClassName}
              />
            </FormField>
          )}
          <FormField label='Type DELETE to confirm' htmlFor="del-acc-confirm" required>
            <input
              id="del-acc-confirm"
              type="text"
              required
              placeholder="DELETE"
              value={deleteAccountConfirm}
              onChange={(e) => setDeleteAccountConfirm(e.target.value)}
              className={`${inputClassName} font-mono`}
            />
          </FormField>
          <FormField label="Reason (optional)" htmlFor="del-acc-reason">
            <textarea
              id="del-acc-reason"
              rows={2}
              value={deleteAccountReason}
              onChange={(e) => setDeleteAccountReason(e.target.value)}
              className={textareaClassName}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setShowDeleteAccount(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="navy"
              className="bg-rose-700 hover:bg-rose-800"
              disabled={deleteAccountBusy || deleteAccountConfirm.trim().toUpperCase() !== 'DELETE'}
            >
              {deleteAccountBusy ? 'Deleting…' : 'Permanently Delete Account'}
            </Button>
          </div>
        </form>
      </Modal>

      {actionsBooking && (
        <BookingActionsDrawer
          open={Boolean(actionsBooking)}
          onClose={() => setActionsBooking(null)}
          bookingId={actionsBooking.id}
          bookingCode={actionsBooking.bookingCode}
          bookingStatus={actionsBooking.status}
          quotedAmount={actionsBooking.quotedAmount}
          userRole="customer"
          onChanged={() => void loadData()}
        />
      )}
    </>
  );
};
