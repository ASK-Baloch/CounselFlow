import { defineConfig, devices } from '@playwright/test';

// End-to-end: the real web app proxying /api to the real gateway, which runs on an in-memory
// MongoDB (apps/gateway/scripts/e2eServer.ts). Nothing here touches Atlas.
const WEB_PORT = 3100;
const GATEWAY_PORT = 5050;
const WEB_URL = `http://localhost:${WEB_PORT}`;
// First start compiles the Next.js app and may download the MongoDB test binary.
const SERVER_START_TIMEOUT_MS = 240_000;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npx tsx scripts/e2eServer.ts',
      cwd: '../gateway',
      url: `http://localhost:${GATEWAY_PORT}/health`,
      timeout: SERVER_START_TIMEOUT_MS,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npx next dev -p ${WEB_PORT}`,
      url: `${WEB_URL}/login`,
      env: { GATEWAY_URL: `http://localhost:${GATEWAY_PORT}` },
      timeout: SERVER_START_TIMEOUT_MS,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
