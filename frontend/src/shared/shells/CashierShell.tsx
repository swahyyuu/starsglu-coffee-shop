import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bell, BellOff, LayoutDashboard, LogOut, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { formatWibDateDisplay, type StaffRole } from '@starsglu/contracts';
import { BrandMark } from '../components/BrandMark';

export type CashierSseStatus = 'connected' | 'reconnecting' | 'disconnected';
export type CashierActivePane = 'queue' | 'catalog';

export interface CashierShellProps {
  sseStatus?: CashierSseStatus;
  chimeEnabled?: boolean;
  onToggleChime?: () => void;
  totalOrders?: number;
  activePane?: CashierActivePane;
  onSwitchPane?: (pane: CashierActivePane) => void;
  onRefreshQueue?: () => void;
  staffName?: string;
  staffRole?: StaffRole;
  onLogout?: () => void;
  wibDateLabel?: string;
  topBarActions?: ReactNode;
  leftPane?: ReactNode;
  rightPane?: ReactNode;
  children?: ReactNode;
}

export function CashierShell({
  sseStatus = 'connected',
  chimeEnabled = true,
  onToggleChime,
  totalOrders = 0,
  activePane = 'queue',
  onSwitchPane,
  onRefreshQueue,
  staffName = 'Cashier',
  staffRole = 'CASHIER',
  onLogout,
  wibDateLabel,
  topBarActions,
  leftPane,
  rightPane,
  children,
}: CashierShellProps) {
  const dateDisplay = wibDateLabel ?? formatWibDateDisplay();
  const isConnected = sseStatus === 'connected';

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-text-primary">
      <a
        href="#cashier-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-storm-green focus:px-4 focus:py-2 focus:text-text-inverse"
      >
        Skip to POS workspace
      </a>

      <header className="no-print sticky top-0 z-30 bg-surface border-b border-border-subtle">
        <div className="max-w-[1600px] mx-auto min-h-[var(--topbar-staff-height)] px-4 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="inline-flex items-center gap-2.5">
              <BrandMark size={28} />
              <span className="font-display text-base sm:text-lg font-bold tracking-tight text-text-primary">
                StarsGlu POS
              </span>
            </div>

            <span className="hidden md:inline-block text-xs font-medium text-text-secondary tabular-nums border-l border-border-subtle pl-3">
              {dateDisplay} · WIB
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-subtle px-3 py-1 text-xs font-semibold text-text-primary tabular-nums">
              Total Orders: <span>{totalOrders}</span>
            </span>
          </div>

          <div
            role="tablist"
            aria-label="POS workspace mode"
            className="inline-flex items-center rounded-lg bg-surface-subtle p-1 gap-1"
          >
            <button
              id="cashier-pos-tab-queue"
              type="button"
              role="tab"
              aria-selected={activePane === 'queue'}
              aria-controls="cashier-pos-left-panel"
              onClick={() => onSwitchPane?.('queue')}
              className={[
                'min-h-[36px] px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors duration-150 cursor-pointer',
                activePane === 'queue'
                  ? 'bg-storm-green text-text-inverse'
                  : 'text-text-secondary hover:text-text-primary',
              ].join(' ')}
            >
              Live Order Queue
            </button>
            <button
              id="cashier-pos-tab-catalog"
              type="button"
              role="tab"
              aria-selected={activePane === 'catalog'}
              aria-controls="cashier-pos-left-panel"
              onClick={() => onSwitchPane?.('catalog')}
              className={[
                'min-h-[36px] px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors duration-150 cursor-pointer',
                activePane === 'catalog'
                  ? 'bg-storm-green text-text-inverse'
                  : 'text-text-secondary hover:text-text-primary',
              ].join(' ')}
            >
              Edit / Walk-In Catalog
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {topBarActions}

            {staffRole === 'DEVELOPER' ? (
              <Link
                to="/admin/dashboard"
                data-testid="surface-switcher-to-admin"
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-md border border-storm-green bg-vivid-cyan text-text-on-cyan text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                <LayoutDashboard className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Switch to Admin</span>
              </Link>
            ) : null}

            <span
              className={[
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold border',
                isConnected
                  ? 'bg-status-success-bg text-status-success-text border-status-success-border'
                  : sseStatus === 'reconnecting'
                    ? 'bg-status-warning-bg text-status-warning-text border-status-warning-border'
                    : 'bg-status-danger-bg text-status-danger-text border-status-danger-border',
              ].join(' ')}
            >
              {isConnected ? (
                <Wifi className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>
                {isConnected
                  ? 'Live SSE'
                  : sseStatus === 'reconnecting'
                    ? 'Reconnecting'
                    : 'Offline'}
              </span>
            </span>

            <button
              type="button"
              aria-pressed={chimeEnabled}
              aria-label={chimeEnabled ? 'Mute new order audio chime' : 'Enable new order audio chime'}
              onClick={onToggleChime}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-md border border-border-strong bg-surface text-xs font-semibold text-text-primary hover:bg-surface-subtle transition-colors duration-150 cursor-pointer"
            >
              {chimeEnabled ? (
                <Bell className="w-4 h-4 text-accent-text" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <BellOff className="w-4 h-4 text-text-muted" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{chimeEnabled ? 'Chime On' : 'Muted'}</span>
            </button>

            <div className="hidden sm:inline-flex items-center gap-1.5 rounded-md bg-surface-subtle px-2.5 py-1.5 text-xs">
              <span className="font-semibold text-text-primary">{staffName}</span>
              <span className="text-text-muted">({staffRole})</span>
            </div>

            {onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-md border border-border-strong bg-surface text-xs font-semibold text-text-primary hover:bg-surface-subtle transition-colors duration-150 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Logout</span>
              </button>
            ) : null}
          </div>
        </div>

        {!isConnected ? (
          <div
            role="status"
            aria-live="polite"
            className="border-t border-status-warning-border bg-status-warning-bg text-status-warning-text px-4 sm:px-5 py-2"
          >
            <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm font-medium">
              <span>Reconnecting live queue... Missed events resync automatically when connected.</span>
              {onRefreshQueue ? (
                <button
                  type="button"
                  onClick={onRefreshQueue}
                  className="inline-flex items-center gap-1.5 rounded-md border border-status-warning-border bg-surface px-3 py-1 text-xs font-semibold text-status-warning-text hover:bg-surface-subtle cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Refresh Queue</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      <main id="cashier-main" className="flex-1 w-full max-w-[1600px] mx-auto p-4 sm:p-5">
        {leftPane !== undefined || rightPane !== undefined ? (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_var(--pos-receipt-width)] gap-4 items-start">
            <section
              id="cashier-pos-left-panel"
              role="tabpanel"
              aria-labelledby={
                activePane === 'queue' ? 'cashier-pos-tab-queue' : 'cashier-pos-tab-catalog'
              }
              className="min-w-0"
            >
              {leftPane}
            </section>
            <section
              aria-label="Receipt and payment panel"
              className="min-w-0 lg:sticky lg:top-[84px]"
            >
              {rightPane}
            </section>
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
