import { expect, type Page } from '@playwright/test';
import { computeTestTotpCode, getTestTotpSecretForIdentifier } from '../helpers/totp';

export interface StaffLoginOptions {
  totpSecret?: string;
  totpCode?: string;
}

export class StaffLoginPagePom {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/login');
    await expect(this.page.getByRole('heading', { name: 'StarsGlu Staff Login' })).toBeVisible();
  }

  async submitCredentials(username: string, password: string): Promise<void> {
    await this.page.getByLabel('Username or Email').fill(username);
    await this.page.getByLabel('Password', { exact: true }).fill(password);
    await this.page.getByRole('button', { name: 'Sign In', exact: true }).click();
  }

  async submitTotpCode(code: string): Promise<void> {
    await this.page.getByTestId('totp-verify-code-input').fill(code);
    await this.page.getByRole('button', { name: 'Verify & Sign In', exact: true }).click();
  }

  async submitBackupCode(code: string): Promise<void> {
    const backupInput = this.page.getByTestId('totp-backup-code-input');
    if (!(await backupInput.isVisible().catch(() => false))) {
      await this.page.getByTestId('totp-toggle-backup-mode').click();
    }
    await backupInput.fill(code);
    await this.page.getByRole('button', { name: 'Verify & Sign In', exact: true }).click();
  }

  async login(username: string, password: string, opts?: StaffLoginOptions): Promise<void> {
    await this.submitCredentials(username, password);

    const verifyPanel = this.page.getByTestId('totp-verify-panel');
    const authErrorBanner = this.page.getByTestId('auth-error-banner');
    const inlineValidation = this.page.locator('#staff-username-error, #staff-password-error');
    const dashboardOrPos = this.page.locator('main#admin-main, main, [data-testid="cashier-pos-root"]');

    await expect(
      verifyPanel.or(authErrorBanner).or(inlineValidation).or(dashboardOrPos).first(),
    ).toBeVisible();

    if (await verifyPanel.isVisible().catch(() => false)) {
      const secret = opts?.totpSecret ?? getTestTotpSecretForIdentifier(username);
      if (!opts?.totpCode && !secret) {
        throw new Error(`No TOTP code or test secret configured for staff user "${username}"`);
      }
      const nowMs = await this.page.evaluate(() => Date.now());
      const code = opts?.totpCode ?? computeTestTotpCode(secret!, nowMs);
      await this.submitTotpCode(code);
    }
  }

  async expectError(text: string | RegExp): Promise<void> {
    await expect(this.page.getByRole('alert')).toContainText(text);
  }
}
