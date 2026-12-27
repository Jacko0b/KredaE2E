/**
 * Pasek narzędzi: położenie zależne od rozmiaru okna, duże przyciski, żółte aktywne narzędzie, obsługa klawiaturą
 * oraz tło przycisków pod myszą i palcem.
 * Potrzebuje grup (role="group") o nazwach „Narzędzia” i „Przybliżenie”, bez nowych data-testid.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { najedz, przejdzTabDo, tlo } from "./przyciski";
import { otworzTablice, panelPrzyblizenia as przyblizanie, pasekNarzedzi as pasek } from "./tablica";
import { oczekujBrakuNachodzenia, ramka } from "./uklad";

const NARZEDZIA = ["Zaznaczanie", "Łapka", "Rysowanie", "Kształty", "Gumka", "Laser", "Obraz", "Tekst"];
const DZIALAJACE = ["Zaznaczanie", "Łapka", "Rysowanie", "Kształty", "Gumka", "Laser"];
/** „Obraz” otwiera wybór pliku, więc nie jest narzędziem do włączenia: nie ma aria-pressed. */
const DO_NACISNIECIA = [...DZIALAJACE, "Obraz"];
const PRZYBLIZANIE = ["Oddal", "Przybliż"];
const ZOLTY = "rgb(255, 204, 0)";
const SZARY = "rgb(242, 242, 242)";
const POMARANCZOWY = "rgb(247, 108, 0)";
const CIEMNY_POMARANCZOWY = "rgb(222, 97, 0)";
const TELEFONY_W_PIONIE = [[360, 740], [412, 839]];
// Najciaśniejsze okna, w których osiem przycisków musi się jeszcze zmieścić.
const CIASNE_OKNA = [[320, 568], [640, 360], [667, 375], [600, 480]];

const narzedzie = (page: Page, nazwa: string) => pasek(page).getByRole("button", { name: nazwa, exact: true });

async function otworzWOknie(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await otworzTablice(page);
}

// Po powrocie z tap() Chromium jeszcze chwilę trzyma :active, a potem zostawia na elemencie samo :hover. Czekamy na ten stan.
async function dotknij(element: Locator) {
  await element.tap();
  await expect
    .poll(() => element.evaluate((e) => e.matches(":hover:not(:active)")), "po dotknięciu zostało samo :hover")
    .toBe(true);
}

async function oczekujZoltegoZObwodka(przycisk: Locator, obwodka: string, kiedy: string) {
  expect(await tlo(przycisk), `tło ${kiedy}`).toBe(ZOLTY);
  await expect(przycisk, `obwódka ${kiedy}`).toHaveCSS("box-shadow", obwodka);
}

async function oczekujWolnegoPaska(page: Page) {
  const inne = {
    "nagłówek": page.getByRole("heading", { name: "Tablica bez nazwy" }).locator(".."),
    "przycisk „Zaproś”": page.getByRole("button", { name: "Zaproś", exact: true }),
    "przybliżanie": przyblizanie(page),
  };
  await oczekujBrakuNachodzenia(pasek(page), inne, "pasek");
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
    await oczekujWolnegoPaska(page);
  });
}

// 620×400 to niskie i wąskie okno, a 360×740 i 412×839 to telefon w pionie: tam przybliżanie stoi nad paskiem.
for (const [width, height] of [[844, 390], [620, 400], ...TELEFONY_W_PIONIE]) {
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
    await oczekujWolnegoPaska(page);
  });
}

