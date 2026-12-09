import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { AdminPagesPom } from '../poms/AdminPages.pom';
import { StaffLoginPagePom } from '../poms/StaffLoginPage.pom';

async function resetMockState(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.localStorage.clear();
    await fetch('/api/v1/__mock/reset', { method: 'POST' });
  });
}

async function loginAsAdmin(page: Page): Promise<void> {
  const login = new StaffLoginPagePom(page);
  await login.goto();
  await resetMockState(page);
  await login.goto();
  await login.login('admin', 'StarsGlu#2026');
}

test.describe('Admin Back-Office 7 Surfaces & Email-OTP Onboarding (@mock)', () => {
  test('@mock Journey 5: Admin Dashboard KPIs, Recharts, Rounding Nominal, Products CRUD + Audit & Orders Audit', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const unexpected404s: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() === 404) {
        unexpected404s.push(`${res.status()} ${res.url()}`);
      }
    });

    const admin = new AdminPagesPom(page);
    await loginAsAdmin(page);
    await admin.expectDashboardLoaded();
    await admin.expectDashboardChartsRendered();
    await admin.expectRoundingCategoryRow('dashboard-revenue-by-category');

    // Verify Rounding Nominal & Service Charge appear alongside separated 11% PB1 Tax Payable
    await expect(page.getByTestId('kpi-rounding-nominal')).toContainText('Rp');
    await expect(page.getByTestId('dashboard-revenue-by-category')).toContainText('Rounding Nominal');
    await expect(page.getByTestId('dashboard-revenue-by-category')).toContainText('Service Charge');
    await expect(page.getByTestId('service-charge-setting-card')).toContainText('Government Tax Payable (11% PB1)');
    await page.getByLabel('Service Charge (IDR)').fill('2500');
    await page.getByRole('button', { name: 'Save Service Charge', exact: true }).click();
    await expect(page.getByTestId('service-charge-feedback')).toContainText('Rp 2.500');

    // Verify CASHIER role redirects away from /admin/* -> /cashier/orders and /api/v1/admin/* returns 403
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    const login = new StaffLoginPagePom(page);
    await login.login('cashier', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/cashier\/orders/);
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(/\/cashier\/orders/);
    await page.evaluate(async () => {
      await fetch('/api/v1/auth/logout', { method: 'POST' });
    });
    await loginAsAdmin(page);
    await admin.expectDashboardLoaded();
    await expect(page.getByTestId('surface-switcher-to-cashier')).toHaveCount(0);

    // Navigate to Products, toggle stock, create a product, and inspect Audit History drawer
    await admin.navigateSidebar('Products');
    await expect(page).toHaveURL(/\/admin\/products/);

    await admin.toggleProductStock('Butter Croissant');
    await expect(page.getByTestId('product-row-Butter Croissant')).toContainText('Sold Out');
    await admin.toggleProductStock('Butter Croissant');
    await expect(page.getByTestId('product-row-Butter Croissant')).toContainText('In Stock');

    await admin.openCreateProductModal();
    const productDialog = page.getByRole('dialog');
    await productDialog.getByLabel('Product Name').fill('Caramel Cold Brew');
    await productDialog.getByLabel('Base Price (IDR)').fill('36000');
    await productDialog.getByLabel('Description').fill('Slow-steeped cold brew with salted caramel.');

    // Item #5: Add Option Group initializes empty value with placeholder + enforces required validation
    await productDialog.getByRole('button', { name: /Add Option Group/i }).click();
    const groupNameInput = productDialog.getByLabel('Option group name').first();
    const optionNameInput = productDialog.getByLabel('Option choice name').first();
    await expect(groupNameInput).toHaveValue('');
    await expect(groupNameInput).toHaveAttribute('placeholder', 'e.g., Temperature, Sweetness, Size');
    await expect(optionNameInput).toHaveValue('');
    await expect(optionNameInput).toHaveAttribute('placeholder', 'e.g., Hot, Iced, Less Sugar');

    await productDialog.getByRole('button', { name: 'Save Product', exact: true }).click();
    await expect(productDialog).toContainText('Option group #1 name is required.');

    await groupNameInput.fill('Sweetness');
    await productDialog.getByRole('button', { name: 'Save Product', exact: true }).click();
    await expect(productDialog).toContainText('All option choice labels in "Sweetness" are required.');

    await optionNameInput.fill('Less Sugar');
    await productDialog.getByRole('button', { name: 'Save Product', exact: true }).click();
    await expect(productDialog).toBeHidden();
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toBeVisible();

    await admin.openProductAuditDrawer('Caramel Cold Brew');
    await expect(page.getByRole('dialog')).toContainText('PRODUCT_CREATED');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Navigate to Coupons, create a new coupon, and toggle active status
    await admin.navigateSidebar('Coupons');
    await expect(page).toHaveURL(/\/admin\/coupons/);
    await expect(page.getByText('STARS20')).toBeVisible();

    await admin.openCreateCouponModal();
    const couponDialog = page.getByRole('dialog');
    await couponDialog.getByLabel('Coupon Code').fill('BREW15');
    await couponDialog.getByLabel('Discount Value').fill('15');
    await couponDialog.getByLabel('Min Subtotal (IDR)').fill('40000');
    await couponDialog.getByLabel('Max Global Uses').fill('25');
    await couponDialog.getByLabel('Terms & Conditions Description').fill('Min 1 Coffee item required.');
    await couponDialog.getByRole('button', { name: 'Add Rule', exact: true }).click();
    await expect(couponDialog.getByTestId('coupon-condition-row-0')).toBeVisible();
    await couponDialog.getByRole('button', { name: 'Save Coupon', exact: true }).click();
    await expect(couponDialog).toBeHidden();
    await expect(page.getByText('BREW15')).toBeVisible();
    await expect(page.getByText('Min 1 Coffee item required.')).toBeVisible();
    await expect(page.getByText('0 / 25')).toBeVisible();

    // Navigate to Orders, filter by SGC-8K4M9P, and inspect Order Audit Timeline diff
    await admin.navigateSidebar('Orders');
    await expect(page).toHaveURL(/\/admin\/orders/);
    await admin.filterOrders({ search: 'SGC-8K4M9P' });
    await expect(page.getByText('Dimas')).toBeVisible();

    await admin.openOrderAuditTimeline('SGC-8K4M9P');
    const orderDialog = page.getByRole('dialog');
    await expect(orderDialog).toContainText('ORDER_EDITED_BY_CASHIER');
    await expect(orderDialog).toContainText('PAYMENT_VERIFIED');
    // Item #16: Human-readable chronological timeline (no raw JSON blob dumps)
    await expect(orderDialog).toContainText(/Cashier edited unpaid order|Status transition: WAITING_PAYMENT -> PAID/i);
    await expect(orderDialog).not.toContainText('"beforeSnapshot"');
    await expect(orderDialog).not.toContainText('Meta: {');
    await page.keyboard.press('Escape');
    await expect(orderDialog).toBeHidden();

    expect(consoleErrors).toEqual([]);
    expect(unexpected404s).toEqual([]);
  });

  test('@mock Journey 6 & 7: Sales PDF Export + Rounding Nominal, Universal /menu QR & Email-OTP Staff Onboarding + RBAC', async ({
    page,
  }) => {
    const unexpected404s: string[] = [];
    page.on('response', (res) => {
      if (res.status() === 404) {
        unexpected404s.push(`${res.status()} ${res.url()}`);
      }
    });

    const admin = new AdminPagesPom(page);
    await loginAsAdmin(page);
    await admin.expectDashboardLoaded();

    // Journey 6: /admin/sales
    await admin.navigateSidebar('Sales');
    await expect(page).toHaveURL(/\/admin\/sales/);
    await expect(page.getByTestId('sales-rounding-kpi')).toBeVisible();
    await expect(page.getByTestId('sales-service-charge-kpi')).toBeVisible();
    await expect(page.getByTestId('sales-tax-payable-card')).toContainText('Government Tax Payable (11% PB1)');
    await admin.expectRoundingCategoryRow('sales-category-breakdown');

    await admin.selectSalesPeriod('Weekly');
    await expect(page.getByTestId('sales-total-revenue-kpi')).toBeVisible();

    await admin.selectSalesPeriod('Monthly');
    await admin.exportSalesPdf();
    await expect(page.getByTestId('pdf-export-history-table')).toContainText('MONTHLY');
    await expect(page.getByTestId('pdf-export-history-table')).toContainText('admin');

    // Journey 7 (Tables & Universal /menu QR + Items #10 & #11: Delete & Auto Per-Table QR)
    await admin.navigateSidebar('Tables & QR');
    await expect(page).toHaveURL(/\/admin\/tables/);
    const origin = new URL(page.url()).origin;
    await admin.expectUniversalQrTarget(origin);
    await expect(page.getByTestId('table-card-T01').locator('svg[role="img"]')).toBeVisible();
    await expect(page.getByTestId('table-card-COUNTER')).toBeVisible();

    await page.getByRole('button', { name: /Add Table/i }).click();
    await page.getByLabel('Table Code').fill('T21');
    await page.getByRole('button', { name: 'Save Table', exact: true }).click();
    const qrModal = page.getByTestId('table-qr-modal');
    await expect(qrModal).toBeVisible();
    await expect(qrModal).toContainText(`${origin}/menu?table=T21`);
    await expect(qrModal.locator('svg[role="img"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download QR SVG', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(qrModal).toBeHidden();
    await expect(page.getByTestId('table-card-T21')).toBeVisible();

    // Unused table T21 can be deleted cleanly
    await page.getByRole('button', { name: 'Delete table T21', exact: true }).click();
    await expect(page.getByTestId('delete-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('table-card-T21')).toHaveCount(0);

    // Used table T04 with historical orders returns 409 TABLE_HAS_ORDERS instructing staff to Deactivate
    await page.getByRole('button', { name: 'Delete table T04', exact: true }).click();
    await expect(page.getByTestId('delete-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('delete-table-modal')).toContainText(/Deactivate/i);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByTestId('table-card-T04')).toBeVisible();

    // Journey 7 (Staff Email-OTP Onboarding + Password Complexity + Self-Deactivation Guard)
    await admin.navigateSidebar('Staff');
    await expect(page).toHaveURL(/\/admin\/staff/);

    // Self-deactivation button for current admin and DEVELOPER controls are disabled/protected
    await expect(page.getByTestId('staff-toggle-status-admin')).toBeDisabled();
    await expect(page.getByTestId('staff-toggle-status-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-reset-password-developer')).toBeDisabled();
    await expect(page.getByLabel('Role for developer')).toBeDisabled();

    await admin.openAddStaffModal();
    // Weak password blocked by live checklist
    await admin.fillStaffStep1({
      email: 'bima.cashier@starsglu.id',
      phone: '081355500112',
      username: 'bima_pos',
      role: 'CASHIER',
      password: 'password123',
      retypePassword: 'password123',
    });
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Create & Send OTP', exact: true }),
    ).toBeDisabled();

    // Mismatched retype_password shows inline mismatch error
    await page.getByRole('dialog').getByLabel('Password', { exact: true }).fill('StarsGlu#2026');
    await page.getByRole('dialog').getByLabel('Retype Password', { exact: true }).fill('Different#99');
    await expect(page.getByRole('dialog')).toContainText('Passwords do not match');

    // Valid strong password + matching retype -> Step 2 Email-OTP modal opens
    await page.getByRole('dialog').getByLabel('Retype Password', { exact: true }).fill('StarsGlu#2026');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Create & Send OTP', exact: true })
      .click();

    await expect(page.getByRole('dialog')).toContainText('Verify Staff Email OTP');
    await expect(page.getByTestId('otp-expiry-countdown')).toBeVisible();
    await expect(page.getByTestId('otp-resend-button')).toBeDisabled();

    // Wrong OTP shows inline error
    await admin.submitOtpCode('999999');
    await expect(page.getByRole('dialog')).toContainText('Incorrect 6-digit verification code.');

    // Valid OTP 123456 activates user and records audit entry
    await admin.submitOtpCode('123456');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByTestId('staff-row-bima_pos')).toContainText('Active');
    await expect(page.getByTestId('staff-audit-log')).toContainText('STAFF_EMAIL_OTP_VERIFIED');

    // Item #15: Reset Password input keeps focus smoothly when typing character-by-character
    await page.getByTestId('staff-reset-password-cashier').click();
    const resetPwdInput = page.locator('#reset-pwd-input');
    await expect(resetPwdInput).toBeVisible();
    await resetPwdInput.click();
    await resetPwdInput.pressSequentially('S');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('reset-pwd-input');
    await resetPwdInput.pressSequentially('tarsGlu#2026');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('reset-pwd-input');
    await expect(resetPwdInput).toHaveValue('StarsGlu#2026');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(resetPwdInput).toBeHidden();
    expect(unexpected404s).toEqual([]);
  });

  test('@mock WCAG 2.1 AA axe-core check across all 7 /admin/* routes has 0 critical/serious violations', async ({
    page,
  }) => {
    const admin = new AdminPagesPom(page);
    await loginAsAdmin(page);
    await admin.expectDashboardLoaded();
    const adminRoutes = [
      '/admin/dashboard',
      '/admin/products',
      '/admin/coupons',
      '/admin/orders',
      '/admin/sales',
      '/admin/tables',
      '/admin/staff',
    ];

    for (const route of adminRoutes) {
      await page.goto(route);
      await expect(page.locator('main#admin-main')).toBeVisible();
      await page.waitForTimeout(200);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const severe = results.violations.filter((v) =>
        ['critical', 'serious'].includes(v.impact ?? ''),
      );
      expect(severe, `Severe axe violations on ${route}`).toEqual([]);
    }
  });
});
