import { expect, type Page } from '@playwright/test';

export class CashierOrdersPagePom {
  constructor(private readonly page: Page) {}

  async expectLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/cashier\/orders/);
    await expect(this.page.getByText('StarsGlu POS')).toBeVisible();
  }

  async selectQueueTab(
    label: 'Waiting Payment' | 'Paid / Queue' | 'In Progress' | 'Ready' | 'Completed Today',
  ): Promise<void> {
    await this.page.getByRole('tab', { name: new RegExp(`^${label}`) }).click();
  }

  async selectOrderByCustomer(customerName: string): Promise<void> {
    const card = this.page
      .locator('article')
      .filter({ has: this.page.getByRole('heading', { name: customerName, exact: true }) })
      .first();
    await card.getByRole('button', { name: /Select|Inspecting/i }).click();
  }

  async switchToCatalogEdit(): Promise<void> {
    await this.page.getByRole('tab', { name: 'Edit / Walk-In Catalog', exact: true }).click();
  }

  async switchToQueue(): Promise<void> {
    await this.page.getByRole('tab', { name: 'Live Order Queue', exact: true }).click();
  }

  async startWalkInOrder(): Promise<void> {
    await this.page
      .getByRole('tabpanel')
      .getByRole('button', { name: /New Walk-In Order/i })
      .first()
      .click();
  }

  async addCatalogProduct(name: string, options?: string[]): Promise<void> {
    await this.page.getByRole('button', { name: `Add ${name}`, exact: true }).click();
    const dialog = this.page.getByRole('dialog');
    if (options && (await dialog.isVisible().catch(() => false))) {
      for (const optionName of options) {
        await dialog.getByRole('button', { name: new RegExp(optionName, 'i') }).first().click();
      }
      await dialog.getByRole('button', { name: /Add to Order/i }).click();
      await expect(dialog).toBeHidden();
    } else if (await dialog.isVisible().catch(() => false)) {
      await dialog.getByRole('button', { name: /Add to Order/i }).click();
      await expect(dialog).toBeHidden();
    }
  }

  async toggleAvailabilityConfirmed(): Promise<void> {
    await this.page
      .getByLabel('I have confirmed item availability face-to-face with the customer')
      .check();
  }

  async selectPaymentMethod(method: 'QR' | 'CASH'): Promise<void> {
    const label = method === 'QR' ? 'QRIS (Exact)' : 'Cash';
    await this.page
      .getByRole('group', { name: 'Settlement payment method' })
      .getByRole('button', { name: label, exact: true })
      .click();
  }

  async setDibuletin(yes: boolean): Promise<void> {
    const group = this.page.getByRole('group', { name: 'Dibuletin Rp 500 rounding' });
    if (yes) {
      await group.getByRole('button', { name: /^Yes/i }).click();
    } else {
      await group.getByRole('button', { name: /^No/i }).click();
    }
  }

  async typeCashReceived(amount: number | string): Promise<void> {
    await this.page.getByLabel('Cash Received (IDR)').fill(String(amount));
  }

  async verifyPaymentAndPrint(): Promise<void> {
    await this.page.getByRole('button', { name: /Verify Payment & Print Receipt/i }).click();
  }

  async expectThermalReceiptVisible(): Promise<void> {
    const receipt = this.page.getByTestId('thermal-receipt');
    await expect(receipt).toBeVisible();
    await expect(receipt).toContainText('STARSGLU CAFE');
    await expect(receipt).toContainText('Check Order Code');
    await expect(receipt).toContainText(/SGC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}/);
    await expect(receipt).toContainText('Track status at /check-order');
  }

  async closeThermalReceipt(): Promise<void> {
    await this.page
      .getByRole('dialog', { name: 'Thermal Receipt Preview' })
      .getByRole('button', { name: 'Close', exact: true })
      .click();
    await expect(this.page.getByTestId('thermal-receipt')).toBeHidden();
  }

  async advanceStatus(nextLabel: 'Start Preparing' | 'Mark Ready' | 'Complete Order'): Promise<void> {
    await this.page.getByRole('button', { name: nextLabel, exact: true }).click();
  }
}
