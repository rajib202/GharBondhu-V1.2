import React from 'react';

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`gb-skeleton rounded-lg ${className}`} aria-hidden="true" />
);

export const CategoryCardSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div
    className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
    aria-busy="true"
    aria-label="Loading service categories"
  >
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <SkeletonBlock className="h-10 w-10 rounded-lg shrink-0" />
          <SkeletonBlock className="h-3 w-14" />
        </div>
        <SkeletonBlock className="h-4 w-3/4" />
        <SkeletonBlock className="hidden sm:block h-3 w-full" />
      </div>
    ))}
  </div>
);

export const ServiceCardSkeleton: React.FC<{ count?: number; columnsClass?: string }> = ({
  count = 4,
  columnsClass = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5',
}) => (
  <div className={columnsClass} aria-busy="true" aria-label="Loading services">
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="aspect-[16/10] w-full gb-skeleton" aria-hidden="true" />
        <div className="p-4 space-y-2.5 flex-1 flex flex-col">
          <SkeletonBlock className="h-3 w-28" />
          <SkeletonBlock className="h-5 w-4/5" />
          <SkeletonBlock className="h-3.5 w-full" />
          <div className="mt-auto pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
            <SkeletonBlock className="h-4 w-24" />
            <SkeletonBlock className="h-9 w-24 rounded-lg" />
          </div>
        </div>
      </div>
    ))}
  </div>
);

export const ProviderCardSkeleton: React.FC<{ count?: number; columnsClass?: string }> = ({
  count = 3,
  columnsClass = 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5',
}) => (
  <div className={columnsClass} aria-busy="true" aria-label="Loading verified providers">
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-3.5"
      >
        <div className="flex items-start gap-3">
          <SkeletonBlock className="h-14 w-14 rounded-xl shrink-0" />
          <div className="flex-1 space-y-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <SkeletonBlock className="h-4 w-32" />
              <SkeletonBlock className="h-3.5 w-12" />
            </div>
            <SkeletonBlock className="h-3 w-24" />
            <SkeletonBlock className="h-3 w-40" />
          </div>
        </div>
        <SkeletonBlock className="h-3 w-5/6" />
        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
          <SkeletonBlock className="h-4 w-20" />
          <SkeletonBlock className="h-9 w-28 rounded-lg" />
        </div>
      </div>
    ))}
  </div>
);

export const SearchDropdownSkeleton: React.FC = () => (
  <div className="p-3 space-y-3" aria-busy="true" aria-label="Searching catalog">
    <div className="space-y-1.5">
      <SkeletonBlock className="h-3 w-24 mx-2" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center justify-between gap-3 px-2.5 py-2">
          <div className="space-y-1.5 flex-1">
            <SkeletonBlock className="h-4 w-44" />
            <SkeletonBlock className="h-3 w-32" />
          </div>
          <SkeletonBlock className="h-4 w-20 shrink-0" />
        </div>
      ))}
    </div>
    <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
      <SkeletonBlock className="h-3 w-28 mx-2" />
      <div className="flex items-center justify-between gap-3 px-2.5 py-2">
        <div className="space-y-1.5 flex-1">
          <SkeletonBlock className="h-4 w-36" />
          <SkeletonBlock className="h-3 w-28" />
        </div>
        <SkeletonBlock className="h-3.5 w-12 shrink-0" />
      </div>
    </div>
  </div>
);

export const ProviderProfileSkeleton: React.FC = () => (
  <div className="space-y-6" aria-busy="true" aria-label="Loading provider profile">
    <div className="flex flex-col sm:flex-row gap-4 items-start">
      <SkeletonBlock className="h-20 w-20 rounded-xl shrink-0" />
      <div className="flex-1 space-y-2 w-full">
        <SkeletonBlock className="h-3.5 w-44" />
        <SkeletonBlock className="h-6 w-52" />
        <SkeletonBlock className="h-4 w-36" />
        <SkeletonBlock className="h-3 w-56" />
      </div>
    </div>
    <SkeletonBlock className="h-10 w-full" />
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-y border-slate-100 py-4">
      <div className="space-y-2">
        <SkeletonBlock className="h-3.5 w-28" />
        <SkeletonBlock className="h-3.5 w-44" />
      </div>
      <div className="space-y-2">
        <SkeletonBlock className="h-3.5 w-32" />
        <SkeletonBlock className="h-3.5 w-36" />
      </div>
    </div>
    <div className="space-y-2">
      <SkeletonBlock className="h-4 w-36" />
      <div className="rounded-xl border border-slate-200 divide-y divide-slate-100">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="space-y-1.5">
              <SkeletonBlock className="h-4 w-40" />
              <SkeletonBlock className="h-3 w-28" />
            </div>
            <div className="flex items-center gap-3">
              <SkeletonBlock className="h-4 w-20" />
              <SkeletonBlock className="h-8 w-20 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const BookingsListSkeleton: React.FC<{ count?: number }> = ({ count = 3 }) => (
  <div className="space-y-4" aria-busy="true" aria-label="Loading bookings">
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-[200px]">
            <SkeletonBlock className="h-3 w-48" />
            <SkeletonBlock className="h-5 w-56" />
            <SkeletonBlock className="h-3.5 w-64" />
          </div>
          <div className="space-y-2 sm:items-end flex flex-col">
            <SkeletonBlock className="h-4 w-24" />
            <SkeletonBlock className="h-5 w-20" />
          </div>
        </div>
        <div className="border-t border-slate-100 pt-3 flex items-center justify-between gap-3">
          <SkeletonBlock className="h-3.5 w-32" />
          <SkeletonBlock className="h-9 w-28 rounded-lg" />
        </div>
      </div>
    ))}
  </div>
);

