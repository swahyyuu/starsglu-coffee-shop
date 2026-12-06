import { useState } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { formatIdr, formatWibDateTime } from '@starsglu/contracts';
import {
  AdminShell,
  CashierShell,
  CustomerShell,
  type CashierActivePane,
} from './shared/shells';
import { AuthProvider, useAuth } from './surfaces/auth/authContext';
import { StaffGuard } from './surfaces/auth/StaffGuard';
import { LandingPage } from './surfaces/customer/LandingPage';
import { MenuPage } from './surfaces/customer/MenuPage';
import { useGuestCart } from './surfaces/customer/cartStore';

function CheckoutPlaceholderView() {
  const { items, subtotalIdr } = useGuestCart();

  return (
    <CustomerShell variant="narrow">
      <section className="rounded-md bg-surface border border-border-subtle p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-text-primary">Checkout</h1>
          <Link to="/menu" className="text-sm font-semibold text-accent-text hover:underline">
            Back to Menu
          </Link>
        </div>
        {items.length === 0 ? (
          <p className="text-sm text-text-secondary">Your cart is empty.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {items.map((item) => (
              <li key={item.cartItemId} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-text-primary">
                    {item.productName} × {item.quantity}
                  </p>
                  {item.selectedOptions.length > 0 ? (
                    <p className="text-xs text-text-secondary">
                      {item.selectedOptions.map((o) => o.optionName).join(', ')}
                    </p>
                  ) : null}
                  {item.optionalRequest ? (
                    <p className="text-xs text-text-muted">Note: {item.optionalRequest}</p>
                  ) : null}
                </div>
                <span className="font-sans text-sm font-bold text-text-primary tabular-nums">
                  {formatIdr(item.unitTotalIdr * item.quantity)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="pt-2 border-t border-border-subtle flex items-center justify-between">
          <span className="text-sm font-semibold text-text-secondary">Subtotal</span>
          <span className="font-sans text-base font-bold text-text-primary tabular-nums">
            {formatIdr(subtotalIdr)}
          </span>
        </div>
      </section>
    </CustomerShell>
  );
}

function CustomerSurfaceShellView({
  title,
  variant = 'menu',
  sampleCode,
  sampleAmountIdr,
}: {
  title: string;
  variant?: 'menu' | 'narrow';
  sampleCode?: string;
  sampleAmountIdr?: number;
}) {
  return (
    <CustomerShell variant={variant}>
      <section className="rounded-md bg-surface border border-border-subtle p-6">
        <h1 className="font-display text-xl sm:text-2xl font-bold text-text-primary">{title}</h1>
        <p className="mt-2 text-sm text-text-secondary">
          Customer ordering shell initialized with design tokens and self-hosted typography.
        </p>
        {sampleCode ? (
          <p className="mt-3 font-mono text-sm font-semibold text-accent-text tabular-nums">
            {sampleCode}
          </p>
        ) : null}
        {sampleAmountIdr !== undefined ? (
          <p className="mt-1 font-mono text-base font-bold text-text-primary tabular-nums">
            {formatIdr(sampleAmountIdr)}
          </p>
        ) : null}
      </section>
    </CustomerShell>
  );
}

function CashierWorkspaceShellView() {
  const { user, logout } = useAuth();
  const [activePane, setActivePane] = useState<CashierActivePane>('queue');
  const [chimeEnabled, setChimeEnabled] = useState(true);

  return (
    <CashierShell
      sseStatus="connected"
      chimeEnabled={chimeEnabled}
      onToggleChime={() => setChimeEnabled((prev) => !prev)}
      totalOrders={0}
      activePane={activePane}
      onSwitchPane={setActivePane}
      staffName={user?.full_name ?? user?.username ?? 'Cashier'}
      staffRole={user?.role ?? 'CASHIER'}
      onLogout={() => void logout()}
      leftPane={
        <div className="rounded-lg bg-surface border border-border-subtle p-5">
          <h1 className="font-display text-xl font-bold text-text-primary">
            {activePane === 'queue' ? 'Live Order Queue' : 'Edit / Walk-In Catalog'}
          </h1>
          <p className="mt-2 text-sm text-text-secondary">
            65% / 420px split-pane POS workspace shell ready for US-06 queue &amp; catalog panes.
          </p>
        </div>
      }
      rightPane={
        <div className="rounded-lg bg-surface border border-border-subtle p-5">
          <h2 className="font-display text-lg font-semibold text-text-primary">
            Receipt &amp; Payment Panel
          </h2>
          <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">
            SLIP-XXXX · {formatWibDateTime(new Date())}
          </p>
          <p className="mt-4 font-mono text-lg font-bold text-text-primary tabular-nums">
            {formatIdr(0)}
          </p>
        </div>
      }
    />
  );
}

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

function StaffLoginShellView() {
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
      <main className="w-full max-w-[420px] rounded-lg bg-surface border border-border-subtle p-6">
        <h1 className="font-display text-2xl font-bold text-text-primary">StarsGlu Staff Login</h1>
        <p className="mt-2 text-sm text-text-secondary">
          Sign in with your verified ADMIN or CASHIER account.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link
            to="/cashier/orders"
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-md bg-storm-green text-text-inverse text-sm font-semibold hover:bg-storm-green-800 transition-colors duration-150"
          >
            Cashier POS Shell
          </Link>
          <Link
            to="/admin/dashboard"
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-md bg-vivid-cyan text-text-on-cyan border border-storm-green text-sm font-semibold hover:bg-vivid-cyan-400 transition-colors duration-150"
          >
            Admin Shell
          </Link>
        </div>
      </main>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/menu" element={<MenuPage />} />
          <Route path="/checkout" element={<CheckoutPlaceholderView />} />
          <Route
            path="/check-order"
            element={
              <CustomerSurfaceShellView
                title="Check Order Status"
                variant="narrow"
                sampleCode="SGC-8K4M9P2X"
              />
            }
          />
          <Route path="/login" element={<StaffLoginShellView />} />
          <Route
            path="/cashier/orders"
            element={
              <StaffGuard allowedRoles={['CASHIER', 'ADMIN']}>
                <CashierWorkspaceShellView />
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
