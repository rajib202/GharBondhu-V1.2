import type { MarketplaceCategory } from './types.ts';

export type SiteThemeId = 'classic' | 'elegant_blue' | 'modern_emerald' | 'warm_premium';

export interface SiteThemeTokens {
  id: SiteThemeId;
  name: string;
  description: string;
  primary: string;
  primaryHover: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
  canvas: string;
  surface: string;
  subtle: string;
  border: string;
  text: string;
  muted: string;
}

export const SITE_THEMES: Record<SiteThemeId, SiteThemeTokens> = {
  classic: {
    id: 'classic',
    name: 'Classic GharBondhu',
    description: 'Signature deep navy, crisp white, and saffron accent.',
    primary: '#0F2342',
    primaryHover: '#17325C',
    accent: '#EA580C',
    accentHover: '#C2410C',
    accentSoft: '#FFF7ED',
    canvas: '#F4F6F9',
    surface: '#FFFFFF',
    subtle: '#F8FAFC',
    border: '#E2E8F0',
    text: '#0F172A',
    muted: '#64748B',
  },
  elegant_blue: {
    id: 'elegant_blue',
    name: 'Elegant Blue',
    description: 'Refined slate blue and cool white architectural palette.',
    primary: '#1E3A8A',
    primaryHover: '#1D4ED8',
    accent: '#0284C7',
    accentHover: '#0369A1',
    accentSoft: '#F0F9FF',
    canvas: '#F1F5F9',
    surface: '#FFFFFF',
    subtle: '#F8FAFC',
    border: '#CBD5E1',
    text: '#0F172A',
    muted: '#475569',
  },
  modern_emerald: {
    id: 'modern_emerald',
    name: 'Modern Emerald',
    description: 'Calm botanical emerald paired with crisp neutral surfaces.',
    primary: '#064E3B',
    primaryHover: '#065F46',
    accent: '#059669',
    accentHover: '#047857',
    accentSoft: '#ECFDF5',
    canvas: '#F4F7F5',
    surface: '#FFFFFF',
    subtle: '#F8FAF9',
    border: '#D1DDD6',
    text: '#0F1F18',
    muted: '#4B6358',
  },
  warm_premium: {
    id: 'warm_premium',
    name: 'Warm Premium',
    description: 'Ivory linen canvas with deep charcoal and subtle amber.',
    primary: '#292524',
    primaryHover: '#44403C',
    accent: '#B45309',
    accentHover: '#92400E',
    accentSoft: '#FEF3C7',
    canvas: '#FAF8F5',
    surface: '#FFFFFF',
    subtle: '#F5F2EC',
    border: '#E7E2D8',
    text: '#1C1917',
    muted: '#57534E',
  },
};

export const SITE_THEME_LIST: SiteThemeTokens[] = Object.values(SITE_THEMES);

export interface SiteFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface SiteHowStep {
  step: string;
  title: string;
  description: string;
}

export interface SiteContentConfig {
  themeId: SiteThemeId;
  heroEyebrow: string;
  heroHeadline: string;
  heroSubtitle: string;
  heroImageUrl: string;
  categoryOrder: MarketplaceCategory[];
  hiddenCategories: MarketplaceCategory[];
  showPlansSection: boolean;
  showReviewsSection: boolean;
  partnerCtaTitle: string;
  partnerCtaBody: string;
  footerTagline: string;
  contactEmail: string;
  contactPhone: string;
  seoTitle: string;
  seoDescription: string;
  howSteps: SiteHowStep[];
  faqs: SiteFaqItem[];
  updatedAt?: string;
}

export interface SiteConfigHistoryEntry {
  id: number;
  action: 'save_draft' | 'publish' | 'rollback';
  actorName: string;
  themeId: SiteThemeId;
  summary: string;
  createdAt: string;
}

export interface AdminSiteConfigPayload {
  draft: SiteContentConfig;
  published: SiteContentConfig;
  previousPublished: SiteContentConfig | null;
  history: SiteConfigHistoryEntry[];
  hasUnpublishedChanges: boolean;
}

