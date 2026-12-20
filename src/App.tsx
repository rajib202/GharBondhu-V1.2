/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthStatusResponse, CatalogResponse, LocationPreference, SafeUser } from './shared/types.ts';
import { apiFetch } from './lib/api.ts';
import { configureFirebaseClient, signOutFirebaseClient } from './lib/firebaseClient.ts';
import { findNearestCity } from './shared/search.ts';
import { applySiteTheme } from './shared/siteConfig.ts';
import { I18nProvider } from './lib/i18n.tsx';
import { OfflineIndicator } from './lib/pwa.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AuthView, type CustomerAuthMode } from './components/AuthView.tsx';
import { CustomerDashboard } from './components/CustomerDashboard.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { LocationSelectorModal, loadSavedLocation, saveLocationPref } from './components/LocationSelector.tsx';
import { PartnerDashboard } from './components/PartnerDashboard.tsx';
import { Wrench } from 'lucide-react';
import { WelcomeOverlay, hasSeenWelcome, resetWelcomeSeen } from './components/WelcomeOverlay.tsx';
import { HomeScreenSkeleton } from './components/ui/index.ts';
import {
  ProfessionalPortalView,
  type ProfessionalRoleTab,
} from './components/auth/ProfessionalPortalView.tsx';
import { ProviderRegisterView } from './components/auth/ProviderRegisterView.tsx';

type ViewKey = 'landing' | 'customer_auth' | 'provider_register' | 'professional_portal' | 'dashboard';

const DASHBOARD_PREFIXES = ['/customer', '/partner', '/admin', '/city-admin'] as const;

function dashboardPathForRole(role: SafeUser['role']) {
  return role === 'city_admin' ? '/admin' : `/${role}`;
}

function normalizePath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

