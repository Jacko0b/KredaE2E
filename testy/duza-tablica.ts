/**
 * Tablica z 50 000 kresek dla testów limitów. Kreski są jak krótkie pociągnięcia pisma penem i leżą losowo na 40×40
 * kawałkach wokół początku tablicy, tak gęsto jak w teście odczytu w magazynie serwera (szybkosc_test.go).
 */
import { dodaj, Karta, kreska } from "./karta";
import { nowaOsoba, utworzTablice } from "./konta";
import { SERWER } from "./serwer";

export const BOK_KAWALKA = 10240; // w dziesiątych częściach jednostki, jak wszystkie współrzędne
const BOK_TABLICY = 40 * BOK_KAWALKA;

const LISTY = 400;
const KRESEK_W_LISCIE = 125; // razem około 55 KB, a wiadomość ma najwyżej 64 KB

type KreskaPisma = ReturnType<typeof kreskaPisma>;

/** Losowe liczby od 0 do 1, przy każdym uruchomieniu te same, więc błąd da się powtórzyć. */
function kostka(ziarno: number) {
  return () => (ziarno = (ziarno * 48271) % 2147483647) / 2147483647;
}

/** 20 punktów z naciskiem: fala o szerokości około 70 i wysokości do 30 jednostek. */
function kreskaPisma(los: () => number) {
  const [faza, wysokosc] = [los() * 6, 40 + los() * 60];
  return {
    ...kreska({ x: 0, y: 0 }),
    x: Math.round((los() - 0.5) * BOK_TABLICY),
    y: Math.round((los() - 0.5) * BOK_TABLICY),
    przesuniecia: Array.from({ length: 20 }, (_, i) => [
      Math.round(20 + los() * 30),
      Math.round(wysokosc * Math.cos(faza + i * 0.8)),
      Math.round(500 + los() * 400),
    ]),
  };
}

/**
 * Zapisuje kreski na nowej tablicy. Trwa to około pół minuty, bo tablica zapisuje listy po kolei, więc wywołaj raz,
 * w `beforeAll`.
 */
export async function przygotujDuzaTablice() {
  const los = kostka(1);
  const osoba = await nowaOsoba(SERWER);
  const tablica = await utworzTablice(SERWER, osoba.cookie);
  const karta = await Karta.otworz({ adres: SERWER, tablica }, osoba);
  const kreski: KreskaPisma[] = [];
  for (let i = 0; i < LISTY; i++) {
    const lista = Array.from({ length: KRESEK_W_LISCIE }, () => kreskaPisma(los));
    await karta.zapisz(lista.map(dodaj));
    kreski.push(...lista);
  }
  karta.ws.close();
  return { tablica, osoba, kreski };
}
