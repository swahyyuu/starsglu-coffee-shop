import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CheckOrderPagePom } from '../poms/CheckOrderPage.pom';
import { CheckoutPagePom } from '../poms/CheckoutPage.pom';
import { MenuPagePom } from '../poms/MenuPage.pom';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resetMockState(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await fetch('/api/v1/__mock/reset', { method: 'POST' });
  });
}

test.describe('Customer Checkout, Coupon Picker, Slip Modal & /check-order (@mock)', () => {
  test('@mock Empty cart on /checkout shows clean empty state with Back to Menu CTA', async ({
    page,
  }) => {
    const checkout = new CheckoutPagePom(page);

    await checkout.goto();
    await resetMockState(page);
    await checkout.goto();

    await expect(page.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Menu' })).toHaveAttribute('href', '/menu');
  });

  test('@mock Journey 2: checkout validation, STARS20 coupon math, Idempotency-Key, and CheckoutSlipModal', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);
    const checkout = new CheckoutPagePom(page);

    await menu.goto();
    await resetMockState(page);
    await menu.goto();

    // Build a cart totaling Rp 100.000 (4 x Americano @ Rp 25.000)
    await menu.openProduct('Americano');
    await menu.configureAndAdd({
      options: ['Hot', 'Regular'],
      qty: 4,
    });

    await menu.proceedToPayment();
    await expect(page).toHaveURL(/\/checkout/);

    // Batch 2.5L #1: Customer Checkout has NO availability confirmation checkbox/red notice (Cashier-side only)
    await expect(page.getByTestId('checkout-availability-notice')).toHaveCount(0);
    await expect(
      page.getByText('I have confirmed item availability with the customer'),
    ).toHaveCount(0);

    // Verify inline validation when Table and Customer Name are omitted
    await checkout.submitOrder();
    await expect(page.getByText('Please select your table (T01–T20).')).toBeVisible();
    await expect(page.getByText('Please enter your name (1–60 characters).')).toBeVisible();

    // Fill Table T04 and Customer Name "Budi" and proceed directly
    await checkout.selectTable('T04');
    await checkout.fillCustomerName('Budi');

    // Open Browse Coupons & apply STARS20 (20% off)
    await checkout.applyCoupon('STARS20');
    await expect(page.getByTestId('active-coupon-pill')).toContainText('STARS20');

    // Verify live post-discount + service charge (Rp 2.000) + 11% PB1 tax breakdown
    // 100.000 - 20.000 + 2.000 = 82.000 -> 11% tax = 9.020 -> total 91.020
    await expect(page.getByTestId('checkout-subtotal')).toHaveText('Rp 100.000');
    await expect(page.getByTestId('checkout-discount')).toHaveText('-Rp 20.000');
    await expect(page.getByTestId('checkout-service-charge')).toHaveText('Rp 2.000');
    await expect(page.getByTestId('checkout-tax')).toHaveText('Rp 9.020');
    await expect(page.getByTestId('checkout-total')).toHaveText('Rp 91.020');

    // Select CASH payment intent
    await checkout.selectPaymentMethod('CASH');

    // Intercept POST /api/v1/orders to verify UUID v4 Idempotency-Key header
    const [orderRequest] = await Promise.all([
      page.waitForRequest(
        (req) => req.url().includes('/api/v1/orders') && req.method() === 'POST',
      ),
      checkout.submitOrder(),
    ]);

    const idempotencyKey = orderRequest.headers()['idempotency-key'];
    expect(idempotencyKey).toMatch(UUID_V4_REGEX);

    // Assert CheckoutSlipModal displays WAITING_PAYMENT, Budi, T04, unified SGC-XXXXXX, and 30-min countdown
    const createdCode = await checkout.expectSlipVisible({
      customerName: 'Budi',
      tableCode: 'T04',
    });

    // Verify cart cleared in sessionStorage upon 201
    const storedAfterSubmit = await page.evaluate(() =>
      window.sessionStorage.getItem('starsglu_guest_cart_v1'),
    );
    const parsed = JSON.parse(storedAfterSubmit ?? '{}') as { items?: unknown[] };
    expect(parsed.items).toEqual([]);

    // Rule A1: customer can immediately track WAITING_PAYMENT order on /check-order using the same SGC-XXXXXX code
    // (Use SPA navigation after closing modal so MSW's in-memory DB preserves the created order.)
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('link', { name: 'Check Order', exact: true }).click();
    await expect(page).toHaveURL(/\/check-order$/);
    const checkOrder = new CheckOrderPagePom(page);
    await checkOrder.lookupCode(createdCode);
    await checkOrder.expectWaitingPayment();
  });

  test('@mock Journey 4: /check-order validates SGC- format, 404 unknown ID, and renders live stepper + bill', async ({
    page,
  }) => {
    const checkOrder = new CheckOrderPagePom(page);

    await checkOrder.goto();
    await resetMockState(page);
    await checkOrder.goto();

    // 1) Invalid format "123" -> inline SGC- format hint
    await checkOrder.lookupCode('123');
    await expect(page.locator('#receipt-format-error')).toContainText('SGC-');

    // 2) Valid unknown code SGC-ZZZZZZ -> ActionableErrorBanner with headline, explanation, recovery steps, and Clear Code action (Batch 2.5O #12)
    await checkOrder.lookupCode('SGC-ZZZZZZ');
    await checkOrder.expectNotFound();
    const lookupBanner = page.getByTestId('actionable-error-banner');
    await expect(lookupBanner).toHaveAttribute('aria-live', 'polite');
    await expect(lookupBanner.getByTestId('error-guidance-headline')).toHaveText('Order ID not found');
    expect(
      await lookupBanner.getByTestId('error-recovery-steps').locator('li').count(),
    ).toBeGreaterThanOrEqual(2);
    await lookupBanner.getByRole('button', { name: 'Clear Code', exact: true }).click();
    await expect(lookupBanner).toHaveCount(0);
    await expect(page.getByLabel('Order Code', { exact: true })).toHaveValue('');

    // 3) Paid mock code SGC-8K4M9P -> 4-step status stepper + itemized IDR bill
    await checkOrder.lookupCode('sgc-8k4m9p');
    await expect(page.getByLabel('Order Code', { exact: true })).toHaveValue('SGC-8K4M9P');
    await checkOrder.expectStatus('In Progress');

    await expect(page.getByText('Cappuccino Latte × 1')).toBeVisible();
    await expect(page.getByText('Butter Croissant × 1')).toBeVisible();
    await expect(page.getByTestId('lookup-service-charge')).toHaveText('Rp 2.000');
    await expect(page.getByTestId('lookup-final-total')).toHaveText('Rp 71.500');
    // V1.2 #18: "Order Something Else" CTA is removed from Check Order result
    await expect(page.getByRole('link', { name: /Order Something Else/i })).toHaveCount(0);

    // V1.2 #19: Cancelled order shows concise "This order was cancelled" description
    await checkOrder.lookupCode('SGC-9Z3X6B');
    await expect(page.getByTestId('order-status-note')).toHaveText('This order was cancelled');
    await expect(page.getByRole('link', { name: /Order Something Else/i })).toHaveCount(0);
  });

  test('@mock PASTRYCOMBO T&C combo rules block ineligible cart and apply when qualified', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);
    const checkout = new CheckoutPagePom(page);

    await menu.goto();
    await resetMockState(page);
    await menu.goto();

    // Cart with only Cappuccino Latte (Rp 32.000): STARS20 (min 50k) & PASTRYCOMBO (needs Pastries) are in Unavailable Coupons (To Use); FLASH10 is in Available Coupons (To Use)
    await menu.openProduct('Cappuccino Latte');
    await menu.configureAndAdd({ options: ['Hot', 'Regular'], qty: 1 });
    await menu.proceedToPayment();
    await expect(page).toHaveURL(/\/checkout/);

    await page.getByRole('button', { name: 'Browse Coupons', exact: true }).click();
    const availableSection = page.getByTestId('available-coupons-section');
    const unavailableSection = page.getByTestId('unavailable-coupons-section');
    await expect(availableSection).toContainText('Available Coupons (To Use)');
    await expect(unavailableSection).toContainText('Unavailable Coupons (To Use)');
    await expect(availableSection.getByTestId('coupon-option-FLASH10')).toBeVisible();
    await expect(unavailableSection.getByTestId('coupon-option-STARS20')).toContainText(
      'Min. spend not met',
    );
    const comboOption = unavailableSection.getByTestId('coupon-option-PASTRYCOMBO');
    await expect(comboOption).toContainText('Combo requirements not met');
    await expect(comboOption).toContainText('Missing: 1× Pastries');
    await expect(comboOption.getByRole('button', { name: /Apply coupon PASTRYCOMBO/i })).toBeDisabled();
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // Go back, add Butter Croissant (Pastries) -> PASTRYCOMBO moves into Available Coupons (To Use) and applies 15%
    await page.getByRole('link', { name: 'Back to Menu' }).click();
    await menu.quickAdd('Butter Croissant');
    await menu.proceedToPayment();

    await checkout.applyCoupon('PASTRYCOMBO');
    await expect(page.getByTestId('active-coupon-pill')).toContainText('PASTRYCOMBO');
    // 32.000 + 24.000 = 56.000; 15% off = 8.400; + 2.000 service = 49.600; 11% tax = 5.456; total = 55.056
    await expect(page.getByTestId('checkout-discount')).toHaveText('-Rp 8.400');
    await expect(page.getByTestId('checkout-service-charge')).toHaveText('Rp 2.000');
    await expect(page.getByTestId('checkout-total')).toHaveText('Rp 55.056');

    // Submit using FLASH10 (max_uses: 1) -> exhausts quota so a follow-up checkout sees FLASH10 in Unavailable Coupons (To Use) with "Quota exhausted"
    await checkout.selectTable('T04');
    await checkout.fillCustomerName('Quota Test');
    await checkout.applyCoupon('FLASH10');
    await checkout.submitOrder();
    const slipModal = page.getByTestId('checkout-slip-modal');
    await expect(slipModal).toBeVisible();
    // Batch 2.5L #2: Default QR payment assigns a 3-digit Unique Payment Code (+Rp 001..199) and highlights final 3 digits
    await expect(slipModal.getByTestId('slip-unique-payment-code')).toContainText(/\+Rp \d{1,3}/);
    await expect(slipModal.getByTestId('slip-total-payable')).toBeVisible();
    await expect(slipModal.getByTestId('highlighted-unique-digits')).toHaveText(/^\d{3}$/);
    const qrisSlipCode = (await slipModal.getByTestId('slip-code').innerText()).trim();
    await page.getByRole('button', { name: 'Done', exact: true }).click();

    await page.getByRole('link', { name: 'Check Order', exact: true }).click();
    const checkOrder = new CheckOrderPagePom(page);
    await checkOrder.lookupCode(qrisSlipCode);
    await expect(page.getByTestId('lookup-unique-payment-code')).toContainText(/\+Rp \d{1,3}/);
    await expect(
      page.getByTestId('lookup-final-total').getByTestId('highlighted-unique-digits'),
    ).toHaveText(/^\d{3}$/);

    await page.getByRole('link', { name: 'Menu', exact: true }).click();
    await menu.quickAdd('Butter Croissant');
    await menu.proceedToPayment();
    await page.getByRole('button', { name: 'Browse Coupons', exact: true }).click();
    const exhaustedOption = page
      .getByTestId('unavailable-coupons-section')
      .getByTestId('coupon-option-FLASH10');
    await expect(exhaustedOption).toContainText('Quota exhausted');
    await expect(exhaustedOption.getByRole('button', { name: /Apply coupon FLASH10/i })).toBeDisabled();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
  });

  test('@mock WCAG 2.1 AA axe-core check on /checkout and /check-order has 0 critical/serious violations', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);
    const checkOrder = new CheckOrderPagePom(page);

    await menu.goto();
    await resetMockState(page);
    await menu.goto();

    // Populate cart and inspect /checkout
    await menu.quickAdd('Butter Croissant');
    await menu.proceedToPayment();
    await expect(page).toHaveURL(/\/checkout/);

    const checkoutAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const checkoutSevere = checkoutAxe.violations.filter((v) =>
      ['critical', 'serious'].includes(v.impact ?? ''),
    );
    expect(checkoutSevere).toEqual([]);

    // Inspect /check-order with live order rendered
    await checkOrder.goto();
    await checkOrder.lookupCode('SGC-8K4M9P');
    await checkOrder.expectStatus('In Progress');

    const checkOrderAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const checkOrderSevere = checkOrderAxe.violations.filter((v) =>
      ['critical', 'serious'].includes(v.impact ?? ''),
    );
    expect(checkOrderSevere).toEqual([]);
  });
});
