/**
 * Wspólne dla testów z kilkoma przeglądarkami na jednej tablicy: zaproszone osoby, stan połączenia, rozłączenie przez
 * serwer i kolor w punkcie ekranu.
 */
import { type Browser, expect, type Page } from "@playwright/test";
import { nowaTablica, zalogujPrzegladarke } from "./konta";
import { policzPiksele } from "./piksele";
import { nowaPrzegladarka, SERWER } from "./serwer";
import type { Punkt } from "./tablica";

export type Kolor = [number, number, number];

export const pikselW = (page: Page, { x, y }: Punkt) =>
  policzPiksele(page, { x, y, width: 1, height: 1 }, ({ data }) => [...data.slice(0, 3)]);

export async function oczekujKoloru(page: Page, kolor: Kolor, punkty: Punkt[]) {
  for (const punkt of punkty) {
    await expect
      .poll(async () => Math.max(...(await pikselW(page, punkt)).map((c, i) => Math.abs(c - kolor[i]))), {
        message: `kolor ${kolor} w ${punkt.x},${punkt.y}`,
      })
      .toBeLessThan(12);
  }
}

// Blade kropki tła nie są kreską.
export async function oczekujPustki(page: Page, punkty: Punkt[]) {
  for (const punkt of punkty) {
    await expect
      .poll(async () => Math.min(...(await pikselW(page, punkt))), { message: `pusto w ${punkt.x},${punkt.y}` })
      .toBeGreaterThan(200);
  }
}

export const obecnosc = (page: Page) => page.getByRole("region", { name: "Obecność" });
export const stan = (page: Page) => obecnosc(page).getByRole("status");

export async function oczekujPolaczenia(page: Page) {
  await expect(stan(page)).toContainText("Połączono");
}

/**
 * Wywołaj przed otwarciem tablicy. Zwraca funkcję, która zamyka połączenie z kodem odmowy (1008): gdy tablica nadal jest
 * dostępna, daje to stan „Rozłączono”.
 */
export async function przygotujRozlaczenie(page: Page) {
  let rozlacz = async () => {};
  await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
    strona.connectToServer();
    rozlacz = () => strona.close({ code: 1008 });
  });
  return () => rozlacz();
}

export function zapytaj(page: Page, metoda: string, adres: string, tresc?: object) {
  return page.evaluate(
    async ({ metoda, adres, tresc }) => {
      const odp = await fetch(adres, {
        method: metoda,
        headers: tresc ? { "Content-Type": "application/json" } : {},
        body: tresc ? JSON.stringify(tresc) : null,
      });
      if (!odp.ok) throw new Error(`${metoda} ${adres}: ${odp.status}`);
      return odp.status === 204 ? null : odp.json();
    },
    { metoda, adres, tresc },
  );
}

export type Miejsce = { adres?: string; dane?: string };

/** Nowa przeglądarka z zalogowaną osobą. `przygotuj` może ją podsłuchać, zanim otworzy tablicę. */
async function nowaOsoba(browser: Browser, { adres = SERWER, dane }: Miejsce = {}) {
  const page = await nowaPrzegladarka(browser, { baseURL: adres });
  const nick = await zalogujPrzegladarke(page, adres, dane);
  return { page, nick };
}

/** Właściciel stoi na nowej tablicy i ma zaproszenie dla pozostałych. */
export async function wlasciciel(browser: Browser, miejsce: Miejsce = {}, przygotuj?: (page: Page) => Promise<unknown>) {
  const osoba = await nowaOsoba(browser, miejsce);
  await przygotuj?.(osoba.page);
  const id = (await nowaTablica(osoba.page)).split("/").pop()!;
  const { klucz } = await zapytaj(osoba.page, "POST", `/api/tablice/${id}/zaproszenia`, { osoby: 10 });
  return { ...osoba, id, klucz: klucz as string };
}

export async function zaproszona(
  browser: Browser,
  { id, klucz }: { id: string; klucz: string },
  miejsce: Miejsce = {},
  przygotuj?: (page: Page) => Promise<unknown>,
) {
  const osoba = await nowaOsoba(browser, miejsce);
  await przygotuj?.(osoba.page);
  await zapytaj(osoba.page, "POST", "/api/dolaczenie", { klucz });
  await osoba.page.goto(`/tablica/${id}`);
  return osoba;
}
