/**
 * KRE-099: skróty działające na zaznaczeniu. Delete usuwa, Ctrl+C i Ctrl+V kopiują i wklejają, Ctrl+D powiela obok,
 * a Ctrl+A zaznacza elementy widoczne na ekranie. Przy przybliżeniu 100% kopia leży 24 px w prawo i w dół.
 * Nie potrzebuje nowych data-testid.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { farba } from "./piksele";
import { oczekujBezRamki, oczekujRamki, oczekujRamkiKreski } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import {
  naKresce,
  narysuj,
  otworzPanel,
  otworzTablice,
  panelRysowania,
  przeciagnij,
  wybierz,
  wybierzWPanelu,
} from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];

const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true }).click();

async function dwieOsoby(browser: Browser) {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  return { ola: ola.page, kuba: kuba.page };
}

async function tablica(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
}

/** Przesuwa widok gładzikiem i czeka, aż dotychczasowy rysunek zniknie z ekranu. */
async function odejdz(page: Page, dx: number, dy: number) {
  await page.mouse.wheel(dx, dy);
  await expect.poll(() => farba(page), "rysunek poza ekranem").toBeNull();
}

test("Delete usuwa zaznaczenie u wszystkich, a jedno „Cofnij” oddaje całość", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await wybierz(ola, "Ołówek");
  for (const y of [200, 300, 400]) await narysuj(ola, y);
  await oczekujKoloru(kuba, CZARNY, [...naKresce(200), ...naKresce(300), ...naKresce(400)]);

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(400, 200);
  await ola.keyboard.down("Shift");
  await ola.mouse.click(400, 300);
  await ola.keyboard.up("Shift");
  await oczekujRamki(ola, { x: 250, y: 200 }, { x: 750, y: 300 });
  await ola.keyboard.press("Delete");

  await oczekujBezRamki(ola);
  for (const page of [ola, kuba]) {
    await oczekujPustki(page, [...naKresce(200), ...naKresce(300)]);
    await oczekujKoloru(page, CZARNY, naKresce(400));
  }

  await cofnij(ola);
  for (const page of [ola, kuba]) await oczekujKoloru(page, CZARNY, [...naKresce(200), ...naKresce(300)]);

  // Klawisz „delete” na Macu to Backspace.
  await ola.mouse.click(400, 400);
  await oczekujRamkiKreski(ola, 400);
  await ola.keyboard.press("Backspace");
  for (const page of [ola, kuba]) await oczekujPustki(page, naKresce(400));
  await kuba.reload();
  await oczekujPolaczenia(kuba);
  await oczekujKoloru(kuba, CZARNY, naKresce(300));
  await oczekujPustki(kuba, naKresce(400));
});

test("Ctrl+D oraz Ctrl+C i Ctrl+V tworzą przesunięte kopie, zaznaczają je, a każde cofa się jednym „Cofnij”", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  // Czerwona pionowa leży na czarnej poziomej i tak samo ma być w kopii.
  await wybierz(ola, "Ołówek");
  await narysuj(ola, 300);
  await wybierzWPanelu(ola, "Ołówek", "Czerwony");
  await przeciagnij(ola, { x: 500, y: 200 }, { x: 500, y: 400 });
  await wybierz(ola, "Zaznaczanie");
  const zaznaczOryginaly = async () => {
    await ola.mouse.click(500, 220);
    await ola.keyboard.down("Shift");
    await ola.mouse.click(350, 300);
    await ola.keyboard.up("Shift");
    await oczekujRamki(ola, { x: 250, y: 200 }, { x: 750, y: 400 });
  };
  const oryginaly = async (page: Page) => {
    await oczekujKoloru(page, CZARNY, naKresce(300).filter(({ x }) => x !== 500));
    await oczekujKoloru(page, CZERWONY, [{ x: 500, y: 220 }, { x: 500, y: 300 }]);
  };
  // Punkty, w których widać pierwszą i drugą kopię, a nie widać oryginałów ani kopii wcześniejszej.
  const PIERWSZA = { czarne: { x: 765, y: 324 }, czerwone: { x: 524, y: 420 } };
  const DRUGA = { czarne: { x: 790, y: 348 }, czerwone: { x: 548, y: 440 } };
  const kopia = async (page: Page, { czarne, czerwone }: typeof PIERWSZA) => {
    await oczekujKoloru(page, CZARNY, [czarne]);
    await oczekujKoloru(page, CZERWONY, [czerwone]);
  };
  const bezKopii = (page: Page, { czarne, czerwone }: typeof PIERWSZA) => oczekujPustki(page, [czarne, czerwone]);

  await zaznaczOryginaly();
  await ola.keyboard.press("Control+d");
  await oczekujRamki(ola, { x: 274, y: 224 }, { x: 774, y: 424 });
  for (const page of [ola, kuba]) {
    await kopia(page, PIERWSZA);
    await oryginaly(page);
    await oczekujKoloru(page, CZERWONY, [{ x: 524, y: 324 }]); // skrzyżowanie w kopii
    await oczekujKoloru(page, CZARNY, [{ x: 500, y: 324 }]); // kopia leży nad oryginałem
  }
  await cofnij(ola);
  for (const page of [ola, kuba]) {
    await bezKopii(page, PIERWSZA);
    await oryginaly(page);
  }

  await zaznaczOryginaly();
  await ola.keyboard.press("Control+c");
  await ola.keyboard.press("Control+v");
  await oczekujRamki(ola, { x: 274, y: 224 }, { x: 774, y: 424 });
  for (const page of [ola, kuba]) await kopia(page, PIERWSZA);
  await ola.keyboard.press("Control+v");
  await oczekujRamki(ola, { x: 298, y: 248 }, { x: 798, y: 448 });
  for (const page of [ola, kuba]) await kopia(page, DRUGA);

  await cofnij(ola);
  for (const page of [ola, kuba]) {
    await bezKopii(page, DRUGA);
    await kopia(page, PIERWSZA);
    await oryginaly(page);
  }
  await kuba.reload();
  await oczekujPolaczenia(kuba);
  await kopia(kuba, PIERWSZA);
  await oryginaly(kuba);
});

