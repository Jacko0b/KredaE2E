/**
 * Pasek narzędzi: położenie zależne od rozmiaru okna, duże przyciski, żółte aktywne narzędzie i obsługa klawiaturą.
 * Potrzebuje grup (role="group") o nazwach „Narzędzia” i „Przybliżenie”, bez nowych data-testid.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { otworzTablice } from "./tablica";

const NARZEDZIA = ["Zaznaczanie", "Łapka", "Rysowanie", "Gumka", "Obraz", "Tekst"];
const DZIALAJACE = ["Łapka", "Rysowanie", "Gumka"];
const PRZYBLIZANIE = ["Oddal", "Przybliż"];
const ZOLTY = "rgb(255, 204, 0)";

const pasek = (page: Page) => page.getByRole("group", { name: "Narzędzia", exact: true });
const przyblizanie = (page: Page) => page.getByRole("group", { name: "Przybliżenie" });
const narzedzie = (page: Page, nazwa: string) => pasek(page).getByRole("button", { name: nazwa, exact: true });

async function ramka(element: Locator) {
  await expect(element).toBeVisible();
  return (await element.boundingBox())!;
}

async function otworzWOknie(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await otworzTablice(page);
}

async function oczekujBrakuNachodzenia(page: Page) {
  const inne = {
    "nagłówek": page.getByRole("heading", { name: "Tablica bez nazwy" }).locator(".."),
    "przycisk „Zaproś”": page.getByRole("button", { name: "Zaproś" }),
    "przybliżanie": przyblizanie(page),
  };
  const a = await ramka(pasek(page));
  for (const [nazwa, element] of Object.entries(inne)) {
    const b = await ramka(element);
    const nachodza = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(nachodza, `pasek nachodzi na: ${nazwa}`).toBe(false);
  }
}

for (const [width, height] of [[820, 1180], [1440, 900]]) {
  test(`w oknie ${width}×${height} pasek jest pionowy, z lewej, w połowie wysokości`, async ({ page }) => {
    await otworzWOknie(page, width, height);
    const caly = await ramka(pasek(page));
    expect(caly.x, "odstęp od lewej krawędzi").toBeCloseTo(16, 0);
    expect(caly.y + caly.height / 2, "środek w pionie").toBeCloseTo(height / 2, 0);

    const przyciski = await Promise.all(NARZEDZIA.map((nazwa) => ramka(narzedzie(page, nazwa))));
    for (let i = 1; i < przyciski.length; i++) {
      expect(przyciski[i].x, `${NARZEDZIA[i]} w tej samej kolumnie`).toBeCloseTo(przyciski[0].x, 0);
      expect(przyciski[i].y, `${NARZEDZIA[i]} pod poprzednim`).toBeGreaterThanOrEqual(
        przyciski[i - 1].y + przyciski[i - 1].height,
      );
    }
    await oczekujBrakuNachodzenia(page);
  });
}

// 620×400 to niskie i wąskie okno, w którym poziomy pasek i przybliżanie są najbliżej siebie.
for (const [width, height] of [[844, 390], [620, 400]]) {
  test(`w oknie ${width}×${height} pasek leży poziomo na dole, na środku`, async ({ page }) => {
    await otworzWOknie(page, width, height);
    const caly = await ramka(pasek(page));
    expect(caly.x + caly.width / 2, "środek w poziomie").toBeCloseTo(width / 2, 0);
    expect(height - (caly.y + caly.height), "odstęp od dołu").toBeCloseTo(16, 0);

    const przyciski = await Promise.all(NARZEDZIA.map((nazwa) => ramka(narzedzie(page, nazwa))));
    for (let i = 1; i < przyciski.length; i++) {
      expect(przyciski[i].y, `${NARZEDZIA[i]} w tym samym rzędzie`).toBeCloseTo(przyciski[0].y, 0);
      expect(przyciski[i].x, `${NARZEDZIA[i]} za poprzednim`).toBeGreaterThanOrEqual(
        przyciski[i - 1].x + przyciski[i - 1].width,
      );
    }
    await oczekujBrakuNachodzenia(page);
  });
}

test("przyciski narzędzi i przybliżania mają polskie nazwy i co najmniej 44×44 px", async ({ page }) => {
  await otworzTablice(page);
  for (const [width, height] of [[820, 1180], [1440, 900], [844, 390]]) {
    await page.setViewportSize({ width, height });
    const przyciski = [
      ...NARZEDZIA.map((nazwa) => [nazwa, narzedzie(page, nazwa)] as const),
      ...PRZYBLIZANIE.map((nazwa) => [nazwa, przyblizanie(page).getByRole("button", { name: nazwa, exact: true })] as const),
    ];
    for (const [nazwa, przycisk] of przyciski) {
      const { width: szerokosc, height: wysokosc } = await ramka(przycisk);
      expect(szerokosc, `${nazwa} w oknie ${width}×${height}: szerokość`).toBeGreaterThanOrEqual(44);
      expect(wysokosc, `${nazwa} w oknie ${width}×${height}: wysokość`).toBeGreaterThanOrEqual(44);
    }
  }
});

test("tylko aktywne narzędzie ma żółte tło i aria-pressed", async ({ page }) => {
  await otworzTablice(page);

  async function oczekujAktywnego(aktywne: string) {
    for (const nazwa of NARZEDZIA) {
      const przycisk = narzedzie(page, nazwa);
      await expect(przycisk, nazwa).toHaveAttribute("aria-pressed", String(nazwa === aktywne));
      if (nazwa === aktywne) await expect(przycisk, nazwa).toHaveCSS("background-color", ZOLTY);
      else await expect(przycisk, nazwa).not.toHaveCSS("background-color", ZOLTY);
    }
  }

  await oczekujAktywnego("Rysowanie");
  for (const nazwa of DZIALAJACE) {
    await narzedzie(page, nazwa).click();
    await page.keyboard.press("Escape"); // „Rysowanie” otwiera panel
    await page.mouse.move(600, 400);
    await oczekujAktywnego(nazwa);
  }
});

test("działające narzędzia wybiera się klawiszami Tab i Enter, a fokus jest widoczny", async ({ page }) => {
  await otworzTablice(page);
  // „Rysowanie” jest aktywne od wejścia, więc wybieramy je na końcu, po innym narzędziu.
  for (const nazwa of ["Łapka", "Gumka", "Rysowanie"]) {
    const przycisk = narzedzie(page, nazwa);
    for (let i = 0; i < 30 && !(await przycisk.evaluate((e) => e === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(przycisk).toBeFocused();
    await expect(przycisk).not.toHaveCSS("outline-style", "none");
    await expect(przycisk).not.toHaveCSS("outline-width", "0px");
    await page.keyboard.press("Enter");
    await expect(przycisk).toHaveAttribute("aria-pressed", "true");
  }
});
