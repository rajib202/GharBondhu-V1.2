import React from 'react';
import {
  Building2,
  Clock,
  ClipboardCheck,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Wrench,
} from 'lucide-react';
import type {
  LocationPreference,
  MarketplaceCategory,
  PublicProviderCard,
  ServiceRecord,
} from '../../shared/types.ts';
import { formatINR } from '../../lib/api.ts';
import { useI18n } from '../../lib/i18n.tsx';
import { Button } from './DesignSystem.tsx';
import { Modal, SafeImage } from './Primitives.tsx';

export function isProviderNearbyLocation(
  provider: PublicProviderCard,
  location: LocationPreference | null
): boolean {
  if (!location?.cityId || provider.cityId !== location.cityId) return false;
  if (location.serviceAreaName && provider.approvedAreaNames.length > 0) {
    return provider.approvedAreaNames.some(
      (a) => a.toLowerCase() === location.serviceAreaName?.toLowerCase()
    );
  }
  return true;
}

export const PricingLabel: React.FC<{
  pricingType: ServiceRecord['pricingType'];
  price: number;
  priceUnit?: string;
  compact?: boolean;
  className?: string;
}> = ({ pricingType, price, priceUnit, compact = false, className = '' }) => {
  const { t } = useI18n();

  if (pricingType === 'quotation' && price === 0) {
    return (
      <div className={`min-w-0 ${className}`}>
        <span className="block text-[11px] font-medium text-slate-500">
          {t('pricing.quotation')}
        </span>
        <span className="font-mono text-sm font-bold text-[#0F2342] tabular-nums">
          {t('pricing.onInspection')}
        </span>
      </div>
    );
  }

  const label =
    pricingType === 'minimum'
      ? t('pricing.startingFrom')
      : pricingType === 'quotation'
        ? t('pricing.quotation')
        : t('pricing.fixedRate');

  return (
    <div className={`min-w-0 ${className}`}>
      <span className="block text-[11px] font-medium text-slate-500">{label}</span>
      <span className="font-mono text-sm sm:text-base font-bold text-[#0F2342] tabular-nums">
        {formatINR(price)}
        {!compact && priceUnit ? (
          <span className="font-sans text-[11px] font-normal text-slate-500"> · {priceUnit}</span>
        ) : null}
      </span>
    </div>
  );
};

const CATEGORY_META: Record<
  MarketplaceCategory,
  {
    icon: React.ComponentType<{ className?: string }>;
    titleKey: 'cat.homeMaintenanceTitle' | 'cat.homeCleaningTitle' | 'cat.propertyCareTitle' | 'cat.otherServicesTitle';
    descKey: 'cat.homeMaintenanceDesc' | 'cat.homeCleaningDesc' | 'cat.propertyCareDesc' | 'cat.otherServicesDesc';
  }
> = {
  'HOME MAINTENANCE': {
    icon: Wrench,
    titleKey: 'cat.homeMaintenanceTitle',
    descKey: 'cat.homeMaintenanceDesc',
  },
  'HOME CLEANING': {
    icon: Sparkles,
    titleKey: 'cat.homeCleaningTitle',
    descKey: 'cat.homeCleaningDesc',
  },
  'PROPERTY MANAGEMENT': {
    icon: Building2,
    titleKey: 'cat.propertyCareTitle',
    descKey: 'cat.propertyCareDesc',
  },
  'OTHER SERVICES': {
    icon: ClipboardCheck,
    titleKey: 'cat.otherServicesTitle',
    descKey: 'cat.otherServicesDesc',
  },
};

