/** Licznik renderowań Reacta: sprawdza, że ruch na tablicy nie odświeża paneli. */
import type { Page } from "@playwright/test";

/**
 * Zwraca odczyt liczby renderowań. Wywołaj przed otwarciem strony.
 * React zgłasza każde zatwierdzenie renderowania narzędziom programisty, także w zbudowanej aplikacji.
 */
export async function liczZatwierdzenia(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const okno = window as unknown as Record<string, unknown> & { zatwierdzenia: number };
    okno.zatwierdzenia = 0;
    okno.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot: () => okno.zatwierdzenia++,
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
    };
  });
  return () => page.evaluate(() => (window as unknown as { zatwierdzenia: number }).zatwierdzenia);
}
