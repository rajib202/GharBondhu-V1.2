import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Home,
  ShieldCheck,
  Star,
  User,
} from 'lucide-react';
import {
  MARKETPLACE_CATEGORIES,
  type CatalogResponse,
  type LocationPreference,
  type MarketplaceCategory,
  type SafeUser,
  type SearchSuggestionResponse,
  type ServiceRecord,
} from '../shared/types.ts';
import {
  searchCatalogProviders,
  searchCatalogServices,
} from '../shared/search.ts';
import { DEFAULT_SITE_CONTENT, type SiteContentConfig } from '../shared/siteConfig.ts';
import { apiFetch, formatINR } from '../lib/api.ts';
import { LanguageSwitcher, useI18n } from '../lib/i18n.tsx';
import { LiveSearchBar } from './LiveSearchBar.tsx';
import { LocationTriggerButton } from './LocationSelector.tsx';
import { PublicProviderProfileModal } from './PublicProviderProfileModal.tsx';
import {
  BrandMark,
  Button,
  CategoryCardSkeleton,
  CategoryTileCard,
  DemoModeNotice,
  ErrorBanner,
  MarketplaceEmptyState,
  Modal,
  ProviderCardSkeleton,
  ProviderMarketplaceCard,
  SafeImage,
  ServiceCardSkeleton,
  ServiceDetailModal,
  ServiceMarketplaceCard,
  WhatsAppLink,
} from './ui/index.ts';

