import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ReceiptText, UtensilsCrossed } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';

export interface CustomerShellProps {
  children: ReactNode;
  variant?: 'landing' | 'menu' | 'narrow';
  headerActions?: ReactNode;
  stickyToolbar?: ReactNode;
  bottomBar?: ReactNode;
  showFooter?: boolean;
}

const CONTAINER_WIDTH_BY_VARIANT: Record<NonNullable<CustomerShellProps['variant']>, string> = {
  landing: 'max-w-[1200px]',
  menu: 'max-w-[1080px]',
  narrow: 'max-w-[720px]',
};

export function CustomerShell({
  children,
  variant = 'menu',
  headerActions,
  stickyToolbar,
  bottomBar,
  showFooter = true,
}: CustomerShellProps) {
  const maxWidthClass = CONTAINER_WIDTH_BY_VARIANT[variant];

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-text-primary">
      <a
        href="#customer-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-storm-green focus:px-4 focus:py-2 focus:text-text-inverse"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 bg-surface border-b border-border-subtle">
        <div
          className={`${maxWidthClass} mx-auto h-[var(--header-customer-height)] px-4 sm:px-6 flex items-center justify-between gap-3`}
        >
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 rounded-md py-1"
          >
            <BrandMark size={28} />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-text-primary">
              StarsGlu Cafe
            </span>
          </Link>

          <nav aria-label="Customer navigation" className="flex items-center gap-1.5">
            <NavLink
              to="/menu"
              className={({ isActive }) =>
                [
                  'inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 sm:px-3.5 rounded-md text-sm font-semibold transition-colors duration-150',
                  isActive
                    ? 'bg-storm-green text-text-inverse'
                    : 'text-text-secondary hover:bg-surface-subtle hover:text-text-primary',
                ].join(' ')
              }
            >
              <UtensilsCrossed className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Menu</span>
            </NavLink>

            <NavLink
              to="/check-order"
              className={({ isActive }) =>
                [
                  'inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 sm:px-3.5 rounded-md text-sm font-semibold transition-colors duration-150',
                  isActive
                    ? 'bg-storm-green text-text-inverse'
                    : 'text-text-secondary hover:bg-surface-subtle hover:text-text-primary',
                ].join(' ')
              }
            >
              <ReceiptText className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Check Order</span>
            </NavLink>

            {headerActions}
          </nav>
        </div>

        {stickyToolbar ? (
          <div className="border-t border-border-subtle bg-surface">
            <div className={`${maxWidthClass} mx-auto px-4 sm:px-6`}>{stickyToolbar}</div>
          </div>
        ) : null}
      </header>

      <main
        id="customer-main"
        className={`flex-1 w-full ${maxWidthClass} mx-auto px-4 sm:px-6 py-5 sm:py-8 ${
          bottomBar ? 'pb-12' : ''
        }`}
      >
        {children}
      </main>

      {bottomBar ? (
        <div className="sticky bottom-0 z-30 bg-elevated border-t border-border-subtle shadow-[var(--shadow-sticky)] pb-[env(safe-area-inset-bottom)]">
          <div className={`${maxWidthClass} mx-auto px-4 sm:px-6`}>{bottomBar}</div>
        </div>
      ) : null}

      {showFooter && !bottomBar ? (
        <footer className="border-t border-border-subtle bg-surface py-5 px-4 sm:px-6">
          <div
            className={`${maxWidthClass} mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-text-muted`}
          >
            <span>StarsGlu Cafe — In-Store QR Ordering</span>
            <span className="tabular-nums">All prices in IDR (Rp) · Asia/Jakarta (WIB)</span>
          </div>
        </footer>
      ) : null}
    </div>
  );
}
