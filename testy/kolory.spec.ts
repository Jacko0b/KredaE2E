/**
 * Panel kolorów ołówka: otwieranie naciśnięciem i dotykiem, zamykanie, wielkość próbek i położenie w oknie.
 * Potrzebuje przycisku „Ołówek” z aria-expanded i grupy (role="group") o nazwie „Kolor ołówka”, która jest widoczna
 * tylko wtedy, gdy panel jest otwarty. Bez nowych data-testid.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { dwieKlatki, otworzTablice, przekroj, wybierz } from "./tablica";

const KOLORY = ["Czarny", "Czerwony", "Zielony", "Niebieski", "Pomarańczowy", "Fioletowy półprzezroczysty"];

const olowek = (page: Page) => page.getByRole("button", { name: "Ołówek", exact: true });
const panel = (page: Page) => page.getByRole("group", { name: "Kolor ołówka" });
const probka = (page: Page, nazwa: string) => panel(page).getByRole("button", { name: nazwa, exact: true });

async function oczekujOtwartego(page: Page, kiedy: string) {
  await expect(panel(page), kiedy).toBeVisible();
  await expect(olowek(page), kiedy).toHaveAttribute("aria-expanded", "true");
}

async function oczekujZamknietego(page: Page, kiedy: string) {
  await expect(panel(page), kiedy).toBeHidden();
  await expect(olowek(page), kiedy).toHaveAttribute("aria-expanded", "false");
}

async function ramka(element: Locator) {
  await expect(element).toBeVisible();
  return (await element.boundingBox())!;
}

test("kolory otwiera kliknięcie i Enter na Ołówku, a samo najechanie myszą nie", async ({ page }) => {
  await otworzTablice(page);
  await oczekujZamknietego(page, "po wejściu na tablicę");

  await olowek(page).hover();
  await dwieKlatki(page);
  await oczekujZamknietego(page, "po najechaniu myszą");

  await olowek(page).click();
  await oczekujOtwartego(page, "po kliknięciu");
  await page.mouse.move(600, 400);
  await dwieKlatki(page);
  await oczekujOtwartego(page, "po zjechaniu myszą");

  await olowek(page).click();
  await oczekujZamknietego(page, "po drugim kliknięciu");
  await olowek(page).press("Enter");
  await oczekujOtwartego(page, "po Enterze");
  await page.keyboard.press("Tab");
  await expect(probka(page, "Czarny"), "pierwsza próbka jest zaraz za Ołówkiem").toBeFocused();
});

test.describe("na ekranie dotykowym", () => {
  test.use({ hasTouch: true });

  test("kolory otwiera i zamyka dotknięcie Ołówka", async ({ page }) => {
    await otworzTablice(page);
    await oczekujZamknietego(page, "po wejściu na tablicę");
    await olowek(page).tap();
    await oczekujOtwartego(page, "po dotknięciu");
    await probka(page, "Czerwony").tap();
    await expect(probka(page, "Czerwony")).toHaveAttribute("aria-pressed", "true");
    await oczekujOtwartego(page, "po wyborze koloru");
    await olowek(page).tap();
    await oczekujZamknietego(page, "po drugim dotknięciu");
  });
});

test("panel zamyka ponowne naciśnięcie Ołówka, Escape, inne narzędzie i początek rysowania", async ({ page }) => {
  await otworzTablice(page);

  await olowek(page).click();
  await oczekujOtwartego(page, "po kliknięciu");
  await probka(page, "Niebieski").click();
  await oczekujOtwartego(page, "po wyborze koloru");
  await expect(probka(page, "Niebieski")).toBeFocused();
  await page.keyboard.press("Escape");
  await oczekujZamknietego(page, "po Escape");
  await expect(olowek(page), "fokus wraca na Ołówek").toBeFocused();

  await olowek(page).click();
  await oczekujOtwartego(page, "po kliknięciu");
  await olowek(page).click();
  await oczekujZamknietego(page, "po ponownym naciśnięciu Ołówka");

  for (const narzedzie of ["Łapka", "Gumka"] as const) {
    // Najpierw inne narzędzie jest aktywne, więc to kliknięcie wybiera Ołówek i od razu otwiera panel.
    await wybierz(page, narzedzie);
    await olowek(page).click();
    await oczekujOtwartego(page, `po wyborze Ołówka, gdy aktywne było: ${narzedzie}`);
    await page.getByRole("button", { name: narzedzie, exact: true }).click();
    await expect(panel(page), `po wyborze: ${narzedzie}`).toBeHidden();
    await expect(page.getByRole("button", { name: narzedzie, exact: true })).toHaveAttribute("aria-pressed", "true");
  }

  await olowek(page).click();
  await oczekujOtwartego(page, "przed rysowaniem");
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await oczekujZamknietego(page, "po naciśnięciu płótna, jeszcze przed puszczeniem");
  await page.mouse.up();
});

test("kreska, której początek zamknął panel, zostaje w całości", async ({ page }) => {
  await otworzTablice(page);
  await olowek(page).click();
  const caly = await ramka(panel(page));
  // Kreska zaczyna się obok panelu i przechodzi przez miejsce, w którym był.
  const y = Math.round(caly.y + caly.height / 2);
  const punkty = [caly.x - 60, caly.x + 30, caly.x + caly.width / 2, caly.x + caly.width + 60].map((x) => ({
    x: Math.round(x),
    y,
  }));
  const [poczatek, koniec] = [punkty[0], punkty[punkty.length - 1]];

  await page.mouse.move(poczatek.x - 5, y);
  await page.mouse.down();
  await oczekujZamknietego(page, "po naciśnięciu płótna");
  await page.mouse.move(koniec.x + 5, y, { steps: 30 });
  await page.mouse.up();
  await dwieKlatki(page);

  for (const punkt of punkty) {
    await expect.poll(async () => (await przekroj(page, punkt)).grubosc, `kreska w x=${punkt.x}`).toBeGreaterThan(0.15);
  }
});

/** Kolory pikseli w poziomym przekroju przez środek elementu, od jego lewej krawędzi. */
async function przekrojPoziomy(page: Page, element: Locator): Promise<number[][]> {
  const { x, y, width, height } = await ramka(element);
  const obraz = await page.screenshot({ clip: { x, y: y + height / 2, width, height: 1 } });
  return page.evaluate(async (dane) => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
    const plotno = new OffscreenCanvas(bitmapa.width, 1).getContext("2d")!;
    plotno.drawImage(bitmapa, 0, 0);
    const piksele = plotno.getImageData(0, 0, bitmapa.width, 1).data;
    return Array.from({ length: bitmapa.width }, (_, i) => [...piksele.slice(4 * i, 4 * i + 3)]);
  }, obraz.toString("base64"));
}

