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

    // Items #3, #8, #26: Rounding Nominal + standalone 11% PB1 Tax KPI, Today & Custom presets, and no Service Charge editor on Dashboard
    await expect(page.getByTestId('kpi-rounding-nominal')).toContainText('Rp');
    await expect(page.getByTestId('kpi-pb1-tax')).toContainText('11% PB1 Tax Collected');
    await expect(page.getByTestId('kpi-pb1-tax')).toContainText('Government Tax Payable (11% PB1)');
    await expect(page.getByTestId('dashboard-revenue-by-category')).toContainText('Rounding Nominal');
    await expect(page.getByTestId('dashboard-revenue-by-category')).toContainText('Service Charge');
    await expect(page.getByTestId('service-charge-setting-card')).toHaveCount(0);
    await expect(page.getByLabel('Service Charge (IDR)')).toHaveCount(0);

    // Item #8: Today & Custom date range presets work cleanly
    await page
      .getByRole('group', { name: 'Dashboard timeframe' })
      .getByRole('button', { name: 'Today', exact: true })
      .click();
    await expect(page.getByTestId('kpi-total-revenue')).toBeVisible();
    await page
      .getByRole('group', { name: 'Dashboard timeframe' })
      .getByRole('button', { name: 'Custom', exact: true })
      .click();
    await expect(page.getByTestId('dashboard-custom-date-range')).toBeVisible();
    await page
      .getByRole('group', { name: 'Dashboard timeframe' })
      .getByRole('button', { name: '30D', exact: true })
      .click();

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

    // Item #24: Add New Category from Admin Products header modal
    await page.getByRole('button', { name: /Add New Category/i }).click();
    const catDialog = page.getByRole('dialog', { name: 'Add New Category' });
    await expect(catDialog).toBeVisible();
    await catDialog.getByLabel('Category Name').fill('Specialty Cold Brew');
    await catDialog.getByRole('button', { name: 'Create Category', exact: true }).click();
    await expect(catDialog).toBeHidden();

    await admin.openCreateProductModal();
    const productDialog = page.getByRole('dialog');
    await productDialog.getByLabel('Product Name').fill('Caramel Cold Brew');
    await productDialog.getByLabel('Category').selectOption({ label: 'Specialty Cold Brew' });
    await productDialog.getByLabel('Base Price (IDR)').fill('36000');
    await productDialog.getByLabel('Description').fill('Slow-steeped cold brew with salted caramel.');

    // Item #22: Inline Option Group helper notes explain SINGLE vs MULTIPLE, extra IDR delta, and checkout display
    await expect(productDialog.getByTestId('option-group-helper-notes')).toContainText('Single vs. Multi-Select');
    await expect(productDialog.getByTestId('option-group-helper-notes')).toContainText('Extra Price (IDR)');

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
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toContainText('Specialty Cold Brew');

    await admin.openProductAuditDrawer('Caramel Cold Brew');
    await expect(page.getByRole('dialog')).toContainText('PRODUCT_CREATED');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Item #23: Archiving a product requires explicit confirmation modal
    await page.getByRole('button', { name: 'Archive Caramel Cold Brew', exact: true }).click();
    await expect(page.getByTestId('archive-product-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toBeVisible();
    await page.getByRole('button', { name: 'Archive Caramel Cold Brew', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm Archive', exact: true }).click();
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toHaveCount(0);

    // Navigate to Coupons, verify "Available Quota" label (#25), create a new coupon
    await admin.navigateSidebar('Coupons');
    await expect(page).toHaveURL(/\/admin\/coupons/);
    await expect(page.getByText('STARS20')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Available Quota' })).toBeVisible();
    await expect(page.getByText(/Atomic Quota/i)).toHaveCount(0);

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

    // Item #20: Admin Orders shows COMPLETED & CANCELLED endpoint orders only (no "All payment states", no WAITING_PAYMENT/IN_PROGRESS)
    await admin.navigateSidebar('Orders');
    await expect(page).toHaveURL(/\/admin\/orders/);
    await expect(page.getByLabel('Payment status')).toHaveCount(0);
    await expect(page.getByText('All payment states')).toHaveCount(0);
    await expect(page.getByText('SGC-8K4M9P')).toHaveCount(0);
    await expect(page.getByText('SGC-7R2N4T')).toHaveCount(0);
    await expect(page.getByText('SGC-4M7P3Q')).toBeVisible();
    await expect(page.getByText('SGC-9Z3X6B')).toBeVisible();

    await admin.filterOrders({ status: 'Cancelled' });
    await expect(page.getByText('SGC-9Z3X6B')).toBeVisible();
    await expect(page.getByText('SGC-4M7P3Q')).toHaveCount(0);

    await admin.filterOrders({ status: 'Completed', search: 'SGC-4M7P3Q' });
    await expect(page.getByText('Nadia')).toBeVisible();

    await admin.openOrderAuditTimeline('SGC-4M7P3Q');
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

    // Journey 6: /admin/sales (Items #2, #3, #6, #7, #11, #14)
    await admin.navigateSidebar('Sales');
    await expect(page).toHaveURL(/\/admin\/sales/);
    await expect(page.getByLabel('Filter by coupon code')).toHaveCount(0); // Item #7: top-right search box removed
    await expect(page.getByTestId('sales-rounding-kpi')).toBeVisible();
    await expect(page.getByTestId('sales-service-charge-kpi')).toBeVisible();
    await expect(page.getByTestId('sales-tax-payable-card')).toContainText('11% PB1 Tax Collected');
    await expect(page.getByTestId('sales-tax-payable-card')).toContainText('Government Tax Payable (11% PB1)');
    await admin.expectRoundingCategoryRow('sales-category-breakdown');

    // Item #2: Exact manual integer IDR Service Charge (e.g. 1750) with double-confirmation modal
    const scInput = page.getByLabel('Store Service Charge (IDR)');
    await scInput.fill('1750');
    await page.getByTestId('sales-service-charge-setting').getByRole('button', { name: 'Save', exact: true }).click();
    const scConfirmModal = page.getByTestId('confirm-service-charge-modal');
    await expect(scConfirmModal).toBeVisible();
    await expect(scConfirmModal).toContainText('Rp 2.000');
    await expect(scConfirmModal).toContainText('Rp 1.750');
    await page.getByRole('button', { name: 'Confirm Update', exact: true }).click();
    await expect(scConfirmModal).toBeHidden();
    await expect(page.getByTestId('sales-service-charge-feedback')).toContainText('Rp 1.750');

    await admin.selectSalesPeriod('Weekly');
    await expect(page.getByTestId('sales-total-revenue-kpi')).toBeVisible();

    await admin.selectSalesPeriod('Monthly');
    await admin.exportSalesReport({
      dateMode: 'From Date – To Date',
      format: 'PDF (.pdf)',
    });
    await expect(page.getByTestId('pdf-export-history-table')).toContainText('PDF');
    await expect(page.getByTestId('pdf-export-history-table')).toContainText('admin');

    await admin.exportSalesReport({
      dateMode: 'Specific Date',
      format: 'Excel (.xlsx)',
    });
    await expect(page.getByTestId('pdf-export-history-table')).toContainText('XLSX');

    // Journey 7 (Tables & Universal /menu QR + Item #21: Delete even when used by historical orders)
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

    // Item #21: Used table T02 (referenced by completedOrder SGC-4M7P3Q) can also be deleted while preserving historical order
    await page.getByRole('button', { name: 'Delete table T02', exact: true }).click();
    await expect(page.getByTestId('delete-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('table-card-T02')).toHaveCount(0);
    await admin.navigateSidebar('Orders');
    await expect(page.getByText('SGC-4M7P3Q')).toBeVisible();
    await expect(page.locator('tr').filter({ hasText: 'SGC-4M7P3Q' })).toContainText('Table T02');

    // Journey 7 (Staff Email-OTP Onboarding + Password Complexity + Self-Deactivation & Delete Guards)
    await admin.navigateSidebar('Staff');
    await expect(page).toHaveURL(/\/admin\/staff/);

    // Self-deactivation/self-delete for current admin and DEVELOPER controls are disabled/protected
    await expect(page.getByTestId('staff-toggle-status-admin')).toBeDisabled();
    await expect(page.getByTestId('staff-delete-admin')).toBeDisabled();
    await expect(page.getByTestId('staff-toggle-status-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-delete-developer')).toBeDisabled();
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

    // Item #4 & #23: Delete newly created staff account behind confirmation modal + log STAFF_DELETED
    await page.getByTestId('staff-delete-bima_pos').click();
    await expect(page.getByTestId('delete-staff-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('staff-row-bima_pos')).toHaveCount(0);
    await expect(page.getByTestId('staff-audit-log')).toContainText('STAFF_DELETED');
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
