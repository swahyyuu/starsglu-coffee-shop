import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { computeTestTotpCode, decodeTotpSecretFromQrDataUrl } from '../helpers/totp';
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

    // Items #3, #8, #26, V1.2 #3, #4 & Batch 2.5N #5, #8: Clean KPI cards without secondary footer copy + accessible tooltips on KPIs, charts & tables
    await expect(page.getByTestId('kpi-total-revenue')).toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('kpi-rounding-nominal')).toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('kpi-total-products')).toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('kpi-completed-orders')).toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('kpi-pb1-tax')).not.toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('kpi-pb1-tax')).toHaveClass(/bg-status-warning-bg/);
    await expect(page.getByTestId('kpi-rounding-nominal')).toContainText('Rp');
    await expect(page.getByTestId('kpi-pb1-tax')).toContainText('11% PB1 Tax Collected');
    await expect(page.getByTestId('kpi-total-revenue')).not.toContainText('Excl. 11% PB1');
    await expect(page.getByTestId('kpi-pb1-tax')).not.toContainText('Government Tax Payable');
    await expect(page.getByTestId('kpi-rounding-nominal')).not.toContainText('Standalone Cash Rp 500 surplus');
    await expect(page.getByTestId('kpi-total-products')).not.toContainText('Active non-archived menu items');
    await expect(page.getByTestId('kpi-completed-orders')).not.toContainText('All-time paid & settled orders');

    // Batch 2.5N #8: Hover & keyboard focus tooltips on every KPI card, chart, and table
    const dashboardTooltipPairs = [
      ['info-trigger-kpi-total-revenue', 'tooltip-kpi-total-revenue', 'Net Product Sales + Service Charge'],
      ['info-trigger-kpi-pb1-tax', 'tooltip-kpi-pb1-tax', 'Government Tax Payable (11% PB1)'],
      ['info-trigger-kpi-rounding-nominal', 'tooltip-kpi-rounding-nominal', 'Rp 500 round-up'],
      ['info-trigger-kpi-total-products', 'tooltip-kpi-total-products', 'non-archived menu items'],
      ['info-trigger-kpi-completed-orders', 'tooltip-kpi-completed-orders', 'All-time count of paid and settled orders'],
      ['info-trigger-chart-sales-revenue', 'tooltip-chart-sales-revenue', 'Asia/Jakarta (WIB, UTC+7)'],
      ['info-trigger-chart-revenue-by-category', 'tooltip-chart-revenue-by-category', 'Share of Net Shop Revenue'],
      ['info-trigger-table-recent-orders', 'tooltip-table-recent-orders', 'COMPLETED or CANCELLED'],
      ['info-trigger-table-top-products', 'tooltip-table-top-products', 'Top 5 menu items ranked'],
    ] as const;
    for (const [triggerId, tooltipId, expectedText] of dashboardTooltipPairs) {
      const trigger = page.getByTestId(triggerId);
      await trigger.focus();
      const tip = page.getByTestId(tooltipId);
      await expect(tip).toBeVisible();
      await expect(tip).toHaveAttribute('role', 'tooltip');
      await expect(tip).toContainText(expectedText);
      const describedBy = await trigger.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    }

    await expect(page.getByTestId('dashboard-revenue-by-category')).toContainText('Rounding Nominal');
    await expect(page.getByTestId('dashboard-revenue-by-category')).toContainText('Service Charge');
    await expect(page.getByTestId('service-charge-setting-card')).toHaveCount(0);
    await expect(page.getByLabel('Service Charge (IDR)')).toHaveCount(0);

    const recentOrders = page.getByTestId('dashboard-recent-orders');
    await expect(recentOrders).toContainText('SGC-4M7P3Q');
    await expect(recentOrders).toContainText('SGC-9Z3X6B');
    await expect(recentOrders).not.toContainText('SGC-5C9W3D'); // WAITING_PAYMENT excluded
    await expect(recentOrders).not.toContainText('SGC-8K4M9P'); // IN_PROGRESS excluded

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

    // Batch 2.5N #13: Minimized Admin sidebar persists across route navigation and reload (desktop)
    const collapseBtn = page.getByRole('button', { name: 'Collapse sidebar', exact: true });
    if (await collapseBtn.isVisible().catch(() => false)) {
      await collapseBtn.click();
      const sidebar = page.getByRole('complementary', { name: 'Admin sidebar' });
      await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
      await admin.navigateSidebar('Products');
      await expect(page).toHaveURL(/\/admin\/products/);
      await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
      await page.reload();
      await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
      await page.getByRole('button', { name: 'Expand sidebar', exact: true }).click();
      await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    } else {
      await admin.navigateSidebar('Products');
      await expect(page).toHaveURL(/\/admin\/products/);
    }

    // Batch 2.5K #7 + V1.6 #2: Admin Products pagination (8 per page) & unified "Filter" popover (Category + Stock State)
    await expect(page.getByLabel('Filter by category')).toHaveCount(0);
    await expect(page.getByLabel('Filter by stock status')).toHaveCount(0);
    await expect(page.getByTestId('products-filter-badge')).toHaveCount(0);
    await expect(page.getByTestId('products-pagination-range')).toHaveText('Showing 1–8 of 12');
    await expect(page.getByTestId('products-pagination-page')).toHaveText('Page 1 of 2');
    await page.getByTestId('products-pagination').getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByTestId('products-pagination-range')).toHaveText('Showing 9–12 of 12');
    await expect(page.getByTestId('products-pagination-page')).toHaveText('Page 2 of 2');

    // Escape & outside-click dismiss unconfirmed draft changes without updating badge or results
    await page.getByTestId('products-filter-button').click();
    const productsFilterPanel = page.getByTestId('products-filter-panel');
    await expect(productsFilterPanel).toBeVisible();
    await expect(productsFilterPanel).toHaveAttribute('role', 'dialog');
    await productsFilterPanel.getByTestId('products-filter-category').selectOption({ label: 'Coffee' });
    await page.keyboard.press('Escape');
    await expect(productsFilterPanel).toBeHidden();
    await expect(page.getByTestId('products-filter-badge')).toHaveCount(0);
    await expect(page.getByTestId('products-pagination-page')).toHaveText('Page 2 of 2');

    // Outside click dismisses cleanly
    await page.getByTestId('products-filter-button').click();
    await expect(productsFilterPanel).toBeVisible();
    await page.getByRole('heading', { name: 'Products & Catalog' }).click();
    await expect(productsFilterPanel).toBeHidden();

    // Apply Category filter -> badge = 1, pagination resets to Page 1
    await page.getByTestId('products-filter-button').click();
    await productsFilterPanel.getByTestId('products-filter-category').selectOption({ label: 'Coffee' });
    await productsFilterPanel.getByTestId('products-filter-apply').click();
    await expect(productsFilterPanel).toBeHidden();
    await expect(page.getByTestId('products-filter-badge')).toHaveText('1');
    await expect(page.getByTestId('products-pagination-page')).toHaveText('Page 1 of 1');
    await expect(page.getByTestId('product-row-Cappuccino Latte')).toBeVisible();
    await expect(page.getByTestId('product-row-Butter Croissant')).toHaveCount(0);

    // Combine Category + Stock State -> badge = 2, Reset Filters restores defaults & pagination
    await page.getByTestId('products-filter-button').click();
    await productsFilterPanel.getByTestId('products-filter-stock').selectOption('IN_STOCK');
    await productsFilterPanel.getByTestId('products-filter-apply').click();
    await expect(page.getByTestId('products-filter-badge')).toHaveText('2');
    await expect(page.getByTestId('product-row-Cappuccino Latte')).toBeVisible();

    await page.getByTestId('products-filter-button').click();
    await productsFilterPanel.getByTestId('products-filter-reset').click();
    await expect(productsFilterPanel).toBeHidden();
    await expect(page.getByTestId('products-filter-badge')).toHaveCount(0);
    await expect(page.getByTestId('products-pagination-range')).toHaveText('Showing 1–8 of 12');
    await expect(page.getByTestId('products-pagination-page')).toHaveText('Page 1 of 2');

    await admin.toggleProductStock('Butter Croissant');
    await expect(page.getByTestId('product-row-Butter Croissant')).toContainText('Out of Stock');
    await page.getByTestId('products-filter-button').click();
    await productsFilterPanel.getByTestId('products-filter-stock').selectOption('SOLD_OUT');
    await productsFilterPanel.getByTestId('products-filter-apply').click();
    await expect(page.getByTestId('products-filter-badge')).toHaveText('1');
    await expect(page.getByTestId('product-row-Butter Croissant')).toBeVisible();
    await expect(page.getByTestId('product-row-Cappuccino Latte')).toHaveCount(0);
    await page.getByTestId('products-filter-button').click();
    await productsFilterPanel.getByTestId('products-filter-reset').click();
    await expect(page.getByTestId('products-filter-badge')).toHaveCount(0);
    await admin.toggleProductStock('Butter Croissant');
    await expect(page.getByTestId('product-row-Butter Croissant')).toContainText('In Stock');

    // Batch 2.5K #1: Human-readable Product Audit History with pagination (no raw JSON blobs)
    await admin.openProductAuditDrawer('Cappuccino Latte');
    const cappuccinoAudit = page.getByRole('dialog');
    await expect(cappuccinoAudit.getByTestId('audit-timeline-pagination')).toContainText('Page 1 of 2');
    await expect(cappuccinoAudit).toContainText('Product Updated');
    await expect(cappuccinoAudit).toContainText('Option Groups updated');
    await expect(cappuccinoAudit).toContainText('Stock Status Changed -> Available');
    await expect(cappuccinoAudit).toContainText('Stock Status Changed -> Out of Stock');
    await expect(cappuccinoAudit).toContainText('Sari Wulandari');
    await expect(cappuccinoAudit).toContainText('(admin)');
    await expect(cappuccinoAudit).not.toContainText('"option_groups"');
    await expect(cappuccinoAudit).not.toContainText('Before');
    await cappuccinoAudit.getByRole('button', { name: 'Next audit page', exact: true }).click();
    await expect(cappuccinoAudit.getByTestId('audit-timeline-pagination')).toContainText('Page 2 of 2');
    await expect(cappuccinoAudit).toContainText('Price: Rp 30.000 -> Rp 32.000');
    await expect(cappuccinoAudit).toContainText('Product Created');
    await page.keyboard.press('Escape');
    await expect(cappuccinoAudit).toBeHidden();

    await admin.toggleProductStock('Butter Croissant');
    await expect(page.getByTestId('product-row-Butter Croissant')).toContainText('Out of Stock');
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

    // V1.5 #2: Hovering/focusing disabled Save Product button shows exact unmet validation reasons
    const productTooltipTrigger = productDialog.getByTestId('product-save-disabled-tooltip-trigger');
    await expect(productDialog.getByRole('button', { name: 'Save Product', exact: true })).toBeDisabled();
    await productTooltipTrigger.hover();
    await expect(productDialog.getByRole('tooltip')).toContainText('Option group #1 name is required');

    await groupNameInput.fill('Sweetness');
    await productTooltipTrigger.focus();
    await expect(productDialog.getByRole('tooltip')).toContainText(
      'All option choice labels in "Sweetness" are required',
    );

    await optionNameInput.fill('Less Sugar');
    await productDialog.getByRole('button', { name: 'Save Product', exact: true }).click();
    await expect(productDialog).toBeHidden();
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toBeVisible();
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toContainText('Specialty Cold Brew');

    await admin.openProductAuditDrawer('Caramel Cold Brew');
    const coldBrewAudit = page.getByRole('dialog');
    await expect(coldBrewAudit).toContainText('Product Created');
    await expect(coldBrewAudit).toContainText('Created product "Caramel Cold Brew".');
    await expect(coldBrewAudit).toContainText('Price: Rp 36.000');
    await expect(coldBrewAudit).not.toContainText('"price_idr"');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Item #23 + V1.5 #4: Archiving a product via ⋮ menu requires explicit confirmation modal
    await admin.openProductArchiveModal('Caramel Cold Brew');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByTestId('product-row-Caramel Cold Brew')).toBeVisible();
    await admin.openProductArchiveModal('Caramel Cold Brew');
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
    // V1.5 #2: Hovering disabled Save Coupon button shows missing coupon code reason
    await couponDialog.getByTestId('coupon-save-disabled-tooltip-trigger').hover();
    await expect(couponDialog.getByRole('tooltip')).toContainText('Coupon code must be 3–32');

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

    // V1.5 #3 & #4: Admin Coupons ⋮ action menu (Deactivate + Delete with confirmation modal)
    await page.getByTestId('coupon-actions-BREW15').click();
    await page.getByTestId('coupon-menu-toggle-BREW15').click();
    await expect(page.getByTestId('coupon-actions-BREW15')).toBeVisible();
    await page.getByTestId('coupon-actions-BREW15').click();
    await page.getByTestId('coupon-menu-delete-BREW15').click();
    await expect(page.getByRole('dialog')).toContainText('Delete Coupon — BREW15');
    await page.getByTestId('confirm-delete-coupon-btn').click();
    await expect(page.getByText('BREW15')).toHaveCount(0);

    // Re-create BREW15 so pagination count below remains 5
    await admin.openCreateCouponModal();
    await page.getByRole('dialog').getByLabel('Coupon Code').fill('BREW15');
    await page.getByRole('dialog').getByLabel('Discount Value').fill('15');
    await page.getByRole('dialog').getByRole('button', { name: 'Save Coupon', exact: true }).click();
    await expect(page.getByText('BREW15')).toBeVisible();

    // Batch 2.5K #6: Admin Coupons pagination (8 per page) & filter reset to page 1
    await expect(page.getByTestId('coupons-pagination-range')).toHaveText('Showing 1–5 of 5');
    await expect(page.getByTestId('coupons-pagination-page')).toHaveText('Page 1 of 1');
    await page.evaluate(async () => {
      for (const code of ['EXTRA1', 'EXTRA2', 'EXTRA3', 'EXTRA4']) {
        const res = await fetch('/api/v1/admin/coupons', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            code,
            discount_type: 'FIXED',
            discount_value: 5000,
            min_subtotal_idr: 30000,
            max_uses: 10,
            starts_at: '2026-01-01T00:00:00Z',
            expires_at: '2027-12-31T23:59:59Z',
            is_active: true,
          }),
        });
        if (!res.ok) throw new Error(`Failed to seed coupon ${code}: ${res.status}`);
      }
    });
    await admin.navigateSidebar('Dashboard');
    await admin.navigateSidebar('Coupons');
    await expect(page.getByTestId('coupons-pagination-range')).toHaveText('Showing 1–8 of 9');
    await expect(page.getByTestId('coupons-pagination-page')).toHaveText('Page 1 of 2');
    await page.getByTestId('coupons-pagination').getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByTestId('coupons-pagination-range')).toHaveText('Showing 9–9 of 9');
    await expect(page.getByTestId('coupons-pagination-page')).toHaveText('Page 2 of 2');
    await page.getByLabel('Search coupons').fill('BREW15');
    await expect(page.getByTestId('coupons-pagination-page')).toHaveText('Page 1 of 1');
    await expect(page.getByTestId('coupons-pagination-range')).toHaveText('Showing 1–1 of 1');
    await page.getByLabel('Search coupons').fill('');

    // Item #20 + Batch 2.5K #5 & #9 + V1.6 #1: Admin Orders pagination (10/page) & unified "Filter" popover (incl. Payment Method)
    await admin.navigateSidebar('Orders');
    await expect(page).toHaveURL(/\/admin\/orders/);
    await expect(page.getByLabel('Payment status')).toHaveCount(0);
    await expect(page.getByLabel('Payment Method')).toHaveCount(0);
    await expect(page.getByText('All Methods')).toHaveCount(0);
    await expect(page.getByText('All payment states')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Endpoint order status' })).toHaveCount(0);
    await expect(page.getByText('SGC-8K4M9P')).toHaveCount(0);
    await expect(page.getByText('SGC-7R2N4T')).toHaveCount(0);
    await expect(page.getByText('SGC-4M7P3Q')).toBeVisible();
    await expect(page.getByText('SGC-9Z3X6B')).toBeVisible();
    await expect(page.getByTestId('orders-filter-badge')).toHaveCount(0);
    await expect(page.getByTestId('orders-pagination-range')).toHaveText('Showing 1–10 of 12');
    await expect(page.getByTestId('orders-pagination-page')).toHaveText('Page 1 of 2');
    await page.getByTestId('orders-pagination').getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByTestId('orders-pagination-range')).toHaveText('Showing 11–12 of 12');
    await expect(page.getByTestId('orders-pagination-page')).toHaveText('Page 2 of 2');

    // V1.6 #1: Payment Method ("All Methods", "QRIS", "CASH") inside Orders Filter popover + badge + Reset Filters
    await admin.filterOrders({ method: 'QR' });
    await expect(page.getByTestId('orders-filter-badge')).toHaveText('1');
    await expect(page.getByTestId('orders-pagination-page')).toHaveText('Page 1 of 1');
    await expect(page.locator('tbody')).not.toContainText('CASH');
    await admin.filterOrders({ status: 'Completed', method: 'CASH' });
    await expect(page.getByTestId('orders-filter-badge')).toHaveText('2');
    await expect(page.locator('tbody')).not.toContainText(/\bQR\b/);
    await page.getByTestId('orders-filter-button').click();
    await expect(page.getByTestId('orders-filter-method')).toHaveValue('CASH');
    await page.getByTestId('orders-filter-reset').click();
    await expect(page.getByTestId('orders-filter-badge')).toHaveCount(0);
    await page.getByTestId('orders-filter-button').click();
    await expect(page.getByTestId('orders-filter-method')).toHaveValue('');
    await page.keyboard.press('Escape');

    await admin.filterOrders({ status: 'Cancelled' });
    await expect(page.getByTestId('orders-filter-badge')).toHaveText('1');
    await expect(page.getByTestId('orders-pagination-page')).toHaveText('Page 1 of 1');
    await expect(page.getByText('SGC-9Z3X6B')).toBeVisible();
    await expect(page.getByText('SGC-4M7P3Q')).toHaveCount(0);

    await admin.filterOrders({
      status: 'Cancelled',
      dateMode: 'Specific Date',
      specificDate: '2026-10-03',
    });
    await expect(page.getByTestId('orders-filter-badge')).toHaveText('2');
    await expect(page.getByText('SGC-HISKCZ')).toBeVisible();
    await expect(page.getByText('SGC-9Z3X6B')).toHaveCount(0);

    // Popover closes cleanly on Escape without applying unconfirmed draft
    await page.getByTestId('orders-filter-button').click();
    await expect(page.getByTestId('orders-filter-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('orders-filter-panel')).toBeHidden();

    await admin.filterOrders({ status: 'Completed', dateMode: 'All Dates', search: 'SGC-4M7P3Q' });
    await expect(page.getByText('Nadia')).toBeVisible();

    await admin.openOrderAuditTimeline('SGC-4M7P3Q');
    const orderDialog = page.getByRole('dialog');
    await expect(orderDialog).toContainText('ORDER_EDITED_BY_CASHIER');
    await expect(orderDialog).toContainText('PAYMENT_VERIFIED');
    // V1.2 #10 & #12: Seconds-precision WIB timestamps + Full Name displayed in History Audit
    await expect(orderDialog).toContainText(/\d{2}:\d{2}:\d{2} WIB/);
    await expect(orderDialog).toContainText('Full Name:');
    // V1.2 #9: Compact < / > arrow pagination inside Order Inspect (line items & audit timeline)
    await expect(orderDialog.getByTestId('inspect-items-pagination')).toContainText(/Page 1 of \d+/);
    await expect(orderDialog.getByTestId('audit-timeline-pagination')).toContainText(/Page 1 of \d+/);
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

    // Journey 6: /admin/sales (Items #2, #3, #6, #7, #11, #14 & Batch 2.5N #6)
    await admin.navigateSidebar('Sales');
    await expect(page).toHaveURL(/\/admin\/sales/);
    await expect(page.getByLabel('Filter by coupon code')).toHaveCount(0); // Item #7: top-right search box removed
    await expect(page.getByTestId('sales-rounding-kpi')).toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('sales-total-revenue-kpi')).toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('sales-net-revenue-period-range')).toContainText(/\d{2} [A-Za-z]{3,4} \d{4}/);
    await expect(page.getByTestId('sales-net-revenue-period-range')).not.toContainText(/\d{4}-\d{2}-\d{2}/);
    await expect(page.getByTestId('sales-tax-payable-card')).not.toHaveClass(/bg-gradient-brand-card/);
    await expect(page.getByTestId('sales-tax-payable-card')).toHaveClass(/bg-status-warning-bg/);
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
    await admin.exportSalesReport({
      dateMode: 'Specific Date',
      format: 'Excel (.xlsx)',
    });
    // Batch 2.5I Item #8: Sales History Audit is strictly DEVELOPER-only (hidden + 403 for ADMIN)
    await expect(page.getByTestId('pdf-export-history-table')).toHaveCount(0);
    const adminSalesAuditProbe = await page.evaluate(async () => {
      const res = await fetch('/api/v1/admin/sales/export-history');
      return res.status;
    });
    expect(adminSalesAuditProbe).toBe(403);

    // Journey 7 (Tables & Universal /menu QR + Batch 2.5J #8, #12, #13 + Item #21 safe delete)
    await admin.navigateSidebar('Tables & QR');
    await expect(page).toHaveURL(/\/admin\/tables/);
    const origin = new URL(page.url()).origin;
    await admin.expectUniversalQrTarget(origin);
    await expect(page.getByTestId('table-card-T01').locator('svg[role="img"]')).toBeVisible();
    await expect(page.getByTestId('table-card-COUNTER')).toHaveCount(0);
    await expect(page.getByTestId('table-card-TAKE_AWAY')).toHaveCount(0);

    // Item #8: Pagination (8 tables per page across T01-T20) & search resetting to page 1
    await expect(page.getByTestId('tables-pagination')).toContainText('Showing 1–8 of 20 tables · Page 1 of 3');
    await page.getByRole('button', { name: 'Tables page 2', exact: true }).click();
    await expect(page.getByTestId('tables-pagination')).toContainText('Showing 9–16 of 20 tables · Page 2 of 3');
    await expect(page.getByTestId('table-card-T12')).toContainText('Study Nook 02');
    await page.getByTestId('tables-search-input').fill('Window Seat');
    await expect(page.getByTestId('tables-pagination')).toContainText('Showing 1–2 of 2 tables · Page 1 of 1');
    await expect(page.getByTestId('table-card-T01')).toBeVisible();
    await page.getByRole('button', { name: 'Clear table search', exact: true }).click();
    await expect(page.getByTestId('tables-pagination')).toContainText('Page 1 of 3');

    // Item #12: Editable Universal QR Target URL normalizes & propagates to all table QRs + Reset to Default Origin
    await page.getByTestId('universal-qr-target-input').fill('invalid-url');
    await page.getByTestId('save-universal-qr-btn').click();
    await expect(page.getByTestId('universal-qr-url-error')).toBeVisible();

    await page.getByTestId('universal-qr-target-input').fill('https://cafe.starsglu.com/menu/?stale=1');
    await page.getByTestId('save-universal-qr-btn').click();
    await expect(page.getByTestId('universal-qr-target-display')).toHaveText(
      'https://cafe.starsglu.com/menu',
    );
    await expect(page.getByTestId('table-card-T04')).toContainText(
      'https://cafe.starsglu.com/menu?table=T04',
    );

    // Newly added table T21 derives its QR directly from the saved Universal QR target
    await page.getByRole('button', { name: /Add Table/i }).click();
    await page.getByLabel('Table Code').fill('T21');
    await page.getByLabel(/Table Label/i).fill('Rooftop Corner');
    await page.getByRole('button', { name: 'Save Table', exact: true }).click();
    const qrModal = page.getByTestId('table-qr-modal');
    await expect(qrModal).toBeVisible();
    await expect(qrModal).toContainText('https://cafe.starsglu.com/menu?table=T21');
    await expect(qrModal.locator('svg[role="img"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download QR SVG', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(qrModal).toBeHidden();
    await expect(page.getByTestId('table-card-T21')).toBeVisible();
    await expect(page.getByTestId('table-card-T21')).toContainText('Rooftop Corner');

    // Reset Universal QR Target back to default origin and verify propagation
    await page.getByTestId('reset-universal-qr-btn').click();
    await expect(page.getByTestId('universal-qr-target-display')).toHaveText(`${origin}/menu`);

    // Item #13: Consolidated More Action dropdown menu (QR, Edit label, Deactivate confirmation, Delete confirmation)
    await admin.openTableMoreAction('T21');
    await page.getByTestId('table-menu-edit-T21').click();
    await page.getByLabel(/Table Label/i).fill('Rooftop VIP');
    await page.getByRole('button', { name: 'Save Table', exact: true }).click();
    await expect(page.getByTestId('table-card-T21')).toContainText('Rooftop VIP');

    await admin.openTableMoreAction('T21');
    await page.getByTestId('table-menu-toggle-T21').click();
    await expect(page.getByTestId('deactivate-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Deactivate', exact: true }).click();
    await expect(page.getByTestId('table-card-T21')).toContainText('Inactive');

    await admin.openTableMoreAction('T21');
    await page.getByTestId('table-menu-toggle-T21').click();
    await expect(page.getByTestId('table-card-T21')).toContainText('Active');

    // Unused table T21 can be deleted cleanly via More Action -> Delete
    await admin.openTableMoreAction('T21');
    await page.getByTestId('table-menu-delete-T21').click();
    await expect(page.getByTestId('delete-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('table-card-T21')).toHaveCount(0);

    // Item #21: Used table T02 (referenced by completedOrder SGC-4M7P3Q) can also be deleted while preserving historical order
    await page.getByRole('button', { name: 'Tables page 1', exact: true }).click();
    await admin.openTableMoreAction('T02');
    await page.getByTestId('table-menu-delete-T02').click();
    await expect(page.getByTestId('delete-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('table-card-T02')).toHaveCount(0);
    await admin.navigateSidebar('Orders');
    await expect(page.getByText('SGC-4M7P3Q')).toBeVisible();
    await expect(page.locator('tr').filter({ hasText: 'SGC-4M7P3Q' })).toContainText('Table T02');

    // Journey 7 (Staff Email-OTP Onboarding + Password Complexity + Self-Deactivation & Delete Guards)
    await admin.navigateSidebar('Staff');
    await expect(page).toHaveURL(/\/admin\/staff/);

    // Batch 2.5O #4: Remove "DEVELOPER, ... sessions immediately" notice copy from Admin Staff
    await expect(page.locator('main#admin-main')).not.toContainText(/sessions immediately/i);
    await expect(page.locator('main#admin-main')).not.toContainText(
      'DEVELOPER, ADMIN, and CASHIER roles.',
    );

    // Self-deactivation/self-delete for current admin and DEVELOPER controls are protected; Staff History Audit is DEVELOPER-only (#8)
    await expect(page.getByTestId('staff-audit-log')).toHaveCount(0);
    const adminStaffAuditProbe = await page.evaluate(async () => {
      const res = await fetch('/api/v1/admin/staff/audit');
      return res.status;
    });
    expect(adminStaffAuditProbe).toBe(403);

    await expect(page.getByLabel('Role for developer')).toBeDisabled();
    await expect(page.getByTestId('staff-2fa-status-admin')).toContainText('2FA Pending Setup');
    await expect(page.getByTestId('staff-2fa-status-cashier')).toContainText('2FA Pending Setup');

    // Item #15: Compact ⋮ Actions Menu protects DEVELOPER controls for ADMIN & closes on Escape
    await admin.openStaffRowMenu('developer');
    await expect(page.getByTestId('staff-menu-toggle-status-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-reset-password-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-setup-2fa-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-delete-developer')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('staff-actions-dropdown-developer')).toHaveCount(0);

    await admin.openStaffRowMenu('admin');
    await expect(page.getByTestId('staff-menu-toggle-status-admin')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-delete-admin')).toBeDisabled();
    await page.keyboard.press('Escape');

    await admin.openAddStaffModal();
    // Batch 2.5O #9, #10, #11: Matching input icons, Email verification copy (no "New staff ... SMTP OTP"), and live Low/Medium/Strong password signal
    const staffModal = page.getByRole('dialog');
    await expect(staffModal.getByTestId('staff-email-icon')).toBeVisible();
    await expect(staffModal.getByTestId('staff-phone-icon')).toBeVisible();
    await expect(staffModal.getByTestId('staff-username-icon')).toBeVisible();
    await expect(staffModal.getByTestId('staff-fullname-icon')).toBeVisible();
    await expect(staffModal).not.toContainText(/New staff.*SMTP OTP|PENDING_EMAIL_VERIFICATION/i);
    await expect(staffModal.getByTestId('staff-email-verification-hint')).toContainText(
      /6-digit verification code.*first sign-in.*2FA/i,
    );
    await expect(staffModal).toContainText(/at least 10 characters/i);

    const pwdField = staffModal.getByLabel('Password', { exact: true });
    await pwdField.fill('abc');
    await expect(staffModal.getByTestId('password-strength-label')).toHaveText('Low');
    await pwdField.fill('Abcdef12');
    await expect(staffModal.getByTestId('password-strength-label')).toHaveText('Medium');
    await pwdField.fill('StarsGlu#2026');
    await expect(staffModal.getByTestId('password-strength-label')).toHaveText('Strong');
    await expect(staffModal.getByTestId('password-strength-meter')).toHaveAttribute(
      'aria-valuenow',
      '3',
    );

    // Require Full Name + strong password before enabling Step 1 submit
    await admin.fillStaffStep1({
      email: 'bima.cashier@starsglu.id',
      phone: '081355500112',
      username: 'bima_pos',
      fullName: '',
      role: 'CASHIER',
      password: 'StarsGlu#2026',
      retypePassword: 'StarsGlu#2026',
    });
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Create & Send OTP', exact: true }),
    ).toBeDisabled();

    // Fill Full Name but weak password blocked by live checklist
    await admin.fillStaffStep1({
      email: 'bima.cashier@starsglu.id',
      phone: '081355500112',
      username: 'bima_pos',
      fullName: 'Bima Pratama',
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

    // Wrong OTP shows actionable error banner with headline, explanation, and recovery steps (Batch 2.5O #12)
    await admin.submitOtpCode('999999');
    const otpAlert = page.getByRole('dialog').getByTestId('actionable-error-banner');
    await expect(otpAlert).toBeVisible();
    await expect(otpAlert).toHaveAttribute('aria-live', 'polite');
    await expect(otpAlert.getByTestId('error-guidance-headline')).toHaveText(
      'Verification code did not match',
    );
    await expect(otpAlert.getByTestId('error-guidance-explanation')).toContainText(
      'Incorrect 6-digit verification code.',
    );
    expect(await otpAlert.getByTestId('error-recovery-steps').locator('li').count()).toBeGreaterThanOrEqual(2);

    // Valid OTP 123456 activates user with Full Name shown
    await admin.submitOtpCode('123456');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByTestId('staff-row-bima_pos')).toContainText('Bima Pratama');
    await expect(page.getByTestId('staff-row-bima_pos')).toContainText('Active');

    // Items #5 & #11: Edit Full Name via ⋮ menu + Stacked 2-Step Role Confirmation (CASHIER -> ADMIN)
    await admin.openStaffRowMenu('bima_pos');
    await page.getByTestId('staff-menu-edit-bima_pos').click();
    await expect(page.getByTestId('edit-staff-modal')).toBeVisible();
    await page.getByTestId('edit-staff-fullname-input').fill('Bima Nugroho');
    await page.getByTestId('edit-staff-role-select').selectOption('ADMIN');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();

    // Step 1 -> Step 2 stacked confirmation
    await expect(page.getByTestId('role-confirm-step1-modal')).toBeVisible();
    await expect(page.getByTestId('role-confirm-step1-modal')).toContainText('CASHIER');
    await expect(page.getByTestId('role-confirm-step1-modal')).toContainText('ADMIN');
    await page.getByTestId('role-confirm-step1-next').click();
    await expect(page.getByTestId('role-confirm-step2-modal')).toBeVisible();
    await page.getByTestId('role-confirm-step2-submit').click();
    await expect(page.getByTestId('role-confirm-step2-modal')).toBeHidden();
    await expect(page.getByTestId('staff-row-bima_pos')).toContainText('Bima Nugroho');
    await expect(page.getByLabel('Role for bima_pos')).toHaveValue('ADMIN');

    // Item #15: Reset Password via ⋮ menu keeps focus smoothly when typing character-by-character
    await admin.openStaffRowMenu('cashier');
    await page.getByTestId('staff-menu-reset-password-cashier').click();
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

    // Item #4 & #23: Delete newly created staff account via ⋮ menu confirmation modal
    await admin.openStaffRowMenu('bima_pos');
    await page.getByTestId('staff-menu-delete-bima_pos').click();
    await expect(page.getByTestId('delete-staff-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId('staff-row-bima_pos')).toHaveCount(0);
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

  test('@mock Batch 2.5I (#8, #9, #11, #12, #15, #16): Opt-in QR-only 2FA from Admin Staff, Developer-only filtered & paginated audits, and Order Inspect arrow pagination', async ({
    page,
  }) => {
    const admin = new AdminPagesPom(page);
    const loginPom = new StaffLoginPagePom(page);
    await loginAsAdmin(page);
    await admin.expectDashboardLoaded();

    // Verify ADMIN cannot reset DEVELOPER 2FA via direct API
    await admin.navigateSidebar('Staff');
    const devResetProbe = await page.evaluate(async () => {
      const staffRes = await fetch('/api/v1/admin/staff');
      const staff = (await staffRes.json()) as Array<{ id: string; role: string }>;
      const dev = staff.find((s) => s.role === 'DEVELOPER');
      const resetRes = await fetch(`/api/v1/admin/staff/${dev!.id}/reset-2fa`, { method: 'POST' });
      return resetRes.status;
    });
    expect(devResetProbe).toBe(403);

    // Create & verify Email-OTP for a new CASHIER staff member -> direct login works on boot (2FA opt-in)
    await admin.openAddStaffModal();
    await admin.fillStaffStep1({
      email: 'totp.cashier@starsglu.id',
      phone: '081355500999',
      username: 'totp_cashier',
      fullName: 'Dewi Anggraini',
      role: 'CASHIER',
      password: 'StarsGlu#2026',
      retypePassword: 'StarsGlu#2026',
    });
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Create & Send OTP', exact: true })
      .click();
    await admin.submitOtpCode('123456');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByTestId('staff-2fa-status-totp_cashier')).toContainText(
      '2FA Pending Setup',
    );

    // Log out and sign in as totp_cashier directly WITHOUT 2FA gate
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginPom.submitCredentials('totp_cashier', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/cashier\/orders/);

    // Log in as ADMIN -> open Admin Staff -> Setup / Enable 2FA via ⋮ menu (QR image ONLY, zero raw secret key)
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await loginPom.login('admin', 'StarsGlu#2026');
    await admin.expectDashboardLoaded();
    await admin.navigateSidebar('Staff');

    await admin.openStaffRowMenu('totp_cashier');
    await page.getByTestId('staff-menu-setup-2fa-totp_cashier').click();
    const setupModal = page.getByTestId('admin-totp-setup-modal');
    await expect(setupModal).toBeVisible();
    await expect(page.getByTestId('totp-setup-qr')).toBeVisible();
    await expect(page.getByTestId('totp-manual-secret')).toHaveCount(0);
    await expect(setupModal).not.toContainText(/Manual Setup Key|Copy Key/i);

    const qrDataUrl = await page.getByTestId('totp-setup-qr').getAttribute('src');
    expect(qrDataUrl).toBeTruthy();
    const qrSecret = decodeTotpSecretFromQrDataUrl(qrDataUrl!);
    expect(qrSecret.length).toBeGreaterThanOrEqual(16);

    const validSetupCode = computeTestTotpCode(qrSecret);
    const badSetupCode = validSetupCode === '000000' ? '999999' : '000000';

    // Invalid 6-digit code during enrollment is rejected
    await page.getByTestId('totp-setup-code-input').fill(badSetupCode);
    await page.getByTestId('totp-setup-confirm-btn').click();
    await expect(setupModal).toContainText('Incorrect 6-digit Google Authenticator code.');

    // Valid code displays 8 backup recovery codes + enforces checkbox
    await page.getByTestId('totp-setup-code-input').fill(validSetupCode);
    await page.getByTestId('totp-setup-confirm-btn').click();

    const backupList = page.getByTestId('totp-backup-codes-list');
    await expect(backupList).toBeVisible();
    const backupCodes = (await backupList.locator('> div').allInnerTexts()).map((c) => c.trim());
    expect(backupCodes).toHaveLength(8);
    await expect(page.getByRole('button', { name: 'Copy Codes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download (.txt)', exact: true })).toBeVisible();

    const doneBtn = page.getByTestId('totp-setup-done-btn');
    await expect(doneBtn).toBeDisabled();
    await page.getByTestId('totp-backup-saved-checkbox').check();
    await expect(doneBtn).toBeEnabled();
    await doneBtn.click();
    await expect(setupModal).toBeHidden();
    await expect(page.getByTestId('staff-2fa-status-totp_cashier')).toContainText('2FA Active');

    // Now logging in as totp_cashier enforces 2FA (TOTP_REQUIRED) -> rejects wrong code, allows backup code & TOTP
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);

    await loginPom.submitCredentials('totp_cashier', 'StarsGlu#2026');
    await expect(page.getByTestId('totp-verify-panel')).toBeVisible();
    const validLoginCode = computeTestTotpCode(qrSecret);
    const badLoginCode = validLoginCode === '111111' ? '222222' : '111111';
    await loginPom.submitTotpCode(badLoginCode);
    await loginPom.expectError('Incorrect 6-digit Google Authenticator code.');

    await loginPom.submitBackupCode(backupCodes[0]!);
    await expect(page).toHaveURL(/\/cashier\/orders/);

    // Reusing the same backup recovery code is rejected
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginPom.submitCredentials('totp_cashier', 'StarsGlu#2026');
    await loginPom.submitBackupCode(backupCodes[0]!);
    await loginPom.expectError('Invalid or already-used backup recovery code.');

    // Switching back to Authenticator code succeeds
    await page.getByTestId('totp-toggle-backup-mode').click();
    await loginPom.submitTotpCode(computeTestTotpCode(qrSecret));
    await expect(page).toHaveURL(/\/cashier\/orders/);

    // DEVELOPER resets 2FA for totp_cashier via ⋮ menu AND verifies Developer-only date-filtered paginated Sales & Staff History Audits (#8, #11, #12)
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginPom.login('developer', 'StarsGlu#2026');
    await admin.expectDashboardLoaded();

    await admin.navigateSidebar('Sales');
    const salesAuditSection = page.getByTestId('pdf-export-history-table');
    await expect(salesAuditSection).toBeVisible();
    await expect(salesAuditSection).toContainText('Full Name');
    await expect(salesAuditSection).toContainText('Raka Pratama');
    await expect(page.getByTestId('sales-audit-pagination')).toContainText(/Page 1 of \d+/);

    // Batch 2.5O #3: Unified "Filter" button + popover on Sales History Audit (Apply, Reset Filters, Escape, outside-click, badge)
    await expect(page.getByTestId('sales-audit-filter-panel')).toHaveCount(0);
    await page.getByTestId('sales-audit-filter-button').click();
    await expect(page.getByTestId('sales-audit-filter-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sales-audit-filter-panel')).toHaveCount(0);

    await page.getByTestId('sales-audit-filter-button').click();
    await expect(page.getByTestId('sales-audit-mode-ALL')).toBeVisible();
    await expect(page.getByTestId('sales-audit-mode-SPECIFIC_DATE')).toBeVisible();
    await expect(page.getByTestId('sales-audit-mode-DATE_RANGE')).toBeVisible();
    await expect(page.getByTestId('sales-audit-filter-full-name')).toBeVisible();
    await expect(page.getByTestId('sales-audit-filter-actor')).toBeVisible();
    await expect(page.getByTestId('sales-audit-filter-select')).toBeVisible();
    await page.getByTestId('sales-audit-filter-select').selectOption('XLSX');
    await page.getByTestId('sales-audit-filter-apply').click();
    await expect(page.getByTestId('sales-audit-filter-badge')).toHaveText('1');
    await expect(salesAuditSection).toContainText('Sari Wulandari');
    await expect(salesAuditSection).not.toContainText('Raka Pratama');

    await page.getByTestId('sales-audit-filter-button').click();
    await page.getByTestId('sales-audit-filter-actor').fill('developer');
    await page.getByTestId('sales-audit-filter-apply').click();
    await expect(page.getByTestId('sales-audit-filter-badge')).toHaveText('2');
    await expect(salesAuditSection).toContainText('No matching sales export records');

    await page.getByTestId('sales-audit-filter-button').click();
    await page.getByTestId('sales-audit-filter-reset').click();
    await expect(page.getByTestId('sales-audit-filter-badge')).toHaveCount(0);
    await expect(salesAuditSection).toContainText('Raka Pratama');
    await expect(salesAuditSection).toContainText('Sari Wulandari');

    await page.getByTestId('sales-audit-filter-button').click();
    await page.getByTestId('sales-audit-filter-full-name').fill('Raka');
    await page.getByTestId('sales-audit-filter-apply').click();
    await expect(salesAuditSection).toContainText('Raka Pratama');
    await expect(salesAuditSection).not.toContainText('Sari Wulandari');
    await page.getByTestId('sales-audit-filter-button').click();
    await page.getByTestId('sales-audit-filter-reset').click();

    // Date range filter with future dates shows empty state cleanly, Reset restores entries
    await page.getByTestId('sales-audit-filter-button').click();
    await page.getByTestId('sales-audit-mode-SPECIFIC_DATE').click();
    await page.getByTestId('sales-audit-specific-date').fill('2099-01-01');
    await page.getByTestId('sales-audit-filter-apply').click();
    await expect(salesAuditSection).toContainText('No matching sales export records');
    await page.getByTestId('sales-audit-filter-button').click();
    await page.getByTestId('sales-audit-mode-ALL').click();
    await page.getByTestId('sales-audit-filter-apply').click();
    await expect(salesAuditSection).toContainText('Raka Pratama');

    await admin.navigateSidebar('Staff');
    await expect(page.getByTestId('staff-2fa-status-totp_cashier')).toContainText('2FA Active');

    await admin.openStaffRowMenu('totp_cashier');
    await page.getByTestId('staff-menu-reset-2fa-totp_cashier').click();
    await expect(page.getByTestId('reset-2fa-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Reset / Disable 2FA', exact: true }).click();
    await expect(page.getByTestId('reset-2fa-modal')).toBeHidden();
    await expect(page.getByTestId('staff-2fa-status-totp_cashier')).toContainText(
      '2FA Pending Setup',
    );

    const staffAuditSection = page.getByTestId('staff-audit-log');
    await expect(staffAuditSection).toBeVisible();
    await expect(staffAuditSection).toContainText('Full Name');
    await expect(staffAuditSection).toContainText('TOTP_ENROLLED');
    await expect(staffAuditSection).toContainText('TOTP_RESET_BY_ADMIN');
    await expect(staffAuditSection).toContainText('Raka Pratama');
    await expect(page.getByTestId('staff-audit-pagination')).toContainText(/Page 1 of \d+/);

    // Batch 2.5O #3: Unified "Filter" button + popover on Staff History Audit (outside-click close, Actor, Full Name, Action, Date Modes, Apply & Reset Filters)
    await expect(page.getByTestId('staff-audit-filter-panel')).toHaveCount(0);
    await page.getByTestId('staff-audit-filter-button').click();
    await expect(page.getByTestId('staff-audit-filter-panel')).toBeVisible();
    // Outside click dismisses popover
    await staffAuditSection.getByRole('heading', { name: 'Staff History Audit' }).click();
    await expect(page.getByTestId('staff-audit-filter-panel')).toHaveCount(0);

    await page.getByTestId('staff-audit-filter-button').click();
    await expect(page.getByTestId('staff-audit-mode-ALL')).toBeVisible();
    await expect(page.getByTestId('staff-audit-mode-SPECIFIC_DATE')).toBeVisible();
    await expect(page.getByTestId('staff-audit-mode-DATE_RANGE')).toBeVisible();
    await expect(page.getByTestId('staff-audit-filter-actor')).toBeVisible();
    await expect(page.getByTestId('staff-audit-filter-full-name')).toBeVisible();
    await expect(page.getByTestId('staff-audit-filter-select')).toBeVisible();
    await page.getByTestId('staff-audit-filter-select').selectOption('DEACTIVATED');
    await page.getByTestId('staff-audit-filter-apply').click();
    await expect(page.getByTestId('staff-audit-filter-badge')).toHaveText('1');
    await expect(staffAuditSection).toContainText('Updated cashier status from ACTIVE to DEACTIVATED.');
    await expect(staffAuditSection).not.toContainText('TOTP_RESET_BY_ADMIN');

    await page.getByTestId('staff-audit-filter-button').click();
    await page.getByTestId('staff-audit-filter-reset').click();
    await page.getByTestId('staff-audit-filter-button').click();
    await page.getByTestId('staff-audit-filter-actor').fill('developer');
    await page.getByTestId('staff-audit-filter-full-name').fill('Raka');
    await page.getByTestId('staff-audit-filter-select').selectOption('PASSWORD_RESET');
    await page.getByTestId('staff-audit-filter-apply').click();
    await expect(page.getByTestId('staff-audit-filter-badge')).toHaveText('3');
    await expect(staffAuditSection).toContainText('STAFF_PASSWORD_RESET');
    await expect(staffAuditSection).not.toContainText('Sari Wulandari');
    await page.getByTestId('staff-audit-filter-button').click();
    await page.getByTestId('staff-audit-filter-reset').click();

    await page.getByTestId('staff-audit-filter-button').click();
    await page.getByTestId('staff-audit-mode-DATE_RANGE').click();
    await page.getByTestId('staff-audit-from-date').fill('2099-01-01');
    await page.getByTestId('staff-audit-to-date').fill('2099-01-02');
    await page.getByTestId('staff-audit-filter-apply').click();
    await expect(staffAuditSection).toContainText('No matching staff audit records');
    await page.getByTestId('staff-audit-filter-button').click();
    await page.getByTestId('staff-audit-mode-ALL').click();
    await page.getByTestId('staff-audit-filter-apply').click();

    // Compact < / > arrow pagination inside Admin Order Details Inspect (#9)
    await admin.navigateSidebar('Orders');
    await admin.openOrderAuditTimeline('SGC-4M7P3Q');
    await expect(page.getByTestId('inspect-items-pagination')).toContainText(/Page 1 of \d+/);
    await expect(page.getByTestId('audit-timeline-pagination')).toContainText('Page 1 of 1');
    await page.keyboard.press('Escape');

    // Reset user signs in directly again without 2FA wall
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await loginPom.submitCredentials('totp_cashier', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/cashier\/orders/);
  });
});