export const DEFAULT_SITE_CONTENT: SiteContentConfig = {
  themeId: 'classic',
  heroEyebrow: 'Trusted Home Services',
  heroHeadline: 'Trusted local home services in your city.',
  heroSubtitle:
    'Book verified electricians, plumbers, cleaners, AC technicians, and monthly property care specialists with transparent upfront pricing.',
  heroImageUrl: '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg',
  categoryOrder: [
    'HOME MAINTENANCE',
    'HOME CLEANING',
    'PROPERTY MANAGEMENT',
    'OTHER SERVICES',
  ],
  hiddenCategories: [],
  showPlansSection: true,
  showReviewsSection: true,
  partnerCtaTitle: 'Grow your service business across Assam with GharBondhu.',
  partnerCtaBody:
    'Set your preferred neighborhoods, keep transparent earnings on every completed job, and get direct bookings from verified homeowners.',
  footerTagline: 'Your City. Your Services. Your Trusted Partner.',
  contactEmail: 'support@gharbondhu.in',
  contactPhone: '+91 94350 00000',
  seoTitle: 'GharBondhu — Multi-City Home Services & Property Management',
  seoDescription:
    'Book verified local home service professionals and property management across cities in Assam, India.',
  howSteps: [
    {
      step: '01',
      title: 'Choose your city & service',
      description: 'Pick your locality to view available services, transparent rates, and local pros.',
    },
    {
      step: '02',
      title: 'Select date, time & requirements',
      description: 'Share issue details, photos, or if replacement parts may be needed.',
    },
    {
      step: '03',
      title: 'Approve estimates before extra work',
      description: 'No silent price increases—review and approve any additional labour or parts first.',
    },
    {
      step: '04',
      title: 'Confirm completion with OTP',
      description: 'Every job closes securely with before/after photos and your 6-digit completion code.',
    },
  ],
  faqs: [
    {
      id: 'faq-pricing',
      question: 'How does GharBondhu pricing work?',
      answer:
        'Services use transparent Fixed Price, Minimum/Starting Price, or Inspection Quotation rates. Any extra work or replacement parts require your explicit approval before work begins.',
    },
    {
      id: 'faq-otp',
      question: 'Why do I need a completion OTP?',
      answer:
        'Your booking-specific 6-digit OTP confirms you are satisfied with the completed job and prevents premature or unauthorized closure.',
    },
    {
      id: 'faq-cities',
      question: 'Which cities are currently supported?',
      answer:
        'GharBondhu launches in Dibrugarh and expands across Guwahati, Jorhat, Tinsukia, Sivasagar, Tezpur, and Nagaon. Use Request Area if your locality is not live yet.',
    },
  ],
};

/** Blocks javascript:, data:, vbscript: and non-http(s) URLs. Allows same-origin / paths. */
export function isSafeSiteUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function applySiteTheme(themeId: SiteThemeId): SiteThemeTokens {
  const tokens = SITE_THEMES[themeId] || SITE_THEMES.classic;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.gbTheme = tokens.id;
    root.style.setProperty('--gb-primary', tokens.primary);
    root.style.setProperty('--gb-primary-hover', tokens.primaryHover);
    root.style.setProperty('--gb-accent', tokens.accent);
    root.style.setProperty('--gb-accent-hover', tokens.accentHover);
    root.style.setProperty('--gb-accent-soft', tokens.accentSoft);
    root.style.setProperty('--color-gb-canvas', tokens.canvas);
    root.style.setProperty('--color-gb-surface', tokens.surface);
    root.style.setProperty('--color-gb-subtle', tokens.subtle);
    root.style.setProperty('--color-gb-border', tokens.border);
    root.style.setProperty('--color-gb-text', tokens.text);
    root.style.setProperty('--color-gb-muted', tokens.muted);
  }
  return tokens;
}

export function mergeSiteConfig(partial?: Partial<SiteContentConfig> | null): SiteContentConfig {
  if (!partial) return { ...DEFAULT_SITE_CONTENT };
  const themeId: SiteThemeId =
    partial.themeId && partial.themeId in SITE_THEMES ? partial.themeId : DEFAULT_SITE_CONTENT.themeId;
  return {
    ...DEFAULT_SITE_CONTENT,
    ...partial,
    themeId,
    heroImageUrl:
      typeof partial.heroImageUrl === 'string' && isSafeSiteUrl(partial.heroImageUrl)
        ? partial.heroImageUrl || DEFAULT_SITE_CONTENT.heroImageUrl
        : DEFAULT_SITE_CONTENT.heroImageUrl,
    categoryOrder:
      Array.isArray(partial.categoryOrder) && partial.categoryOrder.length > 0
        ? partial.categoryOrder
        : DEFAULT_SITE_CONTENT.categoryOrder,
    hiddenCategories: Array.isArray(partial.hiddenCategories) ? partial.hiddenCategories : [],
    howSteps:
      Array.isArray(partial.howSteps) && partial.howSteps.length > 0
        ? partial.howSteps
        : DEFAULT_SITE_CONTENT.howSteps,
    faqs: Array.isArray(partial.faqs) ? partial.faqs : DEFAULT_SITE_CONTENT.faqs,
  };
}
