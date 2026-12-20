import React, { useEffect, useState } from 'react';
import { ArrowLeft, Briefcase, Building2, KeyRound, ShieldCheck } from 'lucide-react';
import type { SafeUser } from '../../shared/types.ts';
import { apiFetch } from '../../lib/api.ts';
import {
  BrandMark,
  Button,
  DemoModeNotice,
  ErrorBanner,
  FilterSegmentedControl,
  FormField,
  SurfaceCard,
  inputClassName,
} from '../ui/index.ts';

export type ProfessionalRoleTab = 'partner' | 'city_admin' | 'admin';

interface ProfessionalPortalViewProps {
  dataMode: 'live' | 'demo';
  initialRole?: ProfessionalRoleTab;
  adminSetupRequired: boolean;
  adminSetupTokenRequired?: boolean;
  demoHints?: { partnerEmail: string; cityAdminEmail?: string; note: string };
  onAuthenticated: (user: SafeUser) => void;
  onBack: () => void;
  onRoleChange?: (role: ProfessionalRoleTab) => void;
  onOpenProviderRegister: () => void;
  onOpenCustomerAuth: () => void;
}

const ROLE_META: Record<
  ProfessionalRoleTab,
  {
    title: string;
    subtitle: string;
    endpoint: string;
    icon: React.ComponentType<{ className?: string }>;
    note: string;
  }
> = {
  partner: {
    title: 'Service Provider Login',
    subtitle: 'Access assigned jobs, photo checklists, cash liabilities, earnings, and payout requests.',
    endpoint: '/api/auth/partner/login',
    icon: Briefcase,
    note: 'Restricted strictly to registered service provider accounts.',
  },
  city_admin: {
    title: 'Area Manager Login',
    subtitle: 'Manage city-scoped bookings, local provider approvals, complaints, and commission ledger.',
    endpoint: '/api/auth/city-admin/login',
    icon: Building2,
    note: 'Restricted strictly to assigned city manager accounts.',
  },
  admin: {
    title: 'Super Admin Login',
    subtitle: 'Oversee all cities, master catalog, payout execution, manager settlements, and audit logs.',
    endpoint: '/api/auth/admin/login',
    icon: ShieldCheck,
    note: 'Restricted strictly to Super Administrator accounts.',
  },
};

