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

  test('@mock Batch 2.5J (#10 & #11): /menu pagination resets on search/category and Customer Cart drawer edits options/notes without duplicates', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);
    await menu.goto();
    await resetMockState(page);
    await menu.goto();

    // 1. Item #11: Client-side pagination (6 items per page across 12 seeded products) with clean /menu URL
    await expect(page.getByTestId('menu-item-summary')).toContainText('Showing 1–6 of 12 items');
    const pagination = page.getByTestId('menu-pagination');
    await expect(pagination).toBeVisible();
    await pagination.getByRole('button', { name: 'Page 2', exact: true }).click();
    await expect(page.getByTestId('menu-item-summary')).toContainText('Showing 7–12 of 12 items');
    await expect(page.getByRole('heading', { name: 'Iced Oat Hazelnut Latte' })).toBeVisible();
    await expect(page).toHaveURL(/\/menu$/);

    // Changing category resets to page 1; searching also resets to page 1
    await menu.selectCategory('Coffee');
    await expect(page.getByTestId('menu-item-summary')).toContainText('Showing 1–6 of 6 items');
    await menu.selectCategory('All');
    await pagination.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByTestId('menu-item-summary')).toContainText('Showing 7–12 of 12 items');
    await menu.search('Latte');
    await expect(page.getByTestId('menu-item-summary')).toContainText('Showing 1–');
    await expect(page).toHaveURL(/\/menu$/);
    await menu.resetFilters();

    // 2. Item #10: Add item -> open Customer Cart Drawer via header Cart trigger -> Edit options/note/qty cleanly without duplicates
    await menu.openProduct('Cappuccino Latte');
    await menu.configureAndAdd({
      options: ['Hot', 'Large', 'Less Sugar'],
      request: 'Less ice, oat milk',
      qty: 1,
    });

    const headerCartBtn = page.getByTestId('header-cart-button');
    await expect(headerCartBtn).toContainText('1');
    await expect(headerCartBtn).toContainText('Rp 38.000');
    await headerCartBtn.click();

    const cartDrawer = page.getByTestId('customer-cart-drawer');
    await expect(cartDrawer).toBeVisible();
    await expect(cartDrawer).toContainText('Cappuccino Latte');
    await expect(cartDrawer).toContainText('Hot · Large · Less Sugar');
    await expect(cartDrawer).toContainText('Note: Less ice, oat milk');
    await expect(page.getByTestId('cart-drawer-subtotal')).toHaveText('Rp 38.000');

    // Edit cart item -> pre-populated ProductDetailDrawer opens -> switch to Iced + Regular + new note + qty 2 -> Update Cart Item
    await cartDrawer.getByRole('button', { name: 'Edit Cappuccino Latte', exact: true }).click();
    const editDialog = page.getByRole('dialog');
    await expect(editDialog).toContainText('Editing Cart Item');
    await expect(editDialog.getByLabel('Optional Request')).toHaveValue('Less ice, oat milk');
    await editDialog.locator('label').filter({ hasText: 'Iced' }).first().click();
    await editDialog.locator('label').filter({ hasText: 'Regular' }).first().click();
    await editDialog.getByLabel('Optional Request').fill('Extra hot, separate sugar');
    await editDialog.getByRole('button', { name: 'Increase quantity' }).click();
    await editDialog.getByRole('button', { name: /Update Cart Item — Rp 64\.000/i }).click();

    // Returns to Cart Drawer with updated single entry (no duplicate line)
    await expect(cartDrawer).toBeVisible();
    await expect(cartDrawer.locator('li')).toHaveCount(1);
    await expect(cartDrawer).toContainText('Iced · Regular · Less Sugar');
    await expect(cartDrawer).toContainText('Note: Extra hot, separate sugar');
    await expect(page.getByTestId('cart-drawer-qty-22222222-2222-4222-8222-222222222201')).toHaveText('2');
    await expect(page.getByTestId('cart-drawer-subtotal')).toHaveText('Rp 64.000');

    // Add Butter Croissant, open drawer, remove Butter Croissant and verify clear feedback
    await page.getByRole('button', { name: 'Close drawer', exact: true }).click();
    await menu.quickAdd('Butter Croissant');
    await page.getByTestId('sticky-view-cart-btn').click();
    await expect(cartDrawer.locator('li')).toHaveCount(2);
    await cartDrawer.getByRole('button', { name: 'Remove Butter Croissant', exact: true }).click();
    await expect(page.getByTestId('cart-drawer-feedback')).toContainText(
      'Removed "Butter Croissant" from cart.',
    );
    await expect(cartDrawer.locator('li')).toHaveCount(1);

    // Proceed to /checkout and edit the cart item directly on /checkout as well
    await page
      .getByRole('dialog', { name: 'Your Cart' })
      .getByRole('button', { name: /Proceed to Payment/i })
      .click();
    await expect(page).toHaveURL(/\/checkout/);
    await page.getByTestId('checkout-edit-item-22222222-2222-4222-8222-222222222201').click();
    const checkoutEditDialog = page.getByRole('dialog');
    await expect(checkoutEditDialog).toContainText('Editing Cart Item');
    await checkoutEditDialog.getByLabel('Optional Request').fill('Warm cup please');
    await checkoutEditDialog.getByRole('button', { name: /Update Cart Item/i }).click();
    await expect(page.getByText('Note: Warm cup please')).toBeVisible();
  });

  test('@mock V1.5 #1: HeroAdCarousel supports controls, keyboard, swipe, and category CTA without URL pollution', async ({
    page,
  }) => {
    await page.goto('/menu');
    await resetMockState(page);
    await page.goto('/menu');

    const carousel = page.getByTestId('hero-ad-carousel');
    await expect(carousel).toBeVisible();
    await expect(page.getByTestId('hero-slide-0')).toBeVisible();
    await expect(page.getByTestId('hero-dot-0')).toHaveAttribute('aria-current', 'true');

    // Wrap-around Previous button from slide 0 -> slide 3
    await page.getByTestId('hero-prev-button').click();
    await expect(page.getByTestId('hero-slide-3')).toBeVisible();
    await expect(page.getByTestId('hero-dot-3')).toHaveAttribute('aria-current', 'true');

    // Next button wraps back to slide 0
    await page.getByTestId('hero-next-button').click();
    await expect(page.getByTestId('hero-slide-0')).toBeVisible();

    // Keyboard Left/Right arrow navigation
    await carousel.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('hero-slide-1')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('hero-slide-0')).toBeVisible();

    // Desktop pointer drag (>40px left) advances to slide 1
    const box = await carousel.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.4, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.getByTestId('hero-slide-1')).toBeVisible();

    // Category CTA filters menu without adding transient query params
    await page.getByTestId('hero-slide-cta').click();
    await expect(page.getByRole('tab', { name: 'Pastries' })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/\/menu$/);
  });

  test('@mock Batch 2.5N #7: /menu search autocomplete suggests matching products & categories via keyboard and click without URL pollution', async ({
    page,
  }) => {
    const menu = new MenuPagePom(page);
    await menu.goto();
    await resetMockState(page);
    await menu.goto();

    const searchBox = page.getByRole('combobox', { name: 'Search menu' });
    await expect(searchBox).toHaveAttribute('aria-expanded', 'false');

    // Typing "Cof" suggests matching Coffee category + products; Escape closes dropdown
    await searchBox.fill('Cof');
    const listbox = page.getByTestId('menu-search-autocomplete');
    await expect(listbox).toBeVisible();
    await expect(searchBox).toHaveAttribute('aria-expanded', 'true');
    await expect(listbox.getByTestId('menu-autocomplete-category-Coffee')).toContainText('Category');
    await expect(listbox.getByTestId('menu-autocomplete-category-Coffee')).toContainText('Coffee');
    await searchBox.press('Escape');
    await expect(listbox).toBeHidden();
    await expect(searchBox).toHaveAttribute('aria-expanded', 'false');

    // Keyboard ArrowDown + Enter selects Category suggestion and applies filter cleanly
    await searchBox.fill('Past');
    await expect(listbox).toBeVisible();
    await searchBox.press('ArrowDown');
    await expect(listbox.getByTestId('menu-autocomplete-category-Pastries')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await searchBox.press('Enter');
    await expect(listbox).toBeHidden();
    await expect(page.getByRole('tab', { name: 'Pastries' })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/\/menu$/);

    // Typing "Matcha" shows product suggestion with category pill, IDR price, and stock badge; clicking opens ProductDetailDrawer
    await searchBox.fill('Matcha');
    await expect(listbox).toBeVisible();
    const matchaOption = listbox.locator('[role="option"]').filter({ hasText: 'Matcha Latte' }).first();
    await expect(matchaOption).toContainText('Non-Coffee');
    await expect(matchaOption).toContainText('Rp 34.000');
    await expect(matchaOption).toContainText('In Stock');
    await matchaOption.click();

    await expect(listbox).toBeHidden();
    await expect(page.getByRole('dialog')).toContainText('Matcha Latte');
    await expect(page).toHaveURL(/\/menu$/);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Outside click closes open autocomplete dropdown
    await searchBox.fill('Latte');
    await expect(listbox).toBeVisible();
    await page.getByRole('heading', { name: 'StarsGlu Cafe Menu' }).click();
    await expect(listbox).toBeHidden();
  });
});
