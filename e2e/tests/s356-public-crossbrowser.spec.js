import { test, expect } from '@playwright/test';

test('Sprint 5 public Discover: visitor sees entry links', async ({ page }) => {
  await page.goto('/discover');
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign up' })).toBeVisible();
});
test('Sprint 6 reset: email form is visible and requires an email', async ({ page }) => {
  await page.goto('/forgot-password');
  const input = page.getByLabel('Email address');
  await expect(input).toBeVisible();
  await expect(input).toHaveAttribute('required', '');
  await expect(page.getByRole('button',{name:'Send reset link'})).toBeVisible();
});
test('Sprint 6 invalid reset: user can request a new link', async ({ page }) => {
  await page.goto('/reset-password');
  await expect(page.getByRole('link',{name:'Request a new link'})).toBeVisible();
  await expect(page.getByLabel('New password')).toHaveCount(0);
});
