/**
 * KRE-087: panel osób. Kolory i „to Ty”, zapraszanie i usuwanie przez właściciela, zwijanie, stan połączenia
 * i komunikat o niezapisanej zmianie poza listą oraz położenie obok panelu rysowania.
 *
 * Z projektu ekranu testy zakładają: obszar „Osoby”, w nim przycisk nagłówka „Osoby: N” z aria-expanded, wiersze listy
 * (ja pierwsza osoba), przyciski „Usuń: nick” i „Zaproś osobę”. Kółko z kolorem osoby ma data-testid="kolor-osoby",
 * a kolor jest jego tłem.
 */
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import {
  obecnosc,
  oczekujPolaczenia,
  przygotujRozlaczenie,
  stan,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { sprzatajPoTestach } from "./serwer";
import { narysuj, otworzPanel, otworzTablice, panelRysowania, wybierz } from "./tablica";
import { ramka } from "./uklad";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a w testach działają nawet trzy przeglądarki.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const naglowek = (page: Page) => obecnosc(page).getByRole("button", { name: /^Osoby/ });
const wiersze = (page: Page) => obecnosc(page).getByRole("listitem");
const widoczneWiersze = (page: Page) => wiersze(page).filter({ visible: true });
const wiersz = (page: Page, nick: string) => wiersze(page).filter({ hasText: nick });
const zaprosOsobe = (page: Page) => obecnosc(page).getByRole("button", { name: "Zaproś osobę" });
const usun = (miejsce: Locator) => miejsce.getByRole("button", { name: /^Usuń/ });

const kolor = (page: Page, nick: string) =>
  wiersz(page, nick).getByTestId("kolor-osoby").evaluate((e) => getComputedStyle(e).backgroundColor);

/** Właściciel i zaproszone osoby, wszyscy na tej samej tablicy i widzący się nawzajem. */
async function razem(browser: Browser, goscie: number) {
  const pierwsza = await wlasciciel(browser);
  const osoby = [pierwsza];
  for (let i = 0; i < goscie; i++) osoby.push({ ...pierwsza, ...(await zaproszona(browser, pierwsza)) });
  for (const { page } of osoby) {
    await oczekujPolaczenia(page);
    await expect(wiersze(page)).toHaveCount(osoby.length);
  }
  return osoby;
}

test("każda obecna osoba ma w panelu nick i własny kolor, ten sam u wszystkich, a przy mnie jest „to Ty”", async ({ browser }) => {
  const osoby = await razem(browser, 2);
  const nicki = osoby.map((o) => o.nick);
  // Druga karta tej samej osoby nie dodaje wiersza.
  const druga = await osoby[0].page.context().newPage();
  await druga.goto(`/tablica/${osoby[0].id}`);
  await oczekujPolaczenia(druga);

  const widoki = [...osoby, { page: druga, nick: osoby[0].nick }];
  const kolory: string[][] = [];
  for (const { page, nick: moj } of widoki) {
    await expect(wiersze(page)).toHaveCount(3);
    await expect(naglowek(page)).toHaveAccessibleName("Osoby: 3");
    await expect(wiersze(page).first()).toContainText(moj);
    await expect(wiersze(page).first()).toContainText("to Ty");
    await expect(obecnosc(page).getByText("to Ty")).toHaveCount(1);
    for (const nick of nicki) {
      await expect(wiersz(page, nick)).toBeVisible();
      await expect(wiersz(page, nick).getByTestId("kolor-osoby")).toBeVisible();
    }
    kolory.push(await Promise.all(nicki.map((nick) => kolor(page, nick))));
  }

  expect(new Set(kolory[0]).size, `różne kolory: ${kolory[0].join("; ")}`).toBe(3);
  expect(kolory[0], "kolor nie jest przezroczysty").not.toContain("rgba(0, 0, 0, 0)");
  for (const u of kolory) expect(u, "te same kolory u wszystkich").toEqual(kolory[0]);
});

test("właściciel z panelu otwiera zapraszanie i usuwa osobę po potwierdzeniu, a członek nie ma tych przycisków", async ({ browser }) => {
  const [ola, kuba] = await razem(browser, 1);

  await expect(wiersz(kuba.page, ola.nick)).toBeVisible();
  await expect(usun(obecnosc(kuba.page))).toHaveCount(0);
  await expect(zaprosOsobe(kuba.page)).toHaveCount(0);
  await expect(kuba.page.getByRole("button", { name: /^Zaproś/ })).toHaveCount(0);

  await zaprosOsobe(ola.page).click();
  const okno = ola.page.getByRole("dialog");
  await expect(okno.getByRole("heading", { name: "Zaproś na tablicę" })).toBeVisible();
  await ola.page.keyboard.press("Escape");
  await expect(okno).toBeHidden();
  await expect(zaprosOsobe(ola.page)).toBeFocused();

  await expect(usun(wiersz(ola.page, ola.nick)), "siebie właściciel nie usuwa").toHaveCount(0);
  const wierszKuby = wiersz(ola.page, kuba.nick);
  await usun(wierszKuby).click();
  await expect(wierszKuby).toContainText("Usunąć tę osobę?");
  const anuluj = wierszKuby.getByRole("button", { name: /^Anuluj/ });
  await expect(anuluj).toBeFocused();
  await anuluj.click();
  await expect(wierszKuby).not.toContainText("Usunąć tę osobę?");
  await expect(wiersze(ola.page)).toHaveCount(2);

  await usun(wierszKuby).click();
  await usun(wierszKuby).click();
  await expect(wiersze(ola.page)).toHaveCount(1);
  await expect(kuba.page.getByRole("heading", { name: "Nie masz już dostępu do tej tablicy" })).toBeVisible();
  await expect(naglowek(ola.page)).toBeFocused();
});

async function oczekujZwinietego(page: Page) {
  await expect(naglowek(page)).toHaveAttribute("aria-expanded", "false");
  await expect(widoczneWiersze(page)).toHaveCount(0);
}

async function oczekujRozwinietego(page: Page) {
  await expect(naglowek(page)).toHaveAttribute("aria-expanded", "true");
  await expect(widoczneWiersze(page)).toHaveCount(1);
}

test("panel zwija się i rozwija myszą i klawiaturą, a brak połączenia widać także po zwinięciu", async ({ page }) => {
  const rozlacz = await przygotujRozlaczenie(page);
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await oczekujRozwinietego(page);

  await naglowek(page).click();
  await oczekujZwinietego(page);
  await naglowek(page).click();
  await oczekujRozwinietego(page);

  await naglowek(page).focus();
  for (const klawisz of ["Enter", "Space"]) {
    await page.keyboard.press(klawisz);
    await oczekujZwinietego(page);
    await page.keyboard.press(klawisz);
    await oczekujRozwinietego(page);
    await expect(naglowek(page)).toBeFocused();
  }

  await naglowek(page).click();
  await oczekujZwinietego(page);
  await rozlacz();
  await expect(stan(page)).toHaveText("Rozłączono");
  await expect(stan(page)).toBeInViewport({ ratio: 1 });
  await expect(obecnosc(page).getByRole("button", { name: "Połącz ponownie" })).toBeInViewport({ ratio: 1 });
  await oczekujZwinietego(page);
});

test("wczytywanie rysunku widać także przy zwiniętym panelu", async ({ page }) => {
  // Kawałki nie dochodzą do strony, więc wczytywanie trwa.
  await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
    const serwer = strona.connectToServer();
    serwer.onMessage((tekst) => {
      if (JSON.parse(tekst.toString()).typ !== "kawalek") strona.send(tekst);
    });
  });
  await otworzTablice(page);
  await oczekujPolaczenia(page);

  await naglowek(page).click();
  await oczekujZwinietego(page);
  await expect(obecnosc(page).getByText("Wczytuję rysunek…", { exact: true })).toBeInViewport({ ratio: 1 });
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 } });

  test("panel zwija się i rozwija stuknięciem", async ({ page }) => {
    await otworzTablice(page);
    await oczekujPolaczenia(page);
    await oczekujRozwinietego(page);

    await naglowek(page).tap();
    await oczekujZwinietego(page);
    await naglowek(page).tap();
    await oczekujRozwinietego(page);
  });
});

