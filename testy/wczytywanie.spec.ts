/**
 * Dopisek „Wczytuję rysunek…” w panelu „Osoby”: widać go, gdy widoczne kawałki nie przychodzą dłużej niż 400 ms.
 * Pośrednik WebSocketu wstrzymuje odpowiedzi serwera, a zegar strony stoi i rusza tylko przez `runFor`, więc wynik
 * nie zależy od szybkości komputera. Bez nowych data-testid: czytnik ekranu dostaje dopisek z obszaru aria-live="polite",
 * który jest w panelu zawsze.
 */
import { expect, type Page, test } from "@playwright/test";
import { obecnosc, oczekujPolaczenia, pikselW, stan } from "./dwie-osoby";
import { otworzPanel, otworzTablice, panelPrzyblizenia, panelRysowania, pasekNarzedzi, przeciagnij, type Punkt } from "./tablica";
import { oczekujBrakuNachodzenia, oczekujWSrodku, ramka } from "./uklad";

const DOPISEK = "Wczytuję rysunek…";

/**
 * Wywołaj przed otwarciem tablicy. Po `wstrzymaj()` pierwszy `kawalek` i wszystko po nim czeka w kolejce, bo serwer
 * nie zmienia kolejności wiadomości.
 */
async function przygotujPosrednika(page: Page) {
  let wstrzymuj = false;
  let kolejka: { typ: string; tekst: string }[] = [];
  let doStrony = (_: string) => {};
  let zapisane = 0;
  await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
    const serwer = strona.connectToServer();
    kolejka = [];
    doStrony = (tekst) => strona.send(tekst);
    serwer.onMessage((dane) => {
      const tekst = dane.toString();
      const { typ } = JSON.parse(tekst);
      if (typ === "potwierdzenie") zapisane++;
      if (kolejka.length > 0 || (wstrzymuj && typ === "kawalek")) kolejka.push({ typ, tekst });
      else strona.send(tekst);
    });
  });
  const wstrzymaneKawalki = () => kolejka.filter(({ typ }) => typ === "kawalek").length;

  return {
    zapisane: () => zapisane,
    wstrzymaj: () => (wstrzymuj = true),
    /** Oddaje po kolei wiadomości aż do `ile`-tego kawałka włącznie. Reszta dalej czeka. */
    async oddajKawalki(ile: number) {
      await expect.poll(wstrzymaneKawalki, "wstrzymane kawałki").toBeGreaterThan(ile);
      while (ile > 0) {
        const { typ, tekst } = kolejka.shift()!;
        doStrony(tekst);
        if (typ === "kawalek") ile--;
      }
    },
    oddajWszystko() {
      wstrzymuj = false;
      for (const { tekst } of kolejka.splice(0)) doStrony(tekst);
    },
    czekajNaWstrzymane: () => expect.poll(wstrzymaneKawalki, "wstrzymane kawałki").toBeGreaterThan(0),
  };
}

