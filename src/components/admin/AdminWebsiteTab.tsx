import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  History,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_SITE_CONTENT,
  SITE_THEME_LIST,
  applySiteTheme,
  type AdminSiteConfigPayload,
  type SiteContentConfig,
  type SiteThemeId,
} from '../../shared/siteConfig.ts';
import { MARKETPLACE_CATEGORIES, type MarketplaceCategory } from '../../shared/types.ts';
import { apiFetch, formatDateTimeShort } from '../../lib/api.ts';
import {
  Button,
  ErrorBanner,
  FormField,
  NoticeBanner,
  SurfaceCard,
  inputClassName,
  textareaClassName,
} from '../ui/index.ts';

interface AdminWebsiteTabProps {
  onPublished?: (published: SiteContentConfig) => void;
}

export const AdminWebsiteTab: React.FC<AdminWebsiteTabProps> = ({ onPublished }) => {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [payload, setPayload] = useState<AdminSiteConfigPayload | null>(null);
  const [draft, setDraft] = useState<SiteContentConfig>(DEFAULT_SITE_CONTENT);
  const [previewing, setPreviewing] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<AdminSiteConfigPayload>('/api/admin/site-config');
      setPayload(data);
      setDraft(data.draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load website configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  // Restore published theme when leaving preview mode
  useEffect(() => {
    if (!previewing && payload?.published?.themeId) {
      applySiteTheme(payload.published.themeId);
    } else if (previewing) {
      applySiteTheme(draft.themeId);
    }
  }, [previewing, draft.themeId, payload?.published?.themeId]);

  useEffect(() => {
    return () => {
      if (payload?.published?.themeId) applySiteTheme(payload.published.themeId);
    };
  }, [payload?.published?.themeId]);

  const handleSaveDraft = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiFetch<AdminSiteConfigPayload>('/api/admin/site-config/draft', {
        method: 'PUT',
        body: JSON.stringify({ draft, summary: `Saved draft (${draft.themeId})` }),
      });
      setPayload(data);
      setDraft(data.draft);
      setNotice('Draft saved. Preview changes or publish when ready.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      // Save latest unsaved edits first so Publish always publishes what's on screen
      await apiFetch<AdminSiteConfigPayload>('/api/admin/site-config/draft', {
        method: 'PUT',
        body: JSON.stringify({ draft, summary: `Pre-publish update (${draft.themeId})` }),
      });
      const data = await apiFetch<AdminSiteConfigPayload>('/api/admin/site-config/publish', {
        method: 'POST',
        body: JSON.stringify({ summary: `Published theme "${draft.themeId}" and website content` }),
      });
      setPayload(data);
      setDraft(data.draft);
      setPreviewing(false);
      applySiteTheme(data.published.themeId);
      onPublished?.(data.published);
      setNotice('Published live! Public website content and theme updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to publish changes.');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiFetch<AdminSiteConfigPayload>('/api/admin/site-config/rollback', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setPayload(data);
      setDraft(data.draft);
      setPreviewing(false);
      applySiteTheme(data.published.themeId);
      onPublished?.(data.published);
      setNotice('Restored previous published version.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore previous version.');
    } finally {
      setBusy(false);
    }
  };

  const moveCategory = (index: number, delta: -1 | 1) => {
    const ordered = [...(draft.categoryOrder || MARKETPLACE_CATEGORIES)];
    MARKETPLACE_CATEGORIES.forEach((c) => {
      if (!ordered.includes(c)) ordered.push(c);
    });
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= ordered.length) return;
    [ordered[index], ordered[nextIdx]] = [ordered[nextIdx], ordered[index]];
    setDraft({ ...draft, categoryOrder: ordered });
  };

  const toggleCategoryHidden = (cat: MarketplaceCategory) => {
    const set = new Set(draft.hiddenCategories || []);
    if (set.has(cat)) set.delete(cat);
    else set.add(cat);
    setDraft({ ...draft, hiddenCategories: [...set] });
  };

  const addFaq = () => {
    setDraft({
      ...draft,
      faqs: [
        ...draft.faqs,
        {
          id: `faq-${Date.now()}`,
          question: 'New question',
          answer: 'Clear, helpful answer for customers.',
        },
      ],
    });
  };

  if (loading) {
    return (
      <SurfaceCard>
        <p className="text-sm text-slate-500">Loading website content and themes…</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0F2342]">Website Content &amp; Themes</h2>
          <p className="text-xs text-slate-500">
            Manage public landing page copy, categories, FAQs, SEO metadata, and colour themes without code changes.
            {payload?.hasUnpublishedChanges ? ' · Unpublished draft changes pending.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setPreviewing((v) => !v)}
          >
            {previewing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {previewing ? 'Stop Preview' : 'Preview Theme'}
          </Button>
          {payload?.previousPublished && (
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={handleRollback}>
              <RotateCcw className="h-3.5 w-3.5" />
              Restore Previous
            </Button>
          )}
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={handleSaveDraft}>
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={busy} onClick={handlePublish}>
            <Send className="h-3.5 w-3.5" />
            {busy ? 'Publishing…' : 'Publish Live'}
          </Button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError('')} />}
      {notice && <NoticeBanner onDismiss={() => setNotice('')}>{notice}</NoticeBanner>}

      {/* Theme Selector */}
      <SurfaceCard className="space-y-4">
        <div className="flex items-center gap-2">
          <Palette className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
          <h3 className="font-display text-base font-bold text-[#0F2342]">Public Website Theme</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {SITE_THEME_LIST.map((theme) => {
            const active = draft.themeId === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => setDraft({ ...draft, themeId: theme.id as SiteThemeId })}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-[#0F2342] bg-slate-50 ring-2 ring-[#0F2342]/15'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="h-5 w-5 rounded-md border border-black/10" style={{ backgroundColor: theme.primary }} />
                    <span className="h-5 w-5 rounded-md border border-black/10" style={{ backgroundColor: theme.accent }} />
                    <span className="h-5 w-5 rounded-md border border-slate-200" style={{ backgroundColor: theme.canvas }} />
                  </div>
                  {active && <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />}
                </div>
                <p className="mt-3 text-sm font-bold text-[#0F2342]">{theme.name}</p>
                <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">{theme.description}</p>
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {/* Hero & Branding Content */}
      <SurfaceCard className="space-y-4">
        <h3 className="font-display text-base font-bold text-[#0F2342]">Hero Section</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField label="Hero Eyebrow" htmlFor="cms-eyebrow">
            <input
              id="cms-eyebrow"
              value={draft.heroEyebrow}
              onChange={(e) => setDraft({ ...draft, heroEyebrow: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Hero Image URL (relative or https)" htmlFor="cms-hero-img">
            <input
              id="cms-hero-img"
              value={draft.heroImageUrl}
              onChange={(e) => setDraft({ ...draft, heroImageUrl: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Hero Headline" htmlFor="cms-headline">
            <input
              id="cms-headline"
              value={draft.heroHeadline}
              onChange={(e) => setDraft({ ...draft, heroHeadline: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Hero Supporting Text" htmlFor="cms-subtitle">
            <textarea
              id="cms-subtitle"
              rows={2}
              value={draft.heroSubtitle}
              onChange={(e) => setDraft({ ...draft, heroSubtitle: e.target.value })}
              className={textareaClassName}
            />
          </FormField>
        </div>
      </SurfaceCard>

      {/* Category Order & Section Visibility */}
      <SurfaceCard className="space-y-4">
        <h3 className="font-display text-base font-bold text-[#0F2342]">Category Order &amp; Sections</h3>
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {draft.categoryOrder.map((cat, idx) => {
            const hidden = draft.hiddenCategories.includes(cat);
            return (
              <div key={cat} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className={`font-medium ${hidden ? 'text-slate-400 line-through' : 'text-[#0F2342]'}`}>
                  {cat}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveCategory(idx, -1)}
                    disabled={idx === 0}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                    aria-label={`Move ${cat} up`}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveCategory(idx, 1)}
                    disabled={idx === draft.categoryOrder.length - 1}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                    aria-label={`Move ${cat} down`}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleCategoryHidden(cat)}
                    className="ml-2 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {hidden ? 'Show' : 'Hide'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-6 pt-1 text-xs font-medium text-slate-700">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.showPlansSection}
              onChange={(e) => setDraft({ ...draft, showPlansSection: e.target.checked })}
            />
            Show Monthly Property Care Plans section
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.showReviewsSection}
              onChange={(e) => setDraft({ ...draft, showReviewsSection: e.target.checked })}
            />
            Show Approved Customer Reviews section
          </label>
        </div>
      </SurfaceCard>

      {/* FAQs */}
      <SurfaceCard className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold text-[#0F2342]">Public FAQs</h3>
          <Button type="button" variant="secondary" size="sm" onClick={addFaq}>
            <Plus className="h-3.5 w-3.5" />
            Add FAQ
          </Button>
        </div>
        <div className="space-y-3">
          {draft.faqs.map((faq, idx) => (
            <div key={faq.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <input
                  value={faq.question}
                  onChange={(e) => {
                    const next = [...draft.faqs];
                    next[idx] = { ...faq, question: e.target.value };
                    setDraft({ ...draft, faqs: next });
                  }}
                  className={inputClassName}
                  aria-label="FAQ question"
                />
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, faqs: draft.faqs.filter((_, i) => i !== idx) })}
                  className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                  aria-label="Delete FAQ"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <textarea
                rows={2}
                value={faq.answer}
                onChange={(e) => {
                  const next = [...draft.faqs];
                  next[idx] = { ...faq, answer: e.target.value };
                  setDraft({ ...draft, faqs: next });
                }}
                className={textareaClassName}
                aria-label="FAQ answer"
              />
            </div>
          ))}
        </div>
      </SurfaceCard>

      {/* Partner CTA, Footer & SEO */}
      <SurfaceCard className="space-y-4">
        <h3 className="font-display text-base font-bold text-[#0F2342]">Partner Callout, Contact &amp; SEO</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField label="Partner CTA Heading" htmlFor="cms-pcta-title">
            <input
              id="cms-pcta-title"
              value={draft.partnerCtaTitle}
              onChange={(e) => setDraft({ ...draft, partnerCtaTitle: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Footer Tagline" htmlFor="cms-footer">
            <input
              id="cms-footer"
              value={draft.footerTagline}
              onChange={(e) => setDraft({ ...draft, footerTagline: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Contact Email" htmlFor="cms-email">
            <input
              id="cms-email"
              type="email"
              value={draft.contactEmail}
              onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="Contact / WhatsApp Phone" htmlFor="cms-phone">
            <input
              id="cms-phone"
              value={draft.contactPhone}
              onChange={(e) => setDraft({ ...draft, contactPhone: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="SEO Page Title" htmlFor="cms-seo-title">
            <input
              id="cms-seo-title"
              value={draft.seoTitle}
              onChange={(e) => setDraft({ ...draft, seoTitle: e.target.value })}
              className={inputClassName}
            />
          </FormField>
          <FormField label="SEO Meta Description" htmlFor="cms-seo-desc">
            <textarea
              id="cms-seo-desc"
              rows={2}
              value={draft.seoDescription}
              onChange={(e) => setDraft({ ...draft, seoDescription: e.target.value })}
              className={textareaClassName}
            />
          </FormField>
        </div>
      </SurfaceCard>

      {/* Change History */}
      {payload?.history && payload.history.length > 0 && (
        <SurfaceCard className="space-y-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-[#0F2342]">Change History</h3>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {payload.history.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-semibold text-[#0F2342] capitalize">{entry.action.replace('_', ' ')}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-700">{entry.summary}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-500">Theme: {entry.themeId}</span>
                </div>
                <div className="text-slate-400 tabular-nums">
                  {entry.actorName} · {formatDateTimeShort(entry.createdAt)}
                </div>
              </div>
            ))}
          </div>
        </SurfaceCard>
      )}
    </div>
  );
};
