import { expect, test } from '@playwright/test';
import { fetchLatestOtpForEmail } from '../helpers/mailpit';
import { computeTestTotpCode, decodeTotpSecretFromQrDataUrl } from '../helpers/totp';
import { AdminPagesPom } from '../poms/AdminPages.pom';
import { CashierOrdersPagePom } from '../poms/CashierOrdersPage.pom';
import { CheckOrderPagePom } from '../poms/CheckOrderPage.pom';
import { CheckoutPagePom } from '../poms/CheckoutPage.pom';
import { LandingPagePom } from '../poms/LandingPage.pom';
import { MenuPagePom } from '../poms/MenuPage.pom';
import { StaffLoginPagePom } from '../poms/StaffLoginPage.pom';

// Valid 1x1 PNG (68 bytes, magic bytes 89 50 4E 47 0D 0A 1A 0A)
const VALID_1X1_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const CASHIER_USER = 'cashier';
const CASHIER_PASS = 'StarsGluCashier#2026';
const ADMIN_USER = 'admin';
const ADMIN_PASS = 'StarsGluAdmin#2026';

test.describe('Stage 2 Live Full-Stack E2E Journeys (@live)', () => {
  let lastOrderSgcCode: string | null = null;

  test('@live Journeys 1-4: Customer QR menu, reload persistence, live stock prompt, Cashier SSE/edit/Dibuletin/print, and /check-order', async ({
    browser,
    page,
  }) => {
    const runId = Date.now().toString(36).slice(-5);
    const customerName = `Budi-${runId}`;

    // Open a parallel Cashier POS session so SSE delivery and live Sold Out toggle happen in real time
    const cashierContext = await browser.newContext();
    const cashierPage = await cashierContext.newPage();
    const cashierLogin = new StaffLoginPagePom(cashierPage);
    const pos = new CashierOrdersPagePom(cashierPage);

    await cashierLogin.goto();
    await cashierLogin.login(CASHIER_USER, CASHIER_PASS);
    await pos.expectLoaded();
    await expect(cashierPage.getByText('Live SSE')).toBeVisible({ timeout: 10_000 });

    // === Journey 1: Landing (/), /menu search+category+filter AND, customization & 2h reload persistence ===
    const landing = new LandingPagePom(page);
    await landing.goto();
    await landing.clickOrderMenu();

    const menu = new MenuPagePom(page);
    await expect(page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();

    await menu.search('Latte');
    await menu.selectCategory('Coffee');
    await menu.toggleInStockOnly();
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Matcha Latte', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Americano', exact: true })).toHaveCount(0);
    await menu.resetFilters();

    // Batch 2.5N #7: Live /menu search autocomplete selects matching product and opens drawer without URL pollution
    const liveSearchBox = page.getByRole('combobox', { name: 'Search menu' });
    await liveSearchBox.fill('Cappuccino');
    const liveListbox = page.getByTestId('menu-search-autocomplete');
    await expect(liveListbox).toBeVisible();
    await expect(liveListbox).toContainText('Cappuccino Latte');
    await expect(liveListbox).toContainText('Rp 32.000');
    await liveListbox.locator('[role="option"]').filter({ hasText: 'Cappuccino Latte' }).first().click();
    await expect(page.getByRole('dialog')).toContainText('Cappuccino Latte');
    await expect(page).toHaveURL(/\/menu$/);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await menu.resetFilters();

    await menu.openProduct('Cappuccino Latte');
    await menu.configureAndAdd({
      options: ['Hot', 'Large', 'Less Sugar'],
      request: 'Extra hot foam',
      qty: 2,
    });
    // 2 x (32.000 + 6.000) = 76.000
    await expect(page.getByTestId('sticky-cart-bar')).toContainText('Rp 76.000');

    // Batch 2.5J #10 & #11: Verify Customer Cart Drawer live badge + /menu pagination & category filter reset
    await expect(page.getByTestId('header-cart-button')).toContainText('2');
    await page.getByTestId('header-cart-button').click();
    const liveCartDrawer = page.getByTestId('customer-cart-drawer');
    await expect(liveCartDrawer).toBeVisible();
    await expect(liveCartDrawer).toContainText('Extra hot foam');
    await page.getByRole('button', { name: 'Close drawer', exact: true }).click();

    await expect(page.getByTestId('menu-pagination')).toBeVisible();
    await menu.selectCategory('Pastries');
    await menu.quickAdd('Butter Croissant');
    // 76.000 + 24.000 = 100.000
    await expect(page.getByTestId('sticky-cart-bar')).toContainText('Rp 100.000');

    await page.reload();
    await expect(page.getByTestId('sticky-cart-bar')).toContainText('Rp 100.000');

    // === Journey 2: Live Cashier Sold Out toggle -> OutOfStockPromptModal -> /checkout with STARS20 ===
    await pos.switchToCatalogEdit();
    await cashierPage.getByRole('button', { name: 'Mark Butter Croissant as Sold Out' }).click();
    await expect(
      cashierPage.getByRole('button', { name: 'Mark Butter Croissant as In Stock' }),
    ).toBeVisible();

    await menu.proceedToPayment();
    await menu.expectOutOfStockModal(['Butter Croissant']);
    await menu.confirmRemoveSoldOutAndContinue();
    await expect(page).toHaveURL(/\/checkout/);

    // Restore Butter Croissant to In Stock so catalog remains ready for subsequent tests
    await cashierPage.getByRole('button', { name: 'Mark Butter Croissant as In Stock' }).click();
    await pos.switchToQueue();

    const checkout = new CheckoutPagePom(page);
    await checkout.selectTable('T04');
    await checkout.fillCustomerName(customerName);
    await checkout.applyCoupon('STARS20');
    // Subtotal 76.000, STARS20 20% = -15.200, service 2.000 -> taxable = 62.800, 11% tax = 6.908, total = 69.708
    await expect(page.getByTestId('checkout-subtotal')).toHaveText('Rp 76.000');
    await expect(page.getByTestId('checkout-discount')).toHaveText('-Rp 15.200');
    await expect(page.getByTestId('checkout-service-charge')).toHaveText('Rp 2.000');
    await expect(page.getByTestId('checkout-tax')).toHaveText('Rp 6.908');
    await expect(page.getByTestId('checkout-total')).toHaveText('Rp 69.708');

    await checkout.selectPaymentMethod('CASH');
    // Batch 2.5L #1: Customer Checkout has NO availability confirmation checkbox/red notice (Cashier-only guard)
    await expect(page.getByTestId('checkout-availability-notice')).toHaveCount(0);
    await expect(
      page.getByText('I have confirmed item availability with the customer'),
    ).toHaveCount(0);
    await checkout.submitOrder();
    const slipOrderCode = await checkout.expectSlipVisible({ customerName, tableCode: 'T04' });

    // Rule D1 smoke check in live mode: /menu?q=... canonicalizes to clean /menu with empty search box
    await page.goto('/menu?q=Latteadsdalsdasdasd');
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByLabel('Search menu')).toHaveValue('');

    // === Journey 4a (Rule A1): Fresh guest context checks /check-order while order is still WAITING_PAYMENT ===
    const guestLookupContext = await browser.newContext();
    const lookupPage = await guestLookupContext.newPage();
    const checkOrder = new CheckOrderPagePom(lookupPage);
    await checkOrder.goto();
    await checkOrder.lookupCode(slipOrderCode);
    await checkOrder.expectWaitingPayment();

    // === Journey 3: Cashier SSE receives order < 2s -> unpaid edit + coupon revalidation -> Dibuletin + Cash Change -> Print ===
    await pos.selectQueueTab('Waiting Payment');
    const orderCardHeading = cashierPage.getByRole('heading', { name: customerName, exact: true });
    await expect(orderCardHeading).toBeVisible({ timeout: 2_500 });
    await pos.selectOrderByCustomer(customerName);

    // Reduce qty 2 -> 1 (38.000 < 50.000 min subtotal) detaches STARS20
    await cashierPage.getByRole('button', { name: 'Decrease quantity of Cappuccino Latte' }).click();
    await expect(cashierPage.getByRole('alert')).toContainText(/Coupon STARS20 detached/i);
    await expect(cashierPage.getByTestId('receipt-subtotal')).toHaveText('Rp 38.000');

    // Increase back to 2 (76.000) and re-apply STARS20
    await cashierPage.getByRole('button', { name: 'Increase quantity of Cappuccino Latte' }).click();
    await expect(cashierPage.getByTestId('receipt-subtotal')).toHaveText('Rp 76.000');
    await cashierPage.getByLabel('Coupon Code').selectOption('STARS20');
    await expect(cashierPage.getByTestId('receipt-service-charge')).toHaveText('Rp 2.000');
    await expect(cashierPage.getByTestId('receipt-grand-total')).toHaveText('Rp 69.708');

    // Availability confirmation + Cash + Dibuletin: Yes (+Rp 292 -> Rp 70.000) + manual cash 100.000
    await pos.toggleAvailabilityConfirmed();
    await pos.selectPaymentMethod('CASH');
    await pos.setDibuletin(true);
    await expect(cashierPage.getByTestId('receipt-rounding')).toHaveText('+Rp 292');
    await expect(cashierPage.getByTestId('receipt-grand-total')).toHaveText('Rp 70.000');

    await pos.typeCashReceived(100_000);
    await expect(cashierPage.getByTestId('cash-change-due')).toHaveText('Rp 30.000');
    const denoms = cashierPage.getByTestId('change-denominations');
    await expect(denoms).toContainText('1× Rp 20.000');
    await expect(denoms).toContainText('1× Rp 10.000');

    await pos.verifyPaymentAndPrint();
    await pos.expectThermalReceiptVisible();

    const receiptText = await cashierPage.getByTestId('thermal-receipt').innerText();
    const sgcMatch = receiptText.match(/SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}/);
    expect(sgcMatch).not.toBeNull();
    const sgcCode = sgcMatch![0];
    expect(sgcCode).toBe(slipOrderCode);
    lastOrderSgcCode = sgcCode;

    await expect(cashierPage.getByTestId('thermal-receipt')).toContainText('Pembulatan (Dibuletin)');
    await pos.closeThermalReceipt();
    await expect(cashierPage.getByText('Locked (Paid)')).toBeVisible();

    // V1.2 #10 + V1.5 #5, #7 + Batch 2.5N #1: Paid / Queue card displays Entered HH:MM:SS WIB + single-button sort dropdown (no FIFO)
    await expect(
      cashierPage.locator('[data-testid^="paid-entry-time-"]').first(),
    ).toContainText(/Entered \d{2}:\d{2}:\d{2} WIB/);
    await expect(cashierPage.getByTestId('queue-sort-button')).toContainText('Sort: Oldest First');
    await expect(cashierPage.getByTestId('queue-sort-button')).not.toContainText('FIFO');
    await cashierPage.getByTestId('queue-sort-button').click();
    await expect(cashierPage.getByTestId('queue-sort-oldest')).toHaveText('Oldest First');
    await cashierPage.getByTestId('queue-sort-newest').click();
    await expect(cashierPage.getByTestId('queue-sort-button')).toContainText('Sort: Newest First');
    await expect(
      cashierPage.locator('[data-testid^="paid-entry-time-"]').first(),
    ).toContainText(/Entered \d{2}:\d{2}:\d{2} WIB/);
    await cashierPage.getByTestId('queue-sort-button').click();
    await cashierPage.getByTestId('queue-sort-oldest').click();

    // === Journey 4b: Same guest context refreshes /check-order while Cashier advances PAID -> COMPLETED ===
    await checkOrder.lookupCode('SGC-ZZZZZZ');
    await checkOrder.expectNotFound();
    await expect(
      lookupPage.getByTestId('actionable-error-banner').getByTestId('error-recovery-steps').locator('li').first(),
    ).toBeVisible();

    await checkOrder.lookupCode(sgcCode);
    await checkOrder.expectStatus('Paid');
    await expect(lookupPage.getByRole('link', { name: /Order Something Else/i })).toHaveCount(0);
    await expect(lookupPage.getByTestId('lookup-service-charge')).toHaveText('Rp 2.000');
    await expect(lookupPage.getByTestId('lookup-final-total')).toHaveText('Rp 70.000');

    await pos.advanceStatus('Start Preparing');
    await pos.advanceStatus('Mark Ready');
    await pos.advanceStatus('Complete Order');

    // Item #13: Inspecting Completed Today order shows full read-only details & customer note without Print Receipt button
    await pos.selectQueueTab('Waiting Payment');
    await pos.selectQueueTab('Completed Today');
    await cashierPage.locator('article').filter({ hasText: customerName }).first().click();
    await expect(cashierPage.getByTestId('receipt-payment-panel')).toContainText('Extra hot foam');
    await expect(
      cashierPage.getByRole('button', { name: 'View / Print Thermal Receipt', exact: true }),
    ).toHaveCount(0);

    // Items #10 & #17: Live walk-in catalog excludes COUNTER and shows Walk-In Customer QR modal on QR order submit
    await pos.startWalkInOrder();
    await expect(cashierPage.getByLabel('Table').locator('option[value="COUNTER"]')).toHaveCount(0);
    await pos.addCatalogProduct('Butter Croissant');
    await cashierPage.getByLabel('Customer Name').fill(`WalkInQR-${runId}`);
    await cashierPage
      .getByRole('group', { name: 'Walk-in payment intent' })
      .getByRole('button', { name: 'QRIS', exact: true })
      .click();
    await cashierPage.getByRole('button', { name: 'Create Walk-In Order', exact: true }).click();
    const liveWalkInQrDialog = cashierPage.getByRole('dialog', {
      name: 'Walk-In Order Customer QR',
    });
    const liveWalkInQr = cashierPage.getByTestId('walkin-qr-modal');
    await expect(liveWalkInQr).toBeVisible();
    await expect(liveWalkInQr.getByTestId('walkin-qris-qr')).toBeVisible();
    await expect(liveWalkInQr.getByTestId('walkin-qris-unique-code')).toContainText(/\+Rp \d{1,3}/);
    await expect(
      liveWalkInQr.getByTestId('walkin-qris-total-payable').getByTestId('highlighted-unique-digits'),
    ).toHaveText(/^\d{3}$/);
    await expect(liveWalkInQr.getByTestId('walkin-status-qr')).toBeVisible();
    await liveWalkInQrDialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(liveWalkInQr).toBeHidden();
    // Clean up walk-in unpaid order via Item #18 Cancel Unpaid Order so queue stays clean
    await cashierPage.getByRole('button', { name: 'Cancel Unpaid Order', exact: true }).click();
    await cashierPage.getByLabel('Cancellation Reason').fill('Live test cleanup');
    await cashierPage.getByRole('button', { name: 'Confirm Cancellation', exact: true }).click();

    await lookupPage.getByRole('button', { name: 'Refresh', exact: true }).click();
    await checkOrder.expectStatus('Completed');

    await guestLookupContext.close();
    await cashierContext.close();
  });

  test('@live Journeys 5-7: Admin Dashboard Rounding Nominal, MinIO PNG upload + audit, Sales PDF export, and Mailpit Email-OTP Staff lifecycle', async ({
    browser,
    page,
  }) => {
    test.setTimeout(90_000);
    const unexpected404s: string[] = [];
    page.on('response', (res) => {
      if (res.status() === 404) {
        unexpected404s.push(`${res.status()} ${res.url()}`);
      }
    });

    const runSuffix = Date.now().toString(36).slice(-5);
    const createdProductName = `Cold Brew Live ${runSuffix}`;
    const staffUsername = `pos_${runSuffix}`;
    const staffEmail = `pos.${runSuffix}@starsglu.id`;

    const login = new StaffLoginPagePom(page);
    const admin = new AdminPagesPom(page);

    await login.goto();
    await login.login(ADMIN_USER, ADMIN_PASS);
    await admin.expectDashboardLoaded();
    await admin.expectDashboardChartsRendered();
    await admin.expectRoundingCategoryRow('dashboard-revenue-by-category');
    await expect(page.getByTestId('kpi-pb1-tax')).toContainText('11% PB1 Tax Collected');
    await expect(page.getByTestId('kpi-completed-orders')).not.toContainText('All-time paid & settled orders');
    await page.getByTestId('info-trigger-kpi-total-revenue').focus();
    await expect(page.getByTestId('tooltip-kpi-total-revenue')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('service-charge-setting-card')).toHaveCount(0);
    await page
      .getByRole('group', { name: 'Dashboard timeframe' })
      .getByRole('button', { name: 'Today', exact: true })
      .click();
    await expect(page.getByTestId('kpi-total-revenue')).toBeVisible();

    // Batch 2.5N #13: Minimized Admin sidebar stays collapsed across route transitions (desktop)
    const liveCollapseBtn = page.getByRole('button', { name: 'Collapse sidebar', exact: true });
    if (await liveCollapseBtn.isVisible().catch(() => false)) {
      await liveCollapseBtn.click();
      await expect(page.getByRole('complementary', { name: 'Admin sidebar' })).toHaveAttribute(
        'data-collapsed',
        'true',
      );
    }

    // === Journey 5: Admin Product CRUD + real PNG MinIO upload + Product & Order Audit ===
    await admin.navigateSidebar('Products');
    await expect(page).toHaveURL(/\/admin\/products/);
    if (await page.getByRole('button', { name: 'Expand sidebar', exact: true }).isVisible().catch(() => false)) {
      await expect(page.getByRole('complementary', { name: 'Admin sidebar' })).toHaveAttribute(
        'data-collapsed',
        'true',
      );
      await page.getByRole('button', { name: 'Expand sidebar', exact: true }).click();
    }
    // Batch 2.5K #7 + V1.6 #2: Admin Products pagination & unified Filter popover
    await expect(page.getByLabel('Filter by category')).toHaveCount(0);
    await expect(page.getByLabel('Filter by stock status')).toHaveCount(0);
    await page.getByTestId('products-filter-button').click();
    await page.getByTestId('products-filter-category').selectOption({ label: 'Coffee' });
    await page.getByTestId('products-filter-apply').click();
    await expect(page.getByTestId('products-filter-badge')).toHaveText('1');
    await page.getByTestId('products-filter-button').click();
    await page.getByTestId('products-filter-reset').click();
    await expect(page.getByTestId('products-filter-badge')).toHaveCount(0);

    await expect(page.getByTestId('products-pagination-page')).toHaveText(/Page 1 of 2/);
    await page.getByTestId('products-pagination').getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByTestId('products-pagination-page')).toHaveText(/Page 2 of 2/);
    await page.getByTestId('products-pagination').getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(page.getByTestId('products-pagination-page')).toHaveText(/Page 1 of 2/);

    await admin.openCreateProductModal();

    const productDialog = page.getByRole('dialog');
    await productDialog.getByLabel('Product Name').fill(createdProductName);
    await productDialog.getByLabel('Base Price (IDR)').fill('36000');
    await productDialog.getByLabel('Description').fill('Live MinIO uploaded PNG test product.');
    await productDialog.getByLabel('Or Upload Image File').setInputFiles({
      name: 'live-cold-brew.png',
      mimeType: 'image/png',
      buffer: VALID_1X1_PNG_BUFFER,
    });
    await productDialog.getByRole('button', { name: 'Save Product', exact: true }).click();
    await expect(productDialog).toBeHidden();

    const productRow = page.getByTestId(`product-row-${createdProductName}`);
    await expect(productRow).toBeVisible();
    const imgSrc = await productRow.locator('img').getAttribute('src');
    expect(imgSrc).toBeTruthy();
    expect(imgSrc!).toContain('/starsglu-media/products/');

    const minioImgRes = await page.request.get(imgSrc!);
    expect(minioImgRes.status()).toBe(200);

    // Batch 2.5K #1: Human-readable Product Audit History (no raw JSON) + pagination header
    await admin.openProductAuditDrawer(createdProductName);
    const auditDialog = page.getByRole('dialog');
    await expect(auditDialog.getByTestId('audit-timeline-pagination')).toContainText('Page 1 of 1');
    await expect(auditDialog).toContainText('Product Created');
    await expect(auditDialog).toContainText('Product Updated');
    await expect(auditDialog).toContainText(`Created product "${createdProductName}".`);
    await expect(auditDialog).toContainText('Image updated');
    await expect(auditDialog).toContainText('Sari Wulandari');
    await expect(auditDialog).not.toContainText('"price_idr"');
    await page.keyboard.press('Escape');
    await expect(auditDialog).toBeHidden();

    // Archive synthetic test product via ⋮ menu + mandatory confirmation modal so catalog stays clean
    await admin.openProductArchiveModal(createdProductName);
    await page.getByRole('button', { name: 'Confirm Archive', exact: true }).click();
    await expect(productRow).toHaveCount(0);

    // Batch 2.5K #6: Admin Coupons pagination bar
    await admin.navigateSidebar('Coupons');
    await expect(page).toHaveURL(/\/admin\/coupons/);
    await expect(page.getByTestId('coupons-pagination-range')).toContainText(/Showing 1–\d+ of \d+/);
    await expect(page.getByTestId('coupons-pagination-page')).toContainText(/Page 1 of \d+/);

    // Order Audit Timeline + Batch 2.5K #5 & #9 + V1.6 #1: Unified "Filter" popover (incl. Payment Method) & pagination
    await admin.navigateSidebar('Orders');
    await expect(page).toHaveURL(/\/admin\/orders/);
    await expect(page.getByLabel('Payment status')).toHaveCount(0);
    await expect(page.getByLabel('Payment Method')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Endpoint order status' })).toHaveCount(0);
    await expect(page.getByTestId('orders-filter-button')).toBeVisible();
    await expect(page.getByTestId('orders-pagination-range')).toContainText(/Showing 1–\d+ of \d+/);
    if (lastOrderSgcCode) {
      await admin.filterOrders({ status: 'Completed', method: 'CASH', search: lastOrderSgcCode });
      await expect(page.getByTestId('orders-filter-badge')).toHaveText('2');
      await admin.openOrderAuditTimeline(lastOrderSgcCode);
      const orderAuditDialog = page.getByRole('dialog');
      await expect(orderAuditDialog).toContainText('ORDER_EDITED_BY_CASHIER');
      await expect(orderAuditDialog).toContainText(/\d{2}:\d{2}:\d{2} WIB/);
      await expect(orderAuditDialog).toContainText('Full Name:');
      await expect(orderAuditDialog.getByTestId('inspect-items-pagination')).toContainText(/Page 1 of \d+/);
      await expect(orderAuditDialog.getByTestId('audit-timeline-pagination')).toContainText('Page 1 of 2');
      await orderAuditDialog.getByRole('button', { name: 'Next audit page', exact: true }).click();
      await expect(orderAuditDialog.getByTestId('audit-timeline-pagination')).toContainText('Page 2 of 2');
      await expect(orderAuditDialog).toContainText('PAYMENT_VERIFIED');
      await expect(orderAuditDialog).toContainText(/Status transition: WAITING_PAYMENT -> PAID/i);
      await expect(orderAuditDialog).not.toContainText('Meta: {');
      await orderAuditDialog.getByRole('button', { name: 'Previous audit page', exact: true }).click();
      await expect(orderAuditDialog.getByTestId('audit-timeline-pagination')).toContainText('Page 1 of 2');
      await page.keyboard.press('Escape');
      await expect(orderAuditDialog).toBeHidden();
    }

    // === Journey 6: Admin Sales Summary + Rounding Nominal Category + Separated 11% PB1 Tax + Live PDF & Excel Export ===
    await admin.navigateSidebar('Sales');
    await expect(page).toHaveURL(/\/admin\/sales/);
    await expect(page.getByTestId('sales-net-revenue-period-range')).toContainText(/\d{2} [A-Za-z]{3,4} \d{4}/);
    await expect(page.getByTestId('sales-net-revenue-period-range')).not.toContainText(/\d{4}-\d{2}-\d{2}/);
    await expect(page.getByLabel('Filter by coupon code')).toHaveCount(0);
    await expect(page.getByTestId('sales-rounding-kpi')).toBeVisible();
    await expect(page.getByTestId('sales-service-charge-kpi')).toBeVisible();
    await expect(page.getByTestId('sales-tax-payable-card')).toContainText('11% PB1 Tax Collected');
    await admin.expectRoundingCategoryRow('sales-category-breakdown');

    // Item #2: Exact manual integer IDR Service Charge + double-confirmation modal (restore 2000 right after)
    const scInput = page.getByLabel('Store Service Charge (IDR)');
    await scInput.fill('2500');
    await page.getByTestId('sales-service-charge-setting').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('confirm-service-charge-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Update', exact: true }).click();
    await expect(page.getByTestId('sales-service-charge-feedback')).toContainText('Rp 2.500');
    await scInput.fill('2000');
    await page.getByTestId('sales-service-charge-setting').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm Update', exact: true }).click();
    await expect(page.getByTestId('sales-service-charge-feedback')).toContainText('Rp 2.000');

    await admin.selectSalesPeriod('Monthly');
    const pdfResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/admin/sales/export') && res.request().method() === 'POST',
    );
    await admin.exportSalesReport({ dateMode: 'From Date – To Date', format: 'PDF (.pdf)' });
    const pdfResponse = await pdfResponsePromise;
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()['content-type']).toContain('application/pdf');
    const pdfBuffer = await pdfResponse.body();
    expect(pdfBuffer.byteLength).toBeGreaterThan(1024);
    expect(pdfBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const xlsxResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/admin/sales/export') && res.request().method() === 'POST',
    );
    await admin.exportSalesReport({ dateMode: 'Specific Date', format: 'Excel (.xlsx)' });
    const xlsxResponse = await xlsxResponsePromise;
    expect(xlsxResponse.status()).toBe(200);
    expect(xlsxResponse.headers()['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBuffer = await xlsxResponse.body();
    expect(xlsxBuffer[0]).toBe(0x50);
    expect(xlsxBuffer[1]).toBe(0x4b);

    // Batch 2.5I Item #8: Sales History Audit is strictly DEVELOPER-only (hidden + 403 for ADMIN)
    await expect(page.getByTestId('pdf-export-history-table')).toHaveCount(0);
    const adminSalesAuditProbe = await page.request.get('/api/v1/admin/sales/export-history');
    expect(adminSalesAuditProbe.status()).toBe(403);

    // === Journey 7: Tables QR (Batch 2.5J #8, #12, #13) + Delete + Mailpit Email-OTP Staff Onboarding + RBAC 403 ===
    await admin.navigateSidebar('Tables & QR');
    await expect(page).toHaveURL(/\/admin\/tables/);
    const origin = new URL(page.url()).origin;
    await admin.expectUniversalQrTarget(origin);
    await expect(page.getByTestId('table-card-COUNTER')).toHaveCount(0);
    await expect(page.getByTestId('table-card-TAKE_AWAY')).toHaveCount(0);
    await expect(page.getByTestId('tables-pagination')).toContainText('Page 1 of');

    // Editable Universal QR Target URL + Reset
    await page.getByTestId('universal-qr-target-input').fill('https://cafe.starsglu.com/menu?x=1');
    await page.getByTestId('save-universal-qr-btn').click();
    await expect(page.getByTestId('universal-qr-target-display')).toHaveText(
      'https://cafe.starsglu.com/menu',
    );
    await expect(page.getByTestId('table-card-T01')).toContainText(
      'https://cafe.starsglu.com/menu?table=T01',
    );
    await page.getByTestId('reset-universal-qr-btn').click();
    await expect(page.getByTestId('universal-qr-target-display')).toHaveText(`${origin}/menu`);

    const liveTableCode = `L${runSuffix.toUpperCase().slice(0, 5)}`;
    await page.getByRole('button', { name: /Add Table/i }).click();
    await page.getByLabel('Table Code').fill(liveTableCode);
    await page.getByLabel(/Table Label/i).fill('Live Patio');
    await page.getByRole('button', { name: 'Save Table', exact: true }).click();
    const liveQrModal = page.getByTestId('table-qr-modal');
    await expect(liveQrModal).toBeVisible();
    await expect(liveQrModal).toContainText(`${origin}/menu?table=${liveTableCode}`);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(liveQrModal).toBeHidden();

    // Delete newly created unused table cleanly via consolidated More Action menu
    await admin.openTableMoreAction(liveTableCode);
    await page.getByTestId(`table-menu-delete-${liveTableCode}`).click();
    await expect(page.getByTestId('delete-table-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId(`table-card-${liveTableCode}`)).toHaveCount(0);

    await admin.navigateSidebar('Staff');
    await expect(page).toHaveURL(/\/admin\/staff/);
    await expect(page.locator('main#admin-main')).not.toContainText(/sessions immediately/i);
    await expect(page.getByTestId('staff-audit-log')).toHaveCount(0);
    const adminStaffAuditProbe = await page.request.get('/api/v1/admin/staff/audit');
    expect(adminStaffAuditProbe.status()).toBe(403);

    // Item #15: Reset Password via ⋮ menu keeps focus smoothly while typing
    await admin.openStaffRowMenu('cashier');
    await page.getByTestId('staff-menu-reset-password-cashier').click();
    const resetPwdInput = page.locator('#reset-pwd-input');
    await expect(resetPwdInput).toBeVisible();
    await resetPwdInput.click();
    await resetPwdInput.pressSequentially('S');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('reset-pwd-input');
    await resetPwdInput.pressSequentially('tarsGlu#2026');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('reset-pwd-input');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(resetPwdInput).toBeHidden();

    // Verify ADMIN cannot modify DEVELOPER controls inside ⋮ menu and cannot access /cashier/*
    await admin.openStaffRowMenu('developer');
    await expect(page.getByTestId('staff-menu-toggle-status-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-reset-password-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-setup-2fa-developer')).toBeDisabled();
    await expect(page.getByTestId('staff-menu-delete-developer')).toBeDisabled();
    await page.keyboard.press('Escape');

    await admin.openAddStaffModal();
    const liveStaffModal = page.getByRole('dialog');
    await expect(liveStaffModal.getByTestId('staff-email-icon')).toBeVisible();
    await expect(liveStaffModal.getByTestId('staff-phone-icon')).toBeVisible();
    await expect(liveStaffModal.getByTestId('staff-username-icon')).toBeVisible();
    await expect(liveStaffModal.getByTestId('staff-fullname-icon')).toBeVisible();
    await expect(liveStaffModal).not.toContainText(/New staff.*SMTP OTP|PENDING_EMAIL_VERIFICATION/i);
    await expect(liveStaffModal.getByTestId('staff-email-verification-hint')).toBeVisible();
    await liveStaffModal.getByLabel('Password', { exact: true }).fill('Abcdef12');
    await expect(liveStaffModal.getByTestId('password-strength-label')).toHaveText('Medium');
    await admin.fillStaffStep1({
      email: staffEmail,
      phone: '081355500112',
      username: staffUsername,
      fullName: `Staff ${runSuffix}`,
      role: 'CASHIER',
      password: 'StarsGluStaff#2026',
      retypePassword: 'StarsGluStaff#2026',
    });
    await expect(liveStaffModal.getByTestId('password-strength-label')).toHaveText('Strong');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Create & Send OTP', exact: true })
      .click();

    await expect(page.getByRole('dialog')).toContainText('Verify Staff Email OTP');
    const otpCode = await fetchLatestOtpForEmail(staffEmail);
    await admin.submitOtpCode(otpCode);
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByTestId(`staff-row-${staffUsername}`)).toContainText(`Staff ${runSuffix}`);
    await expect(page.getByTestId(`staff-row-${staffUsername}`)).toContainText('Active');
    await expect(page.getByTestId(`staff-2fa-status-${staffUsername}`)).toContainText(
      '2FA Pending Setup',
    );
    expect(unexpected404s).toEqual([]);

    const adminCashierProbe = await page.request.get('/api/v1/cashier/orders');
    expect(adminCashierProbe.status()).toBe(403);
    await page.goto('/cashier/orders');
    await expect(page).toHaveURL(/\/admin\/dashboard/);
    await page.goto('/admin/staff');

    // Items #5 & #11: Edit Full Name + stacked 2-step Role Change Confirmation (CASHIER -> ADMIN -> CASHIER)
    await admin.openStaffRowMenu(staffUsername);
    await page.getByTestId(`staff-menu-edit-${staffUsername}`).click();
    await page.getByTestId('edit-staff-fullname-input').fill(`Edited ${runSuffix}`);
    await page.getByTestId('edit-staff-role-select').selectOption('ADMIN');
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await expect(page.getByTestId('role-confirm-step1-modal')).toBeVisible();
    await page.getByTestId('role-confirm-step1-next').click();
    await expect(page.getByTestId('role-confirm-step2-modal')).toBeVisible();
    await page.getByTestId('role-confirm-step2-submit').click();
    await expect(page.getByTestId('role-confirm-step2-modal')).toBeHidden();
    await expect(page.getByTestId(`staff-row-${staffUsername}`)).toContainText(`Edited ${runSuffix}`);
    await expect(page.getByLabel(`Role for ${staffUsername}`)).toHaveValue('ADMIN');

    await page.getByLabel(`Role for ${staffUsername}`).selectOption('CASHIER');
    await page.getByTestId('role-confirm-step1-next').click();
    await page.getByTestId('role-confirm-step2-submit').click();
    await expect(page.getByTestId('role-confirm-step2-modal')).toBeHidden();
    await expect(page.getByLabel(`Role for ${staffUsername}`)).toHaveValue('CASHIER');

    // Fresh activated CASHIER logs in directly (opt-in 2FA disabled on boot)
    const newCashierContext = await browser.newContext();
    const newCashierPage = await newCashierContext.newPage();
    const newCashierLogin = new StaffLoginPagePom(newCashierPage);
    const newCashierPos = new CashierOrdersPagePom(newCashierPage);

    await newCashierLogin.goto();
    await newCashierLogin.submitCredentials(staffUsername, 'StarsGluStaff#2026');
    await newCashierPos.expectLoaded();
    await newCashierPage.getByRole('button', { name: 'Logout', exact: true }).click();

    // Item #16: Admin enables QR-only 2FA via ⋮ menu -> Setup / Enable 2FA (zero raw secret text exposed)
    await admin.openStaffRowMenu(staffUsername);
    await page.getByTestId(`staff-menu-setup-2fa-${staffUsername}`).click();
    const setupModal = page.getByTestId('admin-totp-setup-modal');
    await expect(setupModal).toBeVisible();
    await expect(page.getByTestId('totp-setup-qr')).toBeVisible();
    await expect(page.getByTestId('totp-manual-secret')).toHaveCount(0);
    await expect(setupModal).not.toContainText(/Manual Setup Key|Copy Key/i);

    const qrDataUrl = await page.getByTestId('totp-setup-qr').getAttribute('src');
    const staffTotpSecret = decodeTotpSecretFromQrDataUrl(qrDataUrl!);
    expect(staffTotpSecret.length).toBeGreaterThanOrEqual(16);

    await page.getByTestId('totp-setup-code-input').fill(computeTestTotpCode(staffTotpSecret));
    await page.getByTestId('totp-setup-confirm-btn').click();
    const backupList = page.getByTestId('totp-backup-codes-list');
    await expect(backupList).toBeVisible();
    const staffBackupCodes = (await backupList.locator('> div').allInnerTexts()).map((c) => c.trim());
    expect(staffBackupCodes).toHaveLength(8);
    await page.getByTestId('totp-backup-saved-checkbox').check();
    await page.getByTestId('totp-setup-done-btn').click();
    await expect(setupModal).toBeHidden();
    await expect(page.getByTestId(`staff-2fa-status-${staffUsername}`)).toContainText('2FA Active');

    // Now logging in enforces 2FA (backup code + TOTP + invalid rejection + /admin/* 403)
    await newCashierLogin.goto();
    await newCashierLogin.submitCredentials(staffUsername, 'StarsGluStaff#2026');
    await expect(newCashierPage.getByTestId('totp-verify-panel')).toBeVisible();
    await newCashierLogin.submitBackupCode(staffBackupCodes[0]!);
    await newCashierPos.expectLoaded();

    const adminProbe = await newCashierPage.request.get('/api/v1/admin/dashboard');
    expect(adminProbe.status()).toBe(403);
    await newCashierPage.goto('/admin/dashboard');
    await expect(newCashierPage).toHaveURL(/\/cashier\/orders/);

    const invalidCodeContext = await browser.newContext();
    const invalidCodePage = await invalidCodeContext.newPage();
    const invalidCodeLogin = new StaffLoginPagePom(invalidCodePage);
    await invalidCodeLogin.goto();
    await invalidCodeLogin.submitCredentials(staffUsername, 'StarsGluStaff#2026');
    const validTempCode = computeTestTotpCode(staffTotpSecret);
    const badTempCode = validTempCode === '000000' ? '999999' : '000000';
    await invalidCodeLogin.submitTotpCode(badTempCode);
    await invalidCodeLogin.expectError('Incorrect 6-digit Google Authenticator code.');
    await invalidCodeContext.close();

    // Admin resets/disables 2FA via ⋮ menu -> revokes session (401) & returns badge to Pending Setup
    await admin.openStaffRowMenu(staffUsername);
    await page.getByTestId(`staff-menu-reset-2fa-${staffUsername}`).click();
    await expect(page.getByTestId('reset-2fa-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Reset / Disable 2FA', exact: true }).click();
    await expect(page.getByTestId('reset-2fa-modal')).toBeHidden();
    await expect(page.getByTestId(`staff-2fa-status-${staffUsername}`)).toContainText(
      '2FA Pending Setup',
    );
    const postReset2faMe = await newCashierPage.request.get('/api/v1/auth/me');
    expect(postReset2faMe.status()).toBe(401);

    // Direct login works again after Reset / Disable 2FA
    await newCashierLogin.goto();
    await newCashierLogin.submitCredentials(staffUsername, 'StarsGluStaff#2026');
    await newCashierPos.expectLoaded();

    // Admin deactivates via ⋮ menu -> Redis session revoked immediately (401)
    await admin.openStaffRowMenu(staffUsername);
    await page.getByTestId(`staff-menu-toggle-status-${staffUsername}`).click();
    await expect(page.getByTestId(`staff-row-${staffUsername}`)).toContainText('Deactivated');

    const postRevokeMe = await newCashierPage.request.get('/api/v1/auth/me');
    expect(postRevokeMe.status()).toBe(401);
    await newCashierContext.close();

    // Delete synthetic test CASHIER account via ⋮ menu -> cleans up table cleanly
    await admin.openStaffRowMenu(staffUsername);
    await page.getByTestId(`staff-menu-delete-${staffUsername}`).click();
    await expect(page.getByTestId('delete-staff-modal')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delete', exact: true }).click();
    await expect(page.getByTestId(`staff-row-${staffUsername}`)).toHaveCount(0);

    // Log in as DEVELOPER in fresh context -> verifies Sales & Staff History Audits (Full Name, date filters, pagination) + switcher
    const devContext = await browser.newContext();
    const devPage = await devContext.newPage();
    const devLogin = new StaffLoginPagePom(devPage);
    const devAdmin = new AdminPagesPom(devPage);
    const devPos = new CashierOrdersPagePom(devPage);

    await devLogin.goto();
    await devLogin.login('developer', 'StarsGluDev#2026');
    await devAdmin.expectDashboardLoaded();

    await devAdmin.navigateSidebar('Sales');
    await expect(devPage.getByTestId('pdf-export-history-table')).toBeVisible();
    await expect(devPage.getByTestId('pdf-export-history-table')).toContainText('Sari Wulandari');
    await expect(devPage.getByTestId('sales-audit-pagination')).toContainText(/Page 1 of \d+/);
    await devPage.getByTestId('sales-audit-filter-button').click();
    await devPage.getByTestId('sales-audit-filter-select').selectOption('XLSX');
    await devPage.getByTestId('sales-audit-filter-apply').click();
    await expect(devPage.getByTestId('sales-audit-filter-badge')).toHaveText('1');
    await expect(devPage.getByTestId('pdf-export-history-table')).toContainText('XLSX');
    await devPage.getByTestId('sales-audit-filter-button').click();
    await devPage.getByTestId('sales-audit-filter-actor').fill('admin');
    await devPage.getByTestId('sales-audit-filter-full-name').fill('Sari');
    await devPage.getByTestId('sales-audit-filter-apply').click();
    await expect(devPage.getByTestId('pdf-export-history-table')).toContainText('Sari Wulandari');
    await devPage.getByTestId('sales-audit-filter-button').click();
    await devPage.getByTestId('sales-audit-filter-reset').click();

    await devAdmin.navigateSidebar('Staff');
    await expect(devPage.getByTestId('staff-audit-log')).toBeVisible();
    await expect(devPage.getByTestId('staff-audit-log')).toContainText('STAFF_DELETED');
    await expect(devPage.getByTestId('staff-audit-log')).toContainText('Sari Wulandari');
    await expect(devPage.getByTestId('staff-audit-pagination')).toContainText(/Page 1 of \d+/);
    await devPage.getByTestId('staff-audit-filter-button').click();
    await devPage.getByTestId('staff-audit-filter-select').selectOption('STAFF_DELETED');
    await devPage.getByTestId('staff-audit-filter-apply').click();
    await expect(devPage.getByTestId('staff-audit-filter-badge')).toHaveText('1');
    await expect(devPage.getByTestId('staff-audit-log')).toContainText('STAFF_DELETED');
    await devPage.getByTestId('staff-audit-filter-button').click();
    await devPage.getByTestId('staff-audit-filter-actor').fill('admin');
    await devPage.getByTestId('staff-audit-filter-full-name').fill('Sari');
    await devPage.getByTestId('staff-audit-filter-apply').click();
    await expect(devPage.getByTestId('staff-audit-log')).toContainText('Sari Wulandari');
    await devPage.getByTestId('staff-audit-filter-button').click();
    await devPage.getByTestId('staff-audit-filter-reset').click();

    await devPage.getByTestId('surface-switcher-to-cashier').click();
    await devPos.expectLoaded();
    await devPage.getByTestId('surface-switcher-to-admin').click();
    await expect(devPage).toHaveURL(/\/admin\/dashboard/);
    await devContext.close();
  });
});
