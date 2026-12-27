/**
 * Wspólne dla testów z kilkoma przeglądarkami na jednej tablicy: zaproszone osoby, stan połączenia, rozłączenie przez
 * serwer, kolor w punkcie ekranu i kreski zapisane na serwerze.
 */
import { type Browser, expect, type Page } from "@playwright/test";
import { Karta } from "./karta";
import { CIASTECZKO, nowaOsoba, nowaTablica, zalogujPrzegladarke, zapytajSerwer, zapytajZeStrony } from "./konta";
import { policzPiksele } from "./piksele";
import { nowaPrzegladarka, SERWER } from "./serwer";
import { otworzTablice, type Punkt } from "./tablica";

export type Kolor = [number, number, number];
export const CZERWONY: Kolor = [255, 0, 0];
export const NIEBIESKI: Kolor = [0, 0, 255];
// Zakreślacz o kryciu 40% na białym. Kreska narysowana dwa razy byłaby wyraźnie ciemniejsza.
export const ZOLTY: Kolor = [255, 238, 153];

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

/** Chowa cudze kursory w testach, które sprawdzają piksele samego rysunku. Wywołaj przed otwarciem strony. */
export const bezKursorow = (page: Page) =>
  page.addInitScript(() => {
    const arkusz = new CSSStyleSheet(); // zwykły <style> blokuje Content-Security-Policy
    arkusz.replaceSync(".kursory { visibility: hidden }");
    document.adoptedStyleSheets = [arkusz];
  });

export const obecnosc = (page: Page) => page.getByRole("region", { name: "Osoby" });
export const stan = (page: Page) => obecnosc(page).getByRole("status");
export const naglowekOsob = (page: Page) => obecnosc(page).getByRole("button", { name: /^Osoby/ });

/** W małym oknie lista startuje zwinięta i zwija się po każdym skoku i włączeniu podążania. */
export async function rozwinListe(page: Page) {
  if ((await naglowekOsob(page).getAttribute("aria-expanded")) === "false") await naglowekOsob(page).click();
}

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

/** Jak `zapytajZeStrony`, ale żądanie musi się udać. Zwraca odczytany JSON. */
export async function zapytaj(page: Page, metoda: string, adres: string, tresc?: object) {
  const odp = await zapytajZeStrony(page, metoda, adres, tresc && JSON.stringify(tresc));
  if (!odp.ok) throw new Error(`${metoda} ${adres}: ${odp.status}`);
  return odp.status === 204 ? null : JSON.parse(odp.tresc);
}

/** Identyfikatory kresek, które serwer ma w okolicy rysunku, odczytane tak, jak czyta je nowa karta. */
export async function kreskiNaSerwerze(page: Page, id: string): Promise<string[]> {
  const ciasteczko = (await page.context().cookies()).find((c) => c.name === CIASTECZKO)!;
  const karta = await Karta.otworz({ adres: SERWER, tablica: id }, { cookie: `${CIASTECZKO}=${ciasteczko.value}` });
  const kreski: string[] = [];
  // Po kolei, bo nowa prośba zastępuje poprzednią.
  for (const kawalek of [0, 1].flatMap((x) => [0, 1].map((y) => ({ x, y })))) {
    kreski.push(...(await karta.wczytajCaly(kawalek)));
  }
  return [...new Set(kreski)];
}

export type Miejsce = { adres?: string; dane?: string; nick?: string };

/** Nowa przeglądarka z zalogowaną osobą. `przygotuj` może ją podsłuchać, zanim otworzy tablicę. */
export async function osobaWPrzegladarce(browser: Browser, { adres = SERWER, dane, nick: chciany }: Miejsce = {}) {
  const page = await nowaPrzegladarka(browser, { baseURL: adres });
  const nick = await zalogujPrzegladarke(page, adres, dane, chciany);
  return { page, nick };
}

/** Właściciel stoi na nowej tablicy i ma zaproszenie dla pozostałych. */
export async function wlasciciel(browser: Browser, miejsce: Miejsce = {}, przygotuj?: (page: Page) => Promise<unknown>) {
  const osoba = await osobaWPrzegladarce(browser, miejsce);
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
  const osoba = await osobaWPrzegladarce(browser, miejsce);
  await przygotuj?.(osoba.page);
  await zapytaj(osoba.page, "POST", "/api/dolaczenie", { klucz });
  await osoba.page.goto(`/tablica/${id}`);
  return osoba;
}

/** Otwiera nową tablicę i dołącza do niej drugą osobę, która nie jest przeglądarką i sama nie wysyła widoku. */
export async function zGosciem(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  return dolaczGoscia(page);
}

/** Dołącza do otwartej tablicy kolejną osobę, która nie jest przeglądarką. */
export async function dolaczGoscia(page: Page) {
  const tablica = page.url().split("/").pop()!;
  const { klucz } = await zapytaj(page, "POST", `/api/tablice/${tablica}/zaproszenia`, { osoby: 1 });
  const gosc = await nowaOsoba(SERWER);
  await zapytajSerwer(SERWER, "POST", "/api/dolaczenie", gosc, { klucz });
  const otworzKarte = () => Karta.otworz({ adres: SERWER, tablica }, gosc);
  return { nick: gosc.nick, karta: await otworzKarte(), otworzKarte };
}
