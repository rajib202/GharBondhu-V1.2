import React, { useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type {
  CityRecord,
  FirebaseAuthStatus,
  OtpSmsPublicStatus,
  SafeUser,
} from '../shared/types.ts';
import { LanguageSwitcher, useI18n } from '../lib/i18n.tsx';
import { AuthView } from './AuthView.tsx';
import { BrandMark, Button } from './ui/index.ts';

export const WELCOME_SEEN_KEY = 'gharbondhu_welcome_seen';
export const ONBOARDING_DONE_KEY = 'gharbondhu_onboarding_done';

export function hasSeenWelcome(): boolean {
  try {
    return (
      localStorage.getItem(ONBOARDING_DONE_KEY) === '1' ||
      localStorage.getItem(WELCOME_SEEN_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function markWelcomeSeen() {
  try {
    localStorage.setItem(WELCOME_SEEN_KEY, '1');
    localStorage.setItem(ONBOARDING_DONE_KEY, '1');
  } catch {
    // Ignore storage errors gracefully
  }
}

export function resetWelcomeSeen() {
  try {
    localStorage.removeItem(WELCOME_SEEN_KEY);
    localStorage.removeItem(ONBOARDING_DONE_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}

interface WelcomeOverlayProps {
  dataMode: 'live' | 'demo';
  cities: CityRecord[];
  defaultCityId: number | null;
  demoHints?: { customerEmail: string; note: string };
  firebaseAuth?: FirebaseAuthStatus;
  otpSettings?: OtpSmsPublicStatus;
  onAuthenticated: (user: SafeUser) => void;
  onBrowseMarketplace: () => void;
  onProviderRegister: () => void;
  onProviderLogin: () => void;
}

/**
 * First-launch onboarding experience (Master Spec V3 Phase 2B):
 *   Screen 1 — Welcome (minimal light iOS-inspired screen with Assamese, Hindi, English greetings + Next button)
 *   Screen 2 — Existing Customer Login / Registration (embedded AuthView with clear "Skip for now")
 *   Screen 3 — Normal Marketplace Home (entered on auth success or skip)
 *
 * Completion/skip state is persisted locally so returning users are never interrupted.
 */
export const WelcomeOverlay: React.FC<WelcomeOverlayProps> = ({
  dataMode,
  cities,
  defaultCityId,
  demoHints,
  firebaseAuth,
  otpSettings,
  onAuthenticated,
  onBrowseMarketplace,
  onProviderRegister,
  onProviderLogin,
}) => {
  const { t } = useI18n();
  const [step, setStep] = useState<'welcome' | 'auth'>('welcome');

  const finishAndBrowse = () => {
    markWelcomeSeen();
    onBrowseMarketplace();
  };

  const handleAuthed = (user: SafeUser) => {
    markWelcomeSeen();
    onAuthenticated(user);
  };

  if (step === 'auth') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur">
          <div className="mx-auto max-w-5xl px-4 h-14 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep('welcome')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#0F2342] min-h-[40px]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </button>
            <BrandMark size="sm" />
            <button
              type="button"
              onClick={finishAndBrowse}
              className="text-sm font-semibold text-[#0F2342] hover:opacity-75 min-h-[40px] px-2"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              Skip for now
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 py-6 sm:py-10 animate-panel-enter">
          <div className="w-full max-w-lg">
            <AuthView
              dataMode={dataMode}
              cities={cities}
              defaultCityId={defaultCityId}
              initialMode="login"
              demoHints={demoHints}
              firebaseAuth={firebaseAuth}
              otpSettings={otpSettings}
              embedded
              onSkip={finishAndBrowse}
              onAuthenticated={handleAuthed}
              onBack={() => setStep('welcome')}
              onOpenProviderRegister={() => {
                markWelcomeSeen();
                onProviderRegister();
              }}
              onOpenProfessionalPortal={() => {
                markWelcomeSeen();
                onProviderLogin();
              }}
            />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-[#F8FAFC] to-[#EEF2F7] text-[#0F172A] flex flex-col">
      <header className="px-5 pt-5 pb-2 flex items-center justify-between max-w-5xl w-full mx-auto">
        <BrandMark size="sm" />
        <LanguageSwitcher compact />
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-10 text-center">
        <div className="w-full max-w-md space-y-8 animate-panel-enter">
          <div className="mx-auto h-20 w-20 rounded-[22px] border border-slate-200/80 bg-white shadow-sm flex items-center justify-center overflow-hidden">
            <img
              src="/favicon.ico"
              alt="GharBondhu"
              width={64}
              height={64}
              className="h-16 w-16 object-cover rounded-2xl"
            />
          </div>

          <div className="space-y-4">
            <h1
              className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0F2342] leading-tight text-balance"
              style={{ color: 'var(--gb-primary, #0F2342)' }}
            >
              নমস্কাৰ
              <span className="block mt-1 text-2xl sm:text-3xl font-bold text-[#0F2342]/85">
                नमस्ते
              </span>
              <span
                className="block mt-1 text-xl sm:text-2xl font-semibold text-[#EA580C]"
                style={{ color: 'var(--gb-accent, #EA580C)' }}
              >
                Welcome
              </span>
            </h1>

            <p className="text-sm text-slate-600 leading-relaxed max-w-xs mx-auto">
              {t('welcome.subtitle')}
            </p>
          </div>

          <div className="space-y-3 pt-2">
            <Button
              type="button"
              variant="primary"
              size="lg"
              fullWidth
              className="min-h-[52px] rounded-2xl text-base font-semibold shadow-sm"
              style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
              onClick={() => setStep('auth')}
            >
              Next
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>

            <button
              type="button"
              onClick={finishAndBrowse}
              className="w-full min-h-[44px] text-sm font-medium text-slate-500 hover:text-[#0F2342] transition-colors"
            >
              Skip for now
            </button>
          </div>

          {/* Step progress dots */}
          <div className="flex items-center justify-center gap-2 pt-2" aria-label="Onboarding step 1 of 2">
            <span
              className="h-1.5 w-6 rounded-full bg-[#0F2342]"
              style={{ backgroundColor: 'var(--gb-primary, #0F2342)' }}
            />
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
          </div>

          {/* Desktop-only quiet partner links */}
          <div className="hidden md:flex items-center justify-center gap-5 pt-4 border-t border-slate-200/70 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => {
                markWelcomeSeen();
                onProviderRegister();
              }}
              className="font-semibold text-[#0F2342] hover:underline"
            >
              {t('nav.becomeProvider')}
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                markWelcomeSeen();
                onProviderLogin();
              }}
              className="hover:text-[#0F2342] hover:underline"
            >
              {t('nav.portalLogin')}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
