import { defineConfig } from "@playwright/test";

const port = 3100;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: true, // Every test signs up its own people.
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  // Needs `npm run build` first: this tests the production build.
  webServer: { command: `next start -p ${port}`, port, reuseExistingServer: false },
});
