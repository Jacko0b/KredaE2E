/**
 * Tablica z 50 000 kresek dla testów limitów i ekran, na którym się ją ogląda. Kreski są jak krótkie pociągnięcia pisma
 * penem i leżą losowo na kwadracie kawałków wokół początku tablicy.
 */
import type { Browser } from "@playwright/test";
import { dodaj, Karta, type Kawalek, kreska } from "./karta";
import { nowaOsoba, utworzTablice } from "./konta";
import { nowaPrzegladarka, SERWER } from "./serwer";
import type { Punkt } from "./tablica";

export const EKRAN = { width: 1920, height: 1080 };

export const BOK_KAWALKA = 10240; // w dziesiątych częściach jednostki, jak wszystkie współrzędne

/** Tak gęsto leżą kreski w teście odczytu w magazynie serwera (szybkosc_test.go). */
const KAWALKOW_W_BOKU = 40;

const LISTY = 400;
const KRESEK_W_LISCIE = 125; // razem około 55 KB, a wiadomość ma najwyżej 64 KB

export type KreskaPisma = ReturnType<typeof kreskaPisma>;

/** Losowe liczby od 0 do 1, przy każdym uruchomieniu te same, więc błąd da się powtórzyć. */
function kostka(ziarno: number) {
  return () => (ziarno = (ziarno * 48271) % 2147483647) / 2147483647;
}

/** 20 punktów z naciskiem: fala o szerokości około 70 i wysokości do 30 jednostek. */
function kreskaPisma(los: () => number, bokTablicy: number) {
  const [faza, wysokosc] = [los() * 6, 40 + los() * 60];
  return {
    ...kreska({ x: 0, y: 0 }),
    x: Math.round((los() - 0.5) * bokTablicy),
    y: Math.round((los() - 0.5) * bokTablicy),
    przesuniecia: Array.from({ length: 20 }, (_, i) => [
      Math.round(20 + los() * 30),
      Math.round(wysokosc * Math.cos(faza + i * 0.8)),
      Math.round(500 + los() * 400),
    ]),
  };
}

/**
 * Zapisuje kreski na nowej tablicy. Trwa to około pół minuty, bo tablica zapisuje listy po kolei, więc wywołaj raz,
 * w `beforeAll`. Im mniej kawałków w boku, tym gęściej leżą kreski.
 */
export async function przygotujDuzaTablice(kawalkowWBoku = KAWALKOW_W_BOKU) {
  const los = kostka(1);
  const osoba = await nowaOsoba(SERWER);
  const tablica = await utworzTablice(SERWER, osoba.cookie);
  const karta = await Karta.otworz({ adres: SERWER, tablica }, osoba);
  const kreski: KreskaPisma[] = [];
  for (let i = 0; i < LISTY; i++) {
    const lista = Array.from({ length: KRESEK_W_LISCIE }, () => kreskaPisma(los, kawalkowWBoku * BOK_KAWALKA));
    await karta.zapisz(lista.map(dodaj));
    kreski.push(...lista);
  }
  karta.ws.close();
  return { tablica, osoba, kreski };
}

export type DuzaTablica = Awaited<ReturnType<typeof przygotujDuzaTablice>>;

/** Pusta strona w osobnej przeglądarce, zalogowana jako właściciel tablicy. */
export async function przegladarkaWlasciciela(browser: Browser, { osoba }: DuzaTablica) {
  const page = await nowaPrzegladarka(browser, { viewport: EKRAN });
  const [name, value] = osoba.cookie.split("=");
  // Playwright przyjmuje ciasteczko „__Host-” tylko z adresem https, a przeglądarka wysyła je także na http://localhost.
  await page.context().addCookies([{ name, value, url: SERWER.replace("http:", "https:") }]);
  return page;
}

/** Kawałki na ekranie, którego lewy górny róg leży w `rog`, od środka ekranu. Róg jest podany w kawałkach. */
export function widoczneKawalki(rog: Punkt, przyblizenie: number): Kawalek[] {
  const kawalkow = (piksele: number) => (piksele * 10) / przyblizenie / BOK_KAWALKA;
  const [szerokosc, wysokosc] = [kawalkow(EKRAN.width), kawalkow(EKRAN.height)];
  const odSrodka = ({ x, y }: Kawalek) =>
    Math.hypot(x + 0.5 - (rog.x + szerokosc / 2), y + 0.5 - (rog.y + wysokosc / 2));
  const kawalki: Kawalek[] = [];
  for (let x = Math.floor(rog.x); x < rog.x + szerokosc; x++) {
    for (let y = Math.floor(rog.y); y < rog.y + wysokosc; y++) kawalki.push({ x, y });
  }
  return kawalki.sort((a, b) => odSrodka(a) - odSrodka(b));
}
