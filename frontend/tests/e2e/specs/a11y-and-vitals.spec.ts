import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { AdminPagesPom } from '../poms/AdminPages.pom';
import { CashierOrdersPagePom } from '../poms/CashierOrdersPage.pom';
import { MenuPagePom } from '../poms/MenuPage.pom';
import { StaffLoginPagePom } from '../poms/StaffLoginPage.pom';

const EXPECTED_SVGS = [
  '/images/americano.svg',
  '/images/butter-croissant.svg',
  '/images/cappuccino-latte.svg',
  '/images/matcha-latte.svg',
  '/images/signature-latte.svg',
];

const V1_FORBIDDEN_TEXT_REGEX =
  /\b(Dine In|Take Away|Upgrade to Premium|Marketplace Sync|Payment Gateways|Dark Mode|Loyalty Points)\b|#27362|\bkcal\b/i;

interface VitalsSnapshot {
  lcpMs: number;
  cls: number;
}

async function installVitalsObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const vitals = { lcpMs: 0, cls: 0 };
    (window as unknown as { __starsgluVitals?: VitalsSnapshot }).__starsgluVitals = vitals;

    if (typeof PerformanceObserver === 'undefined') return;

    try {
      const lcpObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.startTime > vitals.lcpMs) {
            vitals.lcpMs = entry.startTime;
          }
        }
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      // Ignore if unsupported
    }

    try {
      const clsObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
          if (!shift.hadRecentInput && typeof shift.value === 'number') {
            vitals.cls += shift.value;
          }
        }
      });
      clsObserver.observe({ type: 'layout-shift', buffered: true });
    } catch {
      // Ignore if unsupported
    }
  });
}

async function readVitals(page: Page): Promise<VitalsSnapshot> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      }),
  );
  return page.evaluate(() => {
    const vitals = (window as unknown as { __starsgluVitals?: VitalsSnapshot }).__starsgluVitals;
    return vitals ?? { lcpMs: 0, cls: 0 };
  });
}

async function expectZeroCriticalOrSeriousA11y(page: Page, routeLabel: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  const violations = results.violations.filter((v) =>
    ['critical', 'serious'].includes(v.impact ?? ''),
  );
  expect(
    violations,
    `Expected 0 critical/serious axe violations on ${routeLabel}, got: ${JSON.stringify(
      violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
    )}`,
  ).toEqual([]);
}

async function resetMockState(page: Page): Promise<void> {
  await expect(page.locator('#root > *').first()).toBeVisible();
  await page.evaluate(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await fetch('/api/v1/__mock/reset', { method: 'POST' });
  });
}

