import React, { useMemo, useState } from 'react';
import { LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { BrandMark, DemoModeNotice } from './Primitives.tsx';

export interface DashboardNavItem<T extends string = string> {
  id: T;
  label: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export interface DashboardMobileNavItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface DashboardShellProps<T extends string = string> {
  dataMode?: 'live' | 'demo';
  storageKey?: string;
  workspaceLabel: string;
  pageTitle: string;
  navAriaLabel?: string;
  navItems: DashboardNavItem<T>[];
  navGroupOrder?: string[];
  activeTab: T;
  onSelectTab: (tab: T) => void;
  mobileQuickItems?: DashboardMobileNavItem<T>[];
  userName: string;
  userSubtitle: string;
  topBarRight?: React.ReactNode;
  onHome: () => void;
  onLogout: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export function DashboardShell<T extends string = string>({
  dataMode,
  storageKey = 'gb_sidebar_collapsed',
  workspaceLabel,
  pageTitle,
  navAriaLabel = 'Workspace navigation',
  navItems,
  navGroupOrder,
  activeTab,
  onSelectTab,
  mobileQuickItems,
  userName,
  userSubtitle,
  topBarRight,
  onHome,
  onLogout,
  maxWidthClass = 'max-w-[1440px]',
  children,
}: DashboardShellProps<T>) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(storageKey, next ? '1' : '0');
      } catch {
        // Ignore storage errors in restricted contexts
      }
      return next;
    });
  };

  const navGroups = useMemo(() => {
    const order = navGroupOrder ?? Array.from(new Set(navItems.map((i) => i.group)));
    return order
      .map((group) => ({ group, items: navItems.filter((item) => item.group === group) }))
      .filter((entry) => entry.items.length > 0);
  }, [navItems, navGroupOrder]);

  const renderSidebarNav = (collapsed: boolean, onPick: (id: T) => void) => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label={navAriaLabel}>
      {navGroups.map(({ group, items }) => (
        <div key={group} className="space-y-0.5">
          {!collapsed && (
            <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-slate-400">
              {group}
            </p>
          )}
          {items.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={collapsed ? item.label : undefined}
                onClick={() => onPick(item.id)}
                className={`group w-full flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors duration-150 ${
                  collapsed ? 'justify-center px-2' : 'justify-between'
                } ${
                  active
                    ? 'bg-[#0F2342] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-[#0F2342]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-white' : 'text-slate-400 group-hover:text-[#0F2342]'
                    }`}
                  />
                  {!collapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
                </span>
                {!collapsed && item.badge ? (
                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                      active ? 'text-orange-200' : 'text-[#EA580C]'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex flex-col">
      {dataMode && <DemoModeNotice dataMode={dataMode} />}

      <div className="flex flex-1 min-w-0">
        {/* Desktop Collapsible Light Sidebar */}
        <aside
          className={`hidden lg:flex shrink-0 flex-col bg-white border-r border-slate-200 sticky top-0 h-screen transition-[width] duration-200 ease-out ${
            sidebarCollapsed ? 'w-[72px]' : 'w-64'
          }`}
        >
          <div
            className={`flex items-center h-16 border-b border-slate-200 ${
              sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-5'
            }`}
          >
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={onHome}
                className="font-display text-lg font-extrabold text-[#0F2342]"
                aria-label="GharBondhu Home"
              >
                G<span className="text-[#EA580C]">B</span>
              </button>
            ) : (
              <button type="button" onClick={onHome} className="whitespace-nowrap shrink-0">
                <BrandMark tone="dark" />
              </button>
            )}
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-[#0F2342] transition-colors"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
          </div>

          {renderSidebarNav(sidebarCollapsed, onSelectTab)}

          <div className="border-t border-slate-200 p-3 space-y-2">
            {sidebarCollapsed ? (
              <>
                <button
                  type="button"
                  onClick={toggleSidebarCollapsed}
                  title="Expand sidebar"
                  aria-label="Expand sidebar"
                  className="w-full flex items-center justify-center rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-[#0F2342] transition-colors"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  title="Sign out"
                  aria-label="Sign out"
                  className="w-full flex items-center justify-center rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700 transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            ) : (
              <div className="rounded-lg bg-slate-50 px-3 py-2.5">
                <p className="text-xs font-semibold text-[#0F2342] truncate">{userName}</p>
                <p className="text-[11px] text-slate-500 truncate">{userSubtitle}</p>
                <button
                  type="button"
                  onClick={onLogout}
                  className="mt-2.5 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-[#0F2342] transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Mobile / Tablet Slide-Over Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Workspace menu">
            <div
              className="fixed inset-0 bg-[#091529]/45"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl h-full animate-panel-enter">
              <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onHome();
                  }}
                >
                  <BrandMark tone="dark" />
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                  aria-label="Close navigation menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {renderSidebarNav(false, (next) => {
                onSelectTab(next);
                setMobileMenuOpen(false);
              })}

              <div className="border-t border-slate-200 p-4 space-y-2.5">
                <div>
                  <p className="text-xs font-semibold text-[#0F2342] truncate">{userName}</p>
                  <p className="text-[11px] text-slate-500 truncate">{userSubtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Workspace Column */}
        <div className={`flex-1 flex flex-col min-w-0 ${mobileQuickItems?.length ? 'pb-20 lg:pb-10' : 'pb-10'}`}>
          <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-4 sm:px-6 h-16">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 shrink-0"
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
                <span className="hidden sm:inline whitespace-nowrap">{workspaceLabel}</span>
                <span className="hidden sm:inline" aria-hidden="true">/</span>
                <h1 className="font-display text-sm sm:text-base font-bold text-[#0F2342] truncate">
                  {pageTitle}
                </h1>
              </div>
            </div>

            {topBarRight && <div className="flex items-center gap-2 sm:gap-3 shrink-0">{topBarRight}</div>}
          </header>

          <main className={`mx-auto w-full ${maxWidthClass} p-4 sm:p-6 space-y-6`}>
            {children}
          </main>
        </div>
      </div>

      {/* Optional Mobile Bottom Navigation */}
      {mobileQuickItems && mobileQuickItems.length > 0 && (
        <nav
          className="lg:hidden fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white/95 backdrop-blur min-h-14 pb-[env(safe-area-inset-bottom)] px-1"
          aria-label="Quick navigation"
        >
          {mobileQuickItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#EA580C]' : 'text-slate-600 hover:text-[#0F2342]'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