interface LandingPageProps {
  catalog: CatalogResponse;
  siteConfig?: SiteContentConfig;
  geoNotice?: string;
  catalogLoading?: boolean;
  catalogError?: string;
  onRetryCatalog?: () => void;
  user: SafeUser | null;
  location: LocationPreference | null;
  onOpenLocationModal: () => void;
  onOpenCustomerAuth: (mode?: 'login' | 'register') => void;
  onOpenProviderRegister: () => void;
  onOpenProfessionalPortal: (role?: 'partner' | 'city_admin' | 'admin') => void;
  onOpenDashboard: () => void;
  onSelectServiceToBook: (serviceId: number, providerId?: number) => void;
  onOpenOnboarding?: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  catalog,
  siteConfig,
  geoNotice = '',
  catalogLoading = false,
  catalogError = '',
  onRetryCatalog,
  user,
  location,
  onOpenLocationModal,
  onOpenCustomerAuth,
  onOpenProviderRegister,
  onOpenProfessionalPortal,
  onOpenDashboard,
  onSelectServiceToBook,
  onOpenOnboarding,
}) => {
  const { t } = useI18n();
  const cms = siteConfig || catalog.siteConfig || DEFAULT_SITE_CONTENT;
  const categoryCarouselRef = useRef<HTMLDivElement>(null);

  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchResult, setSearchResult] = useState<SearchSuggestionResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [maxPriceFilter, setMaxPriceFilter] = useState<string>('');
  const [showAllServices, setShowAllServices] = useState(false);
  const [activeProviderId, setActiveProviderId] = useState<number | null>(null);
  const [inspectedService, setInspectedService] = useState<ServiceRecord | null>(null);
  const [helpSheetOpen, setHelpSheetOpen] = useState(false);
  const [openFaqId, setOpenFaqId] = useState<string | null>(cms.faqs[0]?.id ?? null);

  const [requestOpen, setRequestOpen] = useState(false);
  const [reqName, setReqName] = useState(user?.fullName || '');
  const [reqPhone, setReqPhone] = useState(user?.phone || '');
  const [reqCity, setReqCity] = useState(location?.cityName || '');
  const [reqArea, setReqArea] = useState(location?.serviceAreaName || '');
  const [reqService, setReqService] = useState('');
  const [reqNotes, setReqNotes] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqSuccess, setReqSuccess] = useState('');
  const [reqError, setReqError] = useState('');

  const orderedCategories = useMemo<MarketplaceCategory[]>(() => {
    const hidden = new Set(cms.hiddenCategories || []);
    const ordered = (cms.categoryOrder || []).filter((c) => MARKETPLACE_CATEGORIES.includes(c));
    MARKETPLACE_CATEGORIES.forEach((c) => {
      if (!ordered.includes(c)) ordered.push(c);
    });
    return ordered.filter((c) => !hidden.has(c));
  }, [cms.categoryOrder, cms.hiddenCategories]);

  const filteredServices = useMemo(() => {
    const base = submittedQuery.trim()
      ? searchResult
        ? searchResult.services
        : searchCatalogServices(catalog.services, submittedQuery, 24)
      : catalog.services;
    const maxP = maxPriceFilter ? Number(maxPriceFilter) : null;
    return base.filter((s) => {
      if (selectedCategory !== 'ALL' && s.category !== selectedCategory) return false;
      const effectivePrice = s.cityPrice ?? s.basePrice;
      if (maxP && s.pricingType !== 'quotation' && effectivePrice > maxP) return false;
      return true;
    });
  }, [catalog.services, submittedQuery, searchResult, selectedCategory, maxPriceFilter]);

  const visibleServices = useMemo(
    () => (showAllServices ? filteredServices : filteredServices.slice(0, 8)),
    [filteredServices, showAllServices]
  );

  const filteredProviders = useMemo(() => {
    const base = submittedQuery.trim()
      ? searchResult
        ? searchResult.providers
        : searchCatalogProviders(catalog.providers, submittedQuery, 12)
      : catalog.providers;
    if (selectedCategory === 'ALL') return base;
    return base.filter((p) =>
      catalog.services.some((s) => s.category === selectedCategory && p.serviceIds.includes(s.id))
    );
  }, [catalog.providers, catalog.services, submittedQuery, searchResult, selectedCategory]);

  const openAreaRequest = (prefillService = '') => {
    if (prefillService) setReqService(prefillService);
    setReqCity(location?.cityName || '');
    setReqArea(location?.serviceAreaName || '');
    setReqSuccess('');
    setReqError('');
    setHelpSheetOpen(false);
    setRequestOpen(true);
  };

  const scrollCategories = (direction: 'left' | 'right') => {
    const el = categoryCarouselRef.current;
    if (!el) return;
    el.scrollBy({ left: direction === 'left' ? -220 : 220, behavior: 'smooth' });
  };

  const handleSubmitSearch = (query: string, response: SearchSuggestionResponse | null) => {
    setSubmittedQuery(query);
    setSearchResult(response);
    if (query) {
      setShowAllServices(true);
      document.getElementById('services')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setSubmittedQuery('');
    setSearchResult(null);
  };

  const submitAreaRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setReqSubmitting(true);
    setReqError('');
    setReqSuccess('');
    try {
      await apiFetch('/api/service-area-requests', {
        method: 'POST',
        body: JSON.stringify({
          requesterName: reqName,
          requesterPhone: reqPhone,
          cityId: location?.cityId ?? null,
          cityName: reqCity || location?.cityName || 'Assam',
          serviceAreaId: location?.serviceAreaId ?? null,
          areaName: reqArea || 'My Neighborhood',
          serviceName: reqService || submittedQuery || 'Home Services',
          notes: reqNotes,
        }),
      });
      setReqSuccess(
        'Thank you! Your request has been logged. Our city team will contact you as coverage expands.'
      );
      setReqNotes('');
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setReqSubmitting(false);
    }
  };

  return (
    <div id="top" className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col pb-16 lg:pb-0">
      <DemoModeNotice dataMode={catalog.dataMode} />

      {/* Compact Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-6">
          <a href="#top" className="shrink-0 whitespace-nowrap" aria-label="GharBondhu Home">
            <BrandMark />
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#categories"
              className="hover:text-[#0F2342] transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.services')}
            </a>
            <a
              href="#providers"
              className="hover:text-[#0F2342] transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.providers')}
            </a>
            <a
              href="#plans"
              className="hover:text-[#0F2342] transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.plans')}
            </a>
            <a
              href="#how-it-works"
              className="hover:text-[#0F2342] transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.howItWorks')}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">
              <LanguageSwitcher compact />
            </div>
            {user ? (
              <Button
                type="button"
                variant="navy"
                size="sm"
                className="min-h-[40px]"
                onClick={onOpenDashboard}
              >
                {t('nav.dashboard')}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-[40px]"
                  onClick={() => onOpenCustomerAuth('login')}
                >
                  {t('nav.login')}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="min-h-[40px]"
                  onClick={() => onOpenCustomerAuth('register')}
                >
                  {t('nav.register')}
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Mobile-First Hero + Location Selector + Clean Single-Field Search (NO dropdown / NO popular chips) */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-4 pb-6 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-4 sm:space-y-5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2.5 flex-wrap">
                <LocationTriggerButton location={location} onClick={onOpenLocationModal} />
                <span className="hidden sm:inline text-xs font-medium text-slate-500">
                  {location
                    ? `${t('hero.serving')} ${location.cityName}${
                        location.serviceAreaName ? ` · ${location.serviceAreaName}` : ''
                      }`
                    : t('hero.servingDefault')}
                </span>
              </div>
              <div className="sm:hidden">
                <LanguageSwitcher compact />
              </div>
            </div>

            {geoNotice && (
              <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
                {geoNotice}
              </p>
            )}

            <p
              className="hidden sm:block text-xs font-semibold text-[#EA580C]"
              style={{ color: 'var(--gb-accent, #EA580C)' }}
            >
              {cms.heroEyebrow}
            </p>

            <h1
              className="hidden sm:block font-display text-4xl sm:text-5xl font-extrabold leading-[1.12] tracking-tight text-[#0F2342] text-balance"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              {cms.heroHeadline || t('hero.headline')}
            </h1>

            <p className="hidden sm:block max-w-2xl text-base text-slate-600 leading-relaxed">
              {cms.heroSubtitle || t('hero.subtitle')}
            </p>

            {/* Single Clean Search Input — NO dropdown, NO popular/recent lists below */}
            <LiveSearchBar
              value={searchInput}
              onChange={setSearchInput}
              location={location}
              searching={searching}
              onSearchingChange={setSearching}
              onSubmitSearch={handleSubmitSearch}
              onClearSearch={handleClearSearch}
            />

            {/* Quiet Trust Row (Desktop / Tablet) */}
            <div className="hidden sm:flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-slate-600">
              <span className="tabular-nums">
                {catalog.cities.length} {t('hero.trustCities')}
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>{t('hero.trustPros')}</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>{t('hero.trustPricing')}</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <WhatsAppLink
                phone={cms.contactPhone || catalog.whatsappNumber}
                message={`Hello GharBondhu${
                  location ? ` ${location.cityName}` : ''
                }, I would like to enquire about home services.`}
                label={t('hero.whatsappHelp')}
                className="font-semibold text-emerald-700 hover:underline"
              />
            </div>

            {!user && (
              <div className="hidden sm:flex pt-1 flex-wrap items-center gap-4 text-xs">
                <button
                  type="button"
                  onClick={onOpenProviderRegister}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#0F2342] hover:opacity-80 transition-opacity"
                  style={{ color: 'var(--gb-primary, #0F2342)' }}
                >
                  {t('nav.becomeProvider')}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span aria-hidden="true" className="text-slate-300">
                  |
                </span>
                <button
                  type="button"
                  onClick={() => onOpenProfessionalPortal('partner')}
                  className="font-medium text-slate-500 hover:text-[#0F2342] hover:underline"
                >
                  {t('nav.portalLogin')}
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 hidden lg:block">
            <div className="h-full min-h-[340px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              <SafeImage
                src={cms.heroImageUrl || '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg'}
                alt="Assam home cared for by verified GharBondhu professionals"
                loading="eager"
                className="h-full w-full object-cover"
                fallbackTitle="GharBondhu Home Services"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Visual Service Categories — ONE horizontal row on mobile with manual scroll arrows */}
      <section id="categories" className="mx-auto max-w-7xl w-full px-4 sm:px-6 pt-7 pb-6 sm:py-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
          <div>
            <p className="text-xs font-semibold text-[#EA580C]" style={{ color: 'var(--gb-accent, #EA580C)' }}>
              {t('cat.eyebrow')}
            </p>
            <h2
              className="mt-1 font-display text-xl sm:text-3xl font-bold tracking-tight text-[#0F2342]"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              {t('cat.title')} {location?.cityName || 'Assam'}
            </h2>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2">
            <div className="flex items-center gap-2">
              <select
                value={maxPriceFilter}
                onChange={(e) => setMaxPriceFilter(e.target.value)}
                className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                aria-label="Filter by maximum price"
              >
                <option value="">{t('cat.anyPrice')}</option>
                <option value="500">{t('cat.under500')}</option>
                <option value="1000">{t('cat.under1000')}</option>
                <option value="2000">{t('cat.under2000')}</option>
              </select>
              {selectedCategory !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('ALL')}
                  className="min-h-[40px] px-2 text-xs font-semibold text-[#EA580C] hover:underline whitespace-nowrap"
                  style={{ color: 'var(--gb-accent, #EA580C)' }}
                >
                  {t('cat.clearFilter')}
                </button>
              )}
            </div>
            {/* Manual Carousel Arrows (visible on mobile where row scrolls horizontally) */}
            <div className="flex sm:hidden items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => scrollCategories('left')}
                aria-label="Scroll categories left"
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 active:bg-slate-100"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => scrollCategories('right')}
                aria-label="Scroll categories right"
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 active:bg-slate-100"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4 sm:mt-6">
          {catalogLoading ? (
            <CategoryCardSkeleton count={4} />
          ) : (
            <div
              ref={categoryCarouselRef}
              className="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:gap-4"
            >
              {orderedCategories.map((cat) => {
                const active = selectedCategory === cat;
                const count = catalog.services.filter((s) => s.category === cat).length;
                return (
                  <CategoryTileCard
                    key={cat}
                    category={cat}
                    count={count}
                    active={active}
                    onClick={() => setSelectedCategory(active ? 'ALL' : cat)}
                  />
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Popular & Filtered Services — EXACTLY 2 columns on mobile */}
      <section id="services" className="mx-auto max-w-7xl w-full px-4 sm:px-6 pb-10 sm:pb-14">
        <div className="flex items-end justify-between gap-4 mb-4 sm:mb-5">
          <div className="min-w-0">
            <h2
              className="font-display text-lg sm:text-2xl font-bold text-[#0F2342] truncate"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              {submittedQuery
                ? `Search results for “${submittedQuery}”`
                : selectedCategory === 'ALL'
                  ? t('services.popular')
                  : selectedCategory.charAt(0) + selectedCategory.slice(1).toLowerCase()}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-2">
              <span>
                {location
                  ? `${t('services.cityRates')} ${location.cityName}${
                      location.serviceAreaName ? ` (${location.serviceAreaName})` : ''
                    }.`
                  : t('services.selectCityRates')}
              </span>
              {submittedQuery && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="font-semibold text-[#EA580C] hover:underline"
                  style={{ color: 'var(--gb-accent, #EA580C)' }}
                >
                  Clear search
                </button>
              )}
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
            {filteredServices.length} {t('services.availableCount')}
          </span>
        </div>

        {catalogError ? (
          <ErrorBanner
            message={catalogError}
            actionLabel={onRetryCatalog ? t('common.retry') : undefined}
            onAction={onRetryCatalog}
          />
        ) : catalogLoading || searching ? (
          <ServiceCardSkeleton count={4} />
        ) : filteredServices.length === 0 ? (
          <MarketplaceEmptyState
            title={
              submittedQuery || selectedCategory !== 'ALL' || maxPriceFilter
                ? t('booking.noServicesMatch')
                : t('services.emptyTitle')
            }
            description={
              submittedQuery || selectedCategory !== 'ALL' || maxPriceFilter
                ? t('booking.noServicesMatchDesc')
                : t('services.emptyDesc')
            }
            primaryLabel={t('cities.requestArea')}
            onPrimary={() => openAreaRequest(submittedQuery)}
            retryLabel={
              submittedQuery || selectedCategory !== 'ALL' || maxPriceFilter
                ? t('cat.clearFilter')
                : undefined
            }
            onRetry={() => {
              handleClearSearch();
              setSelectedCategory('ALL');
              setMaxPriceFilter('');
            }}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
              {visibleServices.map((svc) => (
                <ServiceMarketplaceCard
                  key={svc.id}
                  service={svc}
                  onBook={(chosen) => onSelectServiceToBook(chosen.id)}
                  onRequestArea={(chosen) => openAreaRequest(chosen.name)}
                  onInspect={(chosen) => setInspectedService(chosen)}
                />
              ))}
            </div>

            {filteredServices.length > 8 && (
              <div className="mt-6 flex justify-center">
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[44px]"
                  onClick={() => setShowAllServices((prev) => !prev)}
                >
                  {showAllServices
                    ? t('services.showLess')
                    : `${t('services.showAll')} (${filteredServices.length})`}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Recommended / Nearby Local Professionals (only shown with genuine backend data or explicit selected-city fallback) */}
      {(catalogLoading || filteredProviders.length > 0 || Boolean(location?.cityId)) && (
        <section id="providers" className="border-y border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-10 sm:py-14">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 mb-6">
              <div>
                <p className="text-xs font-semibold text-[#EA580C]">{t('providers.eyebrow')}</p>
                <h2 className="mt-1 font-display text-xl sm:text-3xl font-bold tracking-tight text-[#0F2342]">
                  {t('providers.title')}
                  {location ? ` · ${location.cityName}` : ''}
                </h2>
              </div>
              <button
                type="button"
                onClick={onOpenLocationModal}
                className="min-h-[40px] self-start sm:self-auto text-xs font-semibold text-[#0F2342] hover:text-[#EA580C] whitespace-nowrap"
              >
                {t('providers.changeCity')} →
              </button>
            </div>

            {catalogLoading ? (
              <ProviderCardSkeleton count={3} />
            ) : filteredProviders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-[#F8FAFC] p-6 sm:p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-[#0F2342]">{t('providers.emptyTitle')}</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">{t('providers.emptyDesc')}</p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    className="min-h-[44px]"
                    onClick={() => openAreaRequest()}
                  >
                    {t('cities.requestArea')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px]"
                    onClick={onOpenProviderRegister}
                  >
                    {t('nav.becomeProvider')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {filteredProviders.map((pro) => (
                  <ProviderMarketplaceCard
                    key={pro.id}
                    provider={pro}
                    location={location}
                    onViewProfile={(id) => setActiveProviderId(id)}
                    onBookProvider={(chosen) =>
                      onSelectServiceToBook(
                        chosen.serviceIds[0] || catalog.services[0]?.id,
                        chosen.id
                      )
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Active Cities Strip */}
      <section className="border-b border-slate-200 bg-[#F8FAFC]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3.5 flex items-center gap-2.5 overflow-x-auto">
          <span className="text-xs font-semibold text-slate-500 whitespace-nowrap shrink-0">
            {t('cities.active')}
          </span>
          {catalog.cities.map((c) => {
            const active = location?.cityId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={onOpenLocationModal}
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#0F2342] text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                {c.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => openAreaRequest()}
            className="min-h-[36px] text-xs font-semibold text-[#EA580C] hover:underline whitespace-nowrap shrink-0 ml-auto pl-3"
          >
            {t('cities.requestArea')} →
          </button>
        </div>
      </section>

      {/* Property Management Plans (desktop/tablet prominent; compact home on mobile) */}
      {cms.showPlansSection && (
        <section id="plans" className="hidden sm:block mx-auto max-w-7xl w-full px-4 sm:px-6 py-10 sm:py-14">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#EA580C]" style={{ color: 'var(--gb-accent, #EA580C)' }}>
              {t('plans.eyebrow')}
            </p>
            <h2
              className="mt-1 font-display text-xl sm:text-3xl font-bold tracking-tight text-[#0F2342]"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              {t('plans.title')}
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">{t('plans.subtitle')}</p>
          </div>

          <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
            {catalog.plans.map((plan) => (
              <div key={plan.id} className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col">
                <h3 className="font-display text-xl font-bold text-[#0F2342]" style={{ color: 'var(--gb-primary, #0F2342)' }}>
                  {plan.name}
                </h3>
                <p className="mt-1 text-sm text-slate-500">{plan.tagline}</p>
                <p className="mt-4 font-display text-3xl font-extrabold text-[#0F2342] tabular-nums" style={{ color: 'var(--gb-primary, #0F2342)' }}>
                  {formatINR(plan.defaultMonthlyPrice)}
                  <span className="text-sm font-medium text-slate-500"> {t('plans.perMonth')}</span>
                </p>
                <ul className="mt-5 space-y-2.5 text-sm text-slate-600 flex-1">
                  {plan.features.map((f, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-6">
                  <Button
                    type="button"
                    variant="navy"
                    size="lg"
                    fullWidth
                    className="min-h-[48px]"
                    style={{ backgroundColor: 'var(--gb-primary, #0F2342)' }}
                    onClick={() =>
                      user?.role === 'customer' ? onOpenDashboard() : onOpenCustomerAuth('register')
                    }
                  >
                    {t('plans.subscribeCta')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* How GharBondhu Works & Recent Approved Reviews (desktop/tablet) */}
      <section id="how-it-works" className="hidden sm:block border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-10 sm:py-14">
          <p className="text-xs font-semibold text-[#EA580C]" style={{ color: 'var(--gb-accent, #EA580C)' }}>
            {t('how.eyebrow')}
          </p>
          <h2
            className="mt-1 font-display text-xl sm:text-3xl font-bold tracking-tight text-[#0F2342]"
            style={{ color: 'var(--gb-primary, #0F2342)' }}
          >
            {t('how.title')}
          </h2>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {(cms.howSteps?.length ? cms.howSteps : DEFAULT_SITE_CONTENT.howSteps).map((item) => (
              <div key={item.step} className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-5">
                <span
                  className="font-mono text-xs font-bold text-[#EA580C] tabular-nums"
                  style={{ color: 'var(--gb-accent, #EA580C)' }}
                >
                  {item.step}
                </span>
                <h3 className="mt-2 font-display text-base font-bold text-[#0F2342]" style={{ color: 'var(--gb-primary, #0F2342)' }}>
                  {item.title}
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>

          {cms.showReviewsSection && catalog.recentReviews.length > 0 && (
            <div className="mt-10 sm:mt-12">
              <h3 className="font-display text-lg sm:text-xl font-bold text-[#0F2342] mb-4" style={{ color: 'var(--gb-primary, #0F2342)' }}>
                {t('reviews.title')}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {catalog.recentReviews.map((rev) => (
                  <div key={rev.id} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#0F2342]">
                        {rev.customerName} · {rev.cityName}
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700 tabular-nums">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                        {rev.rating}.0
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600 leading-relaxed">&ldquo;{rev.comment}&rdquo;</p>
                    <p className="mt-2 text-[11px] text-slate-400">
                      {rev.serviceName} · {rev.providerName}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* FAQs (managed via Super Admin Website CMS) */}
      {cms.faqs && cms.faqs.length > 0 && (
        <section id="faqs" className="border-t border-slate-200 bg-[#F8FAFC]">
          <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10 sm:py-12">
            <h2
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#0F2342] text-center"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              Frequently Asked Questions
            </h2>
            <div className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
              {cms.faqs.map((faq) => {
                const isOpen = openFaqId === faq.id;
                return (
                  <div key={faq.id}>
                    <button
                      type="button"
                      onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                      aria-expanded={isOpen}
                      className="w-full min-h-[48px] flex items-center justify-between gap-4 px-5 py-3.5 text-left text-sm font-semibold text-[#0F2342] hover:bg-slate-50 transition-colors"
                    >
                      <span>{faq.question}</span>
                      <ChevronDown
                        className={`h-4 w-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <p className="px-5 pb-4 text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {faq.answer}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Prominent Become a Service Provider Section (desktop/tablet; link remains in footer on mobile) */}
      <section className="hidden sm:block mx-auto max-w-7xl w-full px-4 sm:px-6 py-10 sm:py-14">
        <div
          className="rounded-2xl bg-[#0F2342] text-white p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center"
          style={{ backgroundColor: 'var(--gb-primary, #0F2342)' }}
        >
          <div className="lg:col-span-8 space-y-4">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-300">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {t('partnerCta.eyebrow')}
            </p>
            <h2 className="font-display text-xl sm:text-3xl font-bold text-balance">
              {cms.partnerCtaTitle || t('partnerCta.title')}
            </h2>
            <p className="text-sm text-slate-200 max-w-2xl leading-relaxed">
              {cms.partnerCtaBody || t('partnerCta.body')}
            </p>
            <div className="pt-2 flex flex-wrap gap-3">
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="min-h-[44px]"
                style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
                onClick={onOpenProviderRegister}
              >
                {t('partnerCta.registerBtn')}
              </Button>
              <button
                type="button"
                onClick={() => openAreaRequest()}
                className="min-h-[44px] rounded-lg border border-white/25 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/20 transition-colors"
              >
                {t('partnerCta.requestCityBtn')}
              </button>
            </div>
          </div>
          <div className="lg:col-span-4 hidden lg:block">
            <div className="aspect-[4/3] rounded-xl overflow-hidden border border-white/15">
              <SafeImage
                src="/src/assets/images/partner_property_care_1797656575296.jpg"
                alt="Verified GharBondhu service professional"
                className="h-full w-full object-cover"
                fallbackTitle="GharBondhu Partner Network"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Footer with Separate Partner & Staff Portal Link */}
      <footer className="mt-auto border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8 flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4">
            <BrandMark size="sm" />
            <span>{cms.footerTagline || t('brand.tagline')}</span>
            {cms.contactEmail && (
              <a href={`mailto:${cms.contactEmail}`} className="hover:text-[#0F2342] hover:underline">
                {cms.contactEmail}
              </a>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            {!user && (
              <>
                <button
                  type="button"
                  onClick={onOpenProviderRegister}
                  className="font-semibold text-[#0F2342] hover:opacity-80 whitespace-nowrap"
                  style={{ color: 'var(--gb-primary, #0F2342)' }}
                >
                  {t('nav.becomeProvider')}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenProfessionalPortal('partner')}
                  className="font-medium text-slate-600 hover:text-[#0F2342] hover:underline whitespace-nowrap"
                >
                  {t('nav.portalLogin')}
                </button>
              </>
            )}
            <WhatsAppLink
              phone={cms.contactPhone || catalog.whatsappNumber}
              message={`Hello GharBondhu team, I need assistance in ${location?.cityName || 'Assam'}.`}
              label={t('hero.whatsappHelp')}
            />
            {onOpenOnboarding && (
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="hover:text-[#0F2342] hover:underline whitespace-nowrap"
              >
                Welcome Guide
              </button>
            )}
            <span>
              © {new Date().getFullYear()} {t('footer.copyright')}
            </span>
          </div>
        </div>
      </footer>

      {/* Mobile 4-Item Bottom Navigation Bar */}
      <nav
        className="lg:hidden fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-white/95 backdrop-blur min-h-14 pb-[env(safe-area-inset-bottom)]"
        aria-label="Mobile quick navigation"
      >
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-[#EA580C]"
        >
          <Home className="h-5 w-5" aria-hidden="true" />
          <span>{t('mobileNav.home')}</span>
        </button>

        <button
          type="button"
          onClick={() => (user ? onOpenDashboard() : onOpenCustomerAuth('login'))}
          className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-600 hover:text-[#0F2342]"
        >
          <CalendarCheck2 className="h-5 w-5" aria-hidden="true" />
          <span>{t('mobileNav.bookings')}</span>
        </button>

        <button
          type="button"
          onClick={() => setHelpSheetOpen(true)}
          className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-600 hover:text-[#0F2342]"
        >
          <HelpCircle className="h-5 w-5" aria-hidden="true" />
          <span>{t('mobileNav.help')}</span>
        </button>

        <button
          type="button"
          onClick={() => (user ? onOpenDashboard() : onOpenCustomerAuth('login'))}
          className="min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-600 hover:text-[#0F2342]"
        >
          <User className="h-5 w-5" aria-hidden="true" />
          <span>{t('mobileNav.profile')}</span>
        </button>
      </nav>

      {/* Service Detail Modal */}
      <ServiceDetailModal
        service={inspectedService}
        providers={catalog.providers}
        location={location}
        onClose={() => setInspectedService(null)}
        onBook={(serviceId, providerId) => onSelectServiceToBook(serviceId, providerId)}
        onRequestArea={(serviceName) => openAreaRequest(serviceName)}
        onViewProvider={(providerId) => setActiveProviderId(providerId)}
      />

      {/* Public Provider Profile Modal */}
      <PublicProviderProfileModal
        providerId={activeProviderId}
        onClose={() => setActiveProviderId(null)}
        onBookProvider={(serviceId, providerId) => onSelectServiceToBook(serviceId, providerId)}
      />

      {/* Mobile Help Sheet Modal */}
      <Modal open={helpSheetOpen} onClose={() => setHelpSheetOpen(false)} title={t('mobileNav.help')}>
        <div className="space-y-4">
          <p className="text-sm text-slate-600 leading-relaxed">
            {t('hero.serving')}{' '}
            <strong className="text-[#0F2342]">{location?.cityName || 'Assam'}</strong>. Need help
            booking a home service or expanding coverage to your locality?
          </p>
          <div className="flex flex-col gap-2.5">
            <WhatsAppLink
              phone={catalog.whatsappNumber}
              message={`Hello GharBondhu team, I need assistance in ${location?.cityName || 'Assam'}.`}
              label={t('hero.whatsappHelp')}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-lg border border-emerald-600/30 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
            />
            <Button
              type="button"
              variant="secondary"
              className="min-h-[48px] w-full"
              onClick={() => openAreaRequest()}
            >
              {t('cities.requestArea')}
            </Button>
          </div>
          {!user && (
            <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setHelpSheetOpen(false);
                  onOpenProviderRegister();
                }}
                className="font-semibold text-[#0F2342] hover:text-[#EA580C]"
              >
                {t('nav.becomeProvider')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setHelpSheetOpen(false);
                  onOpenProfessionalPortal('partner');
                }}
                className="font-medium text-slate-500 hover:text-[#0F2342]"
              >
                {t('nav.portalLogin')}
              </button>
            </div>
          )}
        </div>
      </Modal>

      {/* Unavailable Service Area Request Modal */}
      <Modal open={requestOpen} onClose={() => setRequestOpen(false)} title={t('cities.requestArea')}>
        <form onSubmit={submitAreaRequest} className="space-y-4">
          <p className="text-xs text-slate-600">{t('services.emptyDesc')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-slate-700">
              {t('auth.fullName')}
              <input
                type="text"
                required
                value={reqName}
                onChange={(e) => setReqName(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              {t('auth.mobileNumber')}
              <input
                type="tel"
                required
                value={reqPhone}
                onChange={(e) => setReqPhone(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-slate-700">
              City
              <input
                type="text"
                required
                value={reqCity}
                onChange={(e) => setReqCity(e.target.value)}
                placeholder="e.g., Tinsukia"
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Area / Locality
              <input
                type="text"
                required
                value={reqArea}
                onChange={(e) => setReqArea(e.target.value)}
                placeholder="e.g., Borguri"
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
          <label className="block text-xs font-semibold text-slate-700">
            Service Needed
            <input
              type="text"
              required
              value={reqService}
              onChange={(e) => setReqService(e.target.value)}
              placeholder="e.g., Deep Cleaning, AC Servicing"
              className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-semibold text-slate-700">
            Notes (optional)
            <textarea
              rows={2}
              value={reqNotes}
              onChange={(e) => setReqNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          {reqError && <p className="text-xs text-rose-700">{reqError}</p>}
          {reqSuccess && (
            <p className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
              {reqSuccess}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            className="min-h-[48px]"
            disabled={reqSubmitting}
          >
            {reqSubmitting ? t('booking.submitting') : t('cities.requestArea')}
          </Button>
        </form>
      </Modal>
    </div>
  );
};
