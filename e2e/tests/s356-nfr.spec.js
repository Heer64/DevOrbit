// Non-functional baseline/probes for Sprints 3/5/6 (NFR evidence, NOT an SLA compliance claim).
// Run with: cd e2e && npx playwright test tests/s356-nfr.spec.js
import { test, expect } from '@playwright/test';

const stamp = (kind, data) => console.log(`[S356-NFR] ${kind} ${JSON.stringify(data)}`);

test('security: unauthenticated users cannot list private notifications', async ({ request }) => {
  const response = await request.get('http://localhost:5000/api/notifications');
  stamp('unauth-notifications', { status: response.status() });
  expect(response.status()).toBe(401);
});

test('security: record response headers of public Discover endpoint', async ({ request }) => {
  const response = await request.get('http://localhost:5000/api/health');
  expect(response.ok()).toBeTruthy();
  const headers = response.headers();
  const observed = {};
  for (const key of ['x-content-type-options', 'content-security-policy', 'x-frame-options', 'referrer-policy', 'strict-transport-security']) {
    observed[key] = headers[key] ?? '(missing)';
  }
  stamp('security-headers-observation', { status: response.status(), headers: observed });
  // Missing headers are recorded findings, not silently treated as compliance.
});

test('performance: measure visitor Discover cold-navigation timings (not production load)', async ({ page }) => {
  const start = Date.now();
  await page.goto('/discover', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
  stamp('discover-navigation', { elapsedMs: Date.now() - start });
});

test('usability: measure mobile horizontal overflow on public Discover', async ({ page }) => {
  for (const width of [375, 390]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/discover');
    await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
    const data = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    }));
    stamp('mobile-layout-observation', { width, ...data });
    await page.screenshot({ path: `test-results/s356-discover-mobile-${width}.png`, fullPage: true });
  }
});

test('basic accessibility: record images missing alt and buttons missing accessible labels', async ({ page }) => {
  await page.goto('/discover');
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
  const observations = await page.evaluate(() => ({
    imagesWithoutAlt: [...document.querySelectorAll('img:not([alt])')].length,
    buttonsWithoutLabel: [...document.querySelectorAll('button')].filter((b) => {
      const text = (b.textContent || '').trim();
      return !text && !b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby') && !b.getAttribute('title');
    }).length,
  }));
  stamp('basic-accessibility-observation', observations);
  // This is only a basic DOM audit, not an axe-core or WCAG certification.
});
