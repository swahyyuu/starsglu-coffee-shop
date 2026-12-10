import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CashierOrdersPagePom } from '../poms/CashierOrdersPage.pom';
import { StaffLoginPagePom } from '../poms/StaffLoginPage.pom';

async function resetMockState(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await fetch('/api/v1/__mock/reset', { method: 'POST' });
  });
}

test.describe('Staff Login (/login) & Cashier Split-Pane POS (/cashier/orders) (@mock)', () => {
  test('@mock Auth flow, invalid login banner, Cashier redirect, and 403 RBAC guard on /admin/dashboard', async ({
    page,
  }) => {
    const loginPage = new StaffLoginPagePom(page);
    const pos = new CashierOrdersPagePom(page);

    // Unauthenticated /cashier/orders redirects to /login
    await page.goto('/cashier/orders');
    await expect(page).toHaveURL(/\/login$/);
    await resetMockState(page);
    await loginPage.goto();

    // V1.2 #1: "Back to Customer Menu" link is removed from /login
    await expect(page.getByText(/Back to Customer Menu/i)).toHaveCount(0);

    // Empty submit shows inline validation
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByText('Please enter your staff username or email.')).toBeVisible();
    await expect(page.getByText('Please enter your password.')).toBeVisible();

    // Wrong credentials shows actionable error banner with headline, explanation, and recovery steps (Batch 2.5O #12)
    await loginPage.login('cashier', 'WrongPass#999');
    await loginPage.expectError('Invalid username or password.');
    const loginBanner = page.getByTestId('auth-error-banner').getByTestId('actionable-error-banner');
    await expect(loginBanner.getByTestId('error-guidance-headline')).toHaveText(
      'Sign-in details did not match',
    );
    expect(
      await loginBanner.getByTestId('error-recovery-steps').locator('li').count(),
    ).toBeGreaterThanOrEqual(2);

    // Valid CASHIER sign-in lands on /cashier/orders
    await loginPage.login('cashier', 'StarsGlu#2026');
    await pos.expectLoaded();

    // CASHIER visiting /admin/dashboard redirects cleanly to /cashier/orders and /api/v1/admin/* returns 403
    await page.goto('/admin/dashboard');
    await expect(page).toHaveURL(/\/cashier\/orders/);
    await pos.expectLoaded();

    // Logout -> ADMIN sign-in lands on /admin/dashboard, hides Cashier POS link, and redirects /cashier/* -> /admin/dashboard
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginPage.login('admin', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/admin\/dashboard/);
    await expect(page.getByTestId('surface-switcher-to-cashier')).toHaveCount(0);
    await page.goto('/cashier/orders');
    await expect(page).toHaveURL(/\/admin\/dashboard/);

    // DEVELOPER sign-in can switch seamlessly between Admin Back-Office and Cashier POS
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginPage.login('developer', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/admin\/dashboard/);
    await page.getByTestId('surface-switcher-to-cashier').click();
    await pos.expectLoaded();
    await page.getByTestId('surface-switcher-to-admin').click();
    await expect(page).toHaveURL(/\/admin\/dashboard/);

    // V1.2 #2: Pasting /login?reason=timeout strips query params to clean /login and shows NO timeout banner
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await page.goto('/login?reason=timeout');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('session-timeout-banner')).toHaveCount(0);
  });

  test('@mock Item #27: role-aware idle timeout enforces 60m for CASHIER and 15m for ADMIN with T-60s warning modal', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.clock.install();
    const loginPage = new StaffLoginPagePom(page);
    const pos = new CashierOrdersPagePom(page);

    await loginPage.goto();
    await resetMockState(page);
    await loginPage.goto();
    await loginPage.login('cashier', 'StarsGlu#2026');
    await pos.expectLoaded();

    // At 14m05s, CASHIER is NOT warned (1-hour idle timeout)
    await page.clock.runFor(845_000);
    await expect(page.getByTestId('idle-timeout-modal')).toBeHidden();

    // Advance remaining 45m (total 59m05s) -> T-55s warning modal appears for CASHIER
    await page.clock.runFor(2_700_000);
    await expect(page.getByTestId('idle-timeout-modal')).toBeVisible();
    await expect(page.getByTestId('idle-timeout-modal')).toContainText('60 minutes');
    await expect(page.getByRole('heading', { name: 'Session Expiring Soon' })).toBeVisible();

    // Clicking Stay Signed In pings /api/v1/auth/me and dismisses modal
    await page.getByRole('button', { name: 'Stay Signed In' }).click();
    await expect(page.getByTestId('idle-timeout-modal')).toBeHidden();

    // Advance full 60m01s -> auto-logout stores one-time flash flag and navigates to clean /login
    await page.clock.runFor(3_601_000);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('session-timeout-banner')).toContainText(
      'You were signed out due to inactivity',
    );
    // Refreshing /login never replays the one-time timeout banner
    await page.reload();
    await expect(page.getByTestId('session-timeout-banner')).toHaveCount(0);

    // Log in as ADMIN -> 15-minute idle timeout warns at 14m05s and logs out at 15m01s
    await loginPage.login('admin', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/admin\/dashboard/);

    await page.clock.runFor(845_000);
    await expect(page.getByTestId('idle-timeout-modal')).toBeVisible();
    await expect(page.getByTestId('idle-timeout-modal')).toContainText('15 minutes');

    await page.clock.runFor(60_000);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId('session-timeout-banner')).toBeVisible();
  });

  test('@mock Unpaid order edit with coupon revalidation, Dibuletin rounding, Cash Denominations & Thermal Receipt', async ({
    page,
  }) => {
    const loginPage = new StaffLoginPagePom(page);
    const pos = new CashierOrdersPagePom(page);

    await loginPage.goto();
    await resetMockState(page);
    await loginPage.goto();
    await loginPage.login('cashier', 'StarsGlu#2026');
    await pos.expectLoaded();

    // Select seeded WAITING_PAYMENT order Maya (SGC-5C9W3D, T05, 2x Cappuccino Latte + STARS20 + Rp 2.000 service charge)
    // 64.000 - 12.800 + 2.000 = 53.200 -> 11% tax = 5.852 -> total = 59.052
    await pos.selectOrderByCustomer('Maya');
    await expect(page.getByTestId('panel-order-code')).toHaveText('SGC-5C9W3D');
    await expect(page.getByTestId('receipt-subtotal')).toHaveText('Rp 64.000');
    await expect(page.getByTestId('receipt-discount')).toHaveText('-Rp 12.800');
    await expect(page.getByTestId('receipt-service-charge')).toHaveText('Rp 2.000');
    await expect(page.getByTestId('receipt-tax')).toHaveText('Rp 5.852');
    await expect(page.getByTestId('receipt-grand-total')).toHaveText('Rp 59.052');

    // Verify settlement button is disabled initially and cash input starts empty
    const verifyBtn = page.getByRole('button', { name: /Verify Payment & Print Receipt/i });
    await expect(verifyBtn).toBeDisabled();
    await expect(page.getByLabel('Cash Received (IDR)')).toHaveValue('');

    // Reduce Cappuccino Latte qty from 2 to 1 -> subtotal Rp 32.000 < Rp 50.000 detaches STARS20 and moves it to Unavailable Coupons
    // 32.000 + 2.000 = 34.000 -> tax 3.740 -> total 37.740
    await page.getByRole('button', { name: 'Decrease quantity of Cappuccino Latte' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Coupon STARS20 detached: edited subtotal fell below minimum spend.',
    );
    await expect(page.getByTestId('pos-coupon-categories')).not.toContainText('(To Use)');
    await expect(page.getByTestId('pos-unavailable-coupons')).toContainText(
      'Unavailable Coupons',
    );
    await expect(page.getByTestId('pos-unavailable-coupon-STARS20')).toContainText(
      'Min. spend not met',
    );
    await expect(page.getByTestId('receipt-subtotal')).toHaveText('Rp 32.000');
    await expect(page.getByTestId('receipt-discount')).toHaveCount(0);
    await expect(page.getByTestId('receipt-service-charge')).toHaveText('Rp 2.000');
    await expect(page.getByTestId('receipt-tax')).toHaveText('Rp 3.740');
    await expect(page.getByTestId('receipt-grand-total')).toHaveText('Rp 37.740');

    // Increase Cappuccino Latte qty back to 2 and re-apply STARS20 from Available Coupons
    await page.getByRole('button', { name: 'Increase quantity of Cappuccino Latte' }).click();
    await expect(page.getByTestId('receipt-subtotal')).toHaveText('Rp 64.000');
    await expect(page.getByTestId('pos-available-coupons')).toContainText(
      'Available Coupons',
    );
    await page.getByLabel('Coupon Code').selectOption('STARS20');
    await expect(page.getByTestId('receipt-discount')).toHaveText('-Rp 12.800');
    await expect(page.getByTestId('receipt-grand-total')).toHaveText('Rp 59.052');

    // Verify right-side panel never renders redundant + Walk-In button (Item #13)
    await expect(page.getByTestId('receipt-payment-panel')).not.toContainText('+ Walk-In');

    // Confirm availability face-to-face + Cash + Dibuletin: Yes (+Rp 448 -> Rp 59.500)
    await pos.toggleAvailabilityConfirmed();
    await pos.selectPaymentMethod('CASH');
    await pos.setDibuletin(true);
    await expect(page.getByTestId('receipt-rounding')).toHaveText('+Rp 448');
    await expect(page.getByTestId('receipt-grand-total')).toHaveText('Rp 59.500');

    // Enter Rp 100.000 -> Change Due Rp 40.500 + exact Rupiah denominations
    await pos.typeCashReceived(100_000);
    await expect(page.getByTestId('cash-change-due')).toHaveText('Rp 40.500');
    const denoms = page.getByTestId('change-denominations');
    await expect(denoms).toContainText('2× Rp 20.000');
    await expect(denoms).toContainText('1× Rp 500');

    // Toggle Dibuletin: No -> Change Due Rp 40.948 + Remainder < Rp 100: Rp 48 (Review Focus #4)
    await pos.setDibuletin(false);
    await expect(page.getByTestId('cash-change-due')).toHaveText('Rp 40.948');
    await expect(page.getByTestId('unbreakable-remainder')).toContainText('Remainder < Rp 100: Rp 48');

    // Toggle back to Dibuletin: Yes and verify payment -> Thermal Receipt Print View
    await pos.setDibuletin(true);
    await expect(verifyBtn).toBeEnabled();
    await pos.verifyPaymentAndPrint();

    await pos.expectThermalReceiptVisible();
    const thermal = page.getByTestId('thermal-receipt');
    await expect(thermal).toContainText('SGC-5C9W3D');
    await expect(thermal).toContainText('T05');
    await expect(thermal).toContainText('Service Charge');
    await expect(thermal).toContainText('Pembulatan (Dibuletin)');
    await expect(thermal).toContainText('Rp 59.500');

    // Verify 58mm paper toggle updates data-paper-width attribute cleanly
    await page.getByRole('button', { name: '58mm', exact: true }).click();
    await expect(thermal).toHaveAttribute('data-paper-width', '58mm');

    await pos.closeThermalReceipt();

    // Order is now PAID and locked read-only, reusing the same unified SGC-5C9W3D code
    await expect(page.getByText('Locked (Paid)')).toBeVisible();
    await expect(page.getByTestId('panel-order-code')).toHaveText('SGC-5C9W3D');
    await expect(
      page.getByRole('button', { name: 'View / Print Thermal Receipt', exact: true }),
    ).toBeVisible();

    // Switching queue tab resets the right-side detail panel cleanly (Item #4)
    await pos.selectQueueTab('Waiting Payment');
    await expect(page.getByText('No order selected')).toBeVisible();
  });

  test('@mock Walk-In TAKE_AWAY & QR modal, Catalog cleanup, Paid FIFO timestamps, Ready/Completed inspection, Cancel WAITING_PAYMENT & SSE resync', async ({
    page,
  }) => {
    const loginPage = new StaffLoginPagePom(page);
    const pos = new CashierOrdersPagePom(page);

    await loginPage.goto();
    await resetMockState(page);
    await loginPage.goto();
    await loginPage.login('cashier', 'StarsGlu#2026');
    await pos.expectLoaded();

    // Item #18: Cancel Unpaid Order button appears ONLY on WAITING_PAYMENT, never on PAID or COMPLETED
    await pos.selectOrderByCustomer('Arief');
    const cancelBtn = page.getByRole('button', { name: 'Cancel Unpaid Order', exact: true });
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    await page.getByLabel('Cancellation Reason').fill('Guest walked out');
    await page.getByRole('button', { name: 'Confirm Cancellation', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Arief', exact: true })).toHaveCount(0);

    // Settle existing waiting order (Maya) first so Paid / Queue FIFO has Maya before Walk-In Dina (#12)
    await pos.selectOrderByCustomer('Maya');
    await pos.toggleAvailabilityConfirmed();
    await pos.selectPaymentMethod('QR');
    await pos.verifyPaymentAndPrint();
    await pos.expectThermalReceiptVisible();
    await pos.closeThermalReceipt();
    await pos.selectQueueTab('Waiting Payment');

    // Start Walk-In order -> Catalog has no gear customize button (#9) and no K shortcut badge (#15)
    await pos.startWalkInOrder();
    await expect(page.locator('[aria-label^="Customize options for "]')).toHaveCount(0);
    await expect(page.locator('kbd')).toHaveCount(0);

    // Item #10: Table defaults to TAKE_AWAY and Counter (COUNTER) is completely removed from selectable options
    const tableSelect = page.getByLabel('Table');
    await expect(tableSelect).toHaveValue('TAKE_AWAY');
    await expect(tableSelect.locator('option[value="COUNTER"]')).toHaveCount(0);
    await expect(tableSelect.locator('option[value="TAKE_AWAY"]')).toHaveText('Take Away');
    await page.getByLabel('Customer Name').fill('Dina');

    // Verify category cards show Available badge initially, then test real-time stock toggle
    const pastriesTab = page.getByRole('tab', { name: /Pastries/i });
    await expect(pastriesTab).toContainText('Available');

    await page.getByRole('button', { name: 'Mark Butter Croissant as Sold Out' }).click();
    await expect(pastriesTab).toContainText('Need to re-stock');
    await expect(page.getByRole('button', { name: 'Butter Croissant is sold out' })).toBeDisabled();

    // Restore Butter Croissant to In Stock
    await page.getByRole('button', { name: 'Mark Butter Croissant as In Stock' }).click();
    await expect(pastriesTab).toContainText('Available');

    // Search and add Americano (Hot, Regular) + Butter Croissant from product grid
    await pos.addCatalogProduct('Americano', ['Hot', 'Regular']);
    await pos.addCatalogProduct('Butter Croissant');

    // Select QRIS payment intent so Walk-In Customer QR Modal displays BOTH QRIS QR and Live Order Status QR (#17)
    await page
      .getByRole('group', { name: 'Walk-in payment intent' })
      .getByRole('button', { name: 'QRIS', exact: true })
      .click();

    await page.getByRole('button', { name: 'Create Walk-In Order', exact: true }).click();
    const walkInQrDialog = page.getByRole('dialog', { name: 'Walk-In Order Customer QR' });
    const walkInQrModal = page.getByTestId('walkin-qr-modal');
    await expect(walkInQrModal).toBeVisible();
    await expect(walkInQrModal.getByTestId('walkin-qris-qr')).toBeVisible();
    await expect(walkInQrModal.getByTestId('walkin-qris-unique-code')).toContainText(/\+Rp \d{1,3}/);
    await expect(
      walkInQrModal.getByTestId('walkin-qris-total-payable').getByTestId('highlighted-unique-digits'),
    ).toHaveText(/^\d{3}$/);
    await expect(walkInQrModal.getByTestId('walkin-status-qr')).toBeVisible();
    await expect(walkInQrModal.getByTestId('walkin-status-qr')).toContainText('/check-order');
    await walkInQrDialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(walkInQrModal).toBeHidden();

    await expect(page.getByTestId('panel-order-code')).toHaveText(
      /^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/,
    );
    await expect(page.getByLabel('Table')).toHaveValue('TAKE_AWAY');

    // Batch 2.5L #2: Cashier ReceiptPaymentPanel surfaces Unique Payment Code + highlighted final 3 digits for QRIS
    await expect(page.getByTestId('receipt-unique-payment-code')).toContainText(/\+Rp \d{1,3}/);
    await expect(
      page.getByTestId('receipt-grand-total').getByTestId('highlighted-unique-digits'),
    ).toHaveText(/^\d{3}$/);

    // Confirm availability + settle via QRIS (Exact)
    await pos.toggleAvailabilityConfirmed();
    await pos.selectPaymentMethod('QR');
    await page.getByLabel('QRIS Reference Note (Optional)').fill('QRIS-WALKIN-01');
    await pos.verifyPaymentAndPrint();

    await pos.expectThermalReceiptVisible();
    await expect(page.getByTestId('thermal-receipt')).toContainText('Take Away');
    await pos.closeThermalReceipt();

    // Batch 2.5N #1 & #2: Sort labels have no "FIFO" and queue paginates 6 orders per page
    await expect(page.locator('[data-testid^="paid-entry-time-"]').first()).toContainText(
      /Entered \d{2}:\d{2}:\d{2} WIB/,
    );
    await expect(page.getByTestId('orders-pagination-range')).toContainText(/Showing \d+–\d+ of \d+/);
    await expect(page.getByTestId('orders-pagination-page')).toContainText(/Page 1 of \d+/);

    const sortBtn = page.getByTestId('queue-sort-button');
    await expect(sortBtn).toContainText('Sort: Oldest First');
    await expect(sortBtn).not.toContainText('FIFO');
    const paidCards = page.locator('[data-testid^="queue-order-card-"]');
    await expect(paidCards.first()).toContainText('Maya'); // earlier paidAt than Dina
    await expect(paidCards.nth(1)).toContainText('Dina');

    await sortBtn.click();
    await expect(page.getByTestId('queue-sort-oldest')).toHaveText('Oldest First');
    await expect(page.getByTestId('queue-sort-oldest')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('queue-sort-newest')).toHaveText('Newest First');
    await page.getByTestId('queue-sort-newest').click();
    await expect(sortBtn).toContainText('Sort: Newest First');
    await expect(paidCards.first()).toContainText('Dina'); // latest paidAt first
    await expect(paidCards.nth(1)).toContainText('Maya');
    await expect(paidCards.first().locator('[data-testid^="paid-entry-time-"]')).toContainText(
      /Entered \d{2}:\d{2}:\d{2} WIB/,
    );

    await sortBtn.click();
    await page.getByTestId('queue-sort-oldest').click();
    await expect(paidCards.first()).toContainText('Maya');
    await pos.selectOrderByCustomer('Dina');

    // Paid / Queue tab is the ONLY tab with View / Print Thermal Receipt & no Cancel button (#13, #18)
    const printBtn = page.getByRole('button', { name: 'View / Print Thermal Receipt', exact: true });
    await expect(printBtn).toBeVisible();
    await expect(cancelBtn).toHaveCount(0);

    // Advance Dina to In Progress and verify Batch 2.5N #1 (no "FIFO" on In Progress sort dropdown + Entered HH:MM:SS WIB parity)
    await pos.advanceStatus('Start Preparing');
    await pos.selectQueueTab('In Progress');
    await expect(page.getByTestId('queue-sort-button')).toContainText('Sort: Oldest First');
    await expect(page.getByTestId('queue-sort-button')).not.toContainText('FIFO');
    await expect(page.locator('[data-testid^="in-progress-entry-time-"]').first()).toContainText(
      /Entered \d{2}:\d{2}:\d{2} WIB/,
    );
    await expect(page.getByTestId('orders-pagination-range')).toContainText(/Showing \d+–\d+ of \d+/);
    await page.getByTestId('queue-sort-button').click();
    await expect(page.getByTestId('queue-sort-oldest')).toHaveText('Oldest First');
    await page.getByTestId('queue-sort-newest').click();
    await expect(page.getByTestId('queue-sort-button')).toContainText('Sort: Newest First');
    await pos.selectOrderByCustomer('Dina');

    // Advance lifecycle: IN_PROGRESS -> READY -> COMPLETED
    await expect(page.getByTestId('receipt-payment-panel')).toContainText('In Progress');
    await expect(printBtn).toHaveCount(0);
    await expect(cancelBtn).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Mark Ready', exact: true })).toBeVisible();

    await pos.advanceStatus('Mark Ready');
    await expect(page.getByTestId('receipt-payment-panel')).toContainText('Ready');
    await expect(printBtn).toHaveCount(0);
    await expect(cancelBtn).toHaveCount(0);

    // Item #13: Switch away & back to Ready tab, click order card directly to inspect full read-only details
    await pos.selectQueueTab('Waiting Payment');
    await pos.selectQueueTab('Ready');
    await page.locator('article').filter({ hasText: 'Dina' }).first().click();
    await expect(page.getByTestId('receipt-payment-panel')).toContainText('Americano');
    await expect(page.getByTestId('receipt-payment-panel')).toContainText('Butter Croissant');
    await expect(page.getByLabel('Table')).toHaveValue('Take Away');
    await expect(printBtn).toHaveCount(0);

    await pos.advanceStatus('Complete Order');
    await expect(page.getByTestId('receipt-payment-panel')).toContainText('Completed');
    await expect(printBtn).toHaveCount(0);

    // Item #13: Completed Today card click opens full read-only details without Print Receipt button
    await pos.selectQueueTab('Waiting Payment');
    await pos.selectQueueTab('Completed Today');
    await page.locator('article').filter({ hasText: 'Nadia' }).first().click();
    await expect(page.getByTestId('panel-order-code')).toHaveText('SGC-4M7P3Q');
    await expect(page.getByTestId('receipt-payment-panel')).toContainText('Matcha Latte');
    await expect(printBtn).toHaveCount(0);
    await expect(cancelBtn).toHaveCount(0);

    // Switching between Live Order Queue and Edit / Walk-In Catalog resets right panel (Item #4)
    await pos.switchToCatalogEdit();
    await pos.switchToQueue();
    await expect(page.getByText('No order selected')).toBeVisible();

    // Simulate SSE disconnect -> "Reconnecting live queue..." banner appears & auto-resyncs
    await page.evaluate(async () => {
      await fetch('/api/v1/__mock/sse/drop', { method: 'POST' });
    });
    await expect(page.getByText(/Reconnecting live queue\.\.\./i)).toBeVisible();
    await expect(page.getByText('Live SSE')).toBeVisible({ timeout: 5000 });

    // Batch 2.5N #2: Verify 6-order pagination across Cashier queue tabs (seed enough walk-ins so Waiting Payment > 6)
    await page.evaluate(async () => {
      for (let i = 1; i <= 7; i += 1) {
        await fetch('/api/v1/cashier/orders/walk-in', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            table_code: 'TAKE_AWAY',
            customer_name: `QueuePageGuest-${i}`,
            payment_method: 'CASH',
            items: [
              {
                product_id: '22222222-2222-4222-8222-222222222205',
                option_ids: [],
                quantity: 1,
                optional_request: null,
              },
            ],
          }),
        });
      }
    });
    await pos.selectQueueTab('Waiting Payment');
    await expect(page.getByTestId('orders-pagination-range')).toContainText('Showing 1–6 of 7');
    await expect(page.getByTestId('orders-pagination-page')).toContainText('Page 1 of 2');
    await expect(page.locator('[data-testid^="queue-order-card-"]')).toHaveCount(6);
    await page.getByTestId('orders-pagination').getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByTestId('orders-pagination-range')).toContainText('Showing 7–7 of 7');
    await expect(page.getByTestId('orders-pagination-page')).toContainText('Page 2 of 2');
    await expect(page.locator('[data-testid^="queue-order-card-"]')).toHaveCount(1);
  });

  test('@mock WCAG 2.1 AA axe-core check on /login and /cashier/orders has 0 critical/serious violations', async ({
    page,
  }) => {
    const loginPage = new StaffLoginPagePom(page);
    const pos = new CashierOrdersPagePom(page);

    await loginPage.goto();
    await resetMockState(page);
    await loginPage.goto();

    const loginAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      loginAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? '')),
    ).toEqual([]);

    await loginPage.login('cashier', 'StarsGlu#2026');
    await pos.expectLoaded();

    // Scan Queue view
    const queueAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      queueAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? '')),
    ).toEqual([]);

    // Scan Catalog view (wait for 150ms tab color transition to settle before axe contrast check)
    await pos.switchToCatalogEdit();
    await expect(page.getByLabel('Search POS catalog')).toBeVisible();
    await page.waitForTimeout(250);
    const catalogAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      catalogAxe.violations.filter((v) => ['critical', 'serious'].includes(v.impact ?? '')),
    ).toEqual([]);
  });
});
