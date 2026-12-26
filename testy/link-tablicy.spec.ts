/**
 * KRE-096: kopiowanie linku do tablicy z panelu osób, także po odmowie schowka, otwarcie tego linku przez członka i obcego
 * oraz nazwy odróżniające go od zaproszenia.
 *
 * Z projektu ekranu testy zakładają: w obszarze „Osoby” przycisk „Kopiuj link do tablicy” z napisem „Kopiuj link” i opisem
 * pod nim, po odmowie pole „Link do tablicy”, a w oknie „Zaproś” przycisk „Kopiuj zaproszenie”. Nowych data-testid nie ma.
 */
import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { obecnosc, oczekujPolaczenia, osobaWPrzegladarce, stan, wlasciciel, zaproszona } from "./dwie-osoby";
import { SERWER, sprzatajPoTestach } from "./serwer";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const OPIS = "Działa tylko u członków tablicy. Nikogo nie zaprasza.";
const ODMOWA = "Nie udało się skopiować. Link jest zaznaczony, skopiuj go ręcznie.";

// Druga nazwa, bo po kopiowaniu napis, a z nim może i nazwa przycisku, to „Skopiowano ✓”.
const przycisk = (page: Page) => obecnosc(page).getByRole("button", { name: /^(Kopiuj link do tablicy|Skopiowano)/ });
const pole = (page: Page) => obecnosc(page).getByRole("textbox", { name: "Link do tablicy" });
const opis = (page: Page) => obecnosc(page).getByText(OPIS, { exact: true });
const komunikat = (page: Page) => obecnosc(page).getByText(ODMOWA, { exact: true });
/** To, co czytnik ekranu odczytuje sam, gdy się pojawi. */
const ogloszenie = (miejsce: Page, tekst: string) =>
  miejsce.locator("[aria-live=polite], [role=status], [role=alert]").filter({ hasText: tekst });

async function czlonek(browser: Browser) {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(kuba.page);
  return { ola, kuba, adres: `${SERWER}/tablica/${ola.id}` };
}

const pozwolNaSchowek = (page: Page) => page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
const wSchowku = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Podmienia schowek w otwartej stronie: odmawia zapisu, nie ma go wcale albo przyjmuje zapis. */
const ustawSchowek = (page: Page, jaki: "odmawia" | "brak" | "dziala") =>
  page.evaluate((jaki) => {
    const writeText = () =>
      jaki === "odmawia" ? Promise.reject(new DOMException("odmowa w teście", "NotAllowedError")) : Promise.resolve();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: jaki === "brak" ? undefined : { writeText },
    });
  }, jaki);

async function oczekujZaznaczonegoAdresu(page: Page, adres: string) {
  await expect(pole(page)).toHaveValue(adres);
  await expect(pole(page)).toHaveAttribute("readonly", "");
  await expect(pole(page)).toBeFocused();
  const zaznaczone = await pole(page).evaluate((e: HTMLInputElement) => e.value.slice(e.selectionStart!, e.selectionEnd!));
  expect(zaznaczone, "zaznaczona część pola").toBe(adres);
}

test("członek kopiuje dokładny adres tablicy i dostaje potwierdzenie, także dla czytnika ekranu", async ({ browser }) => {
  const { kuba, adres } = await czlonek(browser);
  const { page } = kuba;
  await pozwolNaSchowek(page);
  // Dopiski w pasku przeglądarki nie należą do linku.
  await page.goto(`${adres}?skad=czat#srodek`);
  await oczekujPolaczenia(page);

  await expect(przycisk(page)).toHaveText("Kopiuj link");
  await expect(pole(page)).toHaveCount(0);
  await przycisk(page).click();

  await expect(przycisk(page)).toHaveText("Skopiowano ✓");
  await expect(przycisk(page)).toBeFocused();
  await expect(ogloszenie(page, "Skopiowano link do tablicy")).toHaveCount(1);
  expect(await wSchowku(page)).toBe(adres);
  await expect(pole(page)).toHaveCount(0);
  await expect(stan(page), "stan połączenia to nadal jedyny status").toContainText("Połączono");
  await expect(przycisk(page), "po chwili napis wraca").toHaveText("Kopiuj link");
});

