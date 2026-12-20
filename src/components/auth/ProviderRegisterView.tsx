import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, MapPin, ShieldCheck, Smartphone, Upload, Wallet } from 'lucide-react';
import type { CityRecord, FirebaseAuthStatus, SafeUser, ServiceRecord } from '../../shared/types.ts';
import { apiFetch, uploadSinglePhoto } from '../../lib/api.ts';
import {
  clearRecaptchaVerifier,
  hasClientFirebaseEnv,
  startFirebasePhoneOtp,
  type PendingPhoneOtpSession,
} from '../../lib/firebaseClient.ts';
import {
  BrandMark,
  Button,
  DemoModeNotice,
  ErrorBanner,
  FormField,
  SurfaceCard,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';

interface ProviderRegisterViewProps {
  dataMode: 'live' | 'demo';
  cities: CityRecord[];
  services: ServiceRecord[];
  defaultCityId: number | null;
  firebaseAuth?: FirebaseAuthStatus;
  onAuthenticated: (user: SafeUser) => void;
  onBack: () => void;
  onOpenProviderLogin: () => void;
  onOpenCustomerAuth: () => void;
}

export const ProviderRegisterView: React.FC<ProviderRegisterViewProps> = ({
  dataMode,
  cities,
  services,
  defaultCityId,
  firebaseAuth,
  onAuthenticated,
  onBack,
  onOpenProviderLogin,
  onOpenCustomerAuth,
}) => {
  const [loading, setLoading] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [error, setError] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpSession, setOtpSession] = useState<PendingPhoneOtpSession | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [firebasePhoneIdToken, setFirebasePhoneIdToken] = useState<string | null>(null);

  const firebaseEnabled = Boolean(firebaseAuth?.enabled && hasClientFirebaseEnv());

  useEffect(() => {
    return () => clearRecaptchaVerifier();
  }, []);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');

  const [selectedCityId, setSelectedCityId] = useState<number>(defaultCityId || cities[0]?.id || 1);
  const [selectedAreaIds, setSelectedAreaIds] = useState<number[]>([]);
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>([]);
  const [primarySkill, setPrimarySkill] = useState('Property Inspection & Home Maintenance');
  const [experienceYears, setExperienceYears] = useState('3');
  const [workingHours, setWorkingHours] = useState('08:00 - 19:00');
  const [idProofType, setIdProofType] = useState<'Aadhaar' | 'PAN' | 'Voter ID' | 'Driving Licence'>('Aadhaar');
  const [idProofLast4, setIdProofLast4] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankAccountLast4, setBankAccountLast4] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [upiId, setUpiId] = useState('');
  const [bio, setBio] = useState('');
  const [profilePhotoUrl, setProfilePhotoUrl] = useState<string | null>(null);

  const activeCity = useMemo(
    () => cities.find((c) => c.id === selectedCityId) || cities[0] || null,
    [cities, selectedCityId]
  );

  const toggleArea = (areaId: number) => {
    setSelectedAreaIds((prev) =>
      prev.includes(areaId) ? prev.filter((id) => id !== areaId) : [...prev, areaId]
    );
  };

  const toggleService = (svcId: number) => {
    setSelectedServiceIds((prev) =>
      prev.includes(svcId) ? prev.filter((id) => id !== svcId) : [...prev, svcId]
    );
  };

  const handlePhotoUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingPhoto(true);
    setError('');
    try {
      const url = await uploadSinglePhoto(file);
      setProfilePhotoUrl(url);
    } catch {
      setError('Profile photos can also be uploaded from your provider dashboard right after sign-up.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSendPhoneOtp = async () => {
    setError('');
    setOtpSending(true);
    try {
      const session = await startFirebasePhoneOtp(phone, 'gb-provider-recaptcha');
      setOtpSession(session);
      setOtpInput('');
      setFirebasePhoneIdToken(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request OTP.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyPhoneOtp = async () => {
    if (!otpSession) return;
    setError('');
    setOtpVerifying(true);
    try {
      const token = await otpSession.confirm(otpInput);
      setFirebasePhoneIdToken(token);
      setOtpSession(null);
      setOtpInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (!activeCity) throw new Error('Please select your operating city.');
      const areaNames = activeCity.areas
        .filter((a) => selectedAreaIds.includes(a.id))
        .map((a) => a.name)
        .join(', ');

      const res = await apiFetch<{ user: SafeUser }>('/api/auth/partner-register', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          email,
          phone,
          password,
          primarySkill,
          experienceYears: Number(experienceYears),
          cityId: activeCity.id,
          serviceAreaIds: selectedAreaIds,
          serviceIds: selectedServiceIds,
          serviceArea: areaNames || `${activeCity.name} Local Areas`,
          idProofType,
          idProofLast4,
          bio,
          workingHours,
          bankAccountName: bankAccountName || fullName,
          bankAccountLast4,
          ifscCode,
          upiId,
          profilePhotoUrl,
          ...(firebasePhoneIdToken ? { firebaseIdToken: firebasePhoneIdToken } : {}),
        }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit provider application.');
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
            Back to Home
          </button>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onOpenProviderLogin}
              className="text-xs sm:text-sm font-semibold text-[#0F2342] hover:underline whitespace-nowrap"
            >
              Provider Login
            </button>
            <button type="button" onClick={onBack} aria-label="GharBondhu Home" className="shrink-0 hidden sm:block">
              <BrandMark />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-8 sm:py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left onboarding summary */}
          <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-8">
            <SurfaceCard>
              <p className="text-xs font-semibold text-[#EA580C]">Provider Onboarding</p>
              <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#0F2342] text-balance">
                Become a GharBondhu Service Provider
              </h1>
              <p className="mt-2.5 text-sm text-slate-600 leading-relaxed">
                Join our verified local technician network across Assam. Every application is reviewed by city operations before receiving live jobs.
              </p>

              <ul className="mt-6 space-y-4 text-sm text-slate-700 border-t border-slate-100 pt-5">
                <li className="flex items-start gap-3">
                  <MapPin className="h-4 w-4 text-[#EA580C] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Choose your operating city, neighborhoods, and exact services.</span>
                </li>
                <li className="flex items-start gap-3">
                  <Wallet className="h-4 w-4 text-[#EA580C] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Transparent earnings breakdown, cash liability tracking, and payout requests.</span>
                </li>
                <li className="flex items-start gap-3">
                  <ShieldCheck className="h-4 w-4 text-[#EA580C] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Account created with pending verification status until approved by Admin.</span>
                </li>
              </ul>

              <div className="mt-6 border-t border-slate-100 pt-5 space-y-2.5 text-xs text-slate-600">
                <p>
                  Already registered as a provider?{' '}
                  <button
                    type="button"
                    onClick={onOpenProviderLogin}
                    className="font-semibold text-[#0F2342] hover:underline"
                  >
                    Sign in at the Provider Portal
                  </button>
                </p>
                <p>
                  Booking home services for yourself?{' '}
                  <button
                    type="button"
                    onClick={onOpenCustomerAuth}
                    className="font-semibold text-[#EA580C] hover:underline"
                  >
                    Customer Login / Register
                  </button>
                </p>
              </div>
            </SurfaceCard>
          </aside>

          {/* Right structured registration form */}
          <SurfaceCard className="lg:col-span-8">
            <form onSubmit={handleSubmit} className="space-y-7">
              <div className="border-b border-slate-100 pb-4">
                <h2 className="font-display text-lg font-bold text-[#0F2342]">
                  1. Account Details
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Use an active mobile number and email address for job alerts and payouts.
                </p>
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Full Name" htmlFor="pr-name" required>
                    <input
                      id="pr-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full legal name"
                      className={inputClassName}
                    />
                  </FormField>
                  <div className="space-y-2">
                    <div id="gb-provider-recaptcha" />
                    <FormField
                      label="Mobile Number"
                      htmlFor="pr-phone"
                      required
                      hint={
                        firebaseEnabled
                          ? 'Optional OTP verification speeds up onboarding approval.'
                          : 'SMS OTP activates once Firebase env vars are configured.'
                      }
                    >
                      <div className="flex gap-2">
                        <input
                          id="pr-phone"
                          type="tel"
                          required
                          value={phone}
                          onChange={(e) => {
                            setPhone(e.target.value);
                            setFirebasePhoneIdToken(null);
                            setOtpSession(null);
                          }}
                          placeholder="+91 98640 00000"
                          className={inputClassName}
                        />
                        {firebaseEnabled && (
                          firebasePhoneIdToken ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 shrink-0">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Verified
                            </span>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={otpSending}
                              onClick={handleSendPhoneOtp}
                            >
                              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                              {otpSending ? 'Sending…' : 'Verify OTP'}
                            </Button>
                          )
                        )}
                      </div>
                    </FormField>
                    {otpSession && !firebasePhoneIdToken && (
                      <div className="flex gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={otpInput}
                          onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                          placeholder="6-digit SMS OTP"
                          className={`${inputClassName} font-mono tracking-widest`}
                        />
                        <Button
                          type="button"
                          variant="navy"
                          size="sm"
                          disabled={otpVerifying || otpInput.length < 6}
                          onClick={handleVerifyPhoneOtp}
                        >
                          {otpVerifying ? 'Checking…' : 'Confirm'}
                        </Button>
                      </div>
                    )}
                  </div>
                  <FormField label="Email Address" htmlFor="pr-email" required>
                    <input
                      id="pr-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className={inputClassName}
                    />
                  </FormField>
                  <FormField
                    label="Password"
                    htmlFor="pr-password"
                    required
                    hint="Min 8 characters with a letter and number."
                  >
                    <input
                      id="pr-password"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className={inputClassName}
                    />
                  </FormField>
                </div>
              </div>

              <div className="border-b border-slate-100 pb-6 space-y-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0F2342]">
                    2. City, Service Areas &amp; Skills
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Jobs are dispatched strictly within your approved city and selected neighborhoods.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <FormField label="Operating City" htmlFor="pr-city" required>
                    <select
                      id="pr-city"
                      value={selectedCityId}
                      onChange={(e) => {
                        setSelectedCityId(Number(e.target.value));
                        setSelectedAreaIds([]);
                      }}
                      className={selectClassName}
                    >
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}, {c.stateName}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Experience (years)" htmlFor="pr-exp" required>
                    <input
                      id="pr-exp"
                      type="number"
                      min={0}
                      max={60}
                      value={experienceYears}
                      onChange={(e) => setExperienceYears(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FormField>
                  <FormField label="Working Hours" htmlFor="pr-hours">
                    <input
                      id="pr-hours"
                      type="text"
                      value={workingHours}
                      onChange={(e) => setWorkingHours(e.target.value)}
                      placeholder="08:00 - 19:00"
                      className={inputClassName}
                    />
                  </FormField>
                </div>

                {activeCity && activeCity.areas.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-700 mb-2">
                      Neighborhoods in {activeCity.name} (select all you cover)
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {activeCity.areas.map((area) => {
                        const checked = selectedAreaIds.includes(area.id);
                        return (
                          <button
                            key={area.id}
                            type="button"
                            onClick={() => toggleArea(area.id)}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                              checked
                                ? 'border-[#0F2342] bg-[#0F2342] text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {area.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <p className="text-xs font-semibold text-slate-700 mb-2">Services You Offer</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    {services.map((svc) => (
                      <label key={svc.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedServiceIds.includes(svc.id)}
                          onChange={() => toggleService(svc.id)}
                          className="h-4 w-4 rounded border-slate-300 text-[#0F2342]"
                        />
                        <span className="truncate">{svc.name}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <FormField label="Primary Skill" htmlFor="pr-skill" required>
                  <input
                    id="pr-skill"
                    type="text"
                    required
                    value={primarySkill}
                    onChange={(e) => setPrimarySkill(e.target.value)}
                    className={inputClassName}
                  />
                </FormField>
              </div>

              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0F2342]">
                    3. Verification &amp; Payout Details
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Provide only the last 4 characters of ID proof for initial onboarding verification.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="ID Proof Type" htmlFor="pr-id-type" required>
                    <select
                      id="pr-id-type"
                      value={idProofType}
                      onChange={(e) =>
                        setIdProofType(e.target.value as 'Aadhaar' | 'PAN' | 'Voter ID' | 'Driving Licence')
                      }
                      className={selectClassName}
                    >
                      <option value="Aadhaar">Aadhaar</option>
                      <option value="PAN">PAN</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="Driving Licence">Driving Licence</option>
                    </select>
                  </FormField>
                  <FormField label="ID Last 4 Characters" htmlFor="pr-id-last4" required>
                    <input
                      id="pr-id-last4"
                      type="text"
                      required
                      minLength={4}
                      maxLength={8}
                      value={idProofLast4}
                      onChange={(e) => setIdProofLast4(e.target.value)}
                      placeholder="4821"
                      className={`${inputClassName} font-mono`}
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Account Holder Name (optional)" htmlFor="pr-bank-name">
                    <input
                      id="pr-bank-name"
                      type="text"
                      value={bankAccountName}
                      onChange={(e) => setBankAccountName(e.target.value)}
                      placeholder="Same as full name"
                      className={inputClassName}
                    />
                  </FormField>
                  <FormField label="UPI ID for Payouts (optional)" htmlFor="pr-upi">
                    <input
                      id="pr-upi"
                      type="text"
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                      placeholder="name@upi"
                      className={inputClassName}
                    />
                  </FormField>
                  <FormField label="Bank Account Last 4 (optional)" htmlFor="pr-bank-last4">
                    <input
                      id="pr-bank-last4"
                      type="text"
                      maxLength={6}
                      value={bankAccountLast4}
                      onChange={(e) => setBankAccountLast4(e.target.value)}
                      placeholder="4419"
                      className={`${inputClassName} font-mono`}
                    />
                  </FormField>
                  <FormField label="IFSC Code (optional)" htmlFor="pr-ifsc">
                    <input
                      id="pr-ifsc"
                      type="text"
                      maxLength={15}
                      value={ifscCode}
                      onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
                      placeholder="SBIN0000067"
                      className={`${inputClassName} font-mono`}
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Short Experience Summary" htmlFor="pr-bio">
                    <textarea
                      id="pr-bio"
                      rows={3}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Tell customers about your expertise and reliability…"
                      className={textareaClassName}
                    />
                  </FormField>
                  <div>
                    <p className="text-xs font-semibold text-slate-700 mb-1.5">
                      Profile Photo (optional — can add later)
                    </p>
                    <label className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-xs font-medium text-slate-600 cursor-pointer hover:bg-slate-100 transition-colors">
                      {profilePhotoUrl ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Upload className="h-5 w-5 text-[#EA580C]" aria-hidden="true" />
                      )}
                      <span>
                        {uploadingPhoto
                          ? 'Uploading…'
                          : profilePhotoUrl
                            ? 'Photo uploaded'
                            : 'Choose JPG / PNG'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => handlePhotoUpload(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}

              <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  By registering, you agree to city-level verification before receiving customer bookings.
                </p>
                <Button type="submit" variant="primary" size="lg" disabled={loading}>
                  {loading ? 'Submitting…' : 'Submit Provider Application'}
                </Button>
              </div>
            </form>
          </SurfaceCard>
        </div>
      </main>
    </div>
  );
};
