import { expect, type Page } from '@playwright/test';

export class AdminPagesPom {
  constructor(private readonly page: Page) {}

  async navigateSidebar(
    label: 'Dashboard' | 'Products' | 'Coupons' | 'Orders' | 'Sales' | 'Tables & QR' | 'Staff',
  ): Promise<void> {
    const desktopNav = this.page.getByRole('navigation', { name: 'Admin navigation' });
    if (await desktopNav.isVisible().catch(() => false)) {
      await desktopNav.getByRole('link', { name: label, exact: true }).click();
      return;
    }
    await this.page.getByRole('button', { name: 'Open navigation menu' }).click();
    await this.page
      .getByRole('dialog', { name: 'Admin navigation menu' })
      .getByRole('link', { name: label, exact: true })
      .click();
  }

  async expectDashboardLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(/\/admin\/dashboard/);
    await expect(this.page.getByRole('heading', { name: 'Dashboard Overview' })).toBeVisible();
    await expect(this.page.getByTestId('kpi-total-revenue')).toBeVisible();
    await expect(this.page.getByTestId('kpi-rounding-nominal')).toBeVisible();
    await expect(this.page.getByTestId('kpi-total-products')).toBeVisible();
    await expect(this.page.getByTestId('kpi-completed-orders')).toBeVisible();
  }

  async expectDashboardChartsRendered(): Promise<void> {
    await expect(this.page.getByTestId('sales-revenue-chart').locator('svg').first()).toBeVisible();
    await expect(this.page.getByTestId('category-mix-chart').locator('svg').first()).toBeVisible();
  }

  async expectRoundingCategoryRow(scopeTestId: string): Promise<void> {
    const section = this.page.getByTestId(scopeTestId);
    await expect(section).toContainText('Rounding Nominal');
  }

  async toggleProductStock(productName: string): Promise<void> {
    const row = this.page.getByTestId(`product-row-${productName}`);
    await row.getByRole('button', { name: `Actions for ${productName}`, exact: true }).click();
    await this.page.getByRole('menuitem', { name: /Mark Out of Stock|Mark Available/i }).click();
  }

  async openCreateProductModal(): Promise<void> {
    await this.page.getByRole('button', { name: /Add Product/i }).click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async openProductAuditDrawer(productName: string): Promise<void> {
    const row = this.page.getByTestId(`product-row-${productName}`);
    await row.getByRole('button', { name: `Actions for ${productName}`, exact: true }).click();
    await this.page.getByRole('menuitem', { name: 'Audit History', exact: true }).click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async openProductArchiveModal(productName: string): Promise<void> {
    const row = this.page.getByTestId(`product-row-${productName}`);
    await row.getByRole('button', { name: `Actions for ${productName}`, exact: true }).click();
    await this.page.getByRole('menuitem', { name: 'Archive / Delete', exact: true }).click();
    await expect(this.page.getByTestId('archive-product-modal')).toBeVisible();
  }

  async openCreateCouponModal(): Promise<void> {
    await this.page.getByRole('button', { name: /Create Coupon/i }).click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async filterOrders(opts: {
    search?: string;
    status?: 'All' | 'Completed' | 'Cancelled';
    method?: '' | 'QR' | 'CASH';
    dateMode?: 'All Dates' | 'Specific Date' | 'From Date – To Date';
    specificDate?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<void> {
    if (opts.status !== undefined || opts.method !== undefined || opts.dateMode !== undefined) {
      await this.page.getByTestId('orders-filter-button').click();
      const panel = this.page.getByTestId('orders-filter-panel');
      await expect(panel).toBeVisible();
      if (opts.status !== undefined) {
        const statusId = opts.status === 'All' ? 'ALL' : opts.status.toUpperCase();
        await panel.getByTestId(`orders-filter-status-${statusId}`).check();
      }
      if (opts.method !== undefined) {
        await panel.getByTestId('orders-filter-method').selectOption(opts.method);
      }
      if (opts.dateMode !== undefined) {
        const modeId =
          opts.dateMode === 'All Dates'
            ? 'ALL'
            : opts.dateMode === 'Specific Date'
              ? 'SPECIFIC_DATE'
              : 'DATE_RANGE';
        await panel.getByTestId(`orders-filter-mode-${modeId}`).check();
        if (opts.specificDate) {
          await panel.getByTestId('orders-filter-specific-date').fill(opts.specificDate);
        }
        if (opts.fromDate) {
          await panel.getByTestId('orders-filter-from-date').fill(opts.fromDate);
        }
        if (opts.toDate) {
          await panel.getByTestId('orders-filter-to-date').fill(opts.toDate);
        }
      }
      await panel.getByTestId('orders-filter-apply').click();
      await expect(panel).toBeHidden();
    }
    if (opts.search !== undefined) {
      await this.page.getByLabel('Search orders').fill(opts.search);
    }
  }

  async openOrderAuditTimeline(orderCode: string): Promise<void> {
    const row = this.page.locator('tr, article').filter({ hasText: orderCode }).first();
    await row.getByRole('button', { name: /Inspect|Audit/i }).click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async selectSalesPeriod(period: 'Today' | 'Weekly' | 'Monthly'): Promise<void> {
    await this.page
      .getByRole('group', { name: 'Sales reporting period' })
      .getByRole('button', { name: period, exact: true })
      .click();
  }

  async exportSalesReport(options?: {
    dateMode?: 'Specific Date' | 'From Date – To Date';
    specificDate?: string;
    fromDate?: string;
    toDate?: string;
    format?: 'PDF (.pdf)' | 'Excel (.xlsx)';
  }): Promise<void> {
    await this.page.getByRole('button', { name: /Export Report/i }).click();
    const dialog = this.page.getByRole('dialog', { name: 'Export Sales Report' });
    const modal = dialog.getByTestId('sales-export-modal');
    await expect(modal).toBeVisible();

    if (options?.dateMode) {
      await modal
        .getByRole('group', { name: 'Export date mode' })
        .getByRole('button', { name: options.dateMode, exact: true })
        .click();
    }
    if (options?.specificDate) {
      await modal.getByLabel('Specific Date (WIB)').fill(options.specificDate);
    }
    if (options?.fromDate) {
      await modal.getByLabel('From Date (WIB)').fill(options.fromDate);
    }
    if (options?.toDate) {
      await modal.getByLabel('To Date (WIB)').fill(options.toDate);
    }
    if (options?.format) {
      await modal
        .getByRole('group', { name: 'Export output format' })
        .getByRole('button', { name: options.format, exact: true })
        .click();
    }
    await dialog.getByRole('button', { name: /Download/i }).click();
    await expect(dialog).toBeHidden();
  }

  async exportSalesPdf(): Promise<void> {
    await this.exportSalesReport({ format: 'PDF (.pdf)' });
  }

  async expectUniversalQrTarget(origin: string): Promise<void> {
    const qrCard = this.page.getByTestId('universal-qr-card');
    await expect(qrCard).toBeVisible();
    await expect(qrCard).toContainText(`${origin}/menu`);
    await expect(qrCard.locator('svg[role="img"]')).toBeVisible();
  }

  async openAddStaffModal(): Promise<void> {
    await this.page.getByRole('button', { name: /Add Staff/i }).click();
    await expect(this.page.getByRole('dialog')).toBeVisible();
  }

  async fillStaffStep1(data: {
    email: string;
    phone: string;
    username: string;
    fullName?: string;
    role: 'ADMIN' | 'CASHIER' | 'DEVELOPER';
    password: string;
    retypePassword: string;
  }): Promise<void> {
    const dialog = this.page.getByRole('dialog');
    await dialog.getByLabel('Email').fill(data.email);
    await dialog.getByLabel('Phone Number').fill(data.phone);
    await dialog.getByLabel('Username').fill(data.username);
    await dialog.getByLabel(/Full Name/i).fill(data.fullName ?? `${data.username} Staff`);
    await dialog.getByLabel('Role').selectOption(data.role);
    await dialog.getByLabel('Password', { exact: true }).fill(data.password);
    await dialog.getByLabel('Retype Password', { exact: true }).fill(data.retypePassword);
  }

  async openStaffRowMenu(username: string): Promise<void> {
    const trigger = this.page.getByTestId(`staff-actions-menu-${username}`);
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    await expect(this.page.getByTestId(`staff-actions-dropdown-${username}`)).toBeVisible();
  }

  async openTableMoreAction(tableCode: string): Promise<void> {
    const trigger = this.page.getByTestId(`table-more-action-${tableCode}`);
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    await expect(this.page.getByTestId(`table-actions-dropdown-${tableCode}`)).toBeVisible();
  }

  async submitOtpCode(code: string): Promise<void> {
    const dialog = this.page.getByRole('dialog');
    await dialog.getByLabel('6-digit OTP code').fill(code);
    await dialog.getByRole('button', { name: /Verify OTP/i }).click();
  }
}
