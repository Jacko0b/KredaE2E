/**
 * Kropki w tle: leżą w stałych miejscach tablicy, skalują się z przybliżeniem, wypełniają całe okno i są pod kreskami.
 * Test poznaje je po pikselach, a na czas pomiaru ukrywa panele, żeby sięgnąć do brzegów okna. Bez nowych data-testid.
 */
import { expect, type Page, test } from "@playwright/test";
import { farba, POLE, policzPiksele, type Wycinek } from "./piksele";
import { dwieKlatki, otworzTablice, przeciagnij, wybierz } from "./tablica";

/** Przy 100% i nieprzesuniętej tablicy kropki leżą w pikselach okna podzielnych przez tyle. */
const ODSTEP = 30;

/** Zostawia na ekranie tylko płótna i to, w czym leżą. */
async function ukryjPanele(page: Page) {
  // Arkusz tworzony z kodu, bo znacznik <style> blokuje Content-Security-Policy strony.
  await page.evaluate(() => {
    const arkusz = new CSSStyleSheet();
    arkusz.replaceSync("body :not(canvas, :has(canvas)) { visibility: hidden !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, arkusz];
  });
}

type Kropka = { srodek: number; srednica: number };

/**
 * Kropki widziane wzdłuż obu osi fragmentu okna, w pikselach CSS: środki we współrzędnych okna i średnice. Piksele
 * ciemne jak kreska (do 204) pomija, a kropki przecięte brzegiem fragmentu odrzuca.
 */
async function kropki(page: Page, wycinek: Wycinek): Promise<{ x: Kropka[]; y: Kropka[] }> {
  const profile = await policzPiksele(page, wycinek, ({ width, height, data }) => {
    const x = Array.from({ length: width }, () => 0);
    const y = Array.from({ length: height }, () => 0);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] <= 204) continue;
      const kolumna = (i / 4) % width;
      const wiersz = Math.floor(i / 4 / width);
      x[kolumna] = Math.max(x[kolumna], 255 - data[i]);
      y[wiersz] = Math.max(y[wiersz], 255 - data[i]);
    }
    return { x, y };
  });

  // Kropką jest ciąg linii pikseli ciemniejszych niż połowa najciemniejszej kropki: tyle mierzy jej średnica.
  function wzdluzOsi(ciemnosc: number[], poczatek: number, dlugosc: number): Kropka[] {
    const prog = Math.max(1, ...ciemnosc) / 2;
    const skala = ciemnosc.length / dlugosc;
    const wynik: Kropka[] = [];
    for (let od = 0; od < ciemnosc.length; od++) {
      if (ciemnosc[od] < prog) continue;
      let za = od;
      while (ciemnosc[za] >= prog) za++;
      if (od > 0 && za < ciemnosc.length) {
        const czesc = ciemnosc.slice(od, za);
        const suma = czesc.reduce((a, b) => a + b, 0);
        const srodek = czesc.reduce((a, c, i) => a + c * (od + i + 0.5), 0) / suma;
        wynik.push({ srodek: poczatek + srodek / skala, srednica: (za - od) / skala });
      }
      od = za;
    }
    return wynik;
  }

  return { x: wzdluzOsi(profile.x, wycinek.x, wycinek.width), y: wzdluzOsi(profile.y, wycinek.y, wycinek.height) };
}

const odstepy = (os: Kropka[]) => os.slice(1).map((kropka, i) => kropka.srodek - os[i].srodek);

/** Różnica dwóch położeń na siatce: o ile trzeba przesunąć `a`, żeby trafić w którąś kropkę siatki przez `b`. */
function obokSiatki(a: number, b: number): number {
  const reszta = (((a - b) % ODSTEP) + ODSTEP) % ODSTEP;
  return Math.min(reszta, ODSTEP - reszta);
}

/**
 * Czeka, aż wzdłuż każdego z czterech brzegów okna będzie siatka od rogu do rogu o równych odstępach, a w niej kropka
 * w miejscu `faza` (liczona od lewego górnego rogu okna) z dokładnością do piksela.
 */
async function oczekujSiatkiPrzyBrzegach(page: Page, faza = { x: 0, y: 0 }) {
  const { width, height } = page.viewportSize()!;
  const pas = 2 * ODSTEP;
  const brzegi = [
    { nazwa: "górny", os: "x", wycinek: { x: 0, y: 0, width, height: pas } },
    { nazwa: "dolny", os: "x", wycinek: { x: 0, y: height - pas, width, height: pas } },
    { nazwa: "lewy", os: "y", wycinek: { x: 0, y: 0, width: pas, height } },
    { nazwa: "prawy", os: "y", wycinek: { x: width - pas, y: 0, width: pas, height } },
  ] as const;
  for (const { nazwa, os, wycinek } of brzegi) {
    await expect(async () => {
      const siatka = (await kropki(page, wycinek))[os];
      const dlugosc = os === "x" ? width : height;
      expect(siatka.length, `kropki przy brzegu: ${nazwa}`).toBeGreaterThan(2);
      expect(siatka[0].srodek, `pusty początek, brzeg ${nazwa}`).toBeLessThanOrEqual(ODSTEP + 1);
      expect(siatka.at(-1)!.srodek, `pusty koniec, brzeg ${nazwa}`).toBeGreaterThanOrEqual(dlugosc - ODSTEP - 1);
      for (const odstep of odstepy(siatka)) {
        expect(Math.abs(odstep - ODSTEP), `odstęp ${odstep}, brzeg ${nazwa}`).toBeLessThanOrEqual(0.25);
      }
      expect(obokSiatki(siatka[0].srodek, faza[os]), `miejsce kropek, brzeg ${nazwa}`).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5000 });
  }
}

