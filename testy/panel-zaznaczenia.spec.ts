/**
 * KRE-129: panel „Zaznaczenie” z przyciskami „Powiel” i „Usuń”, widoczny tylko wtedy, gdy coś jest zaznaczone.
 * Testy zakładają grupę o nazwie „Zaznaczenie” z przyciskami „Powiel” i „Usuń”. Nie potrzebują nowych data-testid.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { widok } from "./cudzy-widok";
import {
  bezKursorow,
  type Kolor,
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
  zGosciem,
} from "./dwie-osoby";
import { zamykajKartyPoTestach } from "./karta";
import type { Wycinek } from "./piksele";
import { oczekujBezRamki, oczekujRamkiKreski, ramkaZaznaczenia } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import {
  dotyk,
  dwieKlatki,
  naKresce,
  narysuj,
  otworzTablice,
  panelPrzyblizenia,
  panelRysowania,
  pasekNarzedzi,
  przeciagnij,
  przytrzymaj,
  type Punkt,
  rysowanie,
  wPanelu,
  wybierz,
} from "./tablica";
import { oczekujBrakuNachodzenia, ramka } from "./uklad";
import { liczZatwierdzenia } from "./zatwierdzenia";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];

const panel = (page: Page) => page.getByRole("group", { name: "Zaznaczenie", exact: true });
const powiel = (page: Page) => panel(page).getByRole("button", { name: "Powiel", exact: true });
const usun = (page: Page) => panel(page).getByRole("button", { name: "Usuń", exact: true });
const przyciskiPanelu = (page: Page) =>
  ["Powiel", "Na wierzch", "Pod spód", "Usuń"].map((name) => panel(page).getByRole("button", { name, exact: true }));
const zaznaczanie = (page: Page) => page.getByRole("button", { name: "Zaznaczanie", exact: true });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });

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

test.describe("telefon 390×844 z dotykiem", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  const POLE_TELEFONU: Wycinek = { x: 0, y: 200, width: 390, height: 300 };

  async function palcem(page: Page, od: Punkt, ...przez: Punkt[]) {
    const sesja = await page.context().newCDPSession(page);
    await dotyk(sesja, "touchStart", { ...od, id: 1 });
    for (const punkt of przez) {
      await dotyk(sesja, "touchMove", { ...punkt, id: 1 });
      await dwieKlatki(page);
    }
    await dotyk(sesja, "touchEnd");
    await sesja.detach();
  }

  async function rysujOlowkiem(page: Page) {
    await rysowanie(page).tap();
    await wPanelu(page, "Ołówek").tap();
    await rysowanie(page).tap();
    await expect(panelRysowania(page)).toBeHidden();
  }

  /** Ramka otacza linie od `od` do `doPunktu` z zapasem kilku pikseli. */
  async function oczekujRamkiNaTelefonie(page: Page, od: Punkt, doPunktu: Punkt) {
    await expect
      .poll(async () => {
        const r = await ramkaZaznaczenia(page, POLE_TELEFONU);
        if (!r) return "nie ma ramki";
        const odstepy = [od.x - r.x0, od.y - r.y0, r.x1 - doPunktu.x, r.y1 - doPunktu.y];
        return odstepy.every((o) => o >= 5 && o <= 12) ? "otacza" : `odstępy ramki: ${odstepy.join(", ")}`;
      })
      .toBe("otacza");
  }

  test("„Powiel” daje zaznaczone kopie obok, „Usuń” usuwa je u obu osób, a jedno „Cofnij” oddaje obie", async ({
    browser,
  }) => {
    const { ola, kuba } = await dwieOsoby(browser);
    await rysujOlowkiem(ola);
    for (const y of [300, 380]) await palcem(ola, { x: 100, y }, { x: 175, y }, { x: 250, y });
    const oryginaly = [{ x: 110, y: 300 }, { x: 180, y: 300 }, { x: 110, y: 380 }, { x: 180, y: 380 }];
    // Kopie leżą 24 px w prawo i w dół od oryginałów.
    const kopie = [{ x: 180, y: 324 }, { x: 265, y: 324 }, { x: 180, y: 404 }, { x: 265, y: 404 }];
    await oczekujKoloru(kuba, CZARNY, oryginaly);

    await zaznaczanie(ola).tap();
    await expect(panel(ola), "nic nie jest zaznaczone").toBeHidden();
    await palcem(ola, { x: 60, y: 260 }, { x: 200, y: 340 }, { x: 320, y: 430 });
    await oczekujRamkiNaTelefonie(ola, { x: 100, y: 300 }, { x: 250, y: 380 });

    await powiel(ola).tap();
    await oczekujRamkiNaTelefonie(ola, { x: 124, y: 324 }, { x: 274, y: 404 });
    for (const page of [ola, kuba]) await oczekujKoloru(page, CZARNY, [...oryginaly, ...kopie]);

    await usun(ola).tap();
    await expect(panel(ola)).toBeHidden();
    for (const page of [ola, kuba]) {
      await oczekujPustki(page, kopie);
      await oczekujKoloru(page, CZARNY, oryginaly);
    }

    await cofnij(ola).tap();
    for (const page of [ola, kuba]) await oczekujKoloru(page, CZARNY, [...oryginaly, ...kopie]);
  });

  // Przeglądarka po dotyku tworzy `click`. Nie może on trafić w przycisk, który właśnie pojawił się pod palcem.
  test("stuknięcie w kreskę leżącą w miejscu „Usuń” tylko ją zaznacza", async ({ page }) => {
    await otworzTablice(page);
    await oczekujPolaczenia(page);
    await rysujOlowkiem(page);
    const cel = { x: 274, y: 674 };
    // Końce kreski wystają spod panelu, więc jej kolor widać także po zaznaczeniu.
    await palcem(page, { x: 40, y: cel.y }, { x: 200, y: cel.y }, { x: 350, y: cel.y });
    const naKresceObok = [{ x: 55, y: cel.y }, { x: 340, y: cel.y }];
    await oczekujKoloru(page, CZARNY, naKresceObok);
    await zaznaczanie(page).tap();

    await page.touchscreen.tap(cel.x, cel.y);

    await expect(panel(page)).toBeVisible();
    const przycisk = await ramka(usun(page));
    expect(cel.x >= przycisk.x && cel.x <= przycisk.x + przycisk.width, "„Usuń” leży pod palcem w poziomie").toBe(true);
    expect(cel.y >= przycisk.y && cel.y <= przycisk.y + przycisk.height, "„Usuń” leży pod palcem w pionie").toBe(true);
    await dwieKlatki(page);
    await expect(panel(page), "element został zaznaczony").toBeVisible();
    await oczekujKoloru(page, CZARNY, naKresceObok);
  });
});

