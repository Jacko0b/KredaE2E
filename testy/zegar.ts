/** Zegar strony sterowany z testu: wynik nie zależy od szybkości komputera. Przed otwarciem strony wywołaj `page.clock.install()`. */
import type { Page } from "@playwright/test";

/** Od tej chwili czas na stronie płynie tylko przez `page.clock.runFor`, także po przeładowaniu. */
export async function zatrzymajZegar(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}
