import { expect, type Page } from '@playwright/test';

const FORBIDDEN_V2_TERMS = [
  /Good Afternoon/i,
  /2300 Points/i,
  /Pick Up/i,
  /View On Maps/i,
  /Merchandise/i,
  /\bKcal\b/i,
  /Low Calorie/i,
];

export class LandingPagePom {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/');
  }

  async expectHeroVisible(): Promise<void> {
    await expect(
      this.page.getByRole('heading', {
        name: /Crafted Coffee, Ordered Straight From Your Table/i,
      }),
    ).toBeVisible();
    await expect(this.page.getByRole('link', { name: /Order Menu/i })).toBeVisible();
    await expect(this.page.getByRole('link', { name: /Check Order Status/i })).toBeVisible();
  }

  async expectHighlightsVisible(): Promise<void> {
    await expect(this.page.getByRole('heading', { name: 'Signature Highlights' })).toBeVisible();
    await expect(this.page.getByRole('heading', { name: 'Cappuccino Latte' })).toBeVisible();
  }

  async expectNoForbiddenV2Widgets(): Promise<void> {
    const bodyText = await this.page.locator('body').innerText();
    for (const pattern of FORBIDDEN_V2_TERMS) {
      expect(bodyText).not.toMatch(pattern);
    }
  }

  async clickOrderMenu(): Promise<void> {
    await this.page.getByRole('link', { name: /Order Menu/i }).click();
    await expect(this.page).toHaveURL(/\/menu/);
  }

  async clickCheckOrderStatus(): Promise<void> {
    await this.page.getByRole('link', { name: /Check Order Status/i }).click();
    await expect(this.page).toHaveURL(/\/check-order/);
  }
}