test("przyciski narzędzi i przybliżania mają polskie nazwy i co najmniej 44×44 px i mieszczą się w oknie, a pasek nic nie zasłania", async ({ page }) => {
  await otworzTablice(page);
  for (const [width, height] of [[820, 1180], [1440, 900], [844, 390], ...TELEFONY_W_PIONIE, ...CIASNE_OKNA]) {
    await page.setViewportSize({ width, height });
    const przyciski = [
      ...NARZEDZIA.map((nazwa) => [nazwa, narzedzie(page, nazwa)] as const),
      ...PRZYBLIZANIE.map((nazwa) => [nazwa, przyblizanie(page).getByRole("button", { name: nazwa, exact: true })] as const),
    ];
    for (const [nazwa, element] of [["pasek", pasek(page)], ["panel przybliżania", przyblizanie(page)]] as const) {
      await expect(element, `${nazwa} w oknie ${width}×${height}`).toBeInViewport({ ratio: 1 });
    }
    for (const [nazwa, przycisk] of przyciski) {
      await expect(przycisk, `${nazwa} w oknie ${width}×${height}`).toBeInViewport({ ratio: 1 });
      const { width: szerokosc, height: wysokosc } = await ramka(przycisk);
      expect(szerokosc, `${nazwa} w oknie ${width}×${height}: szerokość`).toBeGreaterThanOrEqual(44);
      expect(wysokosc, `${nazwa} w oknie ${width}×${height}: wysokość`).toBeGreaterThanOrEqual(44);
    }
    await oczekujWolnegoPaska(page);
  }
});

test.describe("dotykiem na telefonie", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("po dotknięciu „Oddal” wraca do tła sprzed dotknięcia", async ({ page }) => {
    await otworzTablice(page);
    expect(await page.evaluate(() => matchMedia("(hover: hover)").matches), "ekran bez najeżdżania").toBe(false);
    const oddal = przyblizanie(page).getByRole("button", { name: "Oddal", exact: true });
    const przed = await tlo(oddal);

    await dotknij(oddal);
    await expect(przyblizanie(page), "dotknięcie zadziałało").toContainText("75%");
    expect(await tlo(oddal)).toBe(przed);
  });

  // Naciśnięcie myszą, bo trzyma :active aż do puszczenia, a po tap() ten stan sam znika po chwili.
  test("naciśnięty przycisk ciemnieje, a po puszczeniu wraca do swojego tła", async ({ page }) => {
    await otworzTablice(page);
    const oddal = przyblizanie(page).getByRole("button", { name: "Oddal", exact: true });
    const zapros = page.getByRole("button", { name: "Zaproś", exact: true });

    for (const [nazwa, przycisk, nacisniety] of [["Oddal", oddal, SZARY], ["Zaproś", zapros, CIEMNY_POMARANCZOWY]] as const) {
      const przed = await tlo(przycisk);
      await najedz(page, przycisk);
      await page.mouse.down();
      expect(await tlo(przycisk), `${nazwa} naciśnięty`).toBe(nacisniety);
      await page.mouse.up();
      expect(await tlo(przycisk), `${nazwa} puszczony`).toBe(przed);
    }
    await expect(page.getByRole("dialog"), "okno zaproszeń po naciśnięciu „Zaproś”").toBeVisible();
  });

  test("aktywne narzędzie po dotknięciu zostaje żółte z obwódką", async ({ page }) => {
    await otworzTablice(page);
    const przycisk = narzedzie(page, "Rysowanie");
    const obwodka = await przycisk.evaluate((e) => getComputedStyle(e).boxShadow);
    expect(obwodka, "obwódka aktywnego narzędzia").not.toBe("none");

    await dotknij(przycisk);
    await expect(page.getByRole("group", { name: "Narzędzia rysowania" }), "dotknięcie zadziałało").toBeVisible();
    await oczekujZoltegoZObwodka(przycisk, obwodka, "po dotknięciu");
  });

  for (const [width, height] of TELEFONY_W_PIONIE) {
    // Bez `force`: tap() czeka, aż przycisku nic nie zasłania.
    test(`w oknie ${width}×${height} palec trafia w przyciski przybliżania i narzędzi`, async ({ page }) => {
      await otworzWOknie(page, width, height);
      for (const [nazwa, procent] of [["Oddal", "75%"], ["Przybliż", "100%"]]) {
        await przyblizanie(page).getByRole("button", { name: nazwa, exact: true }).tap();
        await expect(przyblizanie(page)).toContainText(procent);
      }
      for (const nazwa of DZIALAJACE) {
        await narzedzie(page, nazwa).tap();
        await expect(narzedzie(page, nazwa)).toHaveAttribute("aria-pressed", "true");
      }
    });
  }
});

