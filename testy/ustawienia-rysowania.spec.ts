/**
 * KRE-021 (F06): paleta, własny kolor i grubość osobno dla ołówka i zakreślacza, sprawdzane w panelu i po pikselach.
 *
 * Z projektu ekranu test zakłada: w grupie „Narzędzia rysowania” suwaki (role="slider") „Grubość ołówka” i
 * „Grubość zakreślacza” z wartością w jednostkach tablicy, a po próbkach palety pole <input type="color"> z
 * aria-label="Własny kolor" w <label>, który ma aria-current="true", gdy wybrany jest kolor spoza palety.
 * Ustawienia leżą w localStorage pod kluczem „kreda.rysowanie”. Nowych data-testid nie trzeba.
 *
 * KRE-055: pasek w kolorze narzędzia na przycisku „Rysowanie”, sprawdzany po pikselach w miejscu z projektu: 24×6 px
 * razem z obwódką 1 px, na środku, 2 px pod ikoną 24×24 px, a ikona z paskiem są wyśrodkowane w przycisku 44×44 px.
 */
import { expect, type Page, test } from "@playwright/test";
import {
  CZERWONY,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { policzPiksele } from "./piksele";
import { sprzatajPoTestach } from "./serwer";
import {
  dwieKlatki,
  otworzPanel,
  otworzTablice,
  panelRysowania,
  pasekNarzedzi,
  poziomo,
  przeciagnij,
  rysowanie,
  suwakGrubosci,
  wlasnyKolor,
  wPanelu,
  wybierz,
  wybierzWPanelu,
  zamknijPanel,
} from "./tablica";
import { ramka } from "./uklad";

sprzatajPoTestach();

test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
const FIOLET: Kolor = [122, 60, 255]; // #7a3cff, spoza palety ołówka
// Zakreślacz ma krycie 40% na białym.
const ZOLTY: Kolor = [255, 238, 153];
const ROZOWY: Kolor = [255, 179, 205];
const MORSKI: Kolor = [153, 204, 204]; // #008080, spoza palety zakreślacza

/** Rysuje poziomą kreskę na wysokości `y`. Mierzone punkty (x = 500) nie leżą na kropkach tła. */
async function narysujOdcinek(page: Page, y: number) {
  const [poczatek, ...reszta] = poziomo(y, 300, 700, 400);
  await przeciagnij(page, poczatek, ...reszta);
  await dwieKlatki(page);
}

/** Kreska na wysokości `y` ma dany kolor i mniej więcej `grubosc` pikseli (przy 100% to jednostki tablicy). */
async function oczekujKreski(page: Page, y: number, kolor: Kolor, grubosc: number) {
  const wSrodku = Math.floor(grubosc / 2) - 2;
  const obok = Math.ceil(grubosc / 2) + 3;
  await oczekujKoloru(page, kolor, [y - wSrodku, y, y + wSrodku].map((py) => ({ x: 500, y: py })));
  await oczekujPustki(page, [y - obok, y + obok].map((py) => ({ x: 500, y: py })));
}

/** Kolor w środku widocznego koła „Własnego koloru”. */
async function srodekWlasnegoKoloru(page: Page) {
  const { x, y, width, height } = (await wlasnyKolor(page).boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

/** Otwarty panel pokazuje, że wybrany jest kolor spoza palety. */
async function oczekujWlasnego(page: Page, kolor: string, naEkranie: Kolor) {
  await expect(wlasnyKolor(page)).toHaveValue(kolor);
  await expect(wlasnyKolor(page).locator("..")).toHaveAttribute("aria-current", "true");
  await expect(panelRysowania(page).locator('button[aria-pressed="true"]')).toHaveCount(1); // tylko narzędzie
  await oczekujKoloru(page, naEkranie, [await srodekWlasnegoKoloru(page)]);
}

/** Otwarty panel pokazuje narzędzie z kolorem z palety i daną grubością. */
async function oczekujWPanelu(page: Page, narzedzie: "ołówka" | "zakreślacza", kolor: string, grubosc: number) {
  await expect(suwakGrubosci(page, narzedzie)).toHaveValue(String(grubosc));
  await expect(wPanelu(page, kolor)).toHaveAttribute("aria-pressed", "true");
  await expect(wlasnyKolor(page).locator("..")).not.toHaveAttribute("aria-current", "true");
}

test("kolor z palety i własny dotyczy następnych kresek, a wcześniejsze zostają", async ({ page }) => {
  await otworzTablice(page);
  await narysujOdcinek(page, 200);

  await otworzPanel(page);
  await wPanelu(page, "Czerwony").click();
  await expect(wPanelu(page, "Czerwony")).toHaveAttribute("aria-pressed", "true");
  await zamknijPanel(page);
  await narysujOdcinek(page, 290);

  await otworzPanel(page);
  await wlasnyKolor(page).fill("#7a3cff");
  await expect(panelRysowania(page), "panel zostaje po wyborze własnego koloru").toBeVisible();
  await oczekujWlasnego(page, "#7a3cff", FIOLET);
  await zamknijPanel(page);
  await narysujOdcinek(page, 380);

  await otworzPanel(page);
  await wPanelu(page, "Zakreślacz").click();
  await wlasnyKolor(page).fill("#008080");
  await oczekujWlasnego(page, "#008080", MORSKI);
  await zamknijPanel(page);
  await narysujOdcinek(page, 470);

  const oczekujWszystkich = async () => {
    await oczekujKoloru(page, CZARNY, [{ x: 500, y: 200 }]);
    await oczekujKoloru(page, CZERWONY, [{ x: 500, y: 290 }]);
    await oczekujKoloru(page, FIOLET, [{ x: 500, y: 380 }]);
    await oczekujKoloru(page, MORSKI, [{ x: 500, y: 470 }]);
  };
  await oczekujWszystkich();
  await page.reload();
  await oczekujWszystkich();
});

test("ołówek i zakreślacz pamiętają przy przełączaniu własny kolor i grubość", async ({ page }) => {
  await otworzTablice(page);
  await otworzPanel(page);
  await oczekujWPanelu(page, "ołówka", "Czarny", 3);
  await wPanelu(page, "Czerwony").click();
  await suwakGrubosci(page, "ołówka").fill("8");
  await wPanelu(page, "Zakreślacz").click();
  await oczekujWPanelu(page, "zakreślacza", "Żółty", 20);
  await suwakGrubosci(page, "zakreślacza").fill("32");

  await wPanelu(page, "Ołówek").click();
  await oczekujWPanelu(page, "ołówka", "Czerwony", 8);
  await zamknijPanel(page);
  await narysujOdcinek(page, 200);
  await oczekujKreski(page, 200, CZERWONY, 8);

  await otworzPanel(page);
  await wPanelu(page, "Zakreślacz").click();
  await oczekujWPanelu(page, "zakreślacza", "Żółty", 32);
  await zamknijPanel(page);
  await narysujOdcinek(page, 310);
  await oczekujKreski(page, 310, ZOLTY, 32);

  await otworzPanel(page);
  await wPanelu(page, "Ołówek").click();
  await oczekujWPanelu(page, "ołówka", "Czerwony", 8);
  await zamknijPanel(page);
  await narysujOdcinek(page, 420);
  await oczekujKreski(page, 420, CZERWONY, 8);
});

test("po odświeżeniu oba narzędzia mają te same ustawienia, a uszkodzone dają domyślne", async ({ page }) => {
  await otworzTablice(page);
  await otworzPanel(page);
  await wlasnyKolor(page).fill("#7a3cff");
  await suwakGrubosci(page, "ołówka").fill("8");
  await wPanelu(page, "Zakreślacz").click();
  await wPanelu(page, "Różowy").click();
  await suwakGrubosci(page, "zakreślacza").fill("32");

  await page.reload();
  await oczekujPolaczenia(page);
  await otworzPanel(page);
  await expect(wPanelu(page, "Ołówek")).toHaveAttribute("aria-pressed", "true");
  await expect(suwakGrubosci(page, "ołówka")).toHaveValue("8");
  await oczekujWlasnego(page, "#7a3cff", FIOLET);
  await zamknijPanel(page);
  await narysujOdcinek(page, 200);
  await oczekujKreski(page, 200, FIOLET, 8);

  await otworzPanel(page);
  await wPanelu(page, "Zakreślacz").click();
  await oczekujWPanelu(page, "zakreślacza", "Różowy", 32);
  await zamknijPanel(page);
  await narysujOdcinek(page, 310);
  await oczekujKreski(page, 310, ROZOWY, 32);

  await page.evaluate(() => localStorage.setItem("kreda.rysowanie", "{to nie jest JSON"));
  await page.reload();
  await oczekujPolaczenia(page);
  await otworzPanel(page);
  await oczekujWPanelu(page, "ołówka", "Czarny", 3);
  await wPanelu(page, "Zakreślacz").click();
  await oczekujWPanelu(page, "zakreślacza", "Żółty", 20);
});

test("kolor i grubość wybiera się samą klawiaturą, a kontrolki mają polskie nazwy", async ({ page }) => {
  await otworzTablice(page);
  while (!(await rysowanie(page).evaluate((e) => e === document.activeElement))) {
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Enter");

  const tabDo = async (...kolejne: ReturnType<typeof wPanelu>[]) => {
    for (const element of kolejne) {
      await page.keyboard.press("Tab");
      await expect(element).toBeFocused();
    }
  };
  const olowek = suwakGrubosci(page, "ołówka");
  await tabDo(wPanelu(page, "Ołówek"), wPanelu(page, "Zakreślacz"), olowek);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(olowek).toHaveValue("5");
  await tabDo(...["Czarny", "Czerwony"].map((nazwa) => wPanelu(page, nazwa)));
  await page.keyboard.press("Space");
  await expect(wPanelu(page, "Czerwony")).toHaveAttribute("aria-pressed", "true");
  await tabDo(...["Zielony", "Niebieski", "Pomarańczowy"].map((nazwa) => wPanelu(page, nazwa)), wlasnyKolor(page));

  await page.keyboard.press("Escape");
  await expect(panelRysowania(page)).toBeHidden();
  await narysujOdcinek(page, 310);
  await oczekujKreski(page, 310, CZERWONY, 5);

  // Ctrl+Z z fokusem na suwaku cofa kreskę, a nie jest zostawiany polu.
  await otworzPanel(page);
  await olowek.focus();
  await page.keyboard.press("Control+z");
  await oczekujPustki(page, [{ x: 500, y: 310 }]);
});

test.describe("na ekranie dotykowym", () => {
  test.use({ hasTouch: true });

  test("dotknięcie suwaka zmienia grubość", async ({ page }) => {
    await otworzTablice(page);
    await otworzPanel(page);
    const suwak = suwakGrubosci(page, "ołówka");
    const { width, height } = (await suwak.boundingBox())!;
    expect(height, "pole dotyku suwaka").toBeGreaterThanOrEqual(44);
    await suwak.tap({ position: { x: width - 4, y: height / 2 } });
    await expect(suwak).toHaveValue("20");
    await expect(panelRysowania(page)).toBeVisible();
  });
});

test("druga osoba widzi kreskę w wybranym własnym kolorze", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  for (const { page } of [ola, kuba]) await oczekujPolaczenia(page);

  await otworzPanel(ola.page);
  await wlasnyKolor(ola.page).fill("#7a3cff");
  await suwakGrubosci(ola.page, "ołówka").fill("8");
  await zamknijPanel(ola.page);
  await narysujOdcinek(ola.page, 310);

  for (const { page } of [ola, kuba]) await oczekujKreski(page, 310, FIOLET, 8);
  await kuba.page.reload();
  await oczekujKreski(kuba.page, 310, FIOLET, 8);
});

/*
 * KRE-054: każde narzędzie pamięta ostatni własny kolor. Zapis w „kreda.rysowanie” może nie mieć dla niego pola
 * (starsza wersja). Czy okno wyboru jest otwarte, mówi pseudoklasa :open pola koloru. Nowych data-testid nie trzeba.
 */
const MIETOWY: Kolor = [0, 170, 136]; // #00aa88
const BLADY_FIOLET: Kolor = [202, 177, 255]; // #7a3cff w zakreślaczu
const BIALY: Kolor = [255, 255, 255];
const CIEMNY: Kolor = [34, 34, 34]; // pierścień wybranego koloru

const oczekujOkna = (page: Page, otwarte: boolean, kiedy: string) =>
  expect.poll(() => wlasnyKolor(page).evaluate((e) => e.matches(":open")), { message: kiedy }).toBe(otwarte);

/**
 * Kliknięcie w tło panelu, nad jego przyciskami, zamyka samo okno wyboru, a panel zostaje. Escape się tu nie nadaje:
 * pole jest `:open`, zanim okno się wczyta, a Chromium gubi klawisz naciśnięty w tym czasie.
 */
async function zamknijOkno(page: Page) {
  await panelRysowania(page).click({ position: { x: 150, y: 3 } });
  await oczekujOkna(page, false, "po kliknięciu w tło panelu");
  await expect(panelRysowania(page)).toBeVisible();
}

/** Środek kółka ma dany kolor, niezależnie od tego, czy to kółko jest wybrane. */
async function oczekujSrodka(page: Page, kolor: Kolor) {
  await oczekujKoloru(page, kolor, [await srodekWlasnegoKoloru(page)]);
}

/** Pierścień wybranego koloru otacza ten element (próbka ma 28 px, pierścień sięga 19 px od jej środka). */
async function oczekujPierscienia(page: Page, element: ReturnType<typeof wPanelu>, jest: boolean) {
  const { x, y, width, height } = (await element.boundingBox())!;
  const nadProbka = { x: x + width / 2, y: y + height / 2 - 18 };
  await oczekujKoloru(page, jest ? CIEMNY : BIALY, [nadProbka]);
}

/** Wybrany jest własny kolor: zaznaczone jest tylko kółko, a z próbek żadna. */
async function oczekujWybranegoKolka(page: Page, kolor: string, naEkranie: Kolor) {
  await page.mouse.move(0, 0); // najechanie ma własny pierścień
  await oczekujWlasnego(page, kolor, naEkranie);
  await oczekujPierscienia(page, wlasnyKolor(page), true);
}

/** Wybrana jest próbka z palety, a kółko nadal pokazuje dany kolor w środku. */
async function oczekujProbkiPrzyWlasnym(page: Page, nazwa: string, srodek: Kolor) {
  await page.mouse.move(0, 0);
  await expect(wPanelu(page, nazwa)).toHaveAttribute("aria-pressed", "true");
  await expect(panelRysowania(page).locator('button[aria-pressed="true"]')).toHaveCount(2); // narzędzie i próbka
  await expect(wlasnyKolor(page).locator("..")).not.toHaveAttribute("aria-current", "true");
  await oczekujSrodka(page, srodek);
  await oczekujPierscienia(page, wPanelu(page, nazwa), true);
  await oczekujPierscienia(page, wlasnyKolor(page), false);
}

for (const szerokosc of [390, 1440]) {
  test(`własny kolor zostaje w kółku i wraca jednym kliknięciem, okno ${szerokosc} px`, async ({ page }) => {
    await page.setViewportSize({ width: szerokosc, height: 800 });
    await otworzTablice(page);
    await otworzPanel(page);

    await oczekujSrodka(page, BIALY);
    await wlasnyKolor(page).click();
    await oczekujOkna(page, true, "bez własnego koloru pierwsze kliknięcie otwiera okno");
    await zamknijOkno(page);

    await wlasnyKolor(page).fill("#00aa88");
    await wPanelu(page, "Czarny").click();
    await oczekujProbkiPrzyWlasnym(page, "Czarny", MIETOWY);
    const pole = (await wlasnyKolor(page).boundingBox())!;
    expect([pole.width, pole.height], "pole dotyku kółka").toEqual([44, 44]);
    const srodek = wlasnyKolor(page).locator("..").locator("span span");
    await expect(srodek, "obwódka środka").toHaveCSS("border-top-width", "1px");
    await expect(srodek, "obwódka środka").toHaveCSS("border-top-color", "rgb(118, 118, 118)");

    await wlasnyKolor(page).click();
    await oczekujWybranegoKolka(page, "#00aa88", MIETOWY);
    await oczekujOkna(page, false, "powrót do własnego koloru nie otwiera okna");

    await wlasnyKolor(page).click();
    await oczekujOkna(page, true, "kliknięcie wybranego kółka otwiera okno");
    await zamknijOkno(page);

    await zamknijPanel(page);
    const [poczatek, ...reszta] = poziomo(200, 100, 300, 200);
    await przeciagnij(page, poczatek, ...reszta);
    await oczekujKoloru(page, MIETOWY, [{ x: 200, y: 200 }]);
  });
}

test("klawiaturą kółko najpierw wraca do własnego koloru, a potem otwiera okno", async ({ page }) => {
  await otworzTablice(page);
  await otworzPanel(page);
  await wlasnyKolor(page).fill("#00aa88");

  for (const klawisz of ["Space", "Enter"]) {
    await wPanelu(page, "Czarny").click();
    await wlasnyKolor(page).focus();
    await page.keyboard.press(klawisz);
    await oczekujWlasnego(page, "#00aa88", MIETOWY);
    await oczekujOkna(page, false, `${klawisz}: powrót do własnego koloru nie otwiera okna`);
    await expect(wlasnyKolor(page)).toBeFocused();

    await page.keyboard.press(klawisz);
    await oczekujOkna(page, true, `${klawisz} na wybranym kółku otwiera okno`);
    await zamknijOkno(page);
  }
});

test.describe("własny kolor na ekranie dotykowym", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

  test("dotknięcie najpierw wraca do własnego koloru, a potem otwiera okno", async ({ page }) => {
    await otworzTablice(page);
    await otworzPanel(page);
    await wlasnyKolor(page).fill("#00aa88");
    await wPanelu(page, "Czarny").tap();

    await wlasnyKolor(page).tap();
    await oczekujWlasnego(page, "#00aa88", MIETOWY);
    await oczekujOkna(page, false, "powrót do własnego koloru nie otwiera okna");

    await wlasnyKolor(page).tap();
    await oczekujOkna(page, true, "dotknięcie wybranego kółka otwiera okno");
  });
});

test("ołówek i zakreślacz pamiętają osobne własne kolory, także po odświeżeniu", async ({ page }) => {
  await otworzTablice(page);
  await otworzPanel(page);
  await wlasnyKolor(page).fill("#00aa88");
  await wPanelu(page, "Czarny").click();
  await wPanelu(page, "Zakreślacz").click();
  await oczekujSrodka(page, BIALY);
  await wlasnyKolor(page).fill("#7a3cff");
  await wPanelu(page, "Różowy").click();

  await page.reload();
  await oczekujPolaczenia(page);
  await otworzPanel(page);
  await wPanelu(page, "Zakreślacz").click();
  await oczekujProbkiPrzyWlasnym(page, "Różowy", BLADY_FIOLET);
  await wPanelu(page, "Ołówek").click();
  await oczekujProbkiPrzyWlasnym(page, "Czarny", MIETOWY);
  await wlasnyKolor(page).click();
  await oczekujWybranegoKolka(page, "#00aa88", MIETOWY);
  await wPanelu(page, "Zakreślacz").click();
  await wlasnyKolor(page).click();
  await oczekujWybranegoKolka(page, "#7a3cff", BLADY_FIOLET);
});

test("zapis bez pola na własny kolor się wczytuje, a kolor spoza palety zostaje własnym", async ({ page }) => {
  await otworzTablice(page);
  await page.evaluate(() =>
    localStorage.setItem(
      "kreda.rysowanie",
      JSON.stringify({ olowek: { kolor: "#00aa88", grubosc: 80 }, zakreslacz: { kolor: "#ff4081", grubosc: 320 } }),
    ),
  );
  await page.reload();
  await oczekujPolaczenia(page);
  await otworzPanel(page);
  await expect(suwakGrubosci(page, "ołówka")).toHaveValue("8");
  await oczekujWybranegoKolka(page, "#00aa88", MIETOWY);
  await wPanelu(page, "Czarny").click();
  await oczekujProbkiPrzyWlasnym(page, "Czarny", MIETOWY);
  await wlasnyKolor(page).click();
  await oczekujWybranegoKolka(page, "#00aa88", MIETOWY);

  await wPanelu(page, "Zakreślacz").click();
  await oczekujWPanelu(page, "zakreślacza", "Różowy", 32);
  await oczekujSrodka(page, BIALY);
  await wlasnyKolor(page).click();
  await oczekujOkna(page, true, "zakreślacz nie ma jeszcze własnego koloru");
});

test("własny kolor taki jak z palety nie blokuje okna wyboru", async ({ page }) => {
  await otworzTablice(page);
  await otworzPanel(page);
  await wlasnyKolor(page).fill("#000000");
  await expect(wPanelu(page, "Czarny")).toHaveAttribute("aria-pressed", "true");
  await wlasnyKolor(page).click();
  await oczekujOkna(page, true, "własny równy wybranemu: kliknięcie otwiera okno");
});

const ZOLTY_AKTYWNY: Kolor = [255, 204, 0]; // $color-active
const OBWODKA: Kolor = [118, 118, 118]; // $color-field

type Punkty = [x: number, y: number][];

// Punkty względem lewego górnego rogu przycisku. Pasek zajmuje x od 10 do 33 i y od 32 do 37.
const WYPELNIENIE: Punkty = [[14, 33], [22, 34], [22, 35], [29, 36]];
const KRAWEDZIE: Punkty = [[14, 32], [22, 32], [29, 32], [14, 37], [22, 37], [29, 37]];
const KONCE: Punkty = [[10, 35], [33, 35]]; // zaokrąglone, więc obwódka miesza się tu z tłem
const WOKOL: Punkty = [[22, 31], [22, 39], [8, 35], [35, 35]]; // w tym przerwa między ikoną a paskiem

/** Na przycisku „Rysowanie” widać pasek w kolorze `kolor`, z obwódką, na tle przycisku `tlo`. */
async function oczekujPaska(page: Page, kolor: Kolor, kiedy: string, tlo: Kolor = ZOLTY_AKTYWNY) {
  // Mysz nad przyciskiem zmieniałaby jego tło.
  await page.mouse.move(600, 400);
  const oczekiwane = [
    ...WYPELNIENIE.map((punkt) => ({ punkt, ma: kolor })),
    ...KRAWEDZIE.map((punkt) => ({ punkt, ma: OBWODKA })),
    ...KONCE.map((punkt) => ({ punkt, ma: OBWODKA, luz: 30 })),
    ...WOKOL.map((punkt) => ({ punkt, ma: tlo })),
  ];
  await expect
    .poll(async () => {
      const { x, y } = await ramka(rysowanie(page));
      const piksele = await policzPiksele(
        page,
        { x, y, width: 44, height: 44 },
        ({ width, data }, punkty: Punkty) =>
          punkty.map(([px, py]) => [...data.slice(4 * (py * width + px), 4 * (py * width + px) + 3)]),
        oczekiwane.map(({ punkt }) => punkt),
      );
      // Zwraca tylko niezgodne punkty, żeby z błędu było widać, gdzie i co jest zamiast oczekiwanego koloru.
      return oczekiwane.flatMap(({ punkt, ma, luz = 2 }: { punkt: Punkty[number]; ma: Kolor; luz?: number }, i) =>
        ma.every((skladowa, j) => Math.abs(skladowa - piksele[i][j]) <= luz) ? [] : [{ punkt, ma, jest: piksele[i] }],
      );
    }, `pasek na „Rysowaniu”: ${kiedy}`)
    .toEqual([]);
}

test("„Rysowanie” pokazuje wybrany kolor po zamknięciu panelu i po odświeżeniu", async ({ page }) => {
  await otworzTablice(page);
  await oczekujPaska(page, CZARNY, "na początku");

  await wybierzWPanelu(page, "Czerwony");
  await oczekujPaska(page, CZERWONY, "po wyborze czerwonego");
  await expect(rysowanie(page)).toHaveAccessibleName("Rysowanie");

  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujPaska(page, CZERWONY, "po odświeżeniu");
});

test("pasek na „Rysowaniu” ma kolor zakreślacza, także gdy wybrana jest gumka lub łapka", async ({ page }) => {
  await otworzTablice(page);
  await wybierzWPanelu(page, "Czerwony");
  await wybierz(page, "Zakreślacz");
  await expect(rysowanie(page).locator("img")).toHaveAttribute("src", "/zakreslacz.svg");
  await oczekujPaska(page, ZOLTY, "po wyborze zakreślacza");

  for (const narzedzie of ["Gumka", "Łapka"] as const) {
    await wybierz(page, narzedzie);
    await oczekujPaska(page, ZOLTY, `wybrane: ${narzedzie}`, BIALY);
  }
});

test("biały i żółty pasek mają obwódkę na aktywnym i nieaktywnym „Rysowaniu”", async ({ page }) => {
  await otworzTablice(page);
  for (const [zapis, kolor] of [["#ffffff", BIALY], ["#ffcc00", ZOLTY_AKTYWNY]] as const) {
    await otworzPanel(page);
    await wlasnyKolor(page).fill(zapis);
    await zamknijPanel(page);
    await oczekujPaska(page, kolor, `${zapis} na aktywnym`);
    await wybierz(page, "Łapka");
    await oczekujPaska(page, kolor, `${zapis} na nieaktywnym`, BIALY);
  }
});

for (const [width, height, szerokoscPaska, wysokoscPaska] of [
  [390, 844, 336, 60],
  [820, 1180, 60, 336],
  [1440, 900, 60, 336],
]) {
  test(`w oknie ${width}×${height} pasek koloru nie powiększa przycisku ani paska narzędzi`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await otworzTablice(page);
    await oczekujPaska(page, CZARNY, "widoczny");
    expect(await ramka(rysowanie(page))).toMatchObject({ width: 44, height: 44 });
    expect(await ramka(pasekNarzedzi(page))).toMatchObject({ width: szerokoscPaska, height: wysokoscPaska });
  });
}
