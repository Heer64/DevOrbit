/* global require, describe, before, after, it */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Builder, Browser, By, until } = require('selenium-webdriver');
const base = process.env.GUI_BASE_URL || 'http://localhost:5173';
const modes = { chrome: Browser.CHROME, edge: Browser.EDGE, firefox: Browser.FIREFOX };
const browserName = (process.env.SELENIUM_BROWSER || 'chrome').toLowerCase();
const browser = modes[browserName];
if (!browser) throw new Error('SELENIUM_BROWSER must be chrome, edge, or firefox');

const evidenceDir = path.join(__dirname, '..', 'evidence', 'selenium', browserName);
fs.mkdirSync(evidenceDir, { recursive: true });

// Use Mocha only: Selenium Manager finds or downloads matching drivers when possible.
describe(`DevOrbit Sprint 5/6 public GUI acceptance — Selenium ${browserName}`, function () {
  this.timeout(90000);
  let driver;
  before(async function () {
    driver = await new Builder().forBrowser(browser).build();
    // Desktop viewport keeps the side navigation visible and avoids a topbar overlay.
    await driver.manage().window().setRect({ width: 1440, height: 900 });
  });
  after(async function () { if (driver) await driver.quit(); });
  async function screenshot(name, activeDriver = driver) {
    fs.writeFileSync(path.join(evidenceDir, `${name}.png`), Buffer.from(await activeDriver.takeScreenshot(), 'base64'));
  }
  it('Sprint 3: sign up, create project, open Decisions tab', async () => {
    const suffix = Date.now().toString(36);
    const projectName = `S3 SEL ${suffix}`;
    await driver.get(`${base}/signup`);
    await driver.findElement(By.css('input[autocomplete="name"]')).sendKeys(`Tester ${suffix}`);
    await driver.findElement(By.css('input[type="email"]')).sendKeys(`s3-sel-${suffix}@example.com`);
    await driver.findElement(By.css('input[type="password"]')).sendKeys('correct horse battery');
    await driver.findElement(By.xpath('//button[contains(.,"Create account")]')).click();
    await driver.wait(until.urlContains('/dashboard'), 20000);
    const create = await driver.wait(until.elementLocated(By.css('button[aria-label="New project: create a project"]')), 15000);
    await driver.wait(until.elementIsVisible(create), 15000);
    await create.click();
    await driver.findElement(By.css('input[placeholder="e.g. CampusConnect"]')).sendKeys(projectName);
    await driver.findElement(By.xpath('//button[contains(.,"Create workspace")]')).click();
    await driver.wait(until.urlContains('/dashboard'), 20000);
    const open = await driver.wait(until.elementLocated(By.css(`button[aria-label="Open ${projectName}"]`)), 15000);
    await open.click();
    await driver.wait(until.urlContains('/project/'), 20000);
    const decisions = await driver.wait(until.elementLocated(By.xpath('//button[normalize-space(.)="Decisions"]')), 20000);
    await decisions.click();
    await driver.wait(until.urlContains('tab=decisions'), 15000);
    await driver.wait(until.elementLocated(By.xpath('//button[contains(.,"Record decision")]')), 15000);
    await screenshot('sprint3-decisions-tab');
  });
  it('Sprint 5: public Discover with login and signup links', async () => {
    // A separate WebDriver session gives us a genuinely fresh visitor.
    // Clearing cookies in the signed-in tab did not guarantee an anonymous React session.
    const visitor = await new Builder().forBrowser(browser).build();
    try {
      await visitor.manage().window().setRect({ width: 1440, height: 900 });
      await visitor.get(`${base}/discover`);
      const login = await visitor.wait(
        until.elementLocated(By.css('nav[aria-label="Account"] a[href="/login"]')), 20000
      );
      await visitor.wait(until.elementIsVisible(login), 20000);
      const signup = await visitor.findElement(By.css('nav[aria-label="Account"] a[href="/signup"]'));
      assert.equal(await signup.isDisplayed(), true);
      await screenshot('sprint5-public-discover', visitor);
    } catch (error) {
      console.error('[Sprint 5 visitor debug] Current URL:', await visitor.getCurrentUrl());
      await screenshot('sprint5-visitor-debug', visitor);
      throw error;
    } finally {
      await visitor.quit();
    }
  });
  it('Sprint 6: password-reset email form and button', async () => {
    await driver.get(`${base}/forgot-password`);
    const email = await driver.wait(until.elementLocated(By.css('input[type="email"]')), 20000);
    await driver.wait(until.elementIsVisible(email), 20000);
    const send = await driver.findElement(By.css('button[type="submit"]'));
    assert.match(await send.getText(), /Send reset link/);
    await screenshot('sprint6-forgot-password');
  });
  it('Sprint 6: invalid reset link offers request-new-link', async () => {
    await driver.get(`${base}/reset-password`);
    const retry = await driver.wait(until.elementLocated(By.css('a[href="/forgot-password"]')), 20000);
    await driver.wait(until.elementIsVisible(retry), 20000);
    await screenshot('sprint6-invalid-reset');
  });
});
