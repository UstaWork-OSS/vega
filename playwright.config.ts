import { defineConfig } from '@playwright/test';

// The end-to-end tests run against a running application: BASE_URL is its
// address (for example http://localhost:3000 after `docker compose up`).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3000',
    trace: 'off',
  },
});
