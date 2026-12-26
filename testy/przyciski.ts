/** Wspólne dla testów przycisków z ikoną: przejście klawiszem Tab, tło pod myszą i fokus na niedostępnym przycisku. */
import { expect, type Locator, type Page } from "@playwright/test";
import { dwieKlatki } from "./tablica";
import { ramka } from "./uklad";

/** Naciska Tab, aż fokus trafi na przycisk. */
export async function przejdzTabDo(page: Page, przycisk: Locator) {
  for (let i = 0; i < 30 && !(await przycisk.evaluate((e) => e === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(przycisk).toBeFocused();
}

// Czeka na koniec przejścia koloru: odczyt przed nim dałby jeszcze stare tło. getAnimations() najpierw przelicza
// style, więc widzi też przejście, które dopiero ma ruszyć.
export async function tlo(element: Locator) {
  return element.evaluate(async (e) => {
    await Promise.allSettled(e.getAnimations().map((animacja) => animacja.finished));
    return getComputedStyle(e).backgroundColor;
  });
}

export async function najedz(page: Page, element: Locator) {
  const { x, y, width, height } = await ramka(element);
  await page.mouse.move(x + width / 2, y + height / 2);
}

/**
 * Niedostępny przycisk trzyma fokus z pełnym, ciemnym obrysem: blednie tylko ikona, nie cały przycisk. Chromium zdejmuje
 * fokus z wyłączonego przycisku z opóźnieniem, więc przed sprawdzeniem fokusu czekamy dwie klatki.
 */
export async function oczekujFokusuNaNiedostepnym(page: Page, przycisk: Locator) {
  await expect(przycisk).toBeDisabled();
  await dwieKlatki(page);
  await expect(przycisk).toBeFocused();
  await expect(przycisk).toHaveCSS("outline-style", "solid");
  await expect(przycisk).toHaveCSS("outline-width", "3px");
  await expect(przycisk).toHaveCSS("outline-color", "rgb(34, 34, 34)");
  await expect(przycisk, "obrys nie może blednąć razem z ikoną").toHaveCSS("opacity", "1");
}

/** Niedostępny przycisk bez fokusu: blada ikona, zwykły kursor, bez tła pod myszą i w czasie naciskania. */
export async function oczekujBladegoBezTla(page: Page, przycisk: Locator) {
  const krycieIkony = () =>
    przycisk.locator("img").evaluate((ikona) => {
      let krycie = 1;
      for (let e: Element | null = ikona; e; e = e.parentElement) krycie *= Number(getComputedStyle(e).opacity);
      return krycie;
    });
  const przezroczyste = "rgba(0, 0, 0, 0)";
  await expect(przycisk).toBeDisabled();
  expect(await krycieIkony(), "krycie ikony").toBe(0.25);
  await expect(przycisk).toHaveCSS("cursor", "default");
  await najedz(page, przycisk);
  expect(await tlo(przycisk), "tło pod myszą").toBe(przezroczyste);
  await page.mouse.down();
  expect(await tlo(przycisk), "tło w czasie naciskania").toBe(przezroczyste);
  await page.mouse.up();
}
