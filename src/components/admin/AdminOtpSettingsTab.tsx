import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  KeyRound,
  MessageSquareCode,
  RefreshCw,
  Save,
  ShieldCheck,
  TestTube2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  AdminOtpSmsSettings,
  Fast2SmsRoute,
  MaintenanceStatus,
  OtpFallbackProviderId,
  OtpProviderId,
  SmsDeliveryLogRecord,
} from '../../shared/types.ts';
import { apiFetch, formatDateTimeShort } from '../../lib/api.ts';
import {
  Button,
  DataTableShell,
  EmptyState,
  ErrorBanner,
  FormField,
  NoticeBanner,
  SurfaceCard,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';

interface AdminOtpSettingsTabProps {
  onMaintenanceChanged?: () => void;
}

export const AdminOtpSettingsTab: React.FC<AdminOtpSettingsTabProps> = ({
  onMaintenanceChanged,
}) => {
  const [settings, setSettings] = useState<AdminOtpSmsSettings | null>(null);
  const [logs, setLogs] = useState<SmsDeliveryLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<OtpProviderId | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Editable form state (API key is strictly write-only; server never sends plaintext)
  const [firebaseEnabled, setFirebaseEnabled] = useState(true);
  const [fast2smsEnabled, setFast2smsEnabled] = useState(false);
  const [primaryProvider, setPrimaryProvider] = useState<OtpProviderId>('firebase');
  const [fallbackProvider, setFallbackProvider] = useState<OtpFallbackProviderId>('none');
  const [fast2smsApiKeyInput, setFast2smsApiKeyInput] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [senderId, setSenderId] = useState('');
  const [route, setRoute] = useState<Fast2SmsRoute>('otp');
  const [dltTemplateId, setDltTemplateId] = useState('');
  const [entityId, setEntityId] = useState('');
  const [ttlMinutes, setTtlMinutes] = useState('10');
  const [maxAttempts, setMaxAttempts] = useState('5');
  const [cooldownSeconds, setCooldownSeconds] = useState('60');

  // Maintenance mode state
  const [maintEnabled, setMaintEnabled] = useState(false);
  const [maintMessage, setMaintMessage] = useState('');
  const [maintSaving, setMaintSaving] = useState(false);

  // Test & log filter state
  const [testPhone, setTestPhone] = useState('');
  const [logProviderFilter, setLogProviderFilter] = useState<'all' | 'firebase' | 'fast2sms'>('all');
  const [logOutcomeFilter, setLogOutcomeFilter] = useState<'all' | 'success' | 'failure' | 'fallback' | 'blocked'>('all');

  const hydrateForm = (s: AdminOtpSmsSettings) => {
    setSettings(s);
    setFirebaseEnabled(s.firebaseEnabled);
    setFast2smsEnabled(s.fast2smsEnabled);
    setPrimaryProvider(s.primaryProvider);
    setFallbackProvider(s.fallbackProvider);
    setSenderId(s.fast2smsSenderId);
    setRoute(s.fast2smsRoute);
    setDltTemplateId(s.fast2smsDltTemplateId);
    setEntityId(s.fast2smsEntityId);
    setTtlMinutes(String(s.otpTtlMinutes));
    setMaxAttempts(String(s.otpMaxAttempts));
    setCooldownSeconds(String(s.otpCooldownSeconds));
    setMaintEnabled(s.maintenanceMode);
    setMaintMessage(s.maintenanceMessage);
    setFast2smsApiKeyInput('');
    setClearApiKey(false);
  };

  const loadLogs = useCallback(async () => {
    const params = new URLSearchParams();
    if (logProviderFilter !== 'all') params.set('provider', logProviderFilter);
    if (logOutcomeFilter !== 'all') params.set('outcome', logOutcomeFilter);
    const res = await apiFetch<{ logs: SmsDeliveryLogRecord[] }>(
      `/api/admin/otp-logs${params.toString() ? `?${params.toString()}` : ''}`
    );
    setLogs(res.logs || []);
  }, [logProviderFilter, logOutcomeFilter]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [settingsRes, logsRes] = await Promise.all([
        apiFetch<{ settings: AdminOtpSmsSettings }>('/api/admin/otp-settings'),
        apiFetch<{ logs: SmsDeliveryLogRecord[] }>('/api/admin/otp-logs'),
      ]);
      hydrateForm(settingsRes.settings);
      setLogs(logsRes.logs || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load OTP & SMS settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!loading) {
      loadLogs().catch(() => {});
    }
  }, [logProviderFilter, logOutcomeFilter, loading, loadLogs]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ settings: AdminOtpSmsSettings }>('/api/admin/otp-settings', {
        method: 'PUT',
        body: JSON.stringify({
          firebaseEnabled,
          fast2smsEnabled,
          primaryProvider,
          fallbackProvider,
          ...(fast2smsApiKeyInput.trim() ? { fast2smsApiKey: fast2smsApiKeyInput.trim() } : {}),
          clearFast2smsApiKey: clearApiKey,
          fast2smsSenderId: senderId.trim(),
          fast2smsRoute: route,
          fast2smsDltTemplateId: dltTemplateId.trim(),
          fast2smsEntityId: entityId.trim(),
          otpTtlMinutes: Number(ttlMinutes) || 10,
          otpMaxAttempts: Number(maxAttempts) || 5,
          otpCooldownSeconds: Number(cooldownSeconds) || 60,
        }),
      });
      hydrateForm(res.settings);
      setNotice('OTP & SMS provider settings saved securely on the server.');
      await loadLogs().catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save OTP & SMS settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (provider: OtpProviderId) => {
    setTesting(provider);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/admin/otp-settings/test', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          ...(provider === 'fast2sms' && testPhone.trim() ? { testPhone: testPhone.trim() } : {}),
        }),
      });
      if (res.ok) setNotice(res.message);
      else setError(res.message);
      await loadLogs().catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTesting(null);
    }
  };

  const handleSaveMaintenance = async () => {
    setMaintSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ maintenance: MaintenanceStatus }>('/api/admin/maintenance', {
        method: 'PUT',
        body: JSON.stringify({ enabled: maintEnabled, message: maintMessage }),
      });
      setMaintEnabled(res.maintenance.enabled);
      setMaintMessage(res.maintenance.message);
      setNotice(
        res.maintenance.enabled
          ? 'Maintenance mode ENABLED. New customer registrations and bookings are paused.'
          : 'Maintenance mode disabled. Marketplace is live.'
      );
      onMaintenanceChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update maintenance mode.');
    } finally {
      setMaintSaving(false);
    }
  };

  if (loading) {
    return (
      <SurfaceCard>
        <p className="text-sm text-slate-500">Loading OTP &amp; SMS provider configuration…</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2342] flex items-center gap-2">
            <MessageSquareCode className="h-5 w-5 text-[#EA580C]" aria-hidden="true" />
            OTP &amp; SMS Provider Settings
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Super Admin only. Configure Firebase Phone Auth and Fast2SMS backend SMS OTP with fallback rules. Credentials stay encrypted on the server and are never shown in browser responses.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={loadAll}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {notice && <NoticeBanner onDismiss={() => setNotice('')}>{notice}</NoticeBanner>}

      {/* Provider Flow Distinction Banner */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <SurfaceCard className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0F2342]">
              <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              Firebase Phone Auth
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                settings?.firebaseClientConfigured && settings?.firebaseAdminConfigured
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              {settings?.firebaseClientConfigured && settings?.firebaseAdminConfigured
                ? 'Env Ready'
                : 'Env Incomplete'}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Client-side verification flow via Firebase reCAPTCHA &amp; signed ID token. Best for zero-config SMS delivery and Google Sign-In linking.
          </p>
        </SurfaceCard>

        <SurfaceCard className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0F2342]">
              <KeyRound className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
              Fast2SMS Backend OTP
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                settings?.fast2smsHasApiKey
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {settings?.fast2smsHasApiKey
                ? `Key Ready (${settings.fast2smsApiKeyMasked})`
                : 'No Key'}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Server-generated 6-digit OTP stored as booking/phone-bound HMAC hashes with attempt lockouts, resend cooldown, and replay protection. Plaintext OTPs are never logged.
          </p>
        </SurfaceCard>
      </div>

      {/* Main OTP & SMS Config Form */}
      <form onSubmit={handleSaveSettings}>
        <SurfaceCard className="space-y-5">
          <h3 className="font-display text-base font-bold text-[#0F2342]">
            Provider Selection &amp; Fallback Policy
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={firebaseEnabled}
                onChange={(e) => setFirebaseEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span className="font-medium text-[#0F2342]">Enable Firebase</span>
            </label>

            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={fast2smsEnabled}
                onChange={(e) => setFast2smsEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span className="font-medium text-[#0F2342]">Enable Fast2SMS</span>
            </label>

            <FormField label="Primary Provider" htmlFor="otp-primary">
              <select
                id="otp-primary"
                value={primaryProvider}
                onChange={(e) => setPrimaryProvider(e.target.value as OtpProviderId)}
                className={selectClassName}
              >
                <option value="firebase">Firebase Phone Auth</option>
                <option value="fast2sms">Fast2SMS Backend OTP</option>
              </select>
            </FormField>

            <FormField label="Fallback Provider" htmlFor="otp-fallback">
              <select
                id="otp-fallback"
                value={fallbackProvider}
                onChange={(e) => setFallbackProvider(e.target.value as OtpFallbackProviderId)}
                className={selectClassName}
              >
                <option value="none">None (Single Provider)</option>
                <option value="firebase">Firebase Phone Auth</option>
                <option value="fast2sms">Fast2SMS Backend OTP</option>
              </select>
            </FormField>
          </div>

          <div className="border-t border-slate-100 pt-5 space-y-4">
            <h4 className="text-sm font-bold text-[#0F2342]">Fast2SMS Credentials &amp; Route</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <FormField
                label="Fast2SMS API Key (Write-Only)"
                htmlFor="f2s-key"
                hint={
                  settings?.fast2smsEnvKeyConfigured
                    ? 'FAST2SMS_API_KEY env var is detected; saving a DB key overrides it.'
                    : settings?.fast2smsHasApiKey
                      ? `Current stored key: ${settings.fast2smsApiKeyMasked}`
                      : 'Leave blank to keep existing key.'
                }
              >
                <input
                  id="f2s-key"
                  type="password"
                  autoComplete="new-password"
                  value={fast2smsApiKeyInput}
                  onChange={(e) => {
                    setFast2smsApiKeyInput(e.target.value);
                    if (e.target.value) setClearApiKey(false);
                  }}
                  placeholder="Enter new Fast2SMS API key"
                  className={inputClassName}
                />
              </FormField>

              <FormField label="SMS Route" htmlFor="f2s-route">
                <select
                  id="f2s-route"
                  value={route}
                  onChange={(e) => setRoute(e.target.value as Fast2SmsRoute)}
                  className={selectClassName}
                >
                  <option value="otp">OTP Route (Fast2SMS OTP)</option>
                  <option value="dlt">DLT Template Route</option>
                  <option value="q">Quick SMS Route</option>
                </select>
              </FormField>

              <FormField label="Sender ID (DLT)" htmlFor="f2s-sender">
                <input
                  id="f2s-sender"
                  type="text"
                  maxLength={20}
                  value={senderId}
                  onChange={(e) => setSenderId(e.target.value.replace(/[^A-Za-z0-9]/g, ''))}
                  placeholder="e.g. GHRBND"
                  className={inputClassName}
                />
              </FormField>

              <FormField label="DLT Template ID" htmlFor="f2s-dlt">
                <input
                  id="f2s-dlt"
                  type="text"
                  value={dltTemplateId}
                  onChange={(e) => setDltTemplateId(e.target.value)}
                  placeholder="Optional for OTP route"
                  className={inputClassName}
                />
              </FormField>

              <FormField label="PE / Entity ID" htmlFor="f2s-entity">
                <input
                  id="f2s-entity"
                  type="text"
                  value={entityId}
                  onChange={(e) => setEntityId(e.target.value)}
                  placeholder="Optional DLT entity ID"
                  className={inputClassName}
                />
              </FormField>

              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearApiKey}
                    onChange={(e) => setClearApiKey(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Remove stored DB API key on save
                </label>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="OTP Expiry (minutes)" htmlFor="otp-ttl">
              <input
                id="otp-ttl"
                type="number"
                min={2}
                max={30}
                value={ttlMinutes}
                onChange={(e) => setTtlMinutes(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <FormField label="Max Verify Attempts" htmlFor="otp-max">
              <input
                id="otp-max"
                type="number"
                min={3}
                max={10}
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(e.target.value)}
                className={inputClassName}
              />
            </FormField>
            <FormField label="Resend Cooldown (seconds)" htmlFor="otp-cool">
              <input
                id="otp-cool"
                type="number"
                min={15}
                max={300}
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(e.target.value)}
                className={inputClassName}
              />
            </FormField>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Button type="submit" variant="primary" disabled={saving}>
              <Save className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Saving…' : 'Save OTP & SMS Settings'}
            </Button>
          </div>
        </SurfaceCard>
      </form>

      {/* Connection Testing */}
      <SurfaceCard className="space-y-4">
        <div className="flex items-center gap-2">
          <TestTube2 className="h-4 w-4 text-[#0F2342]" aria-hidden="true" />
          <h3 className="font-display text-base font-bold text-[#0F2342]">Connection &amp; Delivery Test</h3>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1">
            <FormField
              label="Optional Test Mobile (for live Fast2SMS test SMS)"
              htmlFor="f2s-test-phone"
            >
              <input
                id="f2s-test-phone"
                type="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="+91 98640 00000 (leave blank for config check only)"
                className={inputClassName}
              />
            </FormField>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={testing !== null}
            onClick={() => handleTest('firebase')}
          >
            {testing === 'firebase' ? 'Checking…' : 'Test Firebase Config'}
          </Button>
          <Button
            type="button"
            variant="navy"
            disabled={testing !== null}
            onClick={() => handleTest('fast2sms')}
          >
            {testing === 'fast2sms' ? 'Testing…' : 'Test Fast2SMS'}
          </Button>
        </div>
      </SurfaceCard>

      {/* Maintenance Mode (Super Admin) */}
      <SurfaceCard className="space-y-4 border-amber-200/80">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-amber-600" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-[#0F2342]">Platform Maintenance Mode</h3>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              maintEnabled ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-700'
            }`}
          >
            {maintEnabled ? 'Maintenance Active' : 'Marketplace Live'}
          </span>
        </div>
        <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={maintEnabled}
            onChange={(e) => setMaintEnabled(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300"
          />
          <span>
            Pause public marketplace access, new customer registrations, and new bookings. Staff &amp; Super Admin portal remains accessible.
          </span>
        </label>
        <FormField label="Maintenance Message" htmlFor="maint-msg">
          <textarea
            id="maint-msg"
            rows={2}
            value={maintMessage}
            onChange={(e) => setMaintMessage(e.target.value)}
            className={textareaClassName}
          />
        </FormField>
        <div className="flex justify-end">
          <Button type="button" variant={maintEnabled ? 'navy' : 'secondary'} disabled={maintSaving} onClick={handleSaveMaintenance}>
            {maintSaving ? 'Updating…' : 'Update Maintenance Mode'}
          </Button>
        </div>
      </SurfaceCard>

      {/* Delivery & Failure Logs */}
      <SurfaceCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#0F2342]" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-[#0F2342]">OTP Delivery &amp; Failure Logs</h3>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={logProviderFilter}
              onChange={(e) => setLogProviderFilter(e.target.value as 'all' | 'firebase' | 'fast2sms')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              aria-label="Filter logs by provider"
            >
              <option value="all">All Providers</option>
              <option value="firebase">Firebase</option>
              <option value="fast2sms">Fast2SMS</option>
            </select>
            <select
              value={logOutcomeFilter}
              onChange={(e) =>
                setLogOutcomeFilter(
                  e.target.value as 'all' | 'success' | 'failure' | 'fallback' | 'blocked'
                )
              }
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              aria-label="Filter logs by outcome"
            >
              <option value="all">All Outcomes</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
              <option value="fallback">Fallback</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>
        </div>

        {logs.length === 0 ? (
          <EmptyState
            title="No delivery logs yet"
            description="Provider updates, connection tests, OTP dispatches, fallbacks, and failures will appear here with masked recipients and no plaintext OTPs."
          />
        ) : (
          <DataTableShell>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Time</th>
                  <th className="px-3 py-2.5 font-semibold">Provider</th>
                  <th className="px-3 py-2.5 font-semibold">Event</th>
                  <th className="px-3 py-2.5 font-semibold">Recipient</th>
                  <th className="px-3 py-2.5 font-semibold">Outcome</th>
                  <th className="px-3 py-2.5 font-semibold">Reason / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">
                      {formatDateTimeShort(log.createdAt)}
                    </td>
                    <td className="px-3 py-2.5 uppercase font-semibold text-[#0F2342]">
                      {log.provider}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {log.eventType} <span className="text-slate-400">({log.purpose})</span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600">{log.recipientMasked}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                          log.outcome === 'success'
                            ? 'bg-emerald-50 text-emerald-700'
                            : log.outcome === 'fallback'
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {log.outcome === 'success' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <XCircle className="h-3 w-3" />
                        )}
                        {log.outcome}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 max-w-xs truncate">
                      {log.failureReason || (log.httpStatus ? `HTTP ${log.httpStatus}` : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableShell>
        )}
      </SurfaceCard>
    </div>
  );
};
