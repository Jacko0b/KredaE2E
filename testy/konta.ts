/**
 * Wspólne dla testów, które działają jako zalogowana osoba: zakładanie kont komendą, logowanie przez API
 * i w przeglądarce, żądania do serwera i z wnętrza strony oraz tworzenie, zapełnianie osobami i otwieranie tablic.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { KORZEN, SERWER } from "./serwer";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Konta. Komendy wykonuje ten sam program, który bramka uruchomiła, a dostają tylko folder danych.
export const HASLO = "Zielona-tablica-7319";
export const CIASTECZKO = "__Host-kreda";

export const nowyNick = () => `os${randomUUID().slice(0, 8)}`;

export function komenda(polecenie: "konto" | "haslo", nick: string, haslo: string, dane = process.env.KREDA_DANE): string {
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const wynik = spawnSync(program, [polecenie, nick], {
    input: `${haslo}\n`,
    env: { PATH: process.env.PATH, KREDA_DANE: dane },
    encoding: "utf8",
    timeout: 15_000,
  });
  const wypisane = `${wynik.stdout}${wynik.stderr}`;
  expect(wynik.status, `kreda ${polecenie}: ${wypisane}`).toBe(0);
  return wypisane;
}

export function logowanie(adres: string, nick: string, haslo: string, origin = adres): Promise<Response> {
  return fetch(`${adres}/api/logowanie`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ nick, haslo }),
  });
}

// Loguje i zwraca zawartość nagłówka Cookie dla kolejnych żądań.
export async function sesja(adres: string, nick: string, haslo = HASLO, origin = adres): Promise<string> {
  const odp = await logowanie(adres, nick, haslo, origin);
  expect(odp.ok, `logowanie: ${odp.status}`).toBe(true);
  const ciasteczko = odp.headers.getSetCookie().find((c) => c.startsWith(`${CIASTECZKO}=`));
  expect(ciasteczko, `ciasteczko ${CIASTECZKO}`).toBeDefined();
  return ciasteczko!.split(";")[0];
}

export async function nowaOsoba(adres: string, { dane = process.env.KREDA_DANE, origin = adres } = {}) {
  const nick = nowyNick();
  komenda("konto", nick, HASLO, dane);
  return { nick, cookie: await sesja(adres, nick, HASLO, origin) };
}

/** Żądanie zalogowanej osoby bez przeglądarki. Musi się udać. Zwraca odczytany JSON. */
export async function zapytajSerwer(
  adres: string,
  metoda: string,
  sciezka: string,
  osoba: { cookie: string },
  tresc?: object,
) {
  const odp = await fetch(`${adres}${sciezka}`, {
    method: metoda,
    headers: { Origin: adres, Cookie: osoba.cookie, "Content-Type": "application/json" },
    body: tresc && JSON.stringify(tresc),
  });
  expect(odp.ok, `${metoda} ${sciezka}: ${odp.status}`).toBe(true);
  return odp.status === 204 ? undefined : odp.json();
}

/** Żądanie z wnętrza strony, więc z ciasteczkiem zalogowanej w niej osoby i nagłówkiem Origin. `tresc` to JSON. */
export function zapytajZeStrony(page: Page, metoda: string, adres: string, tresc: string | null = null) {
  return page.evaluate(
    async ({ metoda, adres, tresc }) => {
      const naglowki: Record<string, string> = tresc === null ? {} : { "Content-Type": "application/json" };
      const odp = await fetch(adres, { method: metoda, body: tresc, headers: naglowki });
      return { ok: odp.ok, status: odp.status, tresc: await odp.text() };
    },
    { metoda, adres, tresc },
  );
}

/**
 * Zakłada konto komendą i loguje przeglądarkę. Strona /zdrowie ma ten sam adres co aplikacja, ale jej nie
 * uruchamia, więc test sam decyduje, który ekran otworzy jako zalogowana osoba. Bez podanego nicku losuje krótki.
 */
export async function zalogujPrzegladarke(
  page: Page,
  adres = SERWER,
  dane = process.env.KREDA_DANE,
  nick = nowyNick(),
): Promise<string> {
  komenda("konto", nick, HASLO, dane);
  await page.goto(`${adres}/zdrowie`);
  const { ok } = await zapytajZeStrony(page, "POST", "/api/logowanie", JSON.stringify({ nick, haslo: HASLO }));
  expect(ok, "logowanie w przeglądarce").toBe(true);
  return nick;
}

export async function utworzTablice(adres: string, cookie: string, origin = adres): Promise<string> {
  const odp = await fetch(`${adres}/api/tablice`, { method: "POST", headers: { Origin: origin, Cookie: cookie } });
  expect(odp.status).toBe(200);
  const id: unknown = await odp.json();
  expect(id).toEqual(expect.stringMatching(UUID));
  return id as string;
}

// Nowa tablica z tyloma osobami, ile trzeba. Pierwsza jest właścicielem.
export async function tablicaZOsobami(ile: number, adres = SERWER, dane = process.env.KREDA_DANE) {
  const osoby = await Promise.all(Array.from({ length: ile }, () => nowaOsoba(adres, { dane })));
  const [wlasciciel, ...goscie] = osoby;
  const tablica = await utworzTablice(adres, wlasciciel.cookie);
  if (goscie.length > 0) {
    const zaproszenia = `/api/tablice/${tablica}/zaproszenia`;
    const { klucz } = await zapytajSerwer(adres, "POST", zaproszenia, wlasciciel, { osoby: goscie.length });
    for (const gosc of goscie) await zapytajSerwer(adres, "POST", "/api/dolaczenie", gosc, { klucz });
  }
  return { miejsce: { adres, tablica }, osoby };
}

export async function status(adres: string, id: string, cookie: string): Promise<number> {
  return (await fetch(`${adres}/api/tablice/${id}`, { headers: { Cookie: cookie } })).status;
}

// Przeglądarka stoi na nowej tablicy pod tym adresem i może na niej rysować.
export async function widacTablice(page: Page, adres: string) {
  await expect(page.getByRole("button", { name: "Rysowanie" })).toBeVisible();
  await expect(page.getByText("Tablica bez nazwy")).toBeVisible();
  await expect(page).toHaveURL(adres);
}

/**
 * Zalogowana osoba tworzy tablicę przyciskiem na liście. Zwraca adres, pod którym przeglądarka na niej stoi.
 * Klawiaturą, bo po kliknięciu mysz zostaje nad stroną i w teście dotykowym Chromium przenosi pod nią :hover
 * z dotkniętego elementu, gdy zmieni się układ strony.
 */
export async function nowaTablica(page: Page): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: "Nowa tablica" }).press("Enter");
  await page.waitForURL(/\/tablica\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Rysowanie" })).toBeVisible();
  return page.url();
}