test("próbki mają 44×44 px, a wybrana ma pierścień i aria-pressed", async ({ page }) => {
  await otworzTablice(page);
  await olowek(page).click();
  for (const nazwa of KOLORY) {
    const { width, height } = await ramka(probka(page, nazwa));
    expect(width, `${nazwa}: szerokość`).toBeGreaterThanOrEqual(44);
    expect(height, `${nazwa}: wysokość`).toBeGreaterThanOrEqual(44);
  }

  // Piksele od lewej krawędzi próbki 44 px: koło ma promień 14 px, przerwa sięga do 16 px, a pierścień do 19 px.
  // Brzegi są wygładzane, więc pytamy o „jasny” (tło) i „ciemny” ($color-text), a nie o dokładny kolor.
  async function oczekujPierscienia(nazwa: string, wybrana: boolean) {
    await expect(probka(page, nazwa), nazwa).toHaveAttribute("aria-pressed", String(wybrana));
    await expect
      .poll(async () => {
        const piksele = await przekrojPoziomy(page, probka(page, nazwa));
        const jasnosc = (i: number) => {
          if (Math.min(...piksele[i]) > 230) return "jasny";
          return Math.max(...piksele[i]) < 60 ? "ciemny" : piksele[i].join();
        };
        return { pierscien: [jasnosc(4), jasnosc(39)], przerwa: [jasnosc(6), jasnosc(37)] };
      }, `${nazwa}: pierścień ${wybrana ? "ma być" : "ma zniknąć"}`)
      .toEqual({ pierscien: Array(2).fill(wybrana ? "ciemny" : "jasny"), przerwa: ["jasny", "jasny"] });
  }

  await page.mouse.move(600, 400);
  await oczekujPierscienia("Czarny", true);
  await oczekujPierscienia("Czerwony", false);

  await probka(page, "Czerwony").click();
  await page.mouse.move(600, 400);
  await oczekujPierscienia("Czerwony", true);
  await oczekujPierscienia("Czarny", false);
  expect((await przekrojPoziomy(page, probka(page, "Czerwony")))[12], "koło w swoim kolorze").toEqual([255, 0, 0]);
});

const DLUGA_NAZWA = "Plany na przyszły rok, pomysły zespołu i wszystko, co się jeszcze nie zmieściło";

for (const [width, height, gora] of [[390, 844, 72], [820, 1180, 16], [1440, 900, 16]]) {
  test(`w oknie ${width}×${height} panel mieści się u góry i nie nachodzi na nagłówek ani pasek`, async ({ page }) => {
    // Długa nazwa daje najszerszy możliwy nagłówek.
    await page.route(/\/api\/tablice\/[^/]+$/, async (route) => {
      const odpowiedz = await route.fetch();
      await route.fulfill({ response: odpowiedz, json: { ...(await odpowiedz.json()), nazwa: DLUGA_NAZWA } });
    });
    await page.setViewportSize({ width, height });
    await otworzTablice(page);
    await olowek(page).click();

    const a = await ramka(panel(page));
    expect(a.x, "lewa krawędź w oknie").toBeGreaterThanOrEqual(0);
    expect(a.x + a.width, "prawa krawędź w oknie").toBeLessThanOrEqual(width);
    expect(a.y, "odstęp od góry").toBeCloseTo(gora, 0);
    expect(a.x + a.width / 2, "środek w poziomie").toBeCloseTo(width / 2, 0);

    const inne = {
      "nagłówek": page.getByRole("heading", { name: DLUGA_NAZWA }).locator(".."),
      "przycisk „Zaproś”": page.getByRole("button", { name: "Zaproś" }),
      "pasek narzędzi": page.getByRole("group", { name: "Narzędzia" }),
    };
    for (const [nazwa, element] of Object.entries(inne)) {
      const b = await ramka(element);
      const nachodza = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(nachodza, `panel nachodzi na: ${nazwa}`).toBe(false);
    }
  });
}