/**
 * Otwiera tablicę z komunikatem o niezapisanej zmianie. Serwer nie dostaje zmian: pośrednik sam je odrzuca.
 * Zwraca komunikat i funkcję, która rozłącza tak jak serwer kodem 1008.
 */
async function zOdrzuconaZmiana(page: Page) {
  let rozlacz = async () => {};
  await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
    const serwer = strona.connectToServer();
    rozlacz = () => strona.close({ code: 1008 });
    strona.onMessage((tekst) => {
      const { typ, id } = JSON.parse(tekst.toString());
      if (typ === "zmiana") strona.send(JSON.stringify({ typ: "blad", id, powod: "odmowa w teście" }));
      else serwer.send(tekst);
    });
  });
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 400);

  const komunikat = obecnosc(page).getByRole("alert");
  await expect(komunikat).toContainText("Nie udało się zapisać ostatniej zmiany.");
  return { komunikat, rozlacz: () => rozlacz() };
}

test("komunikat o niezapisanej zmianie stoi osobno pod listą osób i zostaje po zwinięciu", async ({ page }) => {
  const { komunikat } = await zOdrzuconaZmiana(page);
  await oczekujRozwinietego(page);
  await expect(obecnosc(page).getByRole("list").getByRole("alert")).toHaveCount(0);
  const lista = await ramka(obecnosc(page).getByRole("list"));
  expect((await ramka(komunikat)).y - (lista.y + lista.height), "odstęp pod listą").toBeGreaterThanOrEqual(8);

  await naglowek(page).click();
  await oczekujZwinietego(page);
  await expect(komunikat).toBeInViewport({ ratio: 1 });
});

