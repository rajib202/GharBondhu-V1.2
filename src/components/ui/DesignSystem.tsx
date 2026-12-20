import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export const inputClassName =
  'w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 transition-colors focus:border-[#0F2342] focus:outline-none focus:ring-2 focus:ring-[#0F2342]/12 disabled:bg-slate-50 disabled:text-slate-500';

export const selectClassName =
  'w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#0F172A] transition-colors focus:border-[#0F2342] focus:outline-none focus:ring-2 focus:ring-[#0F2342]/12 disabled:bg-slate-50 disabled:text-slate-500';

export const textareaClassName =
  'w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 transition-colors focus:border-[#0F2342] focus:outline-none focus:ring-2 focus:ring-[#0F2342]/12 disabled:bg-slate-50 disabled:text-slate-500';

export type ButtonVariant = 'primary' | 'navy' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-[#EA580C] text-white hover:bg-[#C2410C] border border-transparent',
  navy: 'bg-[#0F2342] text-white hover:bg-[#17325C] border border-transparent',
  secondary: 'bg-white text-[#0F2342] hover:bg-slate-50 border border-slate-300',
  ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 hover:text-[#0F2342] border border-transparent',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 border border-transparent',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs gap-1.5 min-h-[34px]',
  md: 'px-4 py-2 text-sm gap-2 min-h-[40px]',
  lg: 'px-5 py-2.5 text-sm gap-2 min-h-[44px]',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'navy',
  size = 'md',
  fullWidth = false,
  className = '',
  type = 'button',
  ...props
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center rounded-lg font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-60 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
    {...props}
  />
);

export const SurfaceCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}> = ({ children, className = '', padded = true }) => (
  <div
    className={`rounded-xl border border-slate-200 bg-white ${padded ? 'p-5 sm:p-6' : ''} ${className}`}
  >
    {children}
  </div>
);

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
  action?: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, eyebrow, action, className = '' }) => (
  <div className={`flex flex-col sm:flex-row sm:items-end justify-between gap-3 ${className}`}>
    <div className="min-w-0">
      {eyebrow && (
        <p className="text-xs font-semibold text-[#EA580C] mb-1">{eyebrow}</p>
      )}
      <h2 className="font-display text-lg sm:text-xl font-bold text-[#0F2342] tracking-tight text-balance">
        {title}
      </h2>
      {subtitle && <p className="mt-1 text-sm text-slate-500 max-w-2xl">{subtitle}</p>}
    </div>
    {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
  </div>
);

export const KpiMetricCard: React.FC<{
  label: string;
  value: string | number;
  helper?: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}> = ({ label, value, helper, icon: Icon, onClick }) => {
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        {Icon && <Icon className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />}
      </div>
      <p className="mt-2 font-display text-2xl font-bold tracking-tight text-[#0F2342] tabular-nums">
        {value}
      </p>
      {helper && <p className="mt-1 text-xs text-slate-500 truncate">{helper}</p>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left rounded-xl border border-slate-200 bg-white p-5 hover:border-slate-300 transition-colors duration-150"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      {content}
    </div>
  );
};

export const DataTableShell: React.FC<{
  title?: string;
  description?: string;
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, description, toolbar, footer, children, className = '' }) => (
  <div className={`rounded-xl border border-slate-200 bg-white overflow-hidden ${className}`}>
    {(title || description || toolbar) && (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="min-w-0">
          {title && <h3 className="font-display text-sm sm:text-base font-bold text-[#0F2342]">{title}</h3>}
          {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
        </div>
        {toolbar && <div className="flex flex-wrap items-center gap-2 shrink-0">{toolbar}</div>}
      </div>
    )}
    <div className="overflow-x-auto">{children}</div>
    {footer && (
      <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
        {footer}
      </div>
    )}
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number; cols?: number }> = ({ rows = 5, cols = 4 }) => (
  <div className="divide-y divide-slate-100" aria-busy="true" aria-label="Loading records">
    {Array.from({ length: rows }).map((_, rIdx) => (
      <div key={rIdx} className="flex items-center gap-4 px-5 py-3.5">
        {Array.from({ length: cols }).map((__, cIdx) => (
          <div
            key={cIdx}
            className="h-3.5 flex-1 rounded bg-slate-100 animate-pulse"
          />
        ))}
      </div>
    ))}
  </div>
);

export const NoticeBanner: React.FC<{
  tone?: 'success' | 'info' | 'warning';
  children: React.ReactNode;
  onDismiss?: () => void;
}> = ({ tone = 'success', children, onDismiss }) => {
  const styles =
    tone === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : 'border-slate-200 bg-slate-50 text-slate-800';
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'warning' ? AlertCircle : Info;

  return (
    <div className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${styles}`}>
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0">{children}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="rounded-md p-0.5 opacity-70 hover:opacity-100 transition-opacity shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
};

export const ErrorBanner: React.FC<{
  message: string;
  onDismiss?: () => void;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ message, onDismiss, actionLabel, onAction }) => (
  <div
    role="alert"
    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
  >
    <div className="flex items-start gap-2.5 min-w-0">
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span className="min-w-0">{message}</span>
    </div>
    <div className="flex items-center gap-3 shrink-0">
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="text-xs font-semibold underline hover:text-rose-950"
        >
          {actionLabel}
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-semibold underline hover:text-rose-950"
        >
          Dismiss
        </button>
      )}
    </div>
  </div>
);

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function FilterSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = 'Filter options',
  className = '',
}: {
  options: FilterOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto max-w-full ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 ${
              active
                ? 'bg-white text-[#0F2342] shadow-xs'
                : 'text-slate-600 hover:text-[#0F2342]'
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const FormField: React.FC<{
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}> = ({ label, htmlFor, hint, error, required, children, className = '' }) => (
  <div className={className}>
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-700 mb-1.5">
      {label}
      {required && <span className="text-rose-600 ml-0.5" aria-hidden="true">*</span>}
    </label>
    {children}
    {error ? (
      <p className="mt-1 text-xs text-rose-700">{error}</p>
    ) : hint ? (
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    ) : null}
  </div>
);
