/**
 * KRE-105: kliknięcie lub dotknięcie tablicy, które zamyka pole nazwy albo panel rysowania, nie zostawia kropki,
 * a przeciągnięcie rozpoczęte przy otwartym polu lub panelu rysuje całą kreskę. Bez nowych data-testid.
 *
 * To, że po pierwszym kliknięciu nic nie zostało, sprawdzamy dopiero po kropce z drugiego: wtedy wiadomo, że kropki
 * w ogóle powstają i docierają do drugiej osoby, a to, co byłoby z pierwszego, też już by dotarło.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { bezKursorow, oczekujPolaczenia, oczekujPustki, wlasciciel, zaproszona } from "./dwie-osoby";
import { sprzatajPoTestach } from "./serwer";
import { otworzTablice, panelRysowania, przeciagnij, przekroj, type Punkt, rysowanie } from "./tablica";

sprzatajPoTestach();

test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 10_000 });

const ZAMYKAJACE: Punkt = { x: 500, y: 400 };
const ZWYKLE: Punkt = { x: 700, y: 400 };

const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });
const pole = (page: Page) => page.getByRole("textbox", { name: "Nazwa tablicy" });
const przyciskNazwy = (page: Page, nazwa: string) =>
  page.getByRole("heading", { level: 1 }).getByRole("button", { name: nazwa, exact: true });

async function otworzPoleNazwy(page: Page, wpisz: string) {
  await przyciskNazwy(page, "Tablica bez nazwy").click();
  await expect(pole(page)).toBeFocused();
  await pole(page).fill(wpisz);
}

async function oczekujZamknietegoPanelu(page: Page) {
  await expect(panelRysowania(page)).toBeHidden();
  await expect(rysowanie(page)).toHaveAttribute("aria-expanded", "false");
}

async function oczekujFarby(page: Page, punkty: Punkt[]) {
  for (const punkt of punkty) {
    await expect
      .poll(async () => (await przekroj(page, punkt)).grubosc, { message: `farba w ${punkt.x},${punkt.y}` })
      .toBeGreaterThan(1.5);
  }
}

/** Dwie osoby na nowej tablicy, obie z domyślnym czarnym ołówkiem. */
async function olaIKuba(browser: Browser) {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  for (const { page } of [ola, kuba]) await oczekujPolaczenia(page);
  return { ola: ola.page, kuba: kuba.page };
}

test("kliknięcie, które zatwierdza nazwę, nie zostawia kropki u żadnej osoby, a następne już tak", async ({ browser }) => {
  const { ola, kuba } = await olaIKuba(browser);

  await otworzPoleNazwy(ola, "Plan");
  await ola.mouse.click(ZAMYKAJACE.x, ZAMYKAJACE.y);
  for (const page of [ola, kuba]) await expect(przyciskNazwy(page, "Plan")).toBeVisible();

  await ola.mouse.click(ZWYKLE.x, ZWYKLE.y);
  for (const page of [ola, kuba]) {
    await oczekujFarby(page, [ZWYKLE]);
    await oczekujPustki(page, [ZAMYKAJACE]);
  }
  await cofnij(ola).click();
  await expect(cofnij(ola), "w historii była tylko kropka z drugiego kliknięcia").toBeDisabled();
});

/** Zamyka panel rysowania przez `nacisnij`, a potem sprawdza, że dopiero drugie takie działanie stawia kropkę. */
async function sprawdzZamkniecie(page: Page, nacisnij: (punkt: Punkt) => Promise<void>) {
  await rysowanie(page).click();
  await expect(panelRysowania(page)).toBeVisible();
  await nacisnij(ZAMYKAJACE);
  await oczekujZamknietegoPanelu(page);

  await nacisnij(ZWYKLE);
  await oczekujFarby(page, [ZWYKLE]);
  await oczekujPustki(page, [ZAMYKAJACE]);
  await cofnij(page).click();
  await expect(cofnij(page), "w historii była tylko kropka z drugiego działania").toBeDisabled();
}

test("kliknięcie, które zamyka panel rysowania, nie zostawia kropki", async ({ page }) => {
  await otworzTablice(page);
  await sprawdzZamkniecie(page, ({ x, y }) => page.mouse.click(x, y));
});

test.describe("na ekranie dotykowym", () => {
  test.use({ hasTouch: true });

  test("dotknięcie, które zamyka panel rysowania, nie zostawia kropki", async ({ page }) => {
    await otworzTablice(page);
    await sprawdzZamkniecie(page, ({ x, y }) => page.touchscreen.tap(x, y));
  });
});

test("przeciągnięcie przy otwartym panelu i przy otwartym polu nazwy rysuje całą kreskę u obu osób", async ({ browser }) => {
  const { ola, kuba } = await olaIKuba(browser);
  // Początek, środek i koniec kreski. Pierwszy punkt leży tuż przy miejscu naciśnięcia, więc ucięty początek by wyszedł.
  const kreska = (y: number) => [401, 550, 699].map((x) => ({ x, y }));

  await rysowanie(ola).click();
  await expect(panelRysowania(ola)).toBeVisible();
  await przeciagnij(ola, { x: 400, y: 400 }, { x: 700, y: 400 });
  await oczekujZamknietegoPanelu(ola);
  for (const page of [ola, kuba]) await oczekujFarby(page, kreska(400));

  await otworzPoleNazwy(ola, "Plan");
  await przeciagnij(ola, { x: 400, y: 500 }, { x: 700, y: 500 });
  for (const page of [ola, kuba]) {
    await expect(przyciskNazwy(page, "Plan")).toBeVisible();
    await oczekujFarby(page, kreska(500));
  }
});