export const CategoryTileCard: React.FC<{
  category: MarketplaceCategory;
  count: number;
  active: boolean;
  onClick: () => void;
}> = ({ category, count, active, onClick }) => {
  const { t } = useI18n();
  const meta = CATEGORY_META[category];
  const Icon = meta.icon;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-[44px] w-[148px] sm:w-auto shrink-0 sm:shrink snap-start rounded-xl border p-3.5 sm:p-5 text-left transition-colors duration-150 ${
        active
          ? 'border-[#0F2342] bg-[#0F2342] text-white'
          : 'border-slate-200 bg-white hover:border-slate-300'
      }`}
      style={
        active
          ? { backgroundColor: 'var(--gb-primary, #0F2342)', borderColor: 'var(--gb-primary, #0F2342)' }
          : undefined
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div
          className={`h-9 w-9 sm:h-10 sm:w-10 rounded-lg flex items-center justify-center shrink-0 ${
            active ? 'bg-white/15' : 'gb-theme-accent-soft bg-[#FFF7ED]'
          }`}
          style={{ color: active ? '#FFFFFF' : 'var(--gb-accent, #EA580C)' }}
        >
          <Icon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
        </div>
        <span
          className={`text-[11px] sm:text-xs font-medium tabular-nums whitespace-nowrap ${
            active ? 'text-white/80' : 'text-slate-500'
          }`}
        >
          {count} {t('cat.servicesCount')}
        </span>
      </div>
      <p
        className={`mt-2.5 sm:mt-3.5 font-display text-xs sm:text-base font-bold leading-snug line-clamp-2 ${
          active ? 'text-white' : 'text-[#0F2342]'
        }`}
        style={active ? undefined : { color: 'var(--gb-primary, #0F2342)' }}
      >
        {t(meta.titleKey)}
      </p>
      <p
        className={`hidden sm:block mt-1 text-xs leading-relaxed ${
          active ? 'text-white/80' : 'text-slate-500'
        }`}
      >
        {t(meta.descKey)}
      </p>
    </button>
  );
};

export const ServiceMarketplaceCard: React.FC<{
  service: ServiceRecord;
  onBook: (service: ServiceRecord) => void;
  onRequestArea: (service: ServiceRecord) => void;
  onInspect?: (service: ServiceRecord) => void;
}> = ({ service, onBook, onRequestArea, onInspect }) => {
  const { t, formatPricingShort } = useI18n();
  const price = service.cityPrice ?? service.basePrice;
  const unavailable = service.isAvailableInCity === false;

  return (
    <article className="min-w-0 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden transition-colors duration-150 hover:border-slate-300">
      <button
        type="button"
        onClick={() => (onInspect ? onInspect(service) : unavailable ? onRequestArea(service) : onBook(service))}
        className="text-left focus-visible:outline-none group min-w-0"
        aria-label={`${service.name} — ${t('services.viewDetails')}`}
      >
        <div className="aspect-[4/3] sm:aspect-[16/10] bg-slate-100 overflow-hidden">
          <SafeImage
            src={service.imageUrl}
            alt={service.name}
            fallbackTitle={service.name}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
        </div>
        <div className="px-2.5 sm:px-4 pt-2.5 sm:pt-3.5 pb-1.5 sm:pb-2">
          <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 truncate">
            {formatPricingShort(service.pricingType)}
            <span className="hidden sm:inline"> · {service.durationLabel}</span>
          </p>
          <h3
            className="mt-0.5 sm:mt-1 font-display text-[13px] sm:text-base font-bold text-[#0F2342] line-clamp-2 sm:line-clamp-1 leading-snug min-h-[2.2em] sm:min-h-0"
            style={{ color: 'var(--gb-primary, #0F2342)' }}
          >
            {service.name}
          </h3>
          <p className="hidden sm:line-clamp-2 mt-1 text-xs text-slate-600 leading-relaxed min-h-[2.25rem]">
            {service.summary}
          </p>
        </div>
      </button>

      <div className="mt-auto px-2.5 sm:px-4 pb-2.5 sm:pb-4 pt-2 sm:pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <PricingLabel pricingType={service.pricingType} price={price} compact />
        <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto">
          {onInspect && (
            <button
              type="button"
              onClick={() => onInspect(service)}
              className="hidden sm:inline-flex items-center justify-center min-h-[36px] px-2.5 text-xs font-semibold text-slate-600 hover:text-[#0F2342] transition-colors"
            >
              {t('services.viewDetails')}
            </button>
          )}
          {unavailable ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-[38px] sm:min-h-[40px] w-full sm:w-auto text-xs"
              onClick={() => onRequestArea(service)}
            >
              {t('services.requestArea')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="navy"
              size="sm"
              className="min-h-[38px] sm:min-h-[40px] w-full sm:w-auto text-xs"
              style={{ backgroundColor: 'var(--gb-primary, #0F2342)' }}
              onClick={() => onBook(service)}
            >
              {t('services.book')}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
};

export const ProviderMarketplaceCard: React.FC<{
  provider: PublicProviderCard;
  location: LocationPreference | null;
  onViewProfile: (providerId: number) => void;
  onBookProvider: (provider: PublicProviderCard) => void;
}> = ({ provider, location, onViewProfile, onBookProvider }) => {
  const { t } = useI18n();
  const nearby = isProviderNearbyLocation(provider, location);

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col gap-3 transition-colors duration-150 hover:border-slate-300">
      <div className="flex items-start gap-3">
        <div className="h-14 w-14 rounded-xl overflow-hidden shrink-0 bg-slate-100">
          <SafeImage
            src={provider.profilePhotoUrl}
            alt={provider.fullName}
            fallbackTitle={provider.fullName[0]}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-bold text-[#0F2342] truncate">
              {provider.fullName}
            </h3>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 shrink-0 tabular-nums">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
              {provider.ratingCount > 0
                ? `${provider.ratingAvg.toFixed(1)} (${provider.ratingCount})`
                : t('providers.newProvider')}
            </span>
          </div>
          <p className="text-xs font-medium text-[#EA580C] truncate">{provider.primarySkill}</p>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-1.5">
            {nearby && location ? (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t('providers.nearbyLabel')}
              </span>
            ) : null}
            {nearby && location ? <span aria-hidden="true">·</span> : null}
            <span>{provider.cityName}</span>
            <span aria-hidden="true">·</span>
            <span>
              {provider.experienceYears} {t('providers.yrsExp')}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {provider.completedJobs} {t('providers.jobsDone')}
            </span>
          </p>
        </div>
      </div>

      {provider.bio && (
        <p className="hidden sm:line-clamp-2 text-xs text-slate-600 leading-relaxed">
          {provider.bio}
        </p>
      )}

      <p className="text-xs text-slate-500 truncate">
        <span className="font-medium text-slate-700">{t('providers.approvedAreas')}</span>{' '}
        {provider.approvedAreaNames.slice(0, 3).join(', ') || provider.cityName}
      </p>

      <div className="mt-auto pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onViewProfile(provider.id)}
          className="min-h-[40px] px-1 text-xs font-semibold text-[#0F2342] hover:text-[#EA580C] transition-colors whitespace-nowrap"
        >
          {t('providers.viewProfile')}
        </button>
        <Button
          type="button"
          variant="navy"
          size="sm"
          className="min-h-[40px]"
          onClick={() => onBookProvider(provider)}
        >
          {t('providers.bookProvider')}
        </Button>
      </div>
    </article>
  );
};

export const ServiceDetailModal: React.FC<{
  service: ServiceRecord | null;
  providers: PublicProviderCard[];
  location: LocationPreference | null;
  onClose: () => void;
  onBook: (serviceId: number, providerId?: number) => void;
  onRequestArea: (serviceName: string) => void;
  onViewProvider: (providerId: number) => void;
}> = ({
  service,
  providers,
  location,
  onClose,
  onBook,
  onRequestArea,
  onViewProvider,
}) => {
  const { t, formatPricingShort } = useI18n();

  if (!service) return null;

  const price = service.cityPrice ?? service.basePrice;
  const unavailable = service.isAvailableInCity === false;
  const matchingPros = providers.filter((p) => p.serviceIds.includes(service.id)).slice(0, 3);

  const policyText =
    service.pricingType === 'fixed'
      ? t('pricing.partsSeparateNote')
      : service.pricingType === 'minimum'
        ? t('pricing.minimumNote')
        : t('pricing.quotationNote');

  return (
    <Modal open={Boolean(service)} onClose={onClose} title={service.name} maxWidth="max-w-2xl">
      <div className="space-y-5">
        <div className="aspect-[16/9] rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
          <SafeImage src={service.imageUrl} alt={service.name} fallbackTitle={service.name} />
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{formatPricingShort(service.pricingType)}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {service.durationLabel}
              </span>
              {location?.cityName ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{location.cityName}</span>
                </>
              ) : null}
            </div>
            <p className="text-sm text-slate-600 leading-relaxed pt-1">
              {service.description || service.summary}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] px-4 py-3 shrink-0">
            <PricingLabel
              pricingType={service.pricingType}
              price={price}
              priceUnit={service.priceUnit}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 space-y-1.5">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F2342]">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            {t('services.pricingTransparencyTitle')}
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">{policyText}</p>
        </div>

        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-[#0F2342]">
            {t('services.verifiedProsOffering')} {location?.cityName || 'Assam'}
          </p>
          {matchingPros.length === 0 ? (
            <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 px-3.5 py-3">
              {t('services.noProsForService')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {matchingPros.map((pro) => (
                <div
                  key={pro.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0F2342] truncate">{pro.fullName}</p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {pro.primarySkill} ·{' '}
                      {pro.ratingCount > 0 ? `${pro.ratingAvg.toFixed(1)} ★` : t('providers.newProvider')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onViewProvider(pro.id);
                      }}
                      className="text-xs font-semibold text-slate-600 hover:text-[#0F2342] px-2 py-1"
                    >
                      {t('providers.viewProfile')}
                    </button>
                    {!unavailable && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          onClose();
                          onBook(service.id, pro.id);
                        }}
                      >
                        {t('services.book')}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pt-2 flex justify-end">
          {unavailable ? (
            <Button
              type="button"
              variant="primary"
              className="min-h-[44px] w-full sm:w-auto sm:min-w-[180px]"
              style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
              onClick={() => {
                onClose();
                onRequestArea(service.name);
              }}
            >
              {t('services.requestArea')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              className="min-h-[44px] w-full sm:w-auto sm:min-w-[180px]"
              style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
              onClick={() => {
                onClose();
                onBook(service.id);
              }}
            >
              {t('services.book')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};

export const MarketplaceEmptyState: React.FC<{
  title: string;
  description: string;
  primaryLabel?: string;
  onPrimary?: () => void;
  retryLabel?: string;
  onRetry?: () => void;
}> = ({ title, description, primaryLabel, onPrimary, retryLabel, onRetry }) => (
  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 sm:p-8 text-center space-y-3">
    <p className="font-display text-base font-semibold text-[#0F2342]">{title}</p>
    <p className="text-sm text-slate-500 max-w-md mx-auto">{description}</p>
    {(onPrimary || onRetry) && (
      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        {primaryLabel && onPrimary && (
          <Button type="button" variant="primary" size="sm" className="min-h-[44px]" onClick={onPrimary}>
            {primaryLabel}
          </Button>
        )}
        {retryLabel && onRetry && (
          <Button type="button" variant="secondary" size="sm" className="min-h-[44px]" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {retryLabel}
          </Button>
        )}
      </div>
    )}
  </div>
);
