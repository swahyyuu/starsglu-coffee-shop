import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { StaffRole } from '@starsglu/contracts';
import { BrandMark, Skeleton } from '../../shared/components';
import { useAuth } from './authContext';

export interface StaffGuardProps {
  allowedRoles: readonly StaffRole[];
  children: ReactNode;
}

export function getHomeRouteForRole(role: StaffRole): string {
  return role === 'CASHIER' ? '/cashier/orders' : '/admin/dashboard';
}

export function StaffGuard({ allowedRoles, children }: StaffGuardProps) {
  const { user, loading, loggedOutExplicitly, timedOutReason } = useAuth();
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
        to={timedOutReason ? '/login?reason=timeout' : '/login'}
        replace
        state={loggedOutExplicitly ? undefined : { from: location.pathname }}
      />
    );
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getHomeRouteForRole(user.role)} replace />;
  }

  return <>{children}</>;
}
