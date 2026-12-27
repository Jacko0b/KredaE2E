/** Ustawienia Playwright dla testów całej aplikacji. Aplikację uruchamia bramka/aplikacja.sh, dlatego nie ma tu webServer. */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "testy",
  outputDir: ".wyniki/playwright",
  timeout: 30_000,
  forbidOnly: true,
  retries: 0, // test, który przechodzi co drugi raz, jest zepsuty: trzeba go naprawić, a nie powtarzać
  workers: 2,
  // Na GitHubie błąd testu trafia też do podsumowania biegu: widać go bez pobierania całego dziennika.
  reporter: process.env.GITHUB_ACTIONS ? [["line"], ["github"]] : [["line"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${process.env.PORT_SERWERA ?? 5100}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
