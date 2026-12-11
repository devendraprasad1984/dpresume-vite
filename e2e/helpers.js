// Shared helpers for the link + click sweep.
//
// Scope: the main Next.js app served by `pnpm dev` (port 6206). The demo
// iframes embedded on pages (links.iframe.* — vanilla-js, vanilla-js-redux,
// geek admin) are third-party deployments: we assert they load, we do not
// click into them.

export const SEEDS = ['/'];

// Elements considered "clickable" on a page. mailto:/tel:/javascript: links
// and pure hash anchors are excluded — nothing to exercise or navigate.
export const CLICKABLE = [
  'a[href]:not([href^="mailto"]):not([href^="tel"]):not([href^="javascript"]):not([href^="#"])',
  'button',
  '[role="button"]',
  'input[type="button"]',
  'input[type="submit"]',
  '[onclick]',
].join(', ');

// Root shell div from components/appShell.jsx — must stay in the DOM after
// any click, otherwise the app crashed or navigated out.
export const SHELL_SELECTOR = '.main-outer';

/**
 * Resolve `href` against the current page URL.
 * Returns the same-origin path (+query), or null for external/invalid URLs.
 */
export function normalizePath(href, pageUrl) {
  try {
    const base = new URL(pageUrl);
    const u = new URL(href, pageUrl);
    if (u.origin !== base.origin) return null;
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.pathname + (u.search || '');
  } catch {
    return null;
  }
}

/**
 * BFS crawl from SEEDS following main-frame internal links.
 * Returns {paths, failures} — paths in crawl order, failures = links that
 * returned >= 400 (bad link).
 */
export async function crawlPages(page) {
  const visited = new Set();
  const queue = [...SEEDS];
  const failures = [];
  let guard = 0;
  while (queue.length && guard++ < 200) {
    const path = queue.shift();
    if (visited.has(path)) continue;
    visited.add(path);
    const res = await page.goto(path, {waitUntil: 'domcontentloaded'});
    const status = res?.status();
    if (!res || status >= 400) {
      failures.push(`${path} -> HTTP ${status ?? 'no response'}`);
      continue;
    }
    // Let client components settle before reading links.
    await page.waitForTimeout(500);
    const hrefs = await page
      .locator('a[href]')
      .evaluateAll(els => els.map(el => el.getAttribute('href')));
    for (const href of hrefs) {
      if (!href) continue;
      const p = normalizePath(href, page.url());
      if (p && !visited.has(p)) queue.push(p);
    }
  }
  return {paths: [...visited], failures};
}

/** Human-readable label for a locator, for failure messages. */
export async function describeElement(el) {
  const tag = await el.evaluate(e => e.tagName.toLowerCase()).catch(() => '?');
  const text =
    (await el.innerText().catch(() => '')) ||
    (await el.getAttribute('aria-label').catch(() => '')) ||
    (await el.getAttribute('href').catch(() => '')) ||
    (await el.getAttribute('type').catch(() => ''));
  return `${tag} "${text.trim().slice(0, 48)}"`;
}
