/**
 * KRE-114: właściciel odróżnia na liście osób podobne nicki, a szersza lista nie psuje przycisków w wierszu, nie
 * zasłania nagłówka, „Zaproś” ani panelu rysowania i daje się przewinąć do końca.
 */
import { randomUUID } from "node:crypto";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { widok } from "./cudzy-widok";
import {
  dolaczGoscia,
  obecnosc,
  oczekujPolaczenia,
  przygotujRozlaczenie,
  stan,
  wlasciciel,
  zapytaj,
  zaproszona,
} from "./dwie-osoby";
import { zamykajKartyPoTestach } from "./karta";
import { sprzatajPoTestach } from "./serwer";
import { otworzPanel, panelRysowania } from "./tablica";
import { oczekujBrakuNachodzenia, oczekujWSrodku, ramka } from "./uklad";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a okien do sprawdzenia jest kilka.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const naglowek = (page: Page) => obecnosc(page).getByRole("button", { name: /^Osoby/ });
const wiersze = (page: Page) => obecnosc(page).getByRole("listitem");
const wiersz = (page: Page, nick: string) => wiersze(page).filter({ hasText: nick });
const napisNicku = (page: Page, nick: string) => wiersz(page, nick).getByText(nick, { exact: true });

/** Nicki szerokie jak „Aleksandra_Nowak” i „Aleksandra_Wisniewska”, inne w każdym teście, bo konto zostaje w bazie. */
function podobneNicki() {
  const los = randomUUID().replaceAll("-", "");
  return { krotki: `Aleksandra_N${los.slice(0, 4)}`, dlugi: `Aleksandra_Wisni${los.slice(4, 10)}` };
}

/** Właściciel na tablicy z długą nazwą (nagłówek ma wtedy pełną szerokość) i dwie osoby o podobnych nickach. */
async function zPodobnymi(browser: Browser, przygotuj?: (page: Page) => Promise<unknown>) {
  const ola = await wlasciciel(browser, {}, przygotuj);
  await zapytaj(ola.page, "PATCH", `/api/tablice/${ola.id}`, { nazwa: "Plan remontu kuchni i łazienki na wiosnę" });
  const nicki = podobneNicki();
  for (const nick of Object.values(nicki)) await zaproszona(browser, ola, { nick });
  return { page: ola.page, ...nicki };
}

/** Otwiera tablicę od nowa w oknie tej wielkości i rozwija listę, jeśli w nim zaczyna zwinięta. */
async function wOknie(page: Page, width: number, height: number, osoby: number) {
  await page.setViewportSize({ width, height });
  await page.reload();
  await oczekujPolaczenia(page);
  await expect(naglowek(page)).toHaveAccessibleName(`Osoby: ${osoby}`);
  if ((await naglowek(page).getAttribute("aria-expanded")) === "false") await naglowek(page).click();
  await expect(wiersze(page)).toHaveCount(osoby);
  // Przyciski przy osobie pojawiają się, gdy przyjdzie jej widok, i dopiero wtedy wiersz ma docelowy układ.
  await expect(obecnosc(page).getByRole("button", { name: /^Podążaj za:/ })).toHaveCount(osoby - 1);
}

/** To, co człowiek czyta: cały nick albo jego początek z wielokropkiem, tyle, ile mieści się w polu. */
const widocznyNapis = (nick: Locator) =>
  nick.evaluate((pole) => {
    const tekst = pole.textContent!;
    if (pole.scrollWidth <= pole.clientWidth) return tekst;
    const plotno = document.createElement("canvas").getContext("2d")!;
    plotno.font = getComputedStyle(pole).font;
    const miejsce = pole.getBoundingClientRect().width - plotno.measureText("…").width;
    const poczatek = document.createRange();
    poczatek.setStart(pole.firstChild!, 0);
    let ile = 0;
    while (ile < tekst.length) {
      poczatek.setEnd(pole.firstChild!, ile + 1);
      if (poczatek.getBoundingClientRect().width > miejsce) break;
      ile++;
    }
    return `${tekst.slice(0, ile)}…`;
  });

test("właściciel odróżnia podobne nicki, a nick do 16 znaków widzi w całości", async ({ browser }) => {
  const { page, krotki, dlugi } = await zPodobnymi(browser);

  for (const [width, height] of [[390, 844], [820, 1180], [1440, 900], [844, 390]]) {
    await wOknie(page, width, height, 3);
    const okno = `okno ${width}×${height}`;
    const napisy = [await widocznyNapis(napisNicku(page, krotki)), await widocznyNapis(napisNicku(page, dlugi))];
    expect.soft(napisy[0], `${okno}: dwa różne napisy`).not.toBe(napisy[1]);
    // W niskim oknie 844×390 wystarczy, że nicki da się odróżnić.
    if (height !== 390) expect.soft(napisy[0], `${okno}: cały nick 16 znaków`).toBe(krotki);
  }
});

