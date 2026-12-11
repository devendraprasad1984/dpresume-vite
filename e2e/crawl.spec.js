import {test, expect} from '@playwright/test';
import {crawlPages} from './helpers.js';

// BFS crawl from /: every internal link the UI exposes must resolve with
// HTTP 200. Catches dead links, 404s, and unhandled dynamic routes
// (e.g. /apps/[id]) at runtime instead of at the reader's click.
test('every internal link reachable from / loads', async ({page}) => {
  const {paths, failures} = await crawlPages(page);
  console.log(`crawl: visited ${paths.length} pages -> ${paths.join(', ')}`);
  expect(failures, 'internal links that failed to load').toEqual([]);
});
