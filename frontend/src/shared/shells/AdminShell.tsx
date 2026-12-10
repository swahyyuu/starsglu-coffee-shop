import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  BarChart3,
  Coffee,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorSmartphone,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  ReceiptText,
  TicketPercent,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { StaffRole } from '@starsglu/contracts';
import { BrandMark } from '../components/BrandMark';

const ADMIN_SIDEBAR_STORAGE_KEY = 'starsglu_admin_sidebar_collapsed';

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(ADMIN_SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export interface AdminNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/products', label: 'Products', icon: Coffee },
  { to: '/admin/coupons', label: 'Coupons', icon: TicketPercent },
  { to: '/admin/orders', label: 'Orders', icon: ReceiptText },
  { to: '/admin/sales', label: 'Sales', icon: BarChart3 },
  { to: '/admin/tables', label: 'Tables & QR', icon: QrCode },
  { to: '/admin/staff', label: 'Staff', icon: Users },
];

export interface AdminShellProps {
  pageTitle: string;
  headerActions?: ReactNode;
  staffName?: string;
  staffRole?: StaffRole;
  onLogout?: () => void;
  children: ReactNode;
}

export function AdminShell({
  pageTitle,
  headerActions,
  staffName = 'Admin',
  staffRole = 'ADMIN',
  onLogout,
  children,
}: AdminShellProps) {
  const isDeveloper = staffRole === 'DEVELOPER';
  const [collapsed, setCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(ADMIN_SIDEBAR_STORAGE_KEY, String(collapsed));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [collapsed]);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileOpenRef = useRef(false);

  useEffect(() => {
    if (mobileOpen) {
      wasMobileOpenRef.current = true;
      closeButtonRef.current?.focus();

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          setMobileOpen(false);
          return;
        }
        if (event.key !== 'Tab' || !drawerRef.current) return;

        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;

        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }

    if (wasMobileOpenRef.current) {
      wasMobileOpenRef.current = false;
      menuTriggerRef.current?.focus();
    }
  }, [mobileOpen]);

  const renderNavLinks = (isCollapsed: boolean, onNavigate?: () => void) => (
    <nav aria-label="Admin navigation" className="flex-1 flex flex-col gap-1 px-2.5 py-3">
      {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          title={isCollapsed ? label : undefined}
          aria-label={isCollapsed ? label : undefined}
          className={({ isActive }) =>
            [
              'group flex items-center gap-3 min-h-[42px] px-3 rounded-lg text-sm font-medium transition-colors duration-150',
              isCollapsed ? 'justify-center px-2' : '',
              isActive
                ? 'bg-storm-green text-text-inverse font-semibold'
                : 'text-text-secondary hover:bg-surface-subtle hover:text-text-primary',
            ].join(' ')
          }
        >
          {({ isActive }) => (
            <>
              <Icon
                className={`w-[18px] h-[18px] shrink-0 ${
                  isActive ? 'text-vivid-cyan' : 'text-text-secondary group-hover:text-text-primary'
                }`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              {!isCollapsed ? <span>{label}</span> : null}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-canvas text-text-primary">
      <a
        href="#admin-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-storm-green focus:px-4 focus:py-2 focus:text-text-inverse"
      >
        Skip to admin content
      </a>

      {/* Desktop & Tablet Sidebar */}
      <aside
        aria-label="Admin sidebar"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={[
          'hidden md:flex flex-col shrink-0 bg-surface border-r border-border-subtle sticky top-0 h-screen transition-[width] duration-150',
          collapsed
            ? 'w-[var(--admin-sidebar-collapsed-width)]'
            : 'w-[var(--admin-sidebar-width)]',
        ].join(' ')}
      >
        <div
          className={`h-[var(--topbar-staff-height)] border-b border-border-subtle px-3 flex items-center ${
            collapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <Link to="/admin/dashboard" className="inline-flex items-center gap-2.5 min-w-0">
            <BrandMark size={28} />
            {!collapsed ? (
              <span className="font-display text-base font-bold tracking-tight text-text-primary truncate">
                StarsGlu Admin
              </span>
            ) : null}
          </Link>

          {!collapsed ? (
            <button
              type="button"
              aria-label="Collapse sidebar"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(true)}
              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-text-secondary hover:bg-surface-subtle hover:text-text-primary cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {collapsed ? (
          <div className="px-2.5 pt-3 flex justify-center">
            <button
              type="button"
              aria-label="Expand sidebar"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(false)}
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-text-secondary hover:bg-surface-subtle hover:text-text-primary cursor-pointer"
            >
              <PanelLeftOpen className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {renderNavLinks(collapsed)}

        {isDeveloper ? (
          <div className="border-t border-border-subtle p-2.5">
            <Link
              to="/cashier/orders"
              title={collapsed ? 'Open Cashier POS' : undefined}
              aria-label={collapsed ? 'Open Cashier POS' : undefined}
              className={`flex items-center gap-3 min-h-[40px] px-3 rounded-lg text-sm font-semibold text-accent-text hover:bg-vivid-cyan-100 transition-colors duration-150 ${
                collapsed ? 'justify-center px-2' : ''
              }`}
            >
              <MonitorSmartphone className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
              {!collapsed ? <span>Cashier POS</span> : null}
            </Link>
          </div>
        ) : null}
      </aside>

      {/* Mobile Slide-Over Sidebar Drawer */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-40 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Admin navigation menu"
        >
          <div
            className="fixed inset-0 bg-storm-green/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div
            ref={drawerRef}
            className="relative z-10 w-[260px] max-w-[85vw] h-full bg-surface border-r border-border-subtle shadow-[var(--shadow-modal)] flex flex-col"
          >
            <div className="h-[var(--topbar-staff-height)] border-b border-border-subtle px-4 flex items-center justify-between">
              <div className="inline-flex items-center gap-2.5">
                <BrandMark size={26} />
                <span className="font-display text-base font-bold text-text-primary">
                  StarsGlu Admin
                </span>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
                className="inline-flex items-center justify-center w-10 h-10 rounded-md text-text-secondary hover:bg-surface-subtle hover:text-text-primary cursor-pointer"
              >
                <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {renderNavLinks(false, () => setMobileOpen(false))}

            {isDeveloper ? (
              <div className="border-t border-border-subtle p-3">
                <Link
                  to="/cashier/orders"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-3 min-h-[44px] px-3 rounded-lg text-sm font-semibold text-accent-text hover:bg-vivid-cyan-100"
                >
                  <MonitorSmartphone className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Open Cashier POS</span>
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 min-h-[var(--topbar-staff-height)] bg-surface border-b border-border-subtle px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              ref={menuTriggerRef}
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
              className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg border border-border-subtle text-text-primary hover:bg-surface-subtle cursor-pointer"
            >
              <Menu className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <h1 className="font-display text-lg sm:text-2xl font-bold tracking-tight text-text-primary truncate">
              {pageTitle}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0 max-w-full">
            {headerActions}

            {isDeveloper ? (
              <Link
                to="/cashier/orders"
                data-testid="surface-switcher-to-cashier"
                className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 rounded-lg border border-storm-green bg-vivid-cyan text-text-on-cyan text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                <MonitorSmartphone className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>
                  <span className="hidden sm:inline">Switch to </span>Cashier POS
                </span>
              </Link>
            ) : null}

            <div className="hidden sm:inline-flex items-center gap-1.5 rounded-md bg-surface-subtle px-3 py-1.5 text-xs">
              <span className="font-semibold text-text-primary">{staffName}</span>
              <span className="text-text-muted">({staffRole})</span>
            </div>

            {onLogout ? (
              <button
                type="button"
                aria-label="Logout"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-border-strong bg-surface text-xs font-semibold text-text-primary hover:bg-surface-subtle transition-colors duration-150 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            ) : null}
          </div>
        </header>

        <main id="admin-main" className="flex-1 w-full max-w-[1440px] mx-auto p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
