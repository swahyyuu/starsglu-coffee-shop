import { expect, type Page } from '@playwright/test';

export interface ConfigureAndAddOptions {
  options: string[];
  request?: string;
  qty?: number;
}

export class MenuPagePom {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/menu');
    await expect(this.page.getByRole('heading', { name: 'StarsGlu Cafe Menu' })).toBeVisible();
  }

  async search(q: string): Promise<void> {
    const input = this.page.getByRole('combobox', { name: 'Search menu' });
    await input.fill(q);
    await input.blur();
    // Account for 200ms debounce + MSW response
    await this.page.waitForTimeout(300);
  }

  async selectCategory(name: string): Promise<void> {
    await this.page.getByRole('tab', { name, exact: true }).click();
  }

  async toggleInStockOnly(): Promise<void> {
    await this.page.getByRole('button', { name: 'In Stock Only', exact: true }).click();
  }

  async selectTag(tag: 'Hot' | 'Iced'): Promise<void> {
    await this.page.getByRole('button', { name: tag, exact: true }).click();
  }

  async resetFilters(): Promise<void> {
    await this.page.getByRole('button', { name: 'Reset Filters', exact: true }).first().click();
  }

  async openProduct(name: string): Promise<void> {
    await this.page
      .locator('article')
      .filter({ has: this.page.getByRole('heading', { name, exact: true }) })
      .locator('button')
      .first()
      .click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async quickAdd(name: string): Promise<void> {
    await this.page.getByRole('button', { name: `Add ${name}`, exact: true }).click();
  }

  async configureAndAdd({ options, request, qty = 1 }: ConfigureAndAddOptions): Promise<void> {
    const dialog = this.page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    for (const optionName of options) {
      await dialog.locator('label').filter({ hasText: optionName }).first().click();
    }

    if (request !== undefined) {
      await dialog.getByLabel('Optional Request').fill(request);
    }

    for (let i = 1; i < qty; i += 1) {
      await dialog.getByRole('button', { name: 'Increase quantity' }).click();
    }

    await dialog.getByRole('button', { name: /Add to Cart/i }).click();
    await expect(dialog).toBeHidden();
  }

  async proceedToPayment(): Promise<void> {
    await this.page.getByRole('button', { name: /Proceed to Payment/i }).click();
  }

  async expectOutOfStockModal(productNames: string[]): Promise<void> {
    const dialog = this.page.getByRole('dialog', { name: /Some Items Just Sold Out/i });
    await expect(dialog).toBeVisible();
    for (const name of productNames) {
      await expect(dialog.getByText(name)).toBeVisible();
    }
  }

  async confirmRemoveSoldOutAndContinue(): Promise<void> {
    await this.page
      .getByRole('button', { name: /Remove Sold-Out Item\(s\) & Continue/i })
      .click();
  }
}