test("Ctrl+V po przejściu w inne miejsce tablicy wkleja na środku ekranu", async ({ page }) => {
  await tablica(page);
  await narysuj(page, 260);
  await wybierz(page, "Zaznaczanie");
  await page.mouse.click(400, 260);
  await oczekujRamkiKreski(page, 260);
  await page.keyboard.press("Control+c");
  await odejdz(page, 2000, 1500);

  // Kreska ma 500 px, więc na środku okna 1280×720 sięga od 390 do 890.
  await page.keyboard.press("Control+v");
  await oczekujRamki(page, { x: 390, y: 360 }, { x: 890, y: 360 });
  await oczekujKoloru(page, CZARNY, [{ x: 400, y: 360 }, { x: 640, y: 360 }, { x: 880, y: 360 }]);
  await page.keyboard.press("Control+v");
  await oczekujRamki(page, { x: 414, y: 384 }, { x: 914, y: 384 });

  await cofnij(page);
  await oczekujPustki(page, [{ x: 640, y: 384 }]);
  await oczekujKoloru(page, CZARNY, [{ x: 640, y: 360 }]);
});

test("Ctrl+A zaznacza tylko elementy widoczne na ekranie, także przy wybranym ołówku", async ({ page }) => {
  await tablica(page);
  await narysuj(page, 260);
  await odejdz(page, 0, 800); // kreska zostaje wczytana, ale jest nad ekranem
  await narysuj(page, 200);
  await narysuj(page, 400);

  await otworzPanel(page);
  await page.keyboard.press("Control+a");
  await oczekujRamki(page, { x: 250, y: 200 }, { x: 750, y: 400 });
  await expect(page.getByRole("button", { name: "Zaznaczanie" })).toHaveAttribute("aria-pressed", "true");
  await expect(panelRysowania(page)).toBeHidden();
  expect(await page.evaluate(() => getSelection()!.toString()), "napisy paneli nie są zaznaczone").toBe("");

  await page.keyboard.press("Delete");
  await oczekujPustki(page, [...naKresce(200), ...naKresce(400)]);
  await cofnij(page); // samo zaznaczenie nie trafia do historii
  await oczekujKoloru(page, CZARNY, [...naKresce(200), ...naKresce(400)]);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await oczekujPustki(page, [...naKresce(200), ...naKresce(400)]);

  await page.mouse.move(640, 360); // po „Cofnij” mysz stoi nad nagłówkiem, a kółko przesuwa tylko płótno
  await page.mouse.wheel(0, -800);
  await oczekujKoloru(page, CZARNY, naKresce(260));
});

test("w polu nazwy i w oknie „Zaproś” skróty należą do przeglądarki, a po wyjściu znów działają", async ({ page }) => {
  await tablica(page);
  await narysuj(page, 260);
  await narysuj(page, 400);
  await wybierz(page, "Zaznaczanie");
  await page.mouse.click(400, 260);
  await oczekujRamkiKreski(page, 260);
  await page.keyboard.press("Control+c");

  const nietkniete = async () => {
    await oczekujRamkiKreski(page, 260);
    await oczekujKoloru(page, CZARNY, [...naKresce(260), ...naKresce(400)]);
    await oczekujPustki(page, [{ x: 760, y: 284 }]); // bez kopii
  };

  await page.getByRole("button", { name: "Tablica bez nazwy", exact: true }).click();
  const pole = page.getByRole("textbox", { name: "Nazwa tablicy" });
  await pole.fill("abc");
  for (const klawisz of ["Control+a", "Control+c", "End", "Control+v"]) await page.keyboard.press(klawisz);
  await expect(pole).toHaveValue("abcabc");
  for (const klawisz of ["Backspace", "Home", "Delete", "Control+d"]) await page.keyboard.press(klawisz);
  await expect(pole).toHaveValue("bcab");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await expect(pole).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(pole).toBeHidden();
  await nietkniete();

  await page.getByRole("button", { name: "Zaproś", exact: true }).click();
  const okno = page.getByRole("dialog");
  await expect(okno).toBeVisible();
  for (const klawisz of ["Control+a", "Control+c", "Control+v", "Control+d", "Delete", "Backspace"]) {
    await page.keyboard.press(klawisz);
  }
  await page.keyboard.press("Escape");
  await expect(okno).toBeHidden();
  await nietkniete();

  await page.keyboard.press("Control+v");
  await oczekujRamki(page, { x: 274, y: 284 }, { x: 774, y: 284 });
  await page.keyboard.press("Delete");
  await oczekujPustki(page, [{ x: 760, y: 284 }]);
  await oczekujKoloru(page, CZARNY, naKresce(260));
});
