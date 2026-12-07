import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import type { StaffRole } from '@starsglu/contracts';
import { BrandMark, ErrorBanner, Skeleton } from '../../shared/components';
import { useAuth } from './authContext';

export interface StaffGuardProps {
  allowedRoles: readonly StaffRole[];
  children: ReactNode;
}

export function StaffGuard({ allowedRoles, children }: StaffGuardProps) {
  const { user, loading, loggedOutExplicitly } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas p-4 sm:p-6" aria-busy="true" aria-label="Checking staff session">
        <div className="max-w-[1440px] mx-auto space-y-4">
          <div className="h-[64px] rounded-md bg-surface border border-border-subtle px-5 flex items-center gap-3">
            <BrandMark size={28} />
            <Skeleton variant="text" className="max-w-[180px]" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Skeleton variant="kpi" count={4} />
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={loggedOutExplicitly ? undefined : { from: location.pathname }}
      />
    );
  }

  if (!allowedRoles.includes(user.role)) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <main className="w-full max-w-[520px] rounded-lg bg-surface border border-border-subtle p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-md bg-status-danger-bg text-status-danger-text border border-status-danger-border flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div>
              <p className="font-mono text-xs font-semibold text-status-danger-text tabular-nums">
                403 FORBIDDEN
              </p>
              <h1 className="font-display text-xl font-bold text-text-primary">
                Admin Access Required
              </h1>
            </div>
          </div>

          <ErrorBanner
            tone="danger"
            title="Insufficient permissions"
            message={`Your account (${user.username} · ${user.role}) cannot access Admin Back-Office routes.`}
          />

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/cashier/orders"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-md bg-storm-green text-text-inverse text-sm font-semibold hover:bg-storm-green-800 transition-colors duration-150"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Go to Cashier POS</span>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return <>{children}</>;
}
