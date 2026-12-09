import { expect, test, type Page } from '@playwright/test';
import { LandingPagePom } from '../poms/LandingPage.pom';
import { MenuPagePom } from '../poms/MenuPage.pom';

const CROISSANT_ID = '22222222-2222-4222-8222-222222222205';
const AMERICANO_ID = '22222222-2222-4222-8222-222222222203';

async function resetMockState(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await fetch('/api/v1/__mock/reset', { method: 'POST' });
  });
}

test.describe('Customer Storefront, Sticky QR Menu & 2-Hour Cart (@mock)', () => {
  test('@mock Journey 1: storefront to /menu logical AND filters, customization, and reload persistence', async ({
    page,
  }) => {
    const landing = new LandingPagePom(page);
    const menu = new MenuPagePom(page);

    await landing.goto();
    await landing.expectHeroVisible();
    await resetMockState(page);
    await landing.goto();

    await landing.expectHeroVisible();
    await landing.expectHighlightsVisible();
    await landing.expectNoForbiddenV2Widgets();

    await landing.clickOrderMenu();
    await expect(page.getByTestId('menu-sticky-toolbar')).toBeVisible();

    // Logical AND filtering: Category Coffee + In Stock Only + Search "Latte"
    await menu.selectCategory('Coffee');
    await menu.toggleInStockOnly();
    await menu.search('Latte');

    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'StarsGlu Signature Latte' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Americano' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Matcha Latte' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Butter Croissant' })).toHaveCount(0);

    // Empty state + Reset Filters
    await menu.search('NoSuchDrink');
    await expect(
      page.getByRole('heading', { name: 'No products match your search/filters' }),
    ).toBeVisible();
    await menu.resetFilters();

    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Butter Croissant' })).toBeVisible();

    // Open Cappuccino Latte and verify required SINGLE option inline validation
    await menu.openProduct('Cappuccino Latte');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /Add to Cart/i }).click();
    await expect(dialog.getByText('Please select an option for Temperature.')).toBeVisible();
    await expect(dialog.getByText('Please select an option for Cup Size.')).toBeVisible();

    // Configure: Hot, Large (+Rp 6.000), Less Sugar, Optional Request "Extra hot foam"
    await menu.configureAndAdd({
      options: ['Hot', 'Large', 'Less Sugar'],
      request: 'Extra hot foam',
      qty: 1,
    });

    const cartBar = page.getByTestId('sticky-cart-bar');
    await expect(cartBar).toBeVisible();
    await expect(cartBar).toContainText('1 item in cart');
    await expect(cartBar).toContainText('Rp 38.000');

    // Reload and verify 2-hour sessionStorage persistence within same tab
    await page.reload();
    await expect(page.getByTestId('sticky-cart-bar')).toContainText('1 item in cart');
    await expect(page.getByTestId('sticky-cart-bar')).toContainText('Rp 38.000');

    const storedCart = await page.evaluate(() =>
      window.sessionStorage.getItem('starsglu_guest_cart_v1'),
    );
    expect(storedCart).toBeTruthy();
    const parsed = JSON.parse(storedCart ?? '{}') as {
      items: Array<{
        productName: string;
        unitTotalIdr: number;
        optionalRequest: string | null;
        selectedOptions: Array<{ optionName: string }>;
      }>;
      expiresAt: number;
    };
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.productName).toBe('Cappuccino Latte');
    expect(parsed.items[0]?.unitTotalIdr).toBe(38_000);
    expect(parsed.items[0]?.optionalRequest).toBe('Extra hot foam');
    expect(parsed.items[0]?.selectedOptions.map((o) => o.optionName)).toEqual(
      expect.arrayContaining(['Hot', 'Large', 'Less Sugar']),
    );
    expect(parsed.expiresAt).toBeGreaterThan(Date.now());
  });

  test('@mock Journey 2: checkout stock-check prompt removes newly sold-out item cleanly', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);

    await menu.goto();
    await resetMockState(page);
    await menu.goto();

    await menu.openProduct('Cappuccino Latte');
    await menu.configureAndAdd({
      options: ['Hot', 'Regular'],
      qty: 1,
    });

    await menu.quickAdd('Butter Croissant');

    const cartBar = page.getByTestId('sticky-cart-bar');
    await expect(cartBar).toContainText('2 items in cart');
    await expect(cartBar).toContainText('Rp 56.000');

    // Flip Butter Croissant to Sold Out while customer is browsing
    await page.evaluate(async (productId) => {
      await fetch(`/api/v1/__mock/products/${productId}/availability`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_available: false }),
      });
    }, CROISSANT_ID);

    await menu.proceedToPayment();
    await menu.expectOutOfStockModal(['Butter Croissant']);
    await menu.confirmRemoveSoldOutAndContinue();

    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.getByText('Cappuccino Latte')).toBeVisible();
    await expect(page.getByText('Butter Croissant')).toHaveCount(0);
    await expect(page.getByText('Rp 32.000').first()).toBeVisible();
  });

  test('@mock Sold Out badge disables quick-add and corrupt sessionStorage recovers cleanly', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);

    await menu.goto();

    // 1) Simulate corrupt JSON in sessionStorage and reload to verify clean recovery
    await page.evaluate(() => {
      window.sessionStorage.setItem('starsglu_guest_cart_v1', '{bad-json');
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
    await expect(page.getByTestId('sticky-cart-bar')).toHaveCount(0);

    // 2) Mark Americano as Sold Out in MSW and re-fetch via category tab
    await page.evaluate(async (americanoId) => {
      await fetch(`/api/v1/__mock/products/${americanoId}/availability`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_available: false }),
      });
    }, AMERICANO_ID);

    await menu.selectCategory('Coffee');
    const americanoCard = page.getByTestId(`product-card-${AMERICANO_ID}`);
    await expect(americanoCard.getByText('Sold Out')).toBeVisible();
    await expect(
      americanoCard.getByRole('button', { name: 'Americano is sold out' }),
    ).toBeDisabled();

    // 3) Verify In Stock Only hides Sold Out items and un-toggling restores them
    await menu.toggleInStockOnly();
    await expect(page.getByTestId(`product-card-${AMERICANO_ID}`)).toHaveCount(0);
    await menu.toggleInStockOnly();
    await expect(americanoCard.getByText('Sold Out')).toBeVisible();
  });

  test('@mock Rule D1: canonical URL strips ?q= params and page refresh resets search box to empty', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);

    await menu.goto();
    await resetMockState(page);

    await page.goto('/menu?q=Latteadsdalsdasdasd');
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByLabel('Search menu')).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();

    await menu.search('Matcha');
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByRole('heading', { name: 'Matcha Latte' })).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByLabel('Search menu')).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();
  });

  test('@mock Item #5: tab-isolated sessionStorage cart cleans legacy localStorage key and isolates new tabs', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);
    await menu.goto();
    await resetMockState(page);

    // Seed stale legacy localStorage cart key before reload
    await page.evaluate(() => {
      window.localStorage.setItem(
        'starsglu_guest_cart_v1',
        JSON.stringify({
          items: [{ productId: 'legacy', productName: 'Legacy Item', basePriceIdr: 20000, quantity: 1 }],
          expiresAt: Date.now() + 60_000,
        }),
      );
    });

    await page.reload();
    await expect(page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
    await expect(page.getByTestId('sticky-cart-bar')).toHaveCount(0);

    const legacyAfterMount = await page.evaluate(() =>
      window.localStorage.getItem('starsglu_guest_cart_v1'),
    );
    expect(legacyAfterMount).toBeNull();

    // Tab 1 adds Butter Croissant and navigates /menu -> /checkout
    await menu.quickAdd('Butter Croissant');
    await expect(page.getByTestId('sticky-cart-bar')).toContainText('1 item in cart');

    // Tab 2 opens in same browser context -> starts with completely empty cart
    const tab2 = await page.context().newPage();
    await tab2.goto('/menu');
    await expect(tab2.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
    await expect(tab2.getByTestId('sticky-cart-bar')).toHaveCount(0);
    await tab2.close();

    // Tab 1 retains its cart on /menu -> /checkout navigation
    await menu.proceedToPayment();
    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.getByText('Butter Croissant')).toBeVisible();
  });
});
