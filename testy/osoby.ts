/** Wspólne dla testów we dwoje: zalogowana przeglądarka, właściciel nowej tablicy i osoba przez nich zaproszona. */
import type { Browser, Page } from "@playwright/test";
import { SERWER, zalogujPrzegladarke } from "./kreda";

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
export async function nowaOsoba(browser: Browser, { adres = SERWER, dane }: Miejsce = {}) {
  const page = await (await browser.newContext({ baseURL: adres })).newPage();
  const nick = await zalogujPrzegladarke(page, adres, dane);
  return { page, nick };
}

/** Właściciel stoi na nowej tablicy i ma zaproszenie dla pozostałych. */
export async function wlasciciel(browser: Browser, miejsce: Miejsce = {}, przygotuj?: (page: Page) => Promise<unknown>) {
  const osoba = await nowaOsoba(browser, miejsce);
  await przygotuj?.(osoba.page);
  await osoba.page.goto("/");
  await osoba.page.getByRole("button", { name: "Nowa tablica" }).click();
  await osoba.page.waitForURL(/\/tablica\/[0-9a-f-]{36}$/);
  const id = osoba.page.url().split("/").pop()!;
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