export const BookingStepSkeleton: React.FC<{ variant: 'services' | 'slots' | 'providers' | 'summary' }> = ({
  variant,
}) => {
  if (variant === 'services') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" aria-busy="true" aria-label="Loading services">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <div className="flex justify-between gap-3">
              <SkeletonBlock className="h-4 w-40" />
              <SkeletonBlock className="h-4 w-24" />
            </div>
            <SkeletonBlock className="h-3 w-32" />
          </div>
        ))}
      </div>
    );
  }
  if (variant === 'slots') {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading slots">
        <div className="flex gap-2 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-14 w-24 rounded-xl shrink-0" />
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-11 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }
  if (variant === 'providers') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" aria-busy="true" aria-label="Loading providers">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-xl border border-slate-200 bg-white p-4 flex gap-3">
            <SkeletonBlock className="h-12 w-12 rounded-xl shrink-0" />
            <div className="flex-1 space-y-2">
              <SkeletonBlock className="h-4 w-36" />
              <SkeletonBlock className="h-3 w-44" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3" aria-busy="true" aria-label="Loading price summary">
      <SkeletonBlock className="h-4 w-36" />
      <SkeletonBlock className="h-6 w-56" />
      <SkeletonBlock className="h-12 w-full" />
    </div>
  );
};

export const CustomerDashboardSkeleton: React.FC = () => (
  <div className="space-y-6" aria-busy="true" aria-label="Loading customer portal">
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SkeletonBlock className="h-9 w-44 rounded-lg" />
        <SkeletonBlock className="h-5 w-24" />
      </div>
      <SkeletonBlock className="h-12 w-full rounded-xl" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} className="h-16 rounded-xl" />
        ))}
      </div>
    </div>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5">
          <SkeletonBlock className="h-3.5 w-24" />
          <SkeletonBlock className="h-7 w-16" />
        </div>
      ))}
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <SkeletonBlock className="h-5 w-40" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-2 border-t border-slate-100">
            <div className="space-y-1.5 flex-1">
              <SkeletonBlock className="h-4 w-44" />
              <SkeletonBlock className="h-3 w-56" />
            </div>
            <SkeletonBlock className="h-5 w-20" />
          </div>
        ))}
      </div>
      <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <SkeletonBlock className="h-5 w-36" />
        {[0, 1, 2].map((i) => (
          <SkeletonBlock key={i} className="h-16 w-full rounded-lg" />
        ))}
      </div>
    </div>
  </div>
);

export const HomeScreenSkeleton: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] flex flex-col" aria-busy="true" aria-label="Loading GharBondhu marketplace">
    <header className="border-b border-slate-200 bg-white h-14 sm:h-16 flex items-center">
      <div className="mx-auto max-w-7xl w-full px-4 sm:px-6 flex items-center justify-between gap-4">
        <SkeletonBlock className="h-6 w-28" />
        <div className="hidden md:flex items-center gap-6">
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-4 w-16" />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-8 w-20 rounded-lg" />
          <SkeletonBlock className="h-8 w-20 rounded-lg" />
        </div>
      </div>
    </header>

    <main className="mx-auto max-w-7xl w-full px-4 sm:px-6 py-6 sm:py-12 space-y-10">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 space-y-4">
          <SkeletonBlock className="h-9 w-48 rounded-lg" />
          <SkeletonBlock className="h-10 sm:h-12 w-full max-w-xl" />
          <SkeletonBlock className="h-5 w-4/5 max-w-lg" />
          <SkeletonBlock className="h-14 w-full rounded-xl" />
          <div className="flex gap-2 pt-1">
            {[0, 1, 2, 3].map((i) => (
              <SkeletonBlock key={i} className="h-8 w-24 rounded-lg" />
            ))}
          </div>
        </div>
        <div className="lg:col-span-5 hidden lg:block">
          <SkeletonBlock className="h-[340px] w-full rounded-xl" />
        </div>
      </div>

      <div className="space-y-4">
        <SkeletonBlock className="h-7 w-56" />
        <CategoryCardSkeleton count={4} />
      </div>

      <div className="space-y-4">
        <SkeletonBlock className="h-7 w-48" />
        <ServiceCardSkeleton count={4} />
      </div>

      <div className="space-y-4">
        <SkeletonBlock className="h-7 w-60" />
        <ProviderCardSkeleton count={3} />
      </div>
    </main>
  </div>
);
