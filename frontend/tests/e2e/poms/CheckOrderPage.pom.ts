import { expect, type Page } from '@playwright/test';

export class CheckOrderPagePom {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/check-order');
    await expect(
      this.page.getByRole('heading', { name: 'Check Order Status', exact: true }),
    ).toBeVisible();
  }

  async lookupCode(code: string): Promise<void> {
    await this.page.getByLabel('Order Code', { exact: true }).fill(code);
    await this.page.getByRole('button', { name: 'Check Status', exact: true }).click();
  }

  async expectWaitingPayment(): Promise<void> {
    const result = this.page.getByTestId('check-order-result');
    await expect(result).toBeVisible();
    await expect(result.getByText('Waiting Payment', { exact: true })).toBeVisible();
    await expect(this.page.getByTestId('order-status-note')).toContainText('Waiting for payment');
  }

  async expectStatus(statusLabel: string): Promise<void> {
    const result = this.page.getByTestId('check-order-result');
    await expect(result).toBeVisible();
    const stepper = this.page.getByTestId('order-status-stepper');
    await expect(stepper).toBeVisible();
    await expect(stepper.getByText('Paid', { exact: true })).toBeVisible();
    await expect(stepper.getByText('In Progress', { exact: true })).toBeVisible();
    await expect(stepper.getByText('Ready', { exact: true })).toBeVisible();
    await expect(stepper.getByText('Completed', { exact: true })).toBeVisible();
    await expect(result.getByText(statusLabel, { exact: true }).first()).toBeVisible();
  }

  async expectNotFound(): Promise<void> {
    await expect(this.page.getByRole('alert')).toContainText('Order ID not found');
  }

  async expectRateLimited(): Promise<void> {
    await expect(this.page.getByRole('alert')).toContainText(/Too many/i);
  }
}
