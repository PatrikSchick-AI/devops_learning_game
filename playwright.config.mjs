import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.LINKA_E2E_PORT ?? 4174);
const url = process.env.LINKA_E2E_URL ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'e2e',
  outputDir: process.env.LINKA_E2E_OUT ?? 'test-results',
  forbidOnly: true,
  retries: 0,
  timeout: 120_000,
  reporter: process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ? [['list'], ['json']] : 'list',
  use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: url, locale: 'cs-CZ', screenshot: 'on', serviceWorkers: 'block' },
  webServer: { command: 'node scripts/server.mjs', url, env: { PORT: String(port) }, reuseExistingServer: false },
});
