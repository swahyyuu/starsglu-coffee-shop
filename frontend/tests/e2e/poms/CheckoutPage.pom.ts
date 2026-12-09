import { expect, type Page } from '@playwright/test';

export class CheckoutPagePom {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/checkout');
    await expect(this.page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
  }

  async selectTable(code: string): Promise<void> {
    await this.page.getByLabel('Table', { exact: true }).selectOption(code);
  }

  async fillCustomerName(name: string): Promise<void> {
    await this.page.getByLabel('Customer Name', { exact: true }).fill(name);
  }

  async applyCoupon(code: string): Promise<void> {
    await this.page.getByRole('button', { name: 'Browse Coupons', exact: true }).click();
    const dialog = this.page.getByRole('dialog', { name: /Discount Coupons/i });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: `Apply coupon ${code}`, exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  async confirmAvailability(): Promise<void> {
    await this.page
      .getByLabel('I have confirmed item availability with the customer')
      .check();
  }

  async selectPaymentMethod(method: 'QR' | 'CASH'): Promise<void> {
    const label = method === 'CASH' ? /Cash/i : /QRIS/i;
    await this.page.locator('label').filter({ hasText: label }).first().click();
  }

  async submitOrder(): Promise<void> {
    await this.page.getByRole('button', { name: /Confirm Order/i }).click();
  }

  async expectSlipVisible(expected?: {
    customerName?: string;
    tableCode?: string;
  }): Promise<string> {
    const dialog = this.page.getByRole('dialog', { name: /Order Slip Created/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('WAITING_PAYMENT')).toBeVisible();
    const codeEl = dialog.getByTestId('slip-code');
    await expect(codeEl).toHaveText(/^SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    await expect(dialog.getByTestId('slip-countdown')).toHaveText(/^\d{2}:\d{2}$/);
    if (expected?.customerName) {
      await expect(dialog.getByText(expected.customerName)).toBeVisible();
    }
    if (expected?.tableCode) {
      await expect(dialog.getByText(expected.tableCode)).toBeVisible();
    }
    return (await codeEl.innerText()).trim();
  }
}
