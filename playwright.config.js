import { defineConfig, devices } from '@playwright/test';

const PW_PORT = process.env.PORT || '4100';
const E2E_OTP_KEY = process.env.E2E_OTP_INSPECT_KEY || 'pw-e2e-otp-key';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: process.env.BASE_URL || `http://127.0.0.1:${PW_PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
      },
    },
  ],
  webServer: {
    command: 'node server/index.js',
    url: `http://127.0.0.1:${PW_PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60 * 1000,
    env: {
      ...process.env,
      PORT: PW_PORT,
      EMAIL_PROVIDER: 'memory',
      E2E_OTP_INSPECT_KEY: E2E_OTP_KEY,
    },
  },
});
