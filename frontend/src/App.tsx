import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { AdminShell } from './shared/shells';
import { AuthProvider, useAuth } from './surfaces/auth/authContext';
import { StaffGuard } from './surfaces/auth/StaffGuard';
import { StaffLoginPage } from './surfaces/auth/StaffLoginPage';
import { CashierOrdersPage } from './surfaces/cashier/CashierOrdersPage';
import { CheckOrderPage } from './surfaces/customer/CheckOrderPage';
import { CheckoutPage } from './surfaces/customer/CheckoutPage';
import { LandingPage } from './surfaces/customer/LandingPage';
import { MenuPage } from './surfaces/customer/MenuPage';

function AdminSectionShellView({ pageTitle }: { pageTitle: string }) {
  const { user, logout } = useAuth();

  return (
    <AdminShell
      pageTitle={pageTitle}
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      onLogout={() => void logout()}
    >
      <div className="rounded-md bg-surface border border-border-subtle p-6">
        <div className="flex items-center gap-2 text-status-success-text text-sm font-semibold">
          <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>AdminShell layout active</span>
        </div>
        <p className="mt-2 text-sm text-text-secondary">
          Ready for Stage 1 back-office implementation ({pageTitle}).
        </p>
      </div>
    </AdminShell>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/menu" element={<MenuPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/check-order" element={<CheckOrderPage />} />
          <Route path="/login" element={<StaffLoginPage />} />
          <Route
            path="/cashier/orders"
            element={
              <StaffGuard allowedRoles={['CASHIER', 'ADMIN']}>
                <CashierOrdersPage />
              </StaffGuard>
            }
          />
          <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
          <Route
            path="/admin/dashboard"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="Dashboard Overview" />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/products"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="Products & Catalog" />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/coupons"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="Discount Coupons" />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/orders"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="All Orders & Audit Explorer" />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/sales"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="Sales Summary & PDF Reporting" />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/tables"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="Tables & Universal QR" />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/staff"
            element={
              <StaffGuard allowedRoles={['ADMIN']}>
                <AdminSectionShellView pageTitle="Staff & Email-OTP Onboarding" />
              </StaffGuard>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
