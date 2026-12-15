import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:5291',
    // Playwright's full Chromium: its headless shell draws WebGL without the GPU, too slow for the
    // car to get anywhere in the tests' time.
    channel: 'chromium',
    viewport: { width: 1280, height: 720 },
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5291',
    reuseExistingServer: true,
  },
});
