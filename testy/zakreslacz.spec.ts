/**
 * KRE-020 (F05): zakreślacz z równą przezroczystością, sprawdzany po pikselach, także w drugiej przeglądarce.
 *
 * Z projektu ekranu test zakłada: w pasku „Narzędzia” przycisk „Rysowanie” (aria-pressed, otwiera i zamyka panel),
 * grupę „Narzędzia rysowania” z przyciskami „Ołówek” i „Zakreślacz”, przy zakreślaczu grupę „Szerokość zakreślacza”
 * („Wąska”, „Średnia”, „Szeroka”) i „Kolor zakreślacza” („Żółty”, „Różowy”), a przy ołówku „Kolor ołówka”.
 * Wybory mają aria-pressed. Escape zamyka panel. Nowych data-testid nie trzeba.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Kolor, oczekujKoloru, oczekujPolaczenia, oczekujPustki, wlasciciel, zaproszona } from "./dwie-osoby";
import { sprzatajPoTestach } from "./serwer";
import { dwieKlatki, otworzTablice, poziomo, prowadzPen, przekroj, type Punkt } from "./tablica";

sprzatajPoTestach();

test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

// Kolory o kryciu 40% na białym. Dwie warstwy byłyby wyraźnie ciemniejsze.
const ZOLTY: Kolor = [255, 238, 153];
const ROZOWY: Kolor = [255, 179, 205];
const CZARNY: Kolor = [0, 0, 0];
const CZARNY_POD_ZOLTYM: Kolor = [102, 85, 0];
const AKTYWNY = "rgb(255, 204, 0)";

const rysowanie = (page: Page) => page.getByRole("button", { name: "Rysowanie", exact: true });
const panel = (page: Page) => page.getByRole("group", { name: "Narzędzia rysowania" });
const wPanelu = (page: Page, nazwa: string) => panel(page).getByRole("button", { name: nazwa, exact: true });

/** Otwiera panel, naciska w nim kolejno podane przyciski i go zamyka, żeby nie zasłaniał tablicy. */
async function wybierz(page: Page, ...nazwy: string[]) {
  await rysowanie(page).click();
  // Przy innym aktywnym narzędziu i przy zamkniętym panelu to kliknięcie zawsze go otwiera.
  for (const nazwa of nazwy) await wPanelu(page, nazwa).click();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await dwieKlatki(page);
}

/** Naciska wskaźnik i prowadzi go przez punkty, ale go nie puszcza. */
async function prowadz(page: Page, poczatek: Punkt, ...reszta: Punkt[]) {
  await page.mouse.move(poczatek.x, poczatek.y);
  await page.mouse.down();
  for (const { x, y } of reszta) await page.mouse.move(x, y, { steps: 10 });
}

async function narysuj(page: Page, ...punkty: [Punkt, ...Punkt[]]) {
  await prowadz(page, ...punkty);
  await page.mouse.up();
}

const odcinek = (y: number): [Punkt, Punkt] => [{ x: 300, y }, { x: 700, y }];

// Żaden mierzony punkt nie leży na kropce tła (co 30 px w obu osiach), bo kropki prześwitują przez zakreślacz.
const naWysokosci = (...wysokosci: number[]): Punkt[] => wysokosci.map((y) => ({ x: 400, y }));

/** Pozioma kreska na wysokości y ma podany kolor i szerokość (w pikselach przy 100%), z dokładnością do kilku pikseli. */
async function oczekujKreski(page: Page, y: number, kolor: Kolor, szerokosc: number) {
  const wSrodku = szerokosc / 2 - 2;
  const obok = szerokosc / 2 + 3;
  await oczekujKoloru(page, kolor, naWysokosci(y - wSrodku, y, y + wSrodku));
  await oczekujPustki(page, naWysokosci(y - obok, y + obok));
}