test("po przesunięciu tablicy kropki przesuwają się o tyle samo co kreska obok nich", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 600, y: 300 }, { x: 660, y: 340 });
  await dwieKlatki(page);
  const kreska = (await farba(page))!;
  await wybierz(page, "Łapka");

  // Przesunięcie nie jest wielokrotnością odstępu, bo po takim kropki wyglądałyby tak samo.
  await przeciagnij(page, { x: 400, y: 250 }, { x: 437, y: 273 });
  await expect.poll(async () => Math.abs((await farba(page))!.x0 - kreska.x0 - 37), "kreska w poziomie").toBeLessThanOrEqual(1);
  await expect.poll(async () => Math.abs((await farba(page))!.y0 - kreska.y0 - 23), "kreska w pionie").toBeLessThanOrEqual(1);

  await ukryjPanele(page);
  await oczekujSiatkiPrzyBrzegach(page, { x: 37, y: 23 });
});

test.describe("na gęstym ekranie", () => {
  test.use({ deviceScaleFactor: 4 });

  test("odstępy i średnica kropek rosną i maleją razem z przybliżeniem", async ({ page }) => {
    await otworzTablice(page);
    const panel = page.getByRole("group", { name: "Przybliżenie" });
    const wycinek = { x: 400, y: 200, width: 250, height: 250 };

    async function sprawdz(procent: number) {
      await expect(panel.getByText(`${procent}%`, { exact: true })).toBeVisible();
      await dwieKlatki(page);
      const { x, y } = await kropki(page, wycinek);
      for (const os of [x, y]) {
        expect(os.length, `kropki przy ${procent}%`).toBeGreaterThan(2);
        for (const odstep of odstepy(os)) {
          expect(Math.abs(odstep - (ODSTEP * procent) / 100), `odstęp ${odstep} przy ${procent}%`).toBeLessThanOrEqual(0.5);
        }
        for (const { srednica } of os) {
          expect(Math.abs(srednica - (3 * procent) / 100), `średnica ${srednica} przy ${procent}%`).toBeLessThanOrEqual(0.5);
        }
      }
    }

    await sprawdz(100);
    for (let i = 0; i < 3; i++) await panel.getByRole("button", { name: "Przybliż" }).click();
    await sprawdz(200);
    for (let i = 0; i < 5; i++) await panel.getByRole("button", { name: "Oddal" }).click();
    await sprawdz(50);
  });
});

test("przy 50% na zwykłym ekranie kropki nadal widać", async ({ page }) => {
  await otworzTablice(page);
  const panel = page.getByRole("group", { name: "Przybliżenie" });
  for (let i = 0; i < 2; i++) await panel.getByRole("button", { name: "Oddal" }).click();
  await expect(panel.getByText("50%", { exact: true })).toBeVisible();

  await expect
    .poll(
      () => policzPiksele(page, POLE, ({ data }) => data.reduce((min, w, i) => (i % 4 === 0 ? Math.min(min, w) : min), 255)),
      "jasność najciemniejszego piksela kropki (255 to biel)",
    )
    .toBeLessThanOrEqual(240);
});

// Tablica sięga 100 000 000 px od początku w każdą stronę.
const DALEKO = 100_000_000;
const STRONY = [
  { strona: "w prawo", dx: DALEKO, dy: 0 },
  { strona: "w lewo", dx: -DALEKO, dy: 0 },
  { strona: "w dół", dx: 0, dy: DALEKO },
  { strona: "w górę", dx: 0, dy: -DALEKO },
];

for (const { strona, dx, dy } of STRONY) {
  test(`daleko ${strona} kropki są w swoich miejscach, mają równe odstępy i sięgają brzegów`, async ({ page }) => {
    await otworzTablice(page);
    await ukryjPanele(page);
    await page.mouse.move(640, 360);
    await page.mouse.wheel(dx, dy);

    // Widok poszedł o (dx, dy), więc kropki na ekranie o tyle samo w przeciwną stronę.
    await oczekujSiatkiPrzyBrzegach(page, { x: -dx, y: -dy });

    // Mały ruch dorysowuje tylko odsłonięte paski, które muszą pasować do przesuniętej reszty obrazu.
    await page.mouse.wheel(37, 23);
    await oczekujSiatkiPrzyBrzegach(page, { x: -dx - 37, y: -dy - 23 });
  });
}

test("po powiększeniu okna kropki sięgają nowych brzegów", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await otworzTablice(page);
  await ukryjPanele(page);
  await oczekujSiatkiPrzyBrzegach(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await oczekujSiatkiPrzyBrzegach(page);
});

test("kropki leżą pod kreskami, a nie na nich", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  // Jeden piksel w kropce (600, 300) i jeden w połowie drogi do następnej.
  const jasnosc = (x: number) => policzPiksele(page, { x, y: 300, width: 1, height: 1 }, ({ data }) => data[0]);
  await expect.poll(() => jasnosc(600), "kropka przed narysowaniem kreski").toBeLessThan(250);
  expect(await jasnosc(615), "tło między kropkami").toBe(255);

  await przeciagnij(page, { x: 570, y: 300 }, { x: 640, y: 300 });
  await expect.poll(() => jasnosc(615), "kreska").toBeLessThan(100);
  expect(Math.abs((await jasnosc(600)) - (await jasnosc(615))), "kreska nad kropką i obok niej").toBeLessThanOrEqual(2);
});