/** Od tej chwili czas na stronie płynie tylko przez `page.clock.runFor`, także po przeładowaniu. */
async function zatrzymajZegar(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

/** Zapamiętuje, czy dopisek choć przez chwilę był na stronie. */
async function sledzDopisek(page: Page) {
  await page.addInitScript((tekst) => {
    new MutationObserver(() => {
      if (document.body?.textContent?.includes(tekst)) (window as unknown as { byl: boolean }).byl = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, DOPISEK);
  return () => page.evaluate(() => (window as unknown as { byl?: boolean }).byl ?? false);
}

/** Czeka, aż w punkcie będzie ciemna kreska. Przy stojącym zegarze płótno rysuje się dopiero po upływie klatki. */
async function oczekujKreski(page: Page, punkt: Punkt) {
  await page.clock.runFor(20);
  await expect.poll(async () => Math.max(...(await pikselW(page, punkt))), `kreska w ${punkt.x},${punkt.y}`).toBeLessThan(150);
}

const narysuj = (page: Page, y: number) => przeciagnij(page, { x: 150, y }, { x: 300, y });

/** Tablica z jedną zapisaną kreską na wysokości 300. */
async function tablicaZKreska(page: Page) {
  const posrednik = await przygotujPosrednika(page);
  await page.clock.install();
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await narysuj(page, 300);
  await expect.poll(posrednik.zapisane, "kreska zapisana").toBe(1);
  return posrednik;
}

const dopisek = (page: Page) => obecnosc(page).getByText(DOPISEK, { exact: true });

// Przy 100% kawałek ma 1024 piksele, a nowa tablica zaczyna się w lewym górnym rogu okna.
const OKNA = [
  { width: 390, height: 844, widoczne: 1 },
  { width: 820, height: 1180, widoczne: 2 },
  { width: 1440, height: 900, widoczne: 2 },
];

for (const { width, height, widoczne } of OKNA) {
  test(`w oknie ${width}×${height} dopisek o wczytywaniu jest od 400 ms do ostatniego widocznego kawałka`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const posrednik = await tablicaZKreska(page);
    await zatrzymajZegar(page);
    posrednik.wstrzymaj();
    await page.reload();
    await oczekujPolaczenia(page);
    await posrednik.czekajNaWstrzymane();
    // Panel ma też obszary z innymi komunikatami, a nazwy nie ma żaden.
    const obszaryCzytnika = obecnosc(page).locator('[aria-live="polite"]');
    const przedDopiskiem = await obszaryCzytnika.count();

    await page.clock.runFor(350);
    await expect(dopisek(page), "przed upływem 400 ms").toBeHidden();
    await page.clock.runFor(100);
    await expect(dopisek(page)).toBeVisible();
    await expect(obszaryCzytnika.filter({ hasText: DOPISEK })).toHaveText(DOPISEK);
    await expect(obszaryCzytnika, "obszar dla czytnika był już przed dopiskiem").toHaveCount(przedDopiskiem);
    await expect(stan(page)).toHaveText("Połączono");

    await otworzPanel(page);
    const panel = obecnosc(page);
    const ramkaPanelu = await ramka(panel);
    oczekujWSrodku(ramkaPanelu, { x: 0, y: 0, width, height }, "panel w oknie");
    oczekujWSrodku(await ramka(dopisek(page)), ramkaPanelu, "dopisek w panelu");
    const inne = {
      "panel rysowania": panelRysowania(page),
      "pasek narzędzi": pasekNarzedzi(page),
      "panel przybliżania": panelPrzyblizenia(page),
    };
    await oczekujBrakuNachodzenia(panel, inne, "„Osoby”");
    await page.keyboard.press("Escape");
    await expect(panelRysowania(page)).toBeHidden();

    await narysuj(page, 400);
    await oczekujKreski(page, { x: 225, y: 400 });

    if (widoczne > 1) {
      await posrednik.oddajKawalki(widoczne - 1);
      await oczekujKreski(page, { x: 225, y: 300 });
      await expect(dopisek(page), "brakuje jeszcze widocznego kawałka").toBeVisible();
    }
    await posrednik.oddajKawalki(1);
    await expect(dopisek(page), "brakuje już tylko zapasu").toBeHidden();
    await page.clock.runFor(1000);
    await expect(dopisek(page), "sam zapas go nie przywraca").toBeHidden();

    posrednik.oddajWszystko();
    await oczekujKreski(page, { x: 225, y: 300 });
    await oczekujKreski(page, { x: 225, y: 400 });
  });
}

test("dopisek o wczytywaniu nie pojawia się, gdy widoczne kawałki przychodzą od razu, a brakuje tylko zapasu", async ({ page }) => {
  const byl = await sledzDopisek(page);
  const posrednik = await tablicaZKreska(page);
  await zatrzymajZegar(page);
  posrednik.wstrzymaj();
  await page.reload();
  await oczekujPolaczenia(page);
  await posrednik.oddajKawalki(2); // okno 1280×720 pokazuje dwa kawałki
  await oczekujKreski(page, { x: 225, y: 300 });

  await page.clock.runFor(1000);
  await expect(dopisek(page)).toBeHidden();
  expect(await byl(), "dopisek mignął").toBe(false);
});

test("na pustej tablicy z szybkim łączem dopisek o wczytywaniu się nie pojawia", async ({ page }) => {
  const byl = await sledzDopisek(page);
  const posrednik = await przygotujPosrednika(page);
  await page.clock.install();
  await otworzTablice(page);
  await zatrzymajZegar(page);
  posrednik.wstrzymaj();
  await page.reload();
  await oczekujPolaczenia(page);
  await posrednik.czekajNaWstrzymane();
  posrednik.oddajWszystko();

  await page.clock.runFor(1000);
  await expect(dopisek(page)).toBeHidden();
  expect(await byl(), "dopisek mignął").toBe(false);
});

test("po przesunięciu na niewczytany fragment widać dopisek o wczytywaniu i można rysować", async ({ page }) => {
  const posrednik = await tablicaZKreska(page);
  await zatrzymajZegar(page);
  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujKreski(page, { x: 225, y: 300 });
  await page.clock.runFor(1000);
  await expect(dopisek(page)).toBeHidden();

  /** Przesuwa tablicę gładzikiem i czeka, aż strona dostanie zdarzenie. */
  const przesun = async (dx: number) => {
    const zdarzenie = page.evaluate(() => new Promise<void>((gotowe) => window.addEventListener("wheel", () => gotowe(), { once: true })));
    await page.evaluate(() => {}); // nasłuch jest już założony
    await page.mouse.wheel(dx, 0);
    await zdarzenie;
  };
  posrednik.wstrzymaj();
  await page.mouse.move(600, 300);
  await przesun(4000); // dalej niż rząd zapasu
  await page.clock.runFor(350);
  await expect(dopisek(page), "przed upływem 400 ms").toBeHidden();
  await page.clock.runFor(100);
  await expect(dopisek(page)).toBeVisible();

  await narysuj(page, 400);
  await oczekujKreski(page, { x: 225, y: 400 });

  await przesun(-4000);
  await expect(dopisek(page), "na wczytanym fragmencie").toBeHidden();
  await oczekujKreski(page, { x: 225, y: 300 });

  await przesun(4000);
  await page.clock.runFor(500);
  await expect(dopisek(page)).toBeVisible();
  posrednik.oddajWszystko();
  await expect(dopisek(page)).toBeHidden();
  await oczekujKreski(page, { x: 225, y: 400 });
});
