/**
 * KRE-036: przełącznik „Pokaż hasło” na logowaniu i przy zakładaniu konta, tuż pod polem hasła.
 * KRE-064: przełącznik nie zasłania obrysu fokusu pola hasła.
 * Odpowiedź na logowanie podstawia test, więc powtarzanie go nie spowalnia kolejnych prób na serwerze.
 */
import { randomBytes } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { przerwyWDolnymObrysie } from "./piksele";
import { ramka } from "./uklad";

test.use({ actionTimeout: 10_000, viewport: { width: 390, height: 844 } });

const HASLO = "Zielona-tablica-7319";
const BLAD = "Nieprawidłowy nick lub hasło.";

const pole = (page: Page) => page.getByLabel("Hasło", { exact: true });
const pokaz = (page: Page) => page.getByRole("button", { name: "Pokaż hasło", exact: true });
const ukryj = (page: Page) => page.getByRole("button", { name: "Ukryj hasło", exact: true });

// Ekran zakładania konta pokazuje się dla każdego klucza. Czy zaproszenie działa, serwer mówi dopiero po wysłaniu.
async function otworzNoweKonto(page: Page) {
  await page.goto(`/zaproszenie#${randomBytes(32).toString("base64url")}`);
  await expect(page.getByRole("button", { name: "Załóż konto i dołącz" })).toBeVisible();
}

// Początek samego napisu, bez wewnętrznego odstępu przycisku.
const lewyBrzegNapisu = (przycisk: Locator) =>
  przycisk.evaluate((element) => {
    const zakres = document.createRange();
    zakres.selectNodeContents(element);
    return zakres.getBoundingClientRect().x;
  });

async function sprawdzUklad(page: Page, nadPrzelacznikiem: Locator, nastepny: Locator) {
  const przelacznik = await ramka(pokaz(page));
  const nad = await ramka(nadPrzelacznikiem);
  const pod = await ramka(nastepny);
  const napis = await lewyBrzegNapisu(pokaz(page));

  expect(napis, "lewy brzeg napisu równo z polem").toBeCloseTo((await ramka(pole(page))).x, 0);
  expect(przelacznik.height, "wysokość przełącznika").toBeGreaterThanOrEqual(44);
  const odstep = przelacznik.y - (nad.y + nad.height);
  expect(odstep, "przełącznik nie zachodzi na to, co jest nad nim").toBeGreaterThanOrEqual(-0.5);
  expect(odstep, "odstęp nad przełącznikiem").toBeLessThanOrEqual(4);
  expect(pod.y - (przelacznik.y + przelacznik.height), "odstęp do następnego przycisku").toBeCloseTo(8, 0);
}

test("na logowaniu hasło da się odsłonić i zasłonić bez utraty treści, a po odświeżeniu jest ukryte", async ({
  page,
}) => {
  await page.goto("/");
  await expect(pole(page)).toHaveAttribute("autocomplete", "current-password");
  await pole(page).fill(HASLO);
  await expect(pole(page)).toHaveAttribute("type", "password");

  await pokaz(page).click();
  await expect(pole(page)).toHaveAttribute("type", "text");
  await expect(pole(page)).toHaveValue(HASLO);

  await ukryj(page).click();
  await expect(pole(page)).toHaveAttribute("type", "password");
  await expect(pole(page)).toHaveValue(HASLO);

  await pokaz(page).click();
  await expect(ukryj(page)).toBeVisible();
  await page.reload();
  await expect(pokaz(page)).toBeVisible();
  await expect(pole(page)).toHaveAttribute("type", "password");
});

test("Enter w odsłoniętym polu hasła wysyła logowanie i nie przełącza widoczności", async ({ page }) => {
  await page.route("**/api/logowanie", (trasa) => trasa.fulfill({ status: 500 }));
  await page.goto("/");
  await page.getByLabel("Nick").fill("ola");
  await pole(page).fill(HASLO);
  await pokaz(page).click();

  const zadanie = page.waitForRequest((z) => z.method() === "POST" && z.url().endsWith("/api/logowanie"));
  await pole(page).press("Enter");

  expect((await zadanie).postDataJSON()).toEqual({ nick: "ola", haslo: HASLO });
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(pole(page)).toHaveAttribute("type", "text");
  await expect(pole(page)).toHaveValue(HASLO);
});

test("na obu ekranach przełącznik stoi tuż pod polem lub podpowiedzią, równo z lewym brzegiem pola", async ({
  page,
}) => {
  await page.goto("/");
  await sprawdzUklad(page, pole(page), page.getByRole("button", { name: "Zaloguj się" }));

  await otworzNoweKonto(page);
  await expect(pole(page)).toHaveAttribute("autocomplete", "new-password");
  await sprawdzUklad(
    page,
    page.getByText("Co najmniej 10 znaków."),
    page.getByRole("button", { name: "Załóż konto i dołącz" }),
  );
});

test("przy 390×844 logowanie z błędem i przełącznikiem mieści się bez przewijania", async ({ page }) => {
  await page.route("**/api/logowanie", (trasa) => trasa.fulfill({ status: 401 }));
  // Logowanie z zaproszenia jest najwyższe, bo ma jeszcze „Nie mam konta”.
  await otworzNoweKonto(page);
  await page.getByRole("button", { name: "Mam już konto" }).click();
  await page.getByLabel("Nick").fill("ola");
  await pole(page).fill(HASLO);
  await page.getByRole("button", { name: "Zaloguj się" }).click();

  await expect(page.getByRole("alert")).toContainText(BLAD);
  await expect(pokaz(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nie mam konta" })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(844);
});

test.describe("obrys fokusu pola hasła", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("na logowaniu jest cały, także z myszą nad przełącznikiem", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Nick").focus();
    await page.keyboard.press("Tab");
    await expect(pole(page)).toBeFocused();
    await expect.poll(() => przerwyWDolnymObrysie(page, pole(page)), { message: "przerwy w obrysie" }).toBe(0);

    await pokaz(page).hover();
    await expect(pole(page)).toBeFocused();
    await expect
      .poll(() => przerwyWDolnymObrysie(page, pole(page)), { message: "przerwy w obrysie z myszą nad przełącznikiem" })
      .toBe(0);
  });
});
