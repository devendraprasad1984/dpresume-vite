import {test, expect} from '@playwright/test';
import {CLICKABLE, SHELL_SELECTOR, crawlPages, describeElement} from './helpers.js';

// Click sweep: for every page the crawl discovers, click EVERY clickable
// element (main frame — embedded demo iframes are third-party and load-only).
//
// Method: before each click the page is reloaded, so element N is always
// measured against the baseline DOM and one click can never poison the next.
// After each click we assert:
//   - no uncaught JS error (pageerror)
//   - the app shell is still in the DOM (no crash / no lost navigation)
// External links (target=_blank or other origin) open a popup, which we
// close — we do not assert on third-party destinations.

const MAX_CLICKS_PER_PAGE = 300;
const SETTLE_MS = 400;

test('every clickable element on every discovered page', async ({browser, page}) => {
  test.setTimeout(30 * 60 * 1000); // full sweep incl. Next dev on-demand compiles

  const recon = await browser.newPage();
  const {paths, failures: crawlFailures} = await crawlPages(recon);
  await recon.close();
  expect(crawlFailures, 'crawl failures').toEqual([]);
  console.log(`click sweep: ${paths.length} pages -> ${paths.join(', ')}`);

  const failures = [];
  let clicks = 0;

  for (const path of paths) {
    const pageErrors = [];
    const onError = e => pageErrors.push(String(e).split('\n')[0]);
    page.on('pageerror', onError);
    let maxAttributed = 0; // pageerrors already reported against a specific click

    let i = 0;
    while (i < MAX_CLICKS_PER_PAGE) {
      // Fresh load: baseline DOM for index arithmetic.
      const res = await page.goto(path, {waitUntil: 'domcontentloaded'});
      if (!res || res.status() >= 400) {
        failures.push(`${path} -> HTTP ${res?.status() ?? 'no response'} (reload before click ${i})`);
        break;
      }
      const locator = page.locator(CLICKABLE);
      const count = await locator.count();
      if (i >= count) break;

      const el = locator.nth(i);
      const label = await describeElement(el);
      if (!(await el.isVisible().catch(() => false))) {
        i++;
        continue;
      }

      clicks++;
      const beforeErrors = pageErrors.length;
      try {
        // Popups are handled after the click via context.pages() — no
        // waitForEvent race and no timeout cost on non-popup clicks.
        await el.click({timeout: 5000}).catch(async () => {
          // Element may have re-rendered (detached) between count and click:
          // retry once on the fresh handle, then force.
          await page.waitForTimeout(300);
          await page.locator(CLICKABLE).nth(i).click({force: true, timeout: 5000});
        });
        await page.waitForLoadState('domcontentloaded', {timeout: 30_000}).catch(() => {});
        await page.waitForTimeout(SETTLE_MS);

        // Close any popup (target=_blank / window.open), third-party included.
        for (const extra of page.context().pages().slice(1)) {
          await extra.close({timeout: 5000}).catch(() => {});
        }

        if (!page.url().startsWith('http://localhost:6206')) {
          // Navigated off-site without a popup: the click worked (it left),
          // destination is third-party — nothing to assert on.
        } else {
          await expect(page.locator(SHELL_SELECTOR).first()).toBeAttached({timeout: 10_000});
        }
      } catch (err) {
        failures.push(`${path} #${i} ${label}: ${String(err).split('\n')[0]}`);
      }

      const newErrors = pageErrors.slice(beforeErrors);
      if (newErrors.length) {
        failures.push(`${path} #${i} ${label}: uncaught JS error: ${newErrors[0]}`);
        maxAttributed = pageErrors.length;
      }
      i++;
    }

    page.off('pageerror', onError);
    // Errors that surfaced but were not tied to a specific click (e.g. iframes).
    if (pageErrors.length > maxAttributed) {
      failures.push(`${path}: uncaught JS error(s): ${[...new Set(pageErrors.slice(maxAttributed))].join(' | ')}`);
    }
  }

  console.log(`click sweep: ${clicks} clicks across ${paths.length} pages`);
  expect(failures, 'clicks that broke the app').toEqual([]);
});
