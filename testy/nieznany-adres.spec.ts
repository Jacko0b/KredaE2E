/**
 * KRE-024: adres, którego Kreda nie zna, pokazuje „Nie ma takiej strony” z przejściem do „Moje tablice”,
 * w tym samym widoku co „Nie ma takiej tablicy”.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { zalogujPrzegladarke } from "./kreda";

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
