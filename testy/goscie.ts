/**
 * Wspólne dla testów o cudzym widoku: druga osoba, która jest samym połączeniem WebSocket, więc jej widok jest z góry
 * znany, oraz pionowa kreska, po której widać, na co patrzy przeglądarka.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { oczekujPolaczenia, zapytaj } from "./dwie-osoby";
import { Karta } from "./karta";
import { nowaOsoba } from "./konta";
import { farba } from "./piksele";
import { SERWER } from "./serwer";
import { otworzTablice } from "./tablica";

/** Okno testu (1280×720) przy 100% w dziesiątych częściach jednostki, więc skok tam daje dokładnie 100% i ten róg. */
export const widok = (x: number, y: number, temu = 0) => ({ typ: "widok", x, y, szerokosc: 12800, wysokosc: 7200, temu });

/** Otwiera nową tablicę i dołącza do niej drugą osobę, która nie jest przeglądarką i sama nie wysyła widoku. */
export async function zGosciem(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  return dolaczGoscia(page);
}

export async function dolaczGoscia(page: Page) {
  const tablica = page.url().split("/").pop()!;
  const { klucz } = await zapytaj(page, "POST", `/api/tablice/${tablica}/zaproszenia`, { osoby: 1 });
  const gosc = await nowaOsoba(SERWER);
  const dolaczenie = await fetch(`${SERWER}/api/dolaczenie`, {
    method: "POST",
    headers: { Origin: SERWER, Cookie: gosc.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ klucz }),
  });
  expect(dolaczenie.ok, `dołączenie: ${dolaczenie.status}`).toBe(true);
  const otworzKarte = () => Karta.otworz({ adres: SERWER, tablica }, gosc);
  return { nick: gosc.nick, karta: await otworzKarte(), otworzKarte };
}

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

/** Czeka, aż w wierszu ekranu y = 300 lewy brzeg kreski będzie w x = `cel`. */
export async function oczekujKreskiW(page: Page, cel: number) {
  const brzeg = async () => (await farba(page, { x: 100, y: 300, width: 900, height: 1 }))?.x0 ?? -100;
  // Kreska ma 4 px, więc jej lewy brzeg leży 2 px przed środkiem.
  await expect.poll(async () => Math.abs((await brzeg()) - cel), `kreska w x = ${cel}`).toBeLessThanOrEqual(4);
}

/**
 * Wywołuje `rusz` i w każdej klatce czyta z płócien, gdzie w wierszu y = 300 zaczyna się kreska, aż dojdzie w okolice
 * `cel`. Zwraca kolejne położenia i czas dojścia (null, gdy nie doszła). Mierzy w stronie, a gdy ruch zaczyna klik, liczy
 * czas dopiero od niego, bez czasu samego testu.
 */
export async function drogaKreski(page: Page, cel: number, rusz: () => void | Promise<void>) {
  type Droga = { czas: number | null; polozenia: number[] };
  await page.evaluate((cel) => {
    const kreska = () => {
      const poczatki = [...document.querySelectorAll("canvas")].map((plotno) => {
        const { data } = plotno.getContext("2d")!.getImageData(0, 300, plotno.width, 1);
        for (let x = 0; x < plotno.width; x++) if (data[4 * x + 3] > 200 && data[4 * x] < 100) return x;
        return Infinity;
      });
      return Math.min(...poczatki);
    };
    let start = performance.now();
    addEventListener("click", () => (start = performance.now()), { capture: true, once: true });
    (window as unknown as { droga: Promise<Droga> }).droga = new Promise((koniec) => {
      const polozenia: number[] = [];
      const klatka = () => {
        const x = kreska();
        const czas = performance.now() - start;
        polozenia.push(x);
        if (Math.abs(x - cel) <= 3) koniec({ czas, polozenia });
        else if (czas > 3000) koniec({ czas: null, polozenia });
        else requestAnimationFrame(klatka);
      };
      requestAnimationFrame(klatka);
    });
  }, cel);
  await rusz();
  return page.evaluate(() => (window as unknown as { droga: Promise<Droga> }).droga);
}