export const ProfessionalPortalView: React.FC<ProfessionalPortalViewProps> = ({
  dataMode,
  initialRole = 'partner',
  adminSetupRequired,
  adminSetupTokenRequired = false,
  demoHints,
  onAuthenticated,
  onBack,
  onRoleChange,
  onOpenProviderRegister,
  onOpenCustomerAuth,
}) => {
  const [role, setRole] = useState<ProfessionalRoleTab>(initialRole);
  const [setupOpen, setSetupOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [roleMismatch, setRoleMismatch] = useState<{
    targetRole: ProfessionalRoleTab;
    targetLabel: string;
    message: string;
  } | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Protected one-time initial Super Admin setup state (only available when backend reports adminSetupRequired)
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [setupToken, setSetupToken] = useState('');

  useEffect(() => {
    setRole(initialRole);
    setSetupOpen(false);
    setError('');
  }, [initialRole]);

  const switchRole = (next: ProfessionalRoleTab) => {
    setRole(next);
    setSetupOpen(false);
    setError('');
    setRoleMismatch(null);
    onRoleChange?.(next);
  };

  const meta = ROLE_META[role];
  const ActiveIcon = meta.icon;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (setupOpen && adminSetupRequired) {
        const res = await apiFetch<{ user: SafeUser }>('/api/auth/setup-admin', {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            email,
            phone,
            password,
            ...(adminSetupTokenRequired ? { setupToken } : {}),
          }),
        });
        onAuthenticated(res.user);
        return;
      }

      const res = await apiFetch<{ user: SafeUser }>(meta.endpoint, {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      // Keep Super Admin vs Area Manager tab boundaries crisp while preserving existing backend auth endpoint
      if (role === 'admin' && res.user.role === 'city_admin') {
        await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
        setRoleMismatch({
          targetRole: 'city_admin',
          targetLabel: 'Area Manager Login',
          message:
            'This account is registered as an Area Manager, not a Super Administrator. Your session was cleared for safety so you are not signed in under the wrong portal. Switch to the Area Manager tab below to continue.',
        });
        return;
      }

      setRoleMismatch(null);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex flex-col">
      <DemoModeNotice dataMode={dataMode} />

      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0F2342] transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Marketplace
          </button>
          <button type="button" onClick={onBack} aria-label="GharBondhu Home" className="shrink-0">
            <BrandMark />
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Security & Portal Overview */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-[#0F2342] text-white p-7 sm:p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold text-orange-300">GharBondhu Professional Portal</p>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                Operations &amp; Partner Access
              </h1>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                Dedicated sign-in workspace for verified Service Providers, Area Managers, and Super Administrators. Customer sign-in remains separate on the main marketplace.
              </p>

              <ul className="mt-8 space-y-4 text-sm text-slate-200 border-t border-white/10 pt-6">
                <li className="flex items-start gap-3">
                  <ShieldCheck className="h-4 w-4 text-orange-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Server-side role authorization with city-level access boundaries.</span>
                </li>
                <li className="flex items-start gap-3">
                  <KeyRound className="h-4 w-4 text-orange-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Protected HTTP-only session cookies and hashed credentials.</span>
                </li>
              </ul>
            </div>

            <div className="mt-8 border-t border-white/10 pt-5 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span>New local technician?</span>
                <button
                  type="button"
                  onClick={onOpenProviderRegister}
                  className="font-semibold text-orange-300 hover:text-orange-200 whitespace-nowrap"
                >
                  Become a Service Provider
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Need home services?</span>
                <button
                  type="button"
                  onClick={onOpenCustomerAuth}
                  className="font-semibold text-white hover:underline whitespace-nowrap"
                >
                  Customer Login
                </button>
              </div>
            </div>
          </div>

          {/* Right Role-Separated Login Card */}
          <SurfaceCard className="lg:col-span-7 flex flex-col justify-center">
            <FilterSegmentedControl<ProfessionalRoleTab>
              ariaLabel="Professional login role"
              value={role}
              onChange={switchRole}
              className="w-full justify-between"
              options={[
                { value: 'partner', label: 'Service Provider' },
                { value: 'city_admin', label: 'Area Manager' },
                { value: 'admin', label: 'Super Admin' },
              ]}
            />

            <div className="mt-6 flex items-start gap-3.5 pb-5 border-b border-slate-100">
              <div className="h-10 w-10 rounded-lg bg-slate-100 text-[#0F2342] flex items-center justify-center shrink-0">
                <ActiveIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-xl font-bold text-[#0F2342]">
                  {setupOpen && adminSetupRequired ? 'One-Time Super Admin Setup' : meta.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {setupOpen && adminSetupRequired
                    ? 'Permanently locked once the first Super Administrator account is created.'
                    : meta.subtitle}
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {setupOpen && adminSetupRequired && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Full Name" htmlFor="pp-name" required>
                    <input
                      id="pp-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className={inputClassName}
                    />
                  </FormField>
                  <FormField label="Mobile Number" htmlFor="pp-phone" required>
                    <input
                      id="pp-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98640 00000"
                      className={inputClassName}
                    />
                  </FormField>
                </div>
              )}

              <FormField label="Email Address" htmlFor="pp-email" required>
                <input
                  id="pp-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@gharbondhu.in"
                  className={inputClassName}
                />
              </FormField>

              <FormField
                label="Password"
                htmlFor="pp-password"
                required
                hint={
                  setupOpen && adminSetupRequired
                    ? 'At least 10 characters with uppercase, lowercase, and number.'
                    : undefined
                }
              >
                <input
                  id="pp-password"
                  type="password"
                  required
                  minLength={setupOpen && adminSetupRequired ? 10 : 6}
                  autoComplete={setupOpen && adminSetupRequired ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={inputClassName}
                />
              </FormField>

              {setupOpen && adminSetupRequired && adminSetupTokenRequired && (
                <FormField label="One-Time Setup Token" htmlFor="pp-token" required>
                  <input
                    id="pp-token"
                    type="password"
                    required
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                    className={`${inputClassName} font-mono`}
                  />
                </FormField>
              )}

              {roleMismatch && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-3"
                >
                  <p className="leading-relaxed">
                    <strong className="font-semibold">Wrong Portal Selected:</strong> {roleMismatch.message}
                  </p>
                  <Button
                    variant="navy"
                    size="sm"
                    onClick={() => switchRole(roleMismatch.targetRole)}
                  >
                    Switch to {roleMismatch.targetLabel}
                  </Button>
                </div>
              )}

              {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

              <Button type="submit" variant="navy" size="lg" fullWidth disabled={loading}>
                {loading
                  ? 'Signing in…'
                  : setupOpen && adminSetupRequired
                    ? 'Create Super Admin'
                    : `Sign In as ${role === 'partner' ? 'Service Provider' : role === 'city_admin' ? 'Area Manager' : 'Super Admin'}`}
              </Button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
                <span>{meta.note}</span>
                {role === 'admin' && adminSetupRequired && (
                  <button
                    type="button"
                    onClick={() => {
                      setSetupOpen((prev) => !prev);
                      setError('');
                    }}
                    className="font-semibold text-[#EA580C] hover:underline whitespace-nowrap"
                  >
                    {setupOpen ? 'Back to login' : 'Initial Super Admin setup'}
                  </button>
                )}
              </div>
            </form>

            {dataMode === 'demo' && demoHints && !setupOpen && (
              <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 space-y-2">
                <p>
                  <strong className="font-semibold">Preview Mode Accounts</strong> · Password:{' '}
                  <code className="font-mono">Demo@1234</code>
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      switchRole('partner');
                      setEmail(demoHints.partnerEmail);
                      setPassword('Demo@1234');
                    }}
                    className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-semibold text-[#0F2342] hover:bg-amber-100/50"
                  >
                    Fill Service Provider
                  </button>
                  {demoHints.cityAdminEmail && (
                    <button
                      type="button"
                      onClick={() => {
                        switchRole('city_admin');
                        setEmail(demoHints.cityAdminEmail!);
                        setPassword('Demo@1234');
                      }}
                      className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-semibold text-[#0F2342] hover:bg-amber-100/50"
                    >
                      Fill Area Manager (Guwahati)
                    </button>
                  )}
                </div>
              </div>
            )}
          </SurfaceCard>
        </div>
      </main>
    </div>
  );
};
