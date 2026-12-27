/**
 * Wspólne dla testów o cudzym widoku: gotowa wiadomość z widokiem oraz pionowa kreska, po której widać, na co patrzy
 * przeglądarka.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { farba } from "./piksele";
import { zatrzymajZegar } from "./zegar";

/** Okno testu (1280×720) przy 100% w dziesiątych częściach jednostki, więc skok tam daje dokładnie 100% i ten róg. */
export const widok = (x: number, y: number, temu = 0) => ({ typ: "widok", x, y, szerokosc: 12800, wysokosc: 7200, temu });

/** Pionowa kreska, którą okno o rogu (x, y) widzi przy 100% na ekranie w x = `naEkranie`, od y = 250 do 450. */
export const pionowa = (x: number, y: number, naEkranie: number) => ({
  id: randomUUID(),
  rodzaj: "kreska",
  x: x + naEkranie * 10,
  y: y + 2500,
  przesuniecia: Array.from({ length: 20 }, () => [0, 100, 500]),
  kolor: "#000000",
  grubosc: 40,
  krycie: 100,
});

/** Lewy brzeg kreski w wierszu ekranu y = 300. */
const brzegKreski = async (page: Page) => (await farba(page, { x: 100, y: 300, width: 900, height: 1 }))?.x0 ?? -100;

// Kreska ma 4 px, więc jej lewy brzeg leży 2 px przed środkiem.
const DOKLADNOSC = 4;

/** Czeka, aż w wierszu ekranu y = 300 lewy brzeg kreski będzie w x = `cel`. */
export async function oczekujKreskiW(page: Page, cel: number) {
  await expect
    .poll(async () => Math.abs((await brzegKreski(page)) - cel), `kreska w x = ${cel}`)
    .toBeLessThanOrEqual(DOKLADNOSC);
}

/**
 * Wywołuje `rusz` i prowadzi zegar strony klatka po klatce, aż kreska dojdzie w okolice `cel`. Zwraca jej kolejne
 * położenia i czas dojścia na zegarze strony (null, gdy nie doszła). Wolny komputer nie gubi więc klatek i nie wydłuża
 * drogi. Przed otwarciem tablicy test musi wywołać `page.clock.install()`.
 */
export async function drogaKreski(page: Page, cel: number, rusz: () => void | Promise<void>) {
  const klatka = 20;
  const polozenia: number[] = [];
  await zatrzymajZegar(page);
  await rusz();
  let czas: number | null = null;
  for (let minelo = klatka; czas === null && minelo <= 3000; minelo += klatka) {
    await page.clock.runFor(klatka);
    const x = await brzegKreski(page);
    polozenia.push(x);
    if (Math.abs(x - cel) <= DOKLADNOSC) czas = minelo;
  }
  await page.clock.resume();
  return { czas, polozenia };
}
