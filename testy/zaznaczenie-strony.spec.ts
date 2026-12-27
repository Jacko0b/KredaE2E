/**
 * KRE-128: zaznaczony tekst strony (Ctrl+A w oknie „Zaproś”, „Zaznacz wszystko” z menu) nie przerywa rysowania ani
 * przesuwania, a pola z tekstem do skopiowania nadal pozwalają go zaznaczyć. Nie potrzebuje nowych data-testid.
 */
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { sprzatajPoTestach } from "./serwer";
import { naKresce, narysuj, przeciagnij, wybierz, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const Y = 360;
const NIZEJ = 560;

async function dwieOsoby(browser: Browser) {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierzWPanelu(ola.page, "Ołówek", "Czerwony");
  return { ola: ola.page, kuba: kuba.page };
}

/** Ctrl+A w polu zaznacza całą jego treść, więc da się ją skopiować. */
async function oczekujZaznaczonejTresci(page: Page, pole: Locator) {
  await pole.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Control+a");
  const [od, koniec, dlugosc] = await pole.evaluate((p: HTMLInputElement) => [p.selectionStart, p.selectionEnd, p.value.length]);
  expect(dlugosc, "pole ma treść").toBeGreaterThan(0);
  expect([od, koniec], "zaznaczona cała treść pola").toEqual([0, dlugosc]);
}

/** Otwiera „Zaproś”, naciska Ctrl+A poza polami i zamyka okno klawiszem Escape. */
async function zaznaczWOknieZapros(page: Page) {
  await page.getByRole("button", { name: "Zaproś", exact: true }).click();
  const okno = page.getByRole("dialog");
  await okno.getByRole("button").first().focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Escape");
  await expect(okno).toBeHidden();
}

/** To samo, co „Zaznacz wszystko” z menu przeglądarki, którego test nie otworzy. */
const zaznaczStrone = (page: Page) => page.evaluate(() => document.execCommand("selectAll"));

async function oczekujCalejKreski(strony: Page[], y: number) {
  for (const page of strony) await oczekujKoloru(page, CZERWONY, naKresce(y));
}

async function przeniesKreske(page: Page) {
  await przeciagnij(page, { x: 500, y: Y }, { x: 500, y: NIZEJ });
}

async function oczekujPrzeniesionej(strony: Page[]) {
  await oczekujCalejKreski(strony, NIZEJ);
  for (const page of strony) await oczekujPustki(page, naKresce(Y));
}

test("w polach z linkiem i nazwą tablicy Ctrl+A zaznacza ich treść", async ({ browser }) => {
  const { ola } = await dwieOsoby(browser);

  await ola.getByRole("button", { name: "Zaproś", exact: true }).click();
  const okno = ola.getByRole("dialog");
  await okno.getByRole("button", { name: "Utwórz link" }).click();
  await oczekujZaznaczonejTresci(ola, okno.getByRole("textbox", { name: "Link z zaproszeniem" }));
  await ola.keyboard.press("Escape");
  await expect(okno).toBeHidden();

  await ola.getByRole("button", { name: "Tablica bez nazwy", exact: true }).click();
  await oczekujZaznaczonejTresci(ola, ola.getByRole("textbox", { name: "Nazwa tablicy" }));
});

test("po Ctrl+A w oknie „Zaproś” interfejs nie jest zaznaczony, a kreska ma u obu osób pełną długość", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await zaznaczWOknieZapros(ola);
  // „soft”, żeby raport pokazał też, czy kreska się urwała.
  expect.soft(await ola.evaluate(() => getSelection()!.toString().trim()), "zaznaczony tekst strony").toBe("");

  await narysuj(ola, Y);

  await oczekujCalejKreski([ola, kuba], Y);
});

test("po Ctrl+A w oknie „Zaproś” przeciągany element ląduje tam, gdzie go puszczono", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await narysuj(ola, Y);
  await oczekujCalejKreski([ola, kuba], Y);
  await wybierz(ola, "Zaznaczanie");
  await zaznaczWOknieZapros(ola);

  await przeniesKreske(ola);

  await oczekujPrzeniesionej([ola, kuba]);
});

test("„Zaznacz wszystko” z menu przeglądarki nie przerywa rysowania", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await zaznaczStrone(ola);

  await narysuj(ola, Y);

  await oczekujCalejKreski([ola, kuba], Y);
});

test("„Zaznacz wszystko” z menu przeglądarki nie przerywa przesuwania", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await narysuj(ola, Y);
  await oczekujCalejKreski([ola, kuba], Y);
  await wybierz(ola, "Zaznaczanie");
  await zaznaczStrone(ola);

  await przeniesKreske(ola);

  await oczekujPrzeniesionej([ola, kuba]);
});