test("zakreślacz wybiera się w górnym pasku, jest żółty, gdy aktywny, i zastępuje fioletowy ołówka", async ({ page }) => {
  await otworzTablice(page);

  await rysowanie(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(wPanelu(page, "Ołówek")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Kolor ołówka" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fioletowy półprzezroczysty" })).toHaveCount(0);

  await wPanelu(page, "Zakreślacz").click();
  await expect(wPanelu(page, "Zakreślacz")).toHaveAttribute("aria-pressed", "true");
  await expect(wPanelu(page, "Ołówek")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("group", { name: "Kolor zakreślacza" })).toBeVisible();
  await page.mouse.move(600, 400);
  await expect(wPanelu(page, "Zakreślacz")).toHaveCSS("background-color", AKTYWNY);
  await expect(rysowanie(page)).toHaveAttribute("aria-pressed", "true");
  await expect(rysowanie(page)).toHaveCSS("background-color", AKTYWNY);
});

test("kreska zakreślacza, która przecina samą siebie, ma wszędzie ten sam kolor", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Zakreślacz");

  // Poziomo w prawo, kawałek z powrotem po własnym śladzie, pętla w dół i pionowo w górę przez początek,
  // a na końcu drobne ruchy w miejscu.
  await prowadz(
    page,
    { x: 300, y: 310 },
    { x: 700, y: 310 },
    { x: 600, y: 310 },
    { x: 700, y: 310 },
    { x: 700, y: 460 },
    { x: 500, y: 460 },
    { x: 500, y: 200 },
    { x: 503, y: 203 },
    { x: 500, y: 200 },
    { x: 503, y: 203 },
  );
  const punkty = [
    { x: 500, y: 310 }, // przecięcie
    { x: 400, y: 310 },
    { x: 650, y: 310 }, // przejechane trzy razy
    { x: 500, y: 260 },
    { x: 500, y: 400 },
    { x: 500, y: 202 }, // ruch w miejscu
  ];
  await oczekujKoloru(page, ZOLTY, punkty); // w trakcie rysowania
  await page.mouse.up();
  await dwieKlatki(page);
  await oczekujKoloru(page, ZOLTY, punkty);
  await page.reload();
  await oczekujKoloru(page, ZOLTY, punkty);
});

test("przez zakreślacz widać kreskę ołówka narysowaną pod nim", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, ...odcinek(310));
  await wybierz(page, "Zakreślacz");
  await narysuj(page, { x: 500, y: 220 }, { x: 500, y: 400 });

  const oczekujObu = async () => {
    await oczekujKoloru(page, CZARNY_POD_ZOLTYM, [{ x: 500, y: 310 }]);
    await oczekujKoloru(page, ZOLTY, [{ x: 500, y: 280 }, { x: 500, y: 340 }]);
    await oczekujKoloru(page, CZARNY, [{ x: 400, y: 310 }]);
  };
  await oczekujObu();
  await page.reload();
  await oczekujObu();
});

