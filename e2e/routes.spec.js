import {test, expect} from '@playwright/test';

// Every route in src/app. The crawl spec discovers what the UI links to;
// this spec pins the full route list so a page that exists but is not
// linked from anywhere still gets tested.
const routes = [
  {path: '/', marker: 'Senior Staff Frontend'},
  {path: '/about'},
  {path: '/projects'},
  {path: '/apps'},
  {path: '/js-concepts'},
  {path: '/resume'},
];

test.describe('routes', () => {
  for (const {path, marker} of routes) {
    test(`${path} loads with a clean shell`, async ({page}) => {
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));

      const res = await page.goto(path, {waitUntil: 'domcontentloaded'});
      expect(res?.status(), `${path} response status`).toBe(200);

      // App shell (components/appShell.jsx) renders on every page.
      await expect(page.locator('.main-outer').first()).toBeAttached();
      if (marker) {
        await expect(page.getByText(marker).first()).toBeVisible();
      }

      // Let client components + iframes settle, then check for uncaught JS errors.
      await page.waitForTimeout(1500);
      expect(errors, `uncaught JS errors on ${path}`).toEqual([]);
    });
  }
});

// useLegacyHashRedirect: old hash-router URLs (/#/projects) still circulate.
test('legacy hash URL /#/about redirects to /about', async ({page}) => {
  await page.goto('/#/about', {waitUntil: 'domcontentloaded'});
  await expect(page).toHaveURL(/\/about$/);
});
