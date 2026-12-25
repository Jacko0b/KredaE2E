/**
 * Panel rysowania: otwieranie naciśnięciem i dotykiem, zamykanie, wielkość próbek i położenie w oknie.
 * Potrzebuje przycisku „Rysowanie” z aria-expanded i grupy (role="group") o nazwie „Narzędzia rysowania”, która jest
 * widoczna tylko wtedy, gdy panel jest otwarty. Bez nowych data-testid.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { policzPiksele } from "./piksele";
import { dwieKlatki, otworzTablice, panelRysowania as panel, przekroj, rysowanie, wybierz } from "./tablica";

const KOLORY = ["Czarny", "Czerwony", "Zielony", "Niebieski", "Pomarańczowy"];

const wPanelu = (page: Page, nazwa: string) => panel(page).getByRole("button", { name: nazwa, exact: true });

async function oczekujOtwartego(page: Page, kiedy: string) {
  await expect(panel(page), kiedy).toBeVisible();
  await expect(rysowanie(page), kiedy).toHaveAttribute("aria-expanded", "true");
}

async function oczekujZamknietego(page: Page, kiedy: string) {
  await expect(panel(page), kiedy).toBeHidden();
  await expect(rysowanie(page), kiedy).toHaveAttribute("aria-expanded", "false");
}

async function ramka(element: Locator) {
  await expect(element).toBeVisible();
  return (await element.boundingBox())!;
}

test("panel otwiera kliknięcie i Enter na „Rysowaniu”, a samo najechanie myszą nie", async ({ page }) => {
  await otworzTablice(page);
  await oczekujZamknietego(page, "po wejściu na tablicę");

  await rysowanie(page).hover();
  await dwieKlatki(page);
  await oczekujZamknietego(page, "po najechaniu myszą");

  await rysowanie(page).click();
  await oczekujOtwartego(page, "po kliknięciu");
  await page.mouse.move(600, 400);
  await dwieKlatki(page);
  await oczekujOtwartego(page, "po zjechaniu myszą");

  await rysowanie(page).click();
  await oczekujZamknietego(page, "po drugim kliknięciu");
  await rysowanie(page).press("Enter");
  await oczekujOtwartego(page, "po Enterze");
  await page.keyboard.press("Tab");
  await expect(wPanelu(page, "Ołówek"), "panel jest zaraz za „Rysowaniem”").toBeFocused();
});

test.describe("na ekranie dotykowym", () => {
  test.use({ hasTouch: true });

  test("panel otwiera i zamyka dotknięcie „Rysowania”", async ({ page }) => {
    await otworzTablice(page);
    await oczekujZamknietego(page, "po wejściu na tablicę");
    await rysowanie(page).tap();
    await oczekujOtwartego(page, "po dotknięciu");
    await wPanelu(page, "Czerwony").tap();
    await expect(wPanelu(page, "Czerwony")).toHaveAttribute("aria-pressed", "true");
    await oczekujOtwartego(page, "po wyborze koloru");
    await rysowanie(page).tap();
    await oczekujZamknietego(page, "po drugim dotknięciu");
  });
});

test("panel zamyka ponowne naciśnięcie „Rysowania”, Escape, inne narzędzie i początek rysowania", async ({ page }) => {
  await otworzTablice(page);

  await rysowanie(page).click();
  await oczekujOtwartego(page, "po kliknięciu");
  await wPanelu(page, "Niebieski").click();
  await oczekujOtwartego(page, "po wyborze koloru");
  await expect(wPanelu(page, "Niebieski")).toBeFocused();
  await page.keyboard.press("Escape");
  await oczekujZamknietego(page, "po Escape");
  await expect(rysowanie(page), "fokus wraca na „Rysowanie”").toBeFocused();

  await rysowanie(page).click();
  await oczekujOtwartego(page, "po kliknięciu");
  await rysowanie(page).click();
  await oczekujZamknietego(page, "po ponownym naciśnięciu „Rysowania”");

  for (const narzedzie of ["Łapka", "Gumka"] as const) {
    // Najpierw inne narzędzie jest aktywne, więc to kliknięcie wybiera „Rysowanie” i od razu otwiera panel.
    await wybierz(page, narzedzie);
    await rysowanie(page).click();
    await oczekujOtwartego(page, `po wyborze „Rysowania”, gdy aktywne było: ${narzedzie}`);
    await page.getByRole("button", { name: narzedzie, exact: true }).click();
    await expect(panel(page), `po wyborze: ${narzedzie}`).toBeHidden();
    await expect(page.getByRole("button", { name: narzedzie, exact: true })).toHaveAttribute("aria-pressed", "true");
  }

  await rysowanie(page).click();
  await oczekujOtwartego(page, "przed rysowaniem");
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await oczekujZamknietego(page, "po naciśnięciu płótna, jeszcze przed puszczeniem");
  await page.mouse.up();
});

test("„Rysowanie” po innym narzędziu wraca do ostatnio wybranego w panelu i pokazuje jego ikonę", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Zakreślacz");
  await wybierz(page, "Gumka");
  await expect(rysowanie(page).locator("img")).toHaveAttribute("src", "/zakreslacz.svg");

  await rysowanie(page).click();
  await expect(wPanelu(page, "Zakreślacz")).toHaveAttribute("aria-pressed", "true");
  await expect(rysowanie(page)).toHaveAttribute("aria-pressed", "true");
});

test("kreska, której początek zamknął panel, zostaje w całości", async ({ page }) => {
  await otworzTablice(page);
  await rysowanie(page).click();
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
  return policzPiksele(page, { x, y: y + height / 2, width, height: 1 }, ({ width, data }) =>
    Array.from({ length: width }, (_, i) => [...data.slice(4 * i, 4 * i + 3)]),
  );
}

test("próbki mają 44×44 px, a wybrana ma pierścień i aria-pressed", async ({ page }) => {
  await otworzTablice(page);
  await rysowanie(page).click();
  for (const nazwa of KOLORY) {
    const { width, height } = await ramka(wPanelu(page, nazwa));
    expect(width, `${nazwa}: szerokość`).toBeGreaterThanOrEqual(44);
    expect(height, `${nazwa}: wysokość`).toBeGreaterThanOrEqual(44);
  }

  // Piksele od lewej krawędzi próbki 44 px: koło ma promień 14 px, przerwa sięga do 16 px, a pierścień do 19 px.
  // Brzegi są wygładzane, więc pytamy o „jasny” (tło) i „ciemny” ($color-text), a nie o dokładny kolor.
  async function oczekujPierscienia(nazwa: string, wybrana: boolean) {
    await expect(wPanelu(page, nazwa), nazwa).toHaveAttribute("aria-pressed", String(wybrana));
    await expect
      .poll(async () => {
        const piksele = await przekrojPoziomy(page, wPanelu(page, nazwa));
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

  await wPanelu(page, "Czerwony").click();
  await page.mouse.move(600, 400);
  await oczekujPierscienia("Czerwony", true);
  await oczekujPierscienia("Czarny", false);
  expect((await przekrojPoziomy(page, wPanelu(page, "Czerwony")))[12], "koło w swoim kolorze").toEqual([255, 0, 0]);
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
    await rysowanie(page).click();

    const a = await ramka(panel(page));
    expect(a.x, "lewa krawędź w oknie").toBeGreaterThanOrEqual(0);
    expect(a.x + a.width, "prawa krawędź w oknie").toBeLessThanOrEqual(width);
    expect(a.y, "odstęp od góry").toBeCloseTo(gora, 0);
    expect(a.x + a.width / 2, "środek w poziomie").toBeCloseTo(width / 2, 0);

    const inne = {
      "nagłówek": page.getByRole("heading", { name: DLUGA_NAZWA }).locator(".."),
      "przycisk „Zaproś”": page.getByRole("button", { name: "Zaproś" }),
      "pasek narzędzi": page.getByRole("group", { name: "Narzędzia", exact: true }),
    };
    for (const [nazwa, element] of Object.entries(inne)) {
      const b = await ramka(element);
      const nachodza = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(nachodza, `panel nachodzi na: ${nazwa}`).toBe(false);
    }

    await wPanelu(page, "Zakreślacz").click();
    expect(await ramka(panel(page)), "panel nie zmienia miejsca ani wielkości po zmianie narzędzia").toEqual(a);
  });
}