test("zakreślacz i ołówek mają osobne szerokości i kolory", async ({ page }) => {
  await otworzTablice(page);
  const grubosc = async (y: number) => (await przekroj(page, { x: 400, y }, 25)).grubosc;

  await wybierz(page, "Zakreślacz", "Wąska");
  await narysuj(page, ...odcinek(220));
  await oczekujKreski(page, 220, ZOLTY, 12);

  await wybierz(page, "Ołówek");
  await narysuj(page, ...odcinek(310));
  await oczekujKoloru(page, CZARNY, naWysokosci(310));
  expect(await grubosc(310), "ołówek po zmianie szerokości zakreślacza").toBeLessThan(5);
  await wybierz(page, "Czerwony");

  await rysowanie(page).click();
  await wPanelu(page, "Zakreślacz").click();
  await expect(wPanelu(page, "Wąska")).toHaveAttribute("aria-pressed", "true");
  await expect(wPanelu(page, "Żółty")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await narysuj(page, ...odcinek(400));
  await oczekujKreski(page, 400, ZOLTY, 12);

  await wybierz(page, "Szeroka");
  await narysuj(page, ...odcinek(490));
  await oczekujKreski(page, 490, ZOLTY, 32);

  await wybierz(page, "Ołówek");
  await narysuj(page, ...odcinek(550));
  await oczekujKoloru(page, [255, 0, 0], naWysokosci(550));
  expect(await grubosc(550), "ołówek po drugiej zmianie szerokości").toBeLessThan(5);
});

test("pen o zmiennym nacisku rysuje zakreślaczem stałą szerokość", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Zakreślacz");
  const podniesPen = await prowadzPen(page, poziomo(310), (czesc) => 0.05 + 0.95 * czesc);

  const oczekujStalej = async () => {
    for (const x of [320, 500, 700, 880]) {
      await oczekujKoloru(page, ZOLTY, [302, 310, 318].map((y) => ({ x, y })));
      await oczekujPustki(page, [297, 323].map((y) => ({ x, y })));
    }
  };
  await oczekujStalej(); // w trakcie rysowania
  await podniesPen();
  await dwieKlatki(page);
  await oczekujStalej();
  await page.reload();
  await oczekujStalej();
});

test("druga osoba widzi tę samą przezroczystość i szerokość na żywo, po puszczeniu i po odświeżeniu", async ({
  browser,
}) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  for (const { page } of [ola, kuba]) await oczekujPolaczenia(page);
  await wybierz(ola.page, "Zakreślacz", "Szeroka", "Różowy");

  // Kreska wraca przez własny początek, więc ma przecięcie w (500, 310).
  await prowadz(ola.page, ...odcinek(310), { x: 700, y: 430 }, { x: 500, y: 430 }, { x: 500, y: 220 });
  const oczekujTakiej = async (page: Page) => {
    await oczekujKreski(page, 310, ROZOWY, 32);
    await oczekujKoloru(page, ROZOWY, [{ x: 500, y: 310 }, { x: 500, y: 260 }]);
  };
  for (const { page } of [ola, kuba]) await oczekujTakiej(page); // Ola nadal trzyma przycisk
  await ola.page.mouse.up();
  for (const { page } of [ola, kuba]) {
    await dwieKlatki(page);
    await oczekujTakiej(page);
  }
  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujTakiej(page);
  }
});

/**
 * Drobny zygzak o 4000 wierzchołków, więcej niż mieści jedna kreska ołówka. Zdarzenia powstają w stronie, bo wysłanie
 * tylu z testu trwałoby minuty.
 */
async function narysujDlugaKreske(page: Page) {
  await page.evaluate(() => {
    const cel = document.elementFromPoint(640, 310)!;
    const zdarzenie = (typ: string, i: number, coalescedEvents: PointerEvent[] = []) =>
      new PointerEvent(typ, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 200 + i * 0.2,
        clientY: i % 2 ? 311 : 309,
        bubbles: true,
        coalescedEvents,
      });
    cel.dispatchEvent(zdarzenie("pointerdown", 0));
    cel.dispatchEvent(zdarzenie("pointermove", 4000, Array.from({ length: 4000 }, (_, i) => zdarzenie("pointermove", i + 1))));
    cel.dispatchEvent(zdarzenie("pointerup", 4000));
  });
}

test("bardzo długa kreska zakreślacza nie ma ciemniejszego miejsca", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Zakreślacz");
  await narysujDlugaKreske(page);

  // Ołówek dzieli taką kreskę w okolicy x = 800. Sprawdzamy całe to miejsce.
  const punkty = [205, 500, ...Array.from({ length: 13 }, (_, i) => 770 + i * 5), 995].map((x) => ({ x, y: 310 }));
  await dwieKlatki(page);
  await oczekujKoloru(page, ZOLTY, punkty);
  await page.reload(); // po odświeżeniu widać tylko to, co zapisał serwer
  await oczekujKoloru(page, ZOLTY, punkty);
});
