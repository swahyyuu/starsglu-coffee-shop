import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CanonicalUrlGuard, UnknownRouteRedirect } from './CanonicalUrl';
import { AdminCouponsPage } from './surfaces/admin/AdminCouponsPage';
import { AdminDashboardPage } from './surfaces/admin/AdminDashboardPage';
import { AdminOrdersPage } from './surfaces/admin/AdminOrdersPage';
import { AdminProductsPage } from './surfaces/admin/AdminProductsPage';
import { AdminSalesPage } from './surfaces/admin/AdminSalesPage';
import { AdminStaffPage } from './surfaces/admin/AdminStaffPage';
import { AdminTablesPage } from './surfaces/admin/AdminTablesPage';
import { AuthProvider } from './surfaces/auth/authContext';
import { StaffGuard } from './surfaces/auth/StaffGuard';
import { StaffLoginPage } from './surfaces/auth/StaffLoginPage';
import { CashierOrdersPage } from './surfaces/cashier/CashierOrdersPage';
import { CheckOrderPage } from './surfaces/customer/CheckOrderPage';
import { CheckoutPage } from './surfaces/customer/CheckoutPage';
import { LandingPage } from './surfaces/customer/LandingPage';
import { MenuPage } from './surfaces/customer/MenuPage';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CanonicalUrlGuard />
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/menu" element={<MenuPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/check-order" element={<CheckOrderPage />} />
          <Route path="/login" element={<StaffLoginPage />} />
          <Route path="/cashier" element={<Navigate to="/cashier/orders" replace />} />
          <Route
            path="/cashier/orders"
            element={
              <StaffGuard allowedRoles={['CASHIER', 'DEVELOPER']}>
                <CashierOrdersPage />
              </StaffGuard>
            }
          />
          <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
          <Route
            path="/admin/dashboard"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminDashboardPage />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/products"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminProductsPage />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/coupons"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminCouponsPage />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/orders"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminOrdersPage />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/sales"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminSalesPage />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/tables"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminTablesPage />
              </StaffGuard>
            }
          />
          <Route
            path="/admin/staff"
            element={
              <StaffGuard allowedRoles={['ADMIN', 'DEVELOPER']}>
                <AdminStaffPage />
              </StaffGuard>
            }
          />
          <Route path="*" element={<UnknownRouteRedirect />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