test("panel pojawia się po kliknięciu, ramce i Ctrl+A, a znika po odznaczeniu, usunięciu i zmianie narzędzia", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await wybierz(ola, "Ołówek");
  await narysuj(ola, 260);
  await oczekujKoloru(kuba, CZARNY, naKresce(260));
  await wybierz(ola, "Zaznaczanie");
  await expect(panel(ola)).toBeHidden();

  await ola.mouse.click(400, 260);
  await expect(panel(ola)).toBeVisible();
  await expect(powiel(ola)).toHaveAttribute("title", "Powiel (Ctrl+D)");
  await expect(powiel(ola)).toHaveAttribute("aria-keyshortcuts", "Control+D Meta+D");
  await expect(usun(ola)).toHaveAttribute("title", "Usuń (Delete)");
  await expect(usun(ola)).toHaveAttribute("aria-keyshortcuts", "Delete Backspace");
  await ola.mouse.click(900, 500);
  await expect(panel(ola), "po kliknięciu w puste miejsce").toBeHidden();

  await przeciagnij(ola, { x: 200, y: 200 }, { x: 800, y: 320 });
  await expect(panel(ola), "po ramce").toBeVisible();
  await ola.keyboard.press("Escape");
  await expect(panel(ola), "po Escape").toBeHidden();

  await ola.keyboard.press("Control+a");
  await expect(panel(ola), "po Ctrl+A").toBeVisible();
  await wybierz(ola, "Łapka");
  await expect(panel(ola), "po wyborze łapki").toBeHidden();

  await wybierz(ola, "Zaznaczanie");
  await ola.keyboard.press("Control+a");
  await expect(panel(ola)).toBeVisible();
  await rysowanie(ola).click();
  await expect(panelRysowania(ola)).toBeVisible();
  await expect(panel(ola), "obok panelu rysowania").toBeHidden();

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(400, 260);
  await expect(panel(ola)).toBeVisible();
  await wybierz(kuba, "Gumka");
  await przeciagnij(kuba, { x: 400, y: 235 }, { x: 400, y: 285 });
  await expect(panel(ola), "po usunięciu przez drugą osobę").toBeHidden();
});

