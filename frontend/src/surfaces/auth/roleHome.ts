import type { StaffRole } from '@starsglu/contracts';

export function getHomeRouteForRole(role: StaffRole): string {
  return role === 'CASHIER' ? '/cashier/orders' : '/admin/dashboard';
}