test("tylko aktywne narzędzie ma żółte tło i aria-pressed", async ({ page }) => {
  await otworzTablice(page);

  async function oczekujAktywnego(aktywne: string) {
    await expect(narzedzie(page, "Obraz")).not.toHaveAttribute("aria-pressed");
    await expect(narzedzie(page, "Obraz")).not.toHaveCSS("background-color", ZOLTY);
    for (const nazwa of NARZEDZIA.filter((n) => n !== "Obraz")) {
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

test("mysz nad przyciskiem przyciemnia jego tło, a po zjechaniu tło wraca", async ({ page }) => {
  await otworzTablice(page);
  const oddal = przyblizanie(page).getByRole("button", { name: "Oddal", exact: true });
  const zapros = page.getByRole("button", { name: "Zaproś", exact: true });

  for (const [nazwa, przycisk, zwykle, podMysza] of [
    ["Oddal", oddal, "rgba(0, 0, 0, 0)", SZARY],
    ["Zaproś", zapros, POMARANCZOWY, CIEMNY_POMARANCZOWY],
  ] as const) {
    await najedz(page, przycisk);
    expect(await tlo(przycisk), `${nazwa} pod myszą`).toBe(podMysza);
    await page.mouse.move(600, 400);
    expect(await tlo(przycisk), `${nazwa} po zjechaniu`).toBe(zwykle);
  }
});

test("aktywne narzędzie zostaje żółte z obwódką pod myszą i w czasie naciskania", async ({ page }) => {
  await otworzTablice(page);
  const przycisk = narzedzie(page, "Rysowanie");
  const obwodka = await przycisk.evaluate((e) => getComputedStyle(e).boxShadow);
  expect(obwodka, "obwódka aktywnego narzędzia").not.toBe("none");

  await najedz(page, przycisk);
  await oczekujZoltegoZObwodka(przycisk, obwodka, "pod myszą");
  await page.mouse.down();
  await oczekujZoltegoZObwodka(przycisk, obwodka, "w czasie naciskania");
  await page.mouse.up();
  await oczekujZoltegoZObwodka(przycisk, obwodka, "po puszczeniu");
});

test("działające narzędzia wybiera się klawiszami Tab i Enter, a fokus jest widoczny", async ({ page }) => {
  await otworzTablice(page);
  // „Rysowanie” jest aktywne od wejścia, więc wybieramy je na końcu, po innym narzędziu.
  for (const nazwa of ["Zaznaczanie", "Łapka", "Kształty", "Gumka", "Laser", "Rysowanie"]) {
    const przycisk = narzedzie(page, nazwa);
    await przejdzTabDo(page, przycisk);
    await expect(przycisk).not.toHaveCSS("outline-style", "none");
    await expect(przycisk).not.toHaveCSS("outline-width", "0px");
    await page.keyboard.press("Enter");
    await expect(przycisk).toHaveAttribute("aria-pressed", "true");
  }
});

test("Tab zatrzymuje się na niedostępnych „Cofnij” i „Ponów”, a pomija narzędzia, których jeszcze nie ma", async ({
  page,
}) => {
  await otworzTablice(page);
  const odwiedzone = new Set<string>();
  // Z zapasem: tyle naciśnięć obchodzi wszystkie elementy tablicy więcej niż raz.
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    odwiedzone.add(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""));
  }
  expect([...odwiedzone]).toEqual(expect.arrayContaining(["Cofnij", "Ponów", ...DO_NACISNIECIA]));
  for (const nazwa of NARZEDZIA.filter((n) => !DO_NACISNIECIA.includes(n))) {
    expect([...odwiedzone], "Tab pomija narzędzie, którego jeszcze nie ma").not.toContain(nazwa);
    await expect(narzedzie(page, nazwa)).toBeDisabled();
  }
});