test("klawiaturą: przytrzymany Enter powiela raz, a po „Usuń” fokus trafia na „Zaznaczanie”", async ({ page }) => {
  await tablica(page);
  await narysuj(page, 260);
  await wybierz(page, "Zaznaczanie");
  await page.keyboard.press("Control+a");
  await oczekujRamkiKreski(page, 260);

  await zaznaczanie(page).focus();
  await page.keyboard.press("Tab");
  await expect(powiel(page)).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter"); // powtórzenie przytrzymanego klawisza
  await page.keyboard.up("Enter");
  await oczekujKoloru(page, CZARNY, naKresce(284));
  await dwieKlatki(page);
  await oczekujPustki(page, naKresce(308));
  await expect(powiel(page)).toBeFocused();

  for (const przycisk of przyciskiPanelu(page).slice(1)) {
    await page.keyboard.press("Tab");
    await expect(przycisk).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await expect(zaznaczanie(page)).toBeFocused();
  await oczekujBezRamki(page);
  await oczekujPustki(page, naKresce(284));
});

test("panel ma przyciski co najmniej 44×44 px i na nic nie zachodzi w czterech oknach", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  karta.wyslij(widok(40_000, 30_000));
  await obecnosc(page).getByRole("button", { name: `Przejdź do widoku: ${nick}`, exact: true }).click();
  const wroc = page.getByRole("button", { name: "Wróć", exact: true });
  await expect(wroc).toBeVisible();
  // Po skoku tablica jest pusta, więc rysuję na niej element do zaznaczenia.
  await wybierz(page, "Ołówek");
  await narysuj(page, 300);
  await oczekujKoloru(page, CZARNY, naKresce(300));
  await wybierz(page, "Zaznaczanie");
  await page.keyboard.press("Control+a");

  const naglowekOsob = obecnosc(page).getByRole("button", { name: /^Osoby/ });
  for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    if ((await naglowekOsob.getAttribute("aria-expanded")) === "false") await naglowekOsob.click();
    await expect(naglowekOsob).toHaveAttribute("aria-expanded", "true");
    const okno = `okno ${width}×${height}`;
    for (const przycisk of przyciskiPanelu(page)) {
      const pole = await ramka(przycisk);
      expect(pole.width, `${okno}: szerokość przycisku`).toBeGreaterThanOrEqual(44);
      expect(pole.height, `${okno}: wysokość przycisku`).toBeGreaterThanOrEqual(44);
    }
    const inne = {
      "pasek narzędzi": pasekNarzedzi(page),
      "przybliżanie": panelPrzyblizenia(page),
      "„Wróć”": wroc,
      "nagłówek": page.locator("#Header"),
      "lista osób": obecnosc(page),
    };
    await oczekujBrakuNachodzenia(panel(page), inne, `${okno}: panel`);
  }
});

test("przesuwanie zaznaczenia nie odświeża paneli Reacta w czasie ruchu", async ({ page }) => {
  const zatwierdzenia = await liczZatwierdzenia(page);
  await tablica(page);
  await narysuj(page, 260);
  await page.reload(); // po odświeżeniu nic nie czeka na zapis, więc żadne renderowanie nie przyjdzie z zewnątrz
  await oczekujPolaczenia(page);
  await oczekujKoloru(page, CZARNY, naKresce(260));
  await wybierz(page, "Zaznaczanie");
  await page.mouse.click(400, 260);
  await expect(panel(page)).toBeVisible();
  expect(await zatwierdzenia(), "licznik renderowań działa").toBeGreaterThan(0);

  await przytrzymaj(page, { x: 400, y: 260 }, { x: 400, y: 290 });
  await dwieKlatki(page);
  const przed = await zatwierdzenia();
  for (const y of [320, 350, 380, 410]) {
    await page.mouse.move(400, y, { steps: 10 });
    await dwieKlatki(page);
  }
  expect(await zatwierdzenia(), "renderowania w czasie ruchu").toBe(przed);
  await page.mouse.up();
  await oczekujKoloru(page, CZARNY, naKresce(410));
  await expect(panel(page)).toBeVisible();
});
