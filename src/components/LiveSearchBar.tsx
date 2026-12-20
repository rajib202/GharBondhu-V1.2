import React, { useRef } from 'react';
import { Search, X } from 'lucide-react';
import type { LocationPreference, SearchSuggestionResponse } from '../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { useI18n } from '../lib/i18n.tsx';

interface LiveSearchBarProps {
  value: string;
  onChange: (val: string) => void;
  location: LocationPreference | null;
  onSubmitSearch: (query: string, response: SearchSuggestionResponse | null) => void;
  onClearSearch?: () => void;
  searching?: boolean;
  onSearchingChange?: (busy: boolean) => void;
}

/**
 * Clean single-field city-aware search bar (Master Spec V3 §8.1).
 * Strictly NO dropdown suggestions, NO popular search lists, and NO recent searches below the input.
 * Calls the typo-tolerant, synonym-aware backend /api/search endpoint on submit / Enter.
 */
export const LiveSearchBar: React.FC<LiveSearchBarProps> = ({
  value,
  onChange,
  location,
  onSubmitSearch,
  onClearSearch,
  searching = false,
  onSearchingChange,
}) => {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      onClearSearch?.();
      onSubmitSearch('', null);
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    onSearchingChange?.(true);
    try {
      const params = new URLSearchParams({ q: trimmed, limit: '24' });
      if (location?.cityId) params.set('cityId', String(location.cityId));
      if (location?.serviceAreaId) params.set('serviceAreaId', String(location.serviceAreaId));
      const data = await apiFetch<SearchSuggestionResponse>(`/api/search?${params.toString()}`, {
        signal: ctrl.signal,
      });
      onSubmitSearch(trimmed, data);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onSubmitSearch(trimmed, null);
      }
    } finally {
      onSearchingChange?.(false);
    }
  };

  const handleClear = () => {
    abortRef.current?.abort();
    onChange('');
    onSearchingChange?.(false);
    onClearSearch?.();
    onSubmitSearch('', null);
    inputRef.current?.focus();
  };

  return (
    <form
      onSubmit={handleSubmit}
      role="search"
      className="flex flex-1 min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm"
    >
      <div className="relative flex flex-1 min-w-0 items-center">
        <Search className="absolute left-3 h-4 w-4 text-slate-400 pointer-events-none" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          autoComplete="off"
          aria-label={t('hero.searchPlaceholder')}
          value={value}
          onChange={(e) => {
            const next = e.target.value;
            onChange(next);
            if (!next.trim()) {
              onClearSearch?.();
            }
          }}
          placeholder={t('hero.searchPlaceholder')}
          className="w-full min-h-[44px] rounded-lg pl-9 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {value && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute right-0.5 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <button
        type="submit"
        disabled={searching}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#EA580C] px-4 sm:px-5 min-h-[44px] text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        style={{ backgroundColor: 'var(--gb-accent, #EA580C)' }}
      >
        <Search className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{searching ? 'Searching…' : t('hero.searchBtn')}</span>
      </button>
    </form>
  );
};