/** Większy z odstępów w poziomie i w pionie. Ujemny znaczy, że elementy nachodzą na siebie. */
async function odstep(a: Locator, b: Locator) {
  const [p, q] = [await ramka(a), await ramka(b)];
  return Math.max(
    q.x - (p.x + p.width),
    p.x - (q.x + q.width),
    q.y - (p.y + p.height),
    p.y - (q.y + q.height),
  );
}

// Mały tablet, telefon poziomo i niskie okno, w którym przybliżanie stoi nad paskiem, więc panel rysowania leży wyżej.
for (const [width, height] of [[600, 844], [667, 375], [600, 400]]) {
  test(`w oknie ${width}×${height} panel osób ma odstęp od panelu rysowania`, async ({ browser }) => {
    const rozlacz: { teraz?: () => Promise<void> } = {};
    const ola = await wlasciciel(browser, {}, async (page) => {
      rozlacz.teraz = await przygotujRozlaczenie(page);
    });
    await zaproszona(browser, ola);
    await zaproszona(browser, ola);
    const { page } = ola;
    await page.setViewportSize({ width, height });
    await page.reload();
    await oczekujPolaczenia(page);
    await expect(naglowek(page)).toHaveAccessibleName("Osoby: 3");
    await otworzPanel(page);

    const sprawdz = async (kiedy: string) => {
      await expect(panelRysowania(page), "panel rysowania nadal otwarty").toBeVisible();
      await expect(obecnosc(page)).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() => odstep(obecnosc(page), panelRysowania(page)), { message: `odstęp ${kiedy}` })
        .toBeGreaterThanOrEqual(8);
    };

    if ((await naglowek(page).getAttribute("aria-expanded")) === "false") await naglowek(page).click();
    await expect(widoczneWiersze(page)).toHaveCount(3);
    await sprawdz("przy rozwiniętym panelu");

    await naglowek(page).click();
    await oczekujZwinietego(page);
    await rozlacz.teraz!();
    await expect(stan(page)).toHaveText("Rozłączono");
    await expect(obecnosc(page).getByRole("button", { name: "Połącz ponownie" })).toBeInViewport({ ratio: 1 });
    await sprawdz("po rozłączeniu");
  });
}

for (const [width, height] of [[667, 375], [844, 390], [640, 360]]) {
  test(`w oknie ${width}×${height} po nieudanym usunięciu widać przyciski pytania i fokus w nim zostaje`, async ({ browser }) => {
    const [ola, kuba] = await razem(browser, 1);
    const { page } = ola;
    await page.route(/\/czlonkowie\//, (zadanie) => zadanie.abort());
    await page.setViewportSize({ width, height });
    await page.reload();
    await oczekujPolaczenia(page);
    await otworzPanel(page);
    await naglowek(page).click();

    const wierszKuby = wiersz(page, kuba.nick);
    await usun(wierszKuby).click();
    await usun(wierszKuby).click();
    await expect(obecnosc(page).getByRole("alert")).toContainText("Nie udało się usunąć osoby.");
    await expect(usun(wierszKuby)).toBeFocused();
    await expect(usun(wierszKuby)).toBeInViewport({ ratio: 1 });
    await expect(wierszKuby.getByRole("button", { name: /^Anuluj/ })).toBeInViewport({ ratio: 1 });
    await expect.poll(() => odstep(obecnosc(page), panelRysowania(page))).toBeGreaterThanOrEqual(8);
  });
}

// Oba kłopoty naraz zajmują najwięcej miejsca. Mierzone są karta i komunikat, bo mogą wystawać poza obszar „Osoby”.
test("odrzucona zmiana i rozłączenie naraz mieszczą się nad panelem rysowania także w małym oknie", async ({ page }) => {
  const { komunikat, rozlacz } = await zOdrzuconaZmiana(page);
  await otworzPanel(page);
  await rozlacz();
  await expect(stan(page)).toHaveText("Rozłączono");
  const polacz = obecnosc(page).getByRole("button", { name: "Połącz ponownie" });

  for (const rozwiniety of ["true", "false"]) {
    if ((await naglowek(page).getAttribute("aria-expanded")) !== rozwiniety) await naglowek(page).click();
    for (const [width, height] of [[667, 375], [640, 360], [560, 432], [844, 390], [320, 568], [600, 844]]) {
      await page.setViewportSize({ width, height });
      for (const [nazwa, element] of Object.entries({ komunikat, polacz })) {
        const kiedy = `${nazwa}, ${width}×${height}, rozwinięty: ${rozwiniety}`;
        await expect(element, kiedy).toBeInViewport({ ratio: 1 });
        await expect.poll(() => odstep(element, panelRysowania(page)), { message: kiedy }).toBeGreaterThanOrEqual(8);
      }
      expect(await odstep(polacz, komunikat), "karta i komunikat nie nachodzą na siebie").toBeGreaterThanOrEqual(8);
    }
  }
});