function matchesRoutePrefix(normalizedPath: string, prefix: string): boolean {
  return normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`);
}

function resolveCustomerInitialTab(pathname: string): 'overview' | 'properties' | 'book' | 'bookings' | 'plans' | 'inspections' | 'invoices' | 'support' | 'profile' | undefined {
  const normalized = normalizePath(pathname || '/');
  if (!normalized.startsWith('/customer/')) return undefined;
  const sub = normalized.slice('/customer/'.length).split('/')[0];
  switch (sub) {
    case 'properties':
    case 'book':
    case 'bookings':
    case 'plans':
    case 'inspections':
    case 'invoices':
    case 'support':
    case 'profile':
    case 'overview':
      return sub;
    default:
      return undefined;
  }
}

interface ResolvedRoute {
  view: ViewKey;
  customerMode?: CustomerAuthMode;
  portalRole?: ProfessionalRoleTab;
  redirectPath?: string;
}

function resolveRouteView(pathname: string, currentUser: SafeUser | null): ResolvedRoute {
  const normalized = normalizePath(pathname || '/');

  if (DASHBOARD_PREFIXES.some((prefix) => matchesRoutePrefix(normalized, prefix))) {
    if (currentUser) {
      const expected = dashboardPathForRole(currentUser.role);
      const matchesRolePrefix =
        matchesRoutePrefix(normalized, expected) ||
        (currentUser.role === 'city_admin' && matchesRoutePrefix(normalized, '/city-admin'));
      return { view: 'dashboard', redirectPath: matchesRolePrefix ? undefined : expected };
    }
    if (matchesRoutePrefix(normalized, '/partner')) {
      return { view: 'professional_portal', portalRole: 'partner', redirectPath: '/portal/login' };
    }
    if (matchesRoutePrefix(normalized, '/city-admin')) {
      return { view: 'professional_portal', portalRole: 'city_admin', redirectPath: '/portal/login' };
    }
    if (matchesRoutePrefix(normalized, '/admin')) {
      return { view: 'professional_portal', portalRole: 'admin', redirectPath: '/portal/login' };
    }
    return { view: 'customer_auth', customerMode: 'login', redirectPath: '/login' };
  }

  if (normalized === '/provider/register') {
    if (currentUser) {
      return { view: 'dashboard', redirectPath: dashboardPathForRole(currentUser.role) };
    }
    return { view: 'provider_register' };
  }

  if (
    normalized === '/portal/login' ||
    normalized === '/partner/login' ||
    normalized === '/manager/login' ||
    normalized === '/admin/login'
  ) {
    if (currentUser) {
      return { view: 'dashboard', redirectPath: dashboardPathForRole(currentUser.role) };
    }
    const portalRole: ProfessionalRoleTab =
      normalized === '/manager/login'
        ? 'city_admin'
        : normalized === '/admin/login'
          ? 'admin'
          : 'partner';
    return { view: 'professional_portal', portalRole };
  }

  if (normalized === '/login' || normalized === '/register' || normalized === '/auth') {
    if (currentUser) {
      return { view: 'dashboard', redirectPath: dashboardPathForRole(currentUser.role) };
    }
    return {
      view: 'customer_auth',
      customerMode: normalized === '/register' ? 'register' : 'login',
    };
  }

  return { view: 'landing' };
}

function isCustomerMode(value: unknown): value is CustomerAuthMode {
  return value === 'login' || value === 'register';
}

function isPortalRole(value: unknown): value is ProfessionalRoleTab {
  return value === 'partner' || value === 'city_admin' || value === 'admin';
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [user, setUser] = useState<SafeUser | null>(null);
  const [view, setView] = useState<ViewKey>('landing');
  const [customerAuthMode, setCustomerAuthMode] = useState<CustomerAuthMode>('login');
  const [portalRole, setPortalRole] = useState<ProfessionalRoleTab>('partner');
  const [pendingServiceId, setPendingServiceId] = useState<number | null>(null);
  const [pendingProviderId, setPendingProviderId] = useState<number | null>(null);
  const [location, setLocation] = useState<LocationPreference | null>(null);
  const [geoNotice, setGeoNotice] = useState('');
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [showWelcome, setShowWelcome] = useState(() => !hasSeenWelcome());
  const userRef = useRef<SafeUser | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const loadCatalog = useCallback(async (pref?: LocationPreference | null) => {
    const target = pref === undefined ? location : pref;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const params = new URLSearchParams();
      if (target?.cityId) params.set('cityId', String(target.cityId));
      if (target?.serviceAreaId) params.set('serviceAreaId', String(target.serviceAreaId));
      const qs = params.toString();
      const cat = await apiFetch<CatalogResponse>(`/api/catalog${qs ? `?${qs}` : ''}`);
      setCatalog(cat);
      if (cat.siteConfig?.themeId) {
        applySiteTheme(cat.siteConfig.themeId);
      }
      if (cat.siteConfig?.seoTitle) {
        document.title = cat.siteConfig.seoTitle;
      }
      if (cat.siteConfig?.seoDescription) {
        const metaDesc = document.querySelector('meta[name="description"]');
        if (metaDesc) metaDesc.setAttribute('content', cat.siteConfig.seoDescription);
      }
      return cat;
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to refresh city services.');
      throw err;
    } finally {
      setCatalogLoading(false);
    }
  }, [location]);

  const boot = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [initialCat, status] = await Promise.all([
        apiFetch<CatalogResponse>('/api/catalog'),
        apiFetch<AuthStatusResponse>('/api/auth/status'),
      ]);
      const saved = loadSavedLocation(initialCat.cities);
      setLocation(saved);
      if (initialCat.siteConfig?.themeId) {
        applySiteTheme(initialCat.siteConfig.themeId);
      }
      if (initialCat.siteConfig?.seoTitle) {
        document.title = initialCat.siteConfig.seoTitle;
      }
      if (initialCat.siteConfig?.seoDescription) {
        const metaDesc = document.querySelector('meta[name="description"]');
        if (metaDesc) metaDesc.setAttribute('content', initialCat.siteConfig.seoDescription);
      }
      if (saved) {
        const params = new URLSearchParams({ cityId: String(saved.cityId) });
        if (saved.serviceAreaId) params.set('serviceAreaId', String(saved.serviceAreaId));
        const scopedCat = await apiFetch<CatalogResponse>(`/api/catalog?${params.toString()}`);
        setCatalog(scopedCat);
      } else {
        setCatalog(initialCat);
        // Automatic supported-city detection when no saved city exists (V3 §7.1)
        if (typeof navigator !== 'undefined' && 'geolocation' in navigator && initialCat.cities.length > 0) {
          navigator.geolocation.getCurrentPosition(
            async (pos) => {
              const nearest = findNearestCity(pos.coords.latitude, pos.coords.longitude, initialCat.cities);
              if (!nearest) return;
              if (nearest.distanceKm <= 120) {
                const autoPref: LocationPreference = {
                  country: nearest.city.country,
                  stateId: nearest.city.stateId,
                  stateName: nearest.city.stateName,
                  cityId: nearest.city.id,
                  cityName: nearest.city.name,
                  serviceAreaId: null,
                  serviceAreaName: null,
                  pincode: nearest.city.areas[0]?.pincodes[0] || null,
                };
                setLocation(autoPref);
                setGeoNotice('');
                saveLocationPref(autoPref);
                try {
                  const params = new URLSearchParams({ cityId: String(nearest.city.id) });
                  const scoped = await apiFetch<CatalogResponse>(`/api/catalog?${params.toString()}`);
                  setCatalog(scoped);
                } catch {
                  // Keep initial catalog if refresh fails
                }
              } else {
                setGeoNotice(
                  `GharBondhu is not live right at your current location yet. Showing nearest supported city options—please select your city manually.`
                );
              }
            },
            () => {
              // Permission denied or unavailable: keep manual selector cleanly
            },
            { timeout: 6000, maximumAge: 600_000 }
          );
        }
      }
      configureFirebaseClient(status.firebaseAuth?.clientConfig);
      setAuthStatus(status);
      setUser(status.user);
      userRef.current = status.user;

      const resolved = resolveRouteView(window.location.pathname, status.user);
      setView(resolved.view);
      if (resolved.customerMode) setCustomerAuthMode(resolved.customerMode);
      if (resolved.portalRole) setPortalRole(resolved.portalRole);

      if (resolved.redirectPath) {
        window.history.replaceState(
          {
            ...(window.history.state || {}),
            view: resolved.view,
            customerMode: resolved.customerMode,
            portalRole: resolved.portalRole,
          },
          '',
          resolved.redirectPath
        );
      } else if (resolved.view === 'customer_auth' && isCustomerMode(window.history.state?.customerMode)) {
        setCustomerAuthMode(window.history.state.customerMode);
      } else if (resolved.view === 'professional_portal' && isPortalRole(window.history.state?.portalRole)) {
        setPortalRole(window.history.state.portalRole);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach GharBondhu server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    boot();
  }, [boot]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const resolved = resolveRouteView(window.location.pathname, userRef.current);
      setView(resolved.view);
      if (resolved.view === 'customer_auth') {
        setCustomerAuthMode(
          isCustomerMode(event.state?.customerMode)
            ? event.state.customerMode
            : resolved.customerMode || 'login'
        );
      } else if (resolved.view === 'professional_portal') {
        setPortalRole(
          isPortalRole(event.state?.portalRole)
            ? event.state.portalRole
            : resolved.portalRole || 'partner'
        );
      }
      if (resolved.redirectPath) {
        window.history.replaceState(event.state, '', resolved.redirectPath);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const handleSelectLocation = async (pref: LocationPreference) => {
    setLocation(pref);
    setGeoNotice('');
    saveLocationPref(pref);
    await loadCatalog(pref).catch(() => {});
  };

  const navigate = (nextView: ViewKey, path: string, state?: Record<string, unknown>) => {
    setView(nextView);
    const current = normalizePath(window.location.pathname || '/');
    const target = normalizePath(path);
    if (current !== target) {
      window.history.pushState(state ?? { view: nextView }, '', path);
    } else if (state) {
      window.history.replaceState(state, '', path);
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleOpenCustomerAuth = (mode: CustomerAuthMode = 'login') => {
    setCustomerAuthMode(mode);
    navigate('customer_auth', mode === 'register' ? '/register' : '/login', {
      view: 'customer_auth',
      customerMode: mode,
    });
  };

  const handleOpenProviderRegister = () => {
    navigate('provider_register', '/provider/register', { view: 'provider_register' });
  };

  const handleOpenProfessionalPortal = (role: ProfessionalRoleTab = 'partner') => {
    setPortalRole(role);
    navigate('professional_portal', '/portal/login', {
      view: 'professional_portal',
      portalRole: role,
    });
  };

  const handleAuthenticated = async (signedInUser: SafeUser) => {
    setUser(signedInUser);
    userRef.current = signedInUser;
    const status = await apiFetch<AuthStatusResponse>('/api/auth/status');
    configureFirebaseClient(status.firebaseAuth?.clientConfig);
    setAuthStatus(status);
    navigate('dashboard', dashboardPathForRole(signedInUser.role));
  };

  const handleLogout = async () => {
    await Promise.all([
      apiFetch('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {}),
      signOutFirebaseClient(),
    ]);
    setUser(null);
    userRef.current = null;
    setPendingServiceId(null);
    setPendingProviderId(null);
    navigate('landing', '/');
  };

  const handleSelectServiceToBook = (serviceId: number, providerId?: number) => {
    setPendingServiceId(serviceId);
    setPendingProviderId(providerId ?? null);
    if (user?.role === 'customer') {
      navigate('dashboard', '/customer');
    } else if (!user) {
      // Open simplified single-input sign-in / lookup flow (V3 §6.1)
      handleOpenCustomerAuth('login');
    } else {
      navigate('dashboard', dashboardPathForRole(user.role));
    }
  };

  if (loading) {
    return <HomeScreenSkeleton />;
  }

  if (loadError || !catalog || !authStatus) {
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 text-center space-y-3">
          <p className="inline-flex items-center justify-center gap-2 font-display text-xl font-extrabold text-[#0F2342]">
            <img src="/favicon.ico" alt="" width={28} height={28} className="h-7 w-7 rounded-md border border-slate-200 object-cover" />
            <span>
              Ghar<span className="text-[#EA580C]">Bondhu</span>
            </span>
          </p>
          <h1 className="font-display text-lg font-bold text-[#0F2342]">
            {offline ? 'You are offline' : 'Connection Issue'}
          </h1>
          <p className="text-sm text-slate-600">
            {offline
              ? 'Please reconnect to Wi-Fi or mobile data to load live services, bookings, and reports.'
              : loadError || 'Server unavailable.'}
          </p>
          <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            Private customer data and photos are never saved in public offline caches.
          </p>
          <button
            type="button"
            onClick={boot}
            className="w-full rounded-lg bg-[#0F2342] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#17325C]"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  const isLandingRoute = normalizePath(window.location.pathname || '/') === '/';
  const isStaffPortalPath =
    normalizePath(window.location.pathname || '/') === '/portal/login' ||
    normalizePath(window.location.pathname || '/') === '/admin/login' ||
    normalizePath(window.location.pathname || '/') === '/manager/login';
  const maintenanceActive = Boolean(authStatus.maintenance?.enabled || catalog.maintenance?.enabled);
  const isStaffUser = user?.role === 'admin' || user?.role === 'city_admin';
  const showMaintenanceScreen =
    maintenanceActive && !isStaffUser && view !== 'professional_portal' && !isStaffPortalPath;
  const shouldShowWelcome = !showMaintenanceScreen && !user && view === 'landing' && isLandingRoute && showWelcome;

  return (
    <I18nProvider>
      <OfflineIndicator />

      <LocationSelectorModal
        open={locationModalOpen}
        onClose={() => setLocationModalOpen(false)}
        cities={catalog.cities}
        selected={location}
        onSelect={handleSelectLocation}
      />

      {showMaintenanceScreen ? (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-7 text-center space-y-4 shadow-sm">
            <img
              src="/favicon.ico"
              alt="GharBondhu"
              width={48}
              height={48}
              className="mx-auto h-12 w-12 rounded-xl border border-slate-200 object-cover"
            />
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Scheduled Maintenance
            </div>
            <h1 className="font-display text-2xl font-bold text-[#0F2342]">
              We&apos;ll be right back
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {authStatus.maintenance?.message ||
                catalog.maintenance?.message ||
                'GharBondhu is undergoing scheduled maintenance. Please check back shortly.'}
            </p>
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleOpenProfessionalPortal('admin')}
                className="text-xs font-semibold text-slate-500 hover:text-[#0F2342] hover:underline"
              >
                Staff &amp; Admin Portal
              </button>
            </div>
          </div>
        </div>
      ) : shouldShowWelcome ? (
        <WelcomeOverlay
          dataMode={catalog.dataMode}
          cities={catalog.cities}
          defaultCityId={location?.cityId ?? catalog.cities[0]?.id ?? null}
          demoHints={authStatus.demoHints}
          firebaseAuth={authStatus.firebaseAuth}
          otpSettings={authStatus.otpSettings}
          onAuthenticated={(signedInUser) => {
            setShowWelcome(false);
            void handleAuthenticated(signedInUser);
          }}
          onBrowseMarketplace={() => setShowWelcome(false)}
          onProviderRegister={() => {
            setShowWelcome(false);
            handleOpenProviderRegister();
          }}
          onProviderLogin={() => {
            setShowWelcome(false);
            handleOpenProfessionalPortal('partner');
          }}
        />
      ) : (
        <>
          {view === 'customer_auth' && !user && (
            <AuthView
              dataMode={catalog.dataMode}
              cities={catalog.cities}
              defaultCityId={location?.cityId ?? catalog.cities[0]?.id ?? null}
              initialMode={customerAuthMode}
              demoHints={authStatus.demoHints}
              firebaseAuth={authStatus.firebaseAuth}
              otpSettings={authStatus.otpSettings}
              onAuthenticated={handleAuthenticated}
              onModeChange={(nextMode) => handleOpenCustomerAuth(nextMode)}
              onOpenProviderRegister={handleOpenProviderRegister}
              onOpenProfessionalPortal={() => handleOpenProfessionalPortal('partner')}
              onBack={() => navigate('landing', '/')}
            />
          )}

          {view === 'provider_register' && !user && (
            <ProviderRegisterView
              dataMode={catalog.dataMode}
              cities={catalog.cities}
              services={catalog.services}
              defaultCityId={location?.cityId ?? catalog.cities[0]?.id ?? null}
              firebaseAuth={authStatus.firebaseAuth}
              onAuthenticated={handleAuthenticated}
              onBack={() => navigate('landing', '/')}
              onOpenProviderLogin={() => handleOpenProfessionalPortal('partner')}
              onOpenCustomerAuth={() => handleOpenCustomerAuth('login')}
            />
          )}

          {view === 'professional_portal' && !user && (
            <ProfessionalPortalView
              dataMode={catalog.dataMode}
              initialRole={portalRole}
              adminSetupRequired={authStatus.adminSetupRequired}
              adminSetupTokenRequired={authStatus.adminSetupTokenRequired}
              demoHints={authStatus.demoHints}
              onAuthenticated={handleAuthenticated}
              onRoleChange={(nextRole) => handleOpenProfessionalPortal(nextRole)}
              onBack={() => navigate('landing', '/')}
              onOpenProviderRegister={handleOpenProviderRegister}
              onOpenCustomerAuth={() => handleOpenCustomerAuth('login')}
            />
          )}

          {view === 'dashboard' && user?.role === 'customer' && (
            <CustomerDashboard
              user={user}
              catalog={catalog}
              location={location}
              onOpenLocationModal={() => setLocationModalOpen(true)}
              initialTab={resolveCustomerInitialTab(window.location.pathname)}
              initialServiceId={pendingServiceId}
              initialProviderId={pendingProviderId}
              onUserUpdated={setUser}
              onLogout={handleLogout}
              onHome={() => navigate('landing', '/')}
            />
          )}

          {view === 'dashboard' && user?.role === 'partner' && (
            <PartnerDashboard
              user={user}
              catalog={catalog}
              onUserUpdated={setUser}
              onLogout={handleLogout}
              onHome={() => navigate('landing', '/')}
            />
          )}

          {view === 'dashboard' && (user?.role === 'admin' || user?.role === 'city_admin') && (
            <AdminDashboard
              user={user}
              catalog={catalog}
              onCatalogRefresh={() => loadCatalog(location).then(() => undefined)}
              onLogout={handleLogout}
              onHome={() => navigate('landing', '/')}
            />
          )}

          {(view === 'landing' || (view === 'dashboard' && !user)) && (
            <LandingPage
              catalog={catalog}
              siteConfig={catalog.siteConfig}
              geoNotice={geoNotice}
              catalogLoading={catalogLoading}
              catalogError={catalogError}
              onRetryCatalog={() => {
                loadCatalog(location).catch(() => {});
              }}
              user={user}
              location={location}
              onOpenLocationModal={() => setLocationModalOpen(true)}
              onOpenCustomerAuth={handleOpenCustomerAuth}
              onOpenProviderRegister={handleOpenProviderRegister}
              onOpenProfessionalPortal={handleOpenProfessionalPortal}
              onOpenDashboard={() => user && navigate('dashboard', dashboardPathForRole(user.role))}
              onSelectServiceToBook={handleSelectServiceToBook}
              onOpenOnboarding={() => {
                resetWelcomeSeen();
                setShowWelcome(true);
                navigate('landing', '/');
              }}
            />
          )}
        </>
      )}
    </I18nProvider>
  );
}
