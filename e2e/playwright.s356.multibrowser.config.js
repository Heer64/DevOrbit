// Cross-browser GUI regression for selected Sprints 3/5/6 flows.
// Existing e2e Playwright harness handles a disposable MongoDB and app startup.
import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.js';
const stories = [
  '**/sprint3-decisions.spec.js',
  '**/sprint5-community.spec.js',
  '**/sprint6-password-reset.spec.js',
  '**/s356-public-crossbrowser.spec.js',
];
export default defineConfig({
  ...base,
  testMatch: stories,
  outputDir: './test-results/s356-multibrowser',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report-s356', open:'never' }]],
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox-desktop', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit-desktop', use: { ...devices['Desktop Safari'] } },
    { name: 'pixel7', use: { ...devices['Pixel 7'] }, testMatch: ['**/s356-public-crossbrowser.spec.js'] },
    { name: 'iphone14', use: { ...devices['iPhone 14'] }, testMatch: ['**/s356-public-crossbrowser.spec.js'] },
  ],
});
