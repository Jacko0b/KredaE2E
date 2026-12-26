/**
 * KRE-024: adres, którego Kreda nie zna, pokazuje „Nie ma takiej strony” z przejściem do „Moje tablice”,
 * w tym samym widoku co „Nie ma takiej tablicy”. KRE-052: ten widok ma logo i czytelnie łamany tekst.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { zalogujPrzegladarke } from "./konta";
import { ramka } from "./uklad";

const NIEZNANE = ["/cokolwiek", "/tablica", "/tablica/", `/tablica/${randomUUID()}/dalej`, "/zaproszenie/x"];

async function oczekujBrakuStrony(page: Page, adres: string) {
  await page.goto(adres);
  await expect(page.getByRole("heading", { name: "Nie ma takiej strony" }), adres).toBeVisible();
  await expect(page.getByText("Sprawdź, czy link został skopiowany w całości."), adres).toBeVisible();
  await expect(page.getByRole("link", { name: "Moje tablice" }), adres).toHaveAttribute("href", "/");
  await expect(page.getByText("Unexpected Application Error"), adres).toHaveCount(0);
}

test("zalogowana osoba dostaje pod nieznanym adresem polski komunikat i wraca do swoich tablic", async ({ page }) => {
  await zalogujPrzegladarke(page);
  for (const adres of NIEZNANE) await oczekujBrakuStrony(page, adres);

  await page.getByRole("link", { name: "Moje tablice" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Moje tablice" })).toBeVisible();
});

test("niezalogowana osoba dostaje pod nieznanym adresem ten sam komunikat, a odnośnik prowadzi do logowania", async ({ page }) => {
  for (const adres of NIEZNANE) await oczekujBrakuStrony(page, adres);

  await page.getByRole("link", { name: "Moje tablice" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("button", { name: "Zaloguj się" })).toBeVisible();
});

// To, że kod widoku jest jeden, sprawdza przegląd. Tu pilnujemy, żeby oba ekrany wyglądały tak samo.
test("„Nie ma takiej strony” wygląda jak „Nie ma takiej tablicy”", async ({ page }) => {
  // Budowa i style ekranu bez samych tekstów.
  const wyglad = async (adres: string, naglowek: string) => {
    await page.goto(adres);
    await expect(page.getByRole("heading", { name: naglowek })).toBeVisible();
    return page.getByRole("main").evaluate((main) =>
      [main, ...main.querySelectorAll("*")].map((element) => {
        const styl = getComputedStyle(element);
        return [element.tagName, element.className, styl.width, styl.padding, styl.margin, styl.border,
          styl.borderRadius, styl.backgroundColor, styl.color, styl.font].join(" | ");
      }),
    );
  };

  await zalogujPrzegladarke(page);
  const brakTablicy = await wyglad(`/tablica/${randomUUID()}`, "Nie ma takiej tablicy");
  expect(await wyglad("/cokolwiek", "Nie ma takiej strony")).toEqual(brakTablicy);
});

for (const width of [390, 820, 1440]) {
  test(`przy szerokości ${width} px ekran ma logo nad nagłówkiem, a akapit nie kończy się jednym słowem`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/cokolwiek");

    // Logo jest ozdobą bez nazwy dla czytnika, więc szukamy go po znaczniku.
    const logo = page.getByRole("main").locator("img");
    await expect(logo).toHaveCSS("width", "64px");
    const obraz = await ramka(logo);
    const naglowek = await ramka(page.getByRole("heading", { name: "Nie ma takiej strony" }));
    expect(naglowek.y - (obraz.y + obraz.height), "odstęp między logo a nagłówkiem").toBeCloseTo(8, 0);

    const akapit = page.getByRole("paragraph");
    await expect(akapit).toHaveCSS("font-size", "16px");
    await expect(akapit).toHaveCSS("line-height", "24px");
    const slowaWOstatniejLinii = await akapit.evaluate((element) => {
      const tekst = element.firstChild!;
      const gory = [...tekst.textContent!.matchAll(/\S+/g)].map((slowo) => {
        const zakres = document.createRange();
        zakres.setStart(tekst, slowo.index);
        zakres.setEnd(tekst, slowo.index + slowo[0].length);
        return zakres.getBoundingClientRect().top;
      });
      return gory.filter((gora) => gora === gory.at(-1)).length;
    });
    expect(slowaWOstatniejLinii, "słowa w ostatniej linii").toBeGreaterThan(1);
  });
}
