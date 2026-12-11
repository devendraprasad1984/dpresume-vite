import {defineConfig, devices} from '@playwright/test';

const PORT = 6206;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  // Dev server + Next on-demand compile: generous timeouts, serial execution
  // so every test runs against a settled page.
  timeout: 120_000,
  expect: {timeout: 15_000},
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? ['list'] : [['list'], ['html', {open: 'never'}]],
  outputDir: './test-results',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 60_000,
  },
  projects: [
    {name: 'chromium', use: {...devices['Desktop Chrome']}},
  ],
  webServer: {
    command: 'pnpm dev',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