test.describe('Stage 1 Task 7 Gate: WCAG 2.1 AA, Core Web Vitals, Asset Hygiene & Tamper Guards (@mock @a11y)', () => {
  test('@mock @a11y Customer routes (/, /menu, /checkout, /check-order) & /login meet WCAG AA, LCP < 2s, CLS < 0.05, asset & contrast invariants', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(`[${page.url()}] ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(`[${page.url()}] ${err.message}`));

    await installVitalsObserver(page);

    // 1. Landing Page (/)
    await page.goto('/');
    await resetMockState(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('img:visible').first()).toBeVisible();

    const landingVitals = await readVitals(page);
    expect(landingVitals.lcpMs).toBeLessThan(2000);
    expect(landingVitals.cls).toBeLessThan(0.05);
    await expectZeroCriticalOrSeriousA11y(page, '/');

    // Verify Vivid Cyan CTA contrast (#02EFF0 background + #0F282F text, never white)
    const orderMenuCta = page.getByRole('link', { name: 'Order Menu' });
    const ctaColors = await orderMenuCta.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    });
    expect(ctaColors.bg).toBe('rgb(2, 239, 240)');
    expect(ctaColors.color).toBe('rgb(15, 40, 47)');

    // Verify V1 guardrail exclusions
    await expect(page.locator('body')).not.toContainText(V1_FORBIDDEN_TEXT_REGEX);

    // 2. Menu Page (/menu) — SVGs, tabular-nums, LCP/CLS, WCAG AA
    await page.goto('/menu');
    await expect(page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();

    const menuVitals = await readVitals(page);
    expect(menuVitals.lcpMs).toBeLessThan(2000);
    expect(menuVitals.cls).toBeLessThan(0.05);
    await expectZeroCriticalOrSeriousA11y(page, '/menu');

    // Verify all 5 self-hosted SVGs in public/images/ load with naturalWidth > 0
    const imageStatuses = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('main img'));
      return imgs.map((img) => ({
        src: new URL(img.src).pathname,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
      }));
    });
    for (const expectedSvg of EXPECTED_SVGS) {
      const found = imageStatuses.find((img) => img.src === expectedSvg);
      expect(found, `Missing SVG ${expectedSvg} on /menu`).toBeTruthy();
      expect(found?.complete).toBe(true);
      expect(found?.naturalWidth).toBeGreaterThan(0);
    }

    // Verify tabular-nums applied on IDR price
    const priceFontVariant = await page
      .locator('main .tabular-nums', { hasText: 'Rp' })
      .first()
      .evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(priceFontVariant).toContain('tabular-nums');
    await expect(page.locator('body')).not.toContainText(V1_FORBIDDEN_TEXT_REGEX);

    // 3. Checkout Page (/checkout) with 1 item in cart
    const menuPom = new MenuPagePom(page);
    await menuPom.quickAdd('Butter Croissant');
    await menuPom.proceedToPayment();
    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.getByTestId('checkout-total')).toBeVisible();

    const checkoutVitals = await readVitals(page);
    expect(checkoutVitals.lcpMs).toBeLessThan(2000);
    expect(checkoutVitals.cls).toBeLessThan(0.05);
    await expectZeroCriticalOrSeriousA11y(page, '/checkout');

    const checkoutFontVariant = await page
      .getByTestId('checkout-total')
      .evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(checkoutFontVariant).toContain('tabular-nums');
    await expect(page.locator('body')).not.toContainText(V1_FORBIDDEN_TEXT_REGEX);

    // 4. Check Order Page (/check-order) with active paid receipt
    await page.goto('/check-order');
    await expect(page.getByRole('heading', { name: 'Check Order Status' })).toBeVisible();
    const checkVitals = await readVitals(page);
    expect(checkVitals.lcpMs).toBeLessThan(2000);
    expect(checkVitals.cls).toBeLessThan(0.05);

    await page.getByLabel('Order Code', { exact: true }).fill('SGC-8K4M9P');
    await page.getByRole('button', { name: 'Check Status' }).click();
    await expect(page.getByText('Cappuccino Latte × 1')).toBeVisible();
    await expectZeroCriticalOrSeriousA11y(page, '/check-order');

    // Customer routes must have strictly 0 console errors (including 0 auth 401s)
    expect(consoleErrors, `Customer console errors: ${consoleErrors.join('; ')}`).toEqual([]);

    // 5. Staff Login Page (/login)
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'StarsGlu Staff Login' })).toBeVisible();
    const loginVitals = await readVitals(page);
    expect(loginVitals.lcpMs).toBeLessThan(2000);
    expect(loginVitals.cls).toBeLessThan(0.05);
    await expectZeroCriticalOrSeriousA11y(page, '/login');

    // Filter only the expected unauthenticated 401 probe on /login /api/v1/auth/me
    const unexpectedErrors = consoleErrors.filter(
      (msg) => !(msg.includes('/login') && msg.includes('401')),
    );
    expect(unexpectedErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('@mock @a11y Cashier POS (/cashier/orders) and all 7 Admin routes (/admin/*) meet WCAG AA, LCP < 2s, CLS < 0.05 & V1 guardrails', async ({
    page,
    browserName,
  }, testInfo) => {
    void browserName;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        // Ignore the initial unauthenticated /login session probe before login
        if (page.url().endsWith('/login') && msg.text().includes('401')) return;
        consoleErrors.push(`[${page.url()}] ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(`[${page.url()}] ${err.message}`));

    await installVitalsObserver(page);

    // 1. Cashier POS (/cashier/orders)
    const loginPom = new StaffLoginPagePom(page);
    const cashierPom = new CashierOrdersPagePom(page);
    await loginPom.goto();
    await resetMockState(page);
    await loginPom.goto();
    await loginPom.login('cashier', 'StarsGlu#2026');
    await cashierPom.expectLoaded();

    // Fresh navigation to measure clean LCP/CLS of /cashier/orders
    await page.goto('/cashier/orders');
    await cashierPom.expectLoaded();
    const cashierVitals = await readVitals(page);
    expect(cashierVitals.lcpMs).toBeLessThan(2000);
    expect(cashierVitals.cls).toBeLessThan(0.05);
    await expectZeroCriticalOrSeriousA11y(page, '/cashier/orders');

    // Verify Vivid Cyan CTA contrast (#02EFF0 + #0F282F) on Cashier POS
    const walkInBtn = page.getByRole('button', { name: /New Walk-In Order/i });
    const walkInColors = await walkInBtn.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    });
    expect(walkInColors.bg).toBe('rgb(2, 239, 240)');
    expect(walkInColors.color).toBe('rgb(15, 40, 47)');

    // Verify tabular-nums & zero V2/reference-screenshot leaks on Cashier POS (select an order first)
    await cashierPom.selectOrderByCustomer('Maya');
    const receiptTotalFont = await page
      .getByTestId('receipt-grand-total')
      .evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(receiptTotalFont).toContain('tabular-nums');
    await expect(page.locator('body')).not.toContainText(V1_FORBIDDEN_TEXT_REGEX);
    await expect(page.locator('body')).not.toContainText(/\$\s?\d/);

    // Also scan Cashier POS at 1280x800 when running on desktop-chromium
    if (testInfo.project.name === 'desktop-chromium') {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(200);
      await expectZeroCriticalOrSeriousA11y(page, '/cashier/orders@1280x800');
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    // Logout Cashier -> Login as Admin
    await page.getByRole('button', { name: 'Logout', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginPom.goto();
    await loginPom.login('admin', 'StarsGlu#2026');

    const adminPom = new AdminPagesPom(page);
    await adminPom.expectDashboardLoaded();

    // Fresh navigation to measure clean LCP/CLS of /admin/dashboard
    await page.goto('/admin/dashboard');
    await adminPom.expectDashboardLoaded();
    const adminVitals = await readVitals(page);
    expect(adminVitals.lcpMs).toBeLessThan(2000);
    expect(adminVitals.cls).toBeLessThan(0.05);

    const kpiFontVariant = await page
      .locator('[data-testid="kpi-total-revenue"] .kpi-value')
      .evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(kpiFontVariant).toContain('tabular-nums');

    const adminRoutes: Array<{ path: string; readySelector: string }> = [
      { path: '/admin/dashboard', readySelector: '[data-testid="kpi-total-revenue"]' },
      { path: '/admin/products', readySelector: 'h1:has-text("Products & Catalog")' },
      { path: '/admin/coupons', readySelector: 'h1:has-text("Discount Coupons")' },
      { path: '/admin/orders', readySelector: 'h1:has-text("All Orders & Audit Explorer")' },
      { path: '/admin/sales', readySelector: '[data-testid="sales-rounding-kpi"]' },
      { path: '/admin/tables', readySelector: '[data-testid="universal-qr-card"]' },
      { path: '/admin/staff', readySelector: 'h1:has-text("Staff & Email-OTP Onboarding")' },
    ];

    for (const route of adminRoutes) {
      await page.goto(route.path);
      await expect(page.locator(route.readySelector)).toBeVisible();
      await expectZeroCriticalOrSeriousA11y(page, route.path);
      await expect(page.locator('body')).not.toContainText(V1_FORBIDDEN_TEXT_REGEX);
      await expect(page.locator('body')).not.toContainText(/\$\s?\d/);
    }

    // Verify Vivid Cyan CTA contrast on /admin/sales (Export PDF Report)
    await page.goto('/admin/sales');
    await expect(page.getByTestId('sales-rounding-kpi')).toBeVisible();
    const exportPdfBtn = page.getByRole('button', { name: /Export PDF Report/i });
    const exportColors = await exportPdfBtn.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    });
    expect(exportColors.bg).toBe('rgb(2, 239, 240)');
    expect(exportColors.color).toBe('rgb(15, 40, 47)');

    expect(consoleErrors, `Staff console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('@mock @a11y Keyboard :focus-visible outlines, modal/drawer focus traps, and Escape close work reliably', async ({
    page,
  }) => {
    await page.goto('/menu');
    await resetMockState(page);
    await page.goto('/menu');
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();

    // 1. Verify keyboard :focus-visible ring renders on Tab navigation
    await page.keyboard.press('Tab');
    const focusInfo = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        tag: el.tagName,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    });
    expect(focusInfo).toBeTruthy();
    expect(focusInfo?.outlineStyle).not.toBe('none');
    expect(Number.parseFloat(focusInfo?.outlineWidth ?? '0')).toBeGreaterThanOrEqual(2);

    // 2. Open ProductDetailDrawer, verify focus trap inside [role="dialog"], and close with Escape
    const menuPom = new MenuPagePom(page);
    await menuPom.openProduct('Cappuccino Latte');
    const drawerDialog = page.getByRole('dialog');
    await expect(drawerDialog).toBeVisible();

    await expect
      .poll(async () =>
        page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      )
      .toBe(true);

    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press('Tab');
      const insideDrawer = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"]')),
      );
      expect(insideDrawer).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(drawerDialog).toBeHidden();

    // 3. Open CouponPickerModal on /checkout, verify Tab + Shift+Tab focus trap & Escape close
    await menuPom.quickAdd('Butter Croissant');
    await menuPom.proceedToPayment();
    await expect(page).toHaveURL(/\/checkout/);

    await page.getByRole('button', { name: /Browse Coupons/i }).click();
    const couponDialog = page.getByRole('dialog', { name: /Discount Coupons/i });
    await expect(couponDialog).toBeVisible();

    await expect
      .poll(async () =>
        page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      )
      .toBe(true);

    await page.keyboard.press('Shift+Tab');
    const stayedInModal = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[role="dialog"]')),
    );
    expect(stayedInModal).toBe(true);

    await page.keyboard.press('Escape');
    await expect(couponDialog).toBeHidden();
  });

  test('@mock @a11y Route & URL parameter tampering guard checks handle unknown paths, invalid params, malformed deep links, and unauthorized roles safely', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        if (msg.text().includes('401 (Unauthorized)')) return;
        consoleErrors.push(`[${page.url()}] ${msg.text()}`);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(`[${page.url()}] ${err.message}`));

    await page.goto('/');
    await resetMockState(page);

    // 1. Unknown routes redirect cleanly to / with zero leaked protected UI
    for (const unknownPath of ['/nonexistent-route', '/admin/nonexistent', '/cashier/nonexistent']) {
      await page.goto(unknownPath);
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();
    }

    // 2. Invalid/tampered query parameters on /menu canonicalize via replace to clean /menu
    await page.goto('/menu?table=INVALID');
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();

    await page.goto(
      '/menu?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E&sort=INVALID&tag=INVALID&inStock=bogus&category=NONEXISTENT',
    );
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByLabel('Search menu')).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();

    // Malformed percent-encoding deep link should never throw URIError and strips to /menu
    await page.goto('/menu?q=%E0%A4%A');
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
    await expect(page.getByLabel('Search menu')).toHaveValue('');

    // Valid active ?table=T04 is preserved while extra unknown params are stripped
    await page.goto('/menu?table=T04&foo=bar');
    await expect(page).toHaveURL(/\/menu\?table=T04$/);

    // Tampered query param on /check-order strips to clean /check-order
    await page.goto('/check-order?receipt=INVALID&table=BAD');
    await expect(page).toHaveURL(/\/check-order$/);
    await expect(page.getByRole('heading', { name: 'Check Order Status' })).toBeVisible();

    // 3. Unauthorized direct URL entry while logged out
    for (const protectedPath of [
      '/cashier',
      '/cashier/orders',
      '/admin',
      '/admin/dashboard',
      '/admin/staff',
      '/admin/sales',
    ]) {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByRole('heading', { name: 'StarsGlu Staff Login' })).toBeVisible();
    }

    // 4. Unauthorized role escalation: CASHIER accessing /admin/*
    const loginPom = new StaffLoginPagePom(page);
    await loginPom.login('cashier', 'StarsGlu#2026');
    await expect(page).toHaveURL(/\/cashier\/orders/);
    await expect(page.getByText('StarsGlu POS')).toBeVisible();
    await expect(page.getByText('No order selected')).toBeVisible();

    for (const adminPath of ['/admin/dashboard', '/admin/staff', '/admin/sales']) {
      await page.goto(adminPath);
      await expect(page).toHaveURL(/\/cashier\/orders/);
      await expect(page.getByRole('navigation', { name: 'Admin navigation' })).toHaveCount(0);
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
