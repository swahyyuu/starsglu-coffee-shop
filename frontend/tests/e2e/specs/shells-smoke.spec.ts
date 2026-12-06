import { expect, test } from '@playwright/test';

test('@mock unauthenticated access to /cashier/orders and /admin/dashboard redirects to /login', async ({
  page,
}) => {
  await page.goto('/cashier/orders');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'StarsGlu Staff Login' })).toBeVisible();

  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: 'StarsGlu Staff Login' })).toBeVisible();
});