test("po odmowie schowka widać komunikat i zaznaczony adres do ręcznego skopiowania", async ({ browser }) => {
  const { kuba, adres } = await czlonek(browser);
  const { page } = kuba;

  for (const schowek of ["odmawia", "brak"] as const) {
    await page.reload();
    await oczekujPolaczenia(page);
    await ustawSchowek(page, schowek);
    await przycisk(page).click();

    await expect(komunikat(page), schowek).toBeVisible();
    await expect(ogloszenie(page, ODMOWA), schowek).toHaveCount(1);
    await oczekujZaznaczonegoAdresu(page, adres);
    await expect(przycisk(page)).toHaveText("Kopiuj link");
  }

  // Udane kopiowanie po odmowie chowa pole i przywraca opis.
  await ustawSchowek(page, "dziala");
  await przycisk(page).click();
  await expect(przycisk(page)).toHaveText("Skopiowano ✓");
  await expect(pole(page)).toHaveCount(0);
  await expect(komunikat(page)).toHaveCount(0);
  await expect(opis(page)).toBeVisible();
});

test("w niskim oknie po odmowie pole z adresem i komunikat są w widocznej części listy", async ({ browser }) => {
  const { kuba, adres } = await czlonek(browser);
  const { page } = kuba;
  await page.setViewportSize({ width: 844, height: 390 });
  await page.reload();
  await oczekujPolaczenia(page);
  await obecnosc(page).getByRole("button", { name: /^Osoby/ }).click();
  await ustawSchowek(page, "odmawia");
  await przycisk(page).click();

  await oczekujZaznaczonegoAdresu(page, adres);
  await expect(pole(page)).toBeInViewport({ ratio: 1 });
  await expect(komunikat(page)).toBeInViewport({ ratio: 1 });
});

test("skopiowany link pokazuje członkowi tablicę, a zalogowanemu obcemu brak dostępu", async ({ browser }) => {
  const { ola, kuba, adres } = await czlonek(browser);
  await pozwolNaSchowek(kuba.page);
  await przycisk(kuba.page).click();
  await expect(przycisk(kuba.page)).toHaveText("Skopiowano ✓");
  const link = await wSchowku(kuba.page);
  expect(link).toBe(adres);

  const karta = await ola.page.context().newPage();
  await karta.goto(link);
  await oczekujPolaczenia(karta);
  await expect(karta.getByRole("button", { name: "Rysowanie" })).toBeVisible();

  const { page: obcy } = await osobaWPrzegladarce(browser);
  const ekrany: string[] = [];
  // Obcy nie może odróżnić cudzej tablicy od takiej, której nie ma.
  for (const cel of [link, `${SERWER}/tablica/${randomUUID()}`]) {
    await obcy.goto(cel);
    await expect(obcy.getByRole("heading", { name: "Nie ma takiej tablicy" })).toBeVisible();
    await expect(obcy.getByText("Żeby dołączyć, poproś właściciela o zaproszenie.")).toBeVisible();
    await expect(obcy.getByRole("button", { name: "Rysowanie" })).toHaveCount(0);
    ekrany.push(await obcy.getByRole("main").innerText());
  }
  expect(ekrany[0]).toBe(ekrany[1]);
});

test("opis i nazwy odróżniają link do tablicy od zaproszenia", async ({ browser }) => {
  const { ola, kuba } = await czlonek(browser);
  for (const { page } of [ola, kuba]) {
    await expect(przycisk(page)).toHaveAccessibleName("Kopiuj link do tablicy");
    await expect(przycisk(page)).toHaveAccessibleDescription(OPIS);
    await expect(opis(page)).toBeVisible();
  }

  const { page } = ola;
  await pozwolNaSchowek(page);
  await obecnosc(page).getByRole("button", { name: "Zaproś osobę" }).click();
  const okno = page.getByRole("dialog");
  await okno.getByRole("button", { name: "Utwórz link" }).click();
  const zaproszenie = await okno.getByRole("textbox", { name: "Link z zaproszeniem" }).inputValue();
  await okno.getByRole("button", { name: "Kopiuj zaproszenie" }).click();
  await expect(okno.getByRole("button", { name: "Skopiowano ✓" })).toBeVisible();
  await expect(ogloszenie(page, "Skopiowano link z zaproszeniem")).toHaveCount(1);
  expect(await wSchowku(page)).toBe(zaproszenie);
});