test("strzałka, oko i „×” mają pole dotyku 44 px i nie nachodzą na nick ani na siebie", async ({ browser }) => {
  const { page, krotki, dlugi } = await zPodobnymi(browser);

  for (const [width, height] of [[320, 640], [390, 844], [600, 800], [820, 1180], [844, 390], [1440, 900]]) {
    await wOknie(page, width, height, 3);
    const przyciski: Record<string, Locator> = {};
    for (const nick of [krotki, dlugi]) {
      for (const nazwa of [`Przejdź do widoku: ${nick}`, `Podążaj za: ${nick}`, `Usuń: ${nick}`]) {
        przyciski[nazwa] = obecnosc(page).getByRole("button", { name: nazwa, exact: true });
      }
    }

    for (const [nazwa, przycisk] of Object.entries(przyciski)) {
      const pole = await ramka(przycisk);
      const opis = `${nazwa}, okno ${width}×${height}`;
      expect(pole.width, `${opis}: szerokość`).toBeGreaterThanOrEqual(44);
      expect(pole.height, `${opis}: wysokość`).toBeGreaterThanOrEqual(44);
      const inne = { ...przyciski };
      delete inne[nazwa];
      // Strzałka to przycisk „do widoku”, w którym nick leży z założenia. Osobno sprawdzany jest jej obrazek.
      if (!nazwa.startsWith("Przejdź")) {
        for (const nick of [krotki, dlugi]) inne[`nick ${nick}`] = napisNicku(page, nick);
      }
      await oczekujBrakuNachodzenia(przycisk, inne, opis);
    }
    for (const nick of [krotki, dlugi]) {
      const strzalka = przyciski[`Przejdź do widoku: ${nick}`].locator("img");
      await oczekujBrakuNachodzenia(strzalka, { nick: napisNicku(page, nick) }, `strzałka, okno ${width}×${height}`);
    }
  }
});

test("rozwinięta lista nie zasłania nagłówka, „Zaproś” ani panelu rysowania, a karta połączenia nie rośnie", async ({ browser }) => {
  const rozlacz: { teraz?: () => Promise<void> } = {};
  const { page } = await zPodobnymi(browser, async (strona) => {
    rozlacz.teraz = await przygotujRozlaczenie(strona);
  });
  const lista = obecnosc(page).locator(".lista-osob");

  for (const [width, height] of [[600, 800], [820, 1180], [844, 390]]) {
    await wOknie(page, width, height, 3);
    await otworzPanel(page);
    await expect(naglowek(page)).toHaveAttribute("aria-expanded", "true");
    const inne = {
      "nagłówek tablicy": page.locator("#Header"),
      "przycisk „Zaproś”": page.getByRole("button", { name: "Zaproś", exact: true }),
      "panel rysowania": panelRysowania(page),
    };
    await oczekujBrakuNachodzenia(lista, inne, `lista, okno ${width}×${height}`);
  }

  await wOknie(page, 820, 1180, 3);
  await rozlacz.teraz!();
  await expect(stan(page)).toHaveText("Rozłączono");
  const karta = stan(page).locator("xpath=ancestor::*[contains(@class, 'polaczenie')]");
  expect((await ramka(karta)).width, "szerokość karty połączenia").toBeLessThanOrEqual(240);
});

test("listę 10 osób w oknie 844×390 da się przewinąć do końca", async ({ browser }) => {
  const { page } = await wlasciciel(browser);
  await oczekujPolaczenia(page);
  for (let i = 0; i < 9; i++) (await dolaczGoscia(page)).karta.wyslij(widok(0, 0));
  await wOknie(page, 844, 390, 10);

  const lista = obecnosc(page).locator(".lista-osob");
  const kopiuj = obecnosc(page).getByRole("button", { name: /^Kopiuj link/ });
  await expect(kopiuj).not.toBeInViewport();

  await wiersze(page).first().hover();
  await page.mouse.wheel(0, 5000);
  await expect(kopiuj).toBeInViewport({ ratio: 1 });
  await expect(obecnosc(page).getByText("Nikogo nie zaprasza.")).toBeInViewport({ ratio: 1 });
  await expect(lista).toBeInViewport({ ratio: 1 });
  oczekujWSrodku(await ramka(kopiuj), await ramka(lista), "„Kopiuj link” w liście");
});
