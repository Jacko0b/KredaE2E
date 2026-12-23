/** Ustawienia Playwright dla testów całej aplikacji. Aplikację uruchamia bramka/aplikacja.sh, dlatego nie ma tu webServer. */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "testy",
  outputDir: ".wyniki/playwright",
  snapshotPathTemplate: "wzorce/{testFilePath}/{arg}{ext}",
  timeout: 30_000,
  forbidOnly: true,
  retries: 0, // test, który przechodzi co drugi raz, jest zepsuty: trzeba go naprawić, a nie powtarzać
  workers: 2,
  reporter: [["line"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${process.env.PORT_SERWERA ?? 5100}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
