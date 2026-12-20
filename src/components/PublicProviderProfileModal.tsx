import React, { useEffect, useState } from 'react';
import { Calendar, MapPin, ShieldCheck, Star } from 'lucide-react';
import type { PublicProviderProfile } from '../shared/types.ts';
import { apiFetch, formatDateShort } from '../lib/api.ts';
import { useI18n } from '../lib/i18n.tsx';
import {
  Button,
  ErrorBanner,
  Modal,
  PricingLabel,
  ProviderProfileSkeleton,
  SafeImage,
} from './ui/index.ts';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface PublicProviderProfileModalProps {
  providerId: number | null;
  onClose: () => void;
  onBookProvider: (serviceId: number, providerId: number) => void;
}

export const PublicProviderProfileModal: React.FC<PublicProviderProfileModalProps> = ({
  providerId,
  onClose,
  onBookProvider,
}) => {
  const { t, formatPricingShort } = useI18n();
  const [profile, setProfile] = useState<PublicProviderProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!providerId) {
      setProfile(null);
      setError('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    apiFetch<{ provider: PublicProviderProfile }>(`/api/providers/${providerId}`)
      .then((res) => {
        if (!cancelled) setProfile(res.provider);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load provider profile.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [providerId, retryTick]);

  return (
    <Modal
      open={Boolean(providerId)}
      onClose={onClose}
      title={profile ? profile.fullName : t('providers.viewProfile')}
      maxWidth="max-w-2xl"
    >
      {loading && <ProviderProfileSkeleton />}

      {!loading && error && (
        <ErrorBanner
          message={error}
          actionLabel={t('common.retry')}
          onAction={() => setRetryTick((n) => n + 1)}
        />
      )}

      {!loading && !error && profile && (
        <div className="space-y-6">
          {/* Header summary */}
          <div className="flex flex-col sm:flex-row gap-4 items-start">
            <div className="h-20 w-20 rounded-xl overflow-hidden bg-slate-100 shrink-0">
              <SafeImage
                src={profile.profilePhotoUrl}
                alt={profile.fullName}
                fallbackTitle={profile.fullName[0]}
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('providers.verified')}
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 tabular-nums">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                  {profile.ratingCount > 0
                    ? `${profile.ratingAvg.toFixed(1)} (${profile.ratingCount})`
                    : t('providers.newProvider')}
                </span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{profile.availabilityStatus}</span>
              </div>
              <h3 className="font-display text-xl font-bold text-[#0F2342]">{profile.fullName}</h3>
              <p className="text-sm font-medium text-[#EA580C]">{profile.primarySkill}</p>
              <p className="text-xs text-slate-500 tabular-nums">
                {profile.cityName} · {profile.experienceYears} {t('providers.yrsExp')} · {profile.completedJobs}{' '}
                {t('providers.jobsDone')}
              </p>
            </div>
          </div>

          {profile.bio && (
            <p className="text-sm text-slate-600 leading-relaxed">{profile.bio}</p>
          )}

          {/* Service Areas & Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-y border-slate-100 py-4 text-xs">
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1.5 font-semibold text-[#0F2342]">
                <MapPin className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" />
                {t('providers.approvedAreas')}
              </p>
              <p className="text-slate-600">
                {profile.approvedAreaNames.length > 0
                  ? profile.approvedAreaNames.join(', ')
                  : profile.cityName}
              </p>
            </div>
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1.5 font-semibold text-[#0F2342]">
                <Calendar className="h-3.5 w-3.5 text-[#EA580C]" aria-hidden="true" />
                {t('providers.availability')}
              </p>
              <p className="text-slate-600 tabular-nums">{profile.workingHours}</p>
              {profile.availabilitySlots.length > 0 && (
                <p className="text-slate-500">
                  {profile.availabilitySlots
                    .filter((s) => s.isAvailable)
                    .map((s) => DAY_NAMES[s.dayOfWeek])
                    .join(', ') || 'Schedule updated per request'}
                </p>
              )}
            </div>
          </div>

          {/* Genuine Services & Pricing */}
          <div className="space-y-2.5">
            <h4 className="font-display text-sm font-bold text-[#0F2342]">
              {t('providers.servicesAndPricing')}
            </h4>
            {profile.servicesOffered.length === 0 ? (
              <p className="text-xs text-slate-500">No active services listed right now.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {profile.servicesOffered.map((svc) => (
                  <div
                    key={svc.serviceId}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#0F2342]">{svc.serviceName}</p>
                      <p className="text-xs text-slate-500">
                        {formatPricingShort(svc.pricingType)} · {svc.priceUnit}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <PricingLabel
                        pricingType={svc.pricingType}
                        price={svc.price}
                        compact
                        className="text-right"
                      />
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-[40px]"
                        onClick={() => {
                          onClose();
                          onBookProvider(svc.serviceId, profile.id);
                        }}
                      >
                        {t('services.book')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Genuine Approved Reviews */}
          <div className="space-y-2.5">
            <h4 className="font-display text-sm font-bold text-[#0F2342]">
              {t('providers.reviews')}
            </h4>
            {profile.reviews.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
                {t('providers.noReviewsYet')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {profile.reviews.map((rev) => (
                  <div key={rev.id} className="rounded-xl border border-slate-200 p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#0F2342]">
                        {rev.customerName} · {rev.cityName}
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700 tabular-nums">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                        {rev.rating}.0
                      </span>
                    </div>
                    {rev.comment && <p className="text-xs text-slate-600 leading-relaxed">{rev.comment}</p>}
                    <p className="text-[11px] text-slate-400">
                      {rev.serviceName} · {formatDateShort(rev.createdAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <Button type="button" variant="secondary" onClick={onClose} className="min-h-[44px]">
              {t('providers.closeProfile')}
            </Button>
            {profile.servicesOffered.length > 0 && (
              <Button
                type="button"
                variant="primary"
                className="min-h-[44px]"
                onClick={() => {
                  onClose();
                  onBookProvider(profile.servicesOffered[0].serviceId, profile.id);
                }}
              >
                {t('providers.bookProvider')}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};
