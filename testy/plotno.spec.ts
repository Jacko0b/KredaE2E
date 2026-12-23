/**
 * Płótno tablicy: kreska, gumka, nacisk pena, gęste ekrany i płynność. Wynik sprawdzany po pikselach zrzutu ekranu,
 * więc test nie zależy od liczby i układu warstw. Narzędzia to przyciski o nazwach „Ołówek” i „Gumka”.
 * Domyślny kolor kreski musi być nieprzezroczysty i wyraźny (np. czarny), inaczej pomiar jej nie zobaczy.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { KORZEN } from "./kreda";

type Punkt = { x: number; y: number };

// Nagrywanie śladu zrzuca ekran w każdej klatce i samo gubi klatki, więc pomiar płynności mierzyłby ślad.
test.use({ trace: "off" });

async function otworzTablice(page: Page) {
  await page.goto("/");
  await page.getByPlaceholder("Wprowadź login").fill("Ala");
  await page.getByRole("button", { name: "Potwierdź" }).click();
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeVisible();
}

// Po wyborze mysz wraca na tablicę, żeby nad narzędziem nie został otwarty panel kolorów.
async function wybierz(page: Page, nazwa: "Ołówek" | "Gumka") {
  await page.getByRole("button", { name: nazwa }).click();
  const okno = page.viewportSize()!;
  await page.mouse.move(okno.width / 2, okno.height / 2);
  await dwieKlatki(page);
}

async function wybierzKolor(page: Page, nazwa: string) {
  await page.getByRole("button", { name: "Ołówek" }).hover();
  await page.getByRole("button", { name: nazwa }).click();
  await wybierz(page, "Ołówek");
}

async function dwieKlatki(page: Page) {
  await page.evaluate(() => new Promise((dalej) => requestAnimationFrame(() => requestAnimationFrame(dalej))));
}

async function przeciagnij(page: Page, od: Punkt, ...przez: Punkt[]) {
  await page.mouse.move(od.x, od.y);
  await page.mouse.down();
  for (const punkt of przez) await page.mouse.move(punkt.x, punkt.y, { steps: 20 });
  await page.mouse.up();
}

/**
 * Przekrój pionowy przez ekran w punkcie (x, y): ile pikseli CSS jest zamalowanych (grubość poziomej kreski)
 * i na jakiej wysokości leży środek farby. Blade kropki tła są pomijane.
 */
async function przekroj(page: Page, { x, y }: Punkt, polowa = 15): Promise<{ grubosc: number; srodek: number }> {
  const obraz = await page.screenshot({ clip: { x, y: y - polowa, width: 1, height: 2 * polowa } });
  return page.evaluate(
    async ({ dane, gora, wysokosc }) => {
      const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
      const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
      const plotno = new OffscreenCanvas(bitmapa.width, bitmapa.height).getContext("2d")!;
      plotno.drawImage(bitmapa, 0, 0);
      const piksele = plotno.getImageData(0, 0, bitmapa.width, bitmapa.height).data;
      const skala = bitmapa.height / wysokosc;
      let farba = 0;
      let moment = 0;
      for (let i = 0; i < piksele.length; i += 4) {
        const krycie = 1 - Math.min(piksele[i], piksele[i + 1], piksele[i + 2]) / 255;
        if (krycie < 0.2) continue;
        farba += krycie;
        moment += krycie * Math.floor(i / 4 / bitmapa.width);
      }
      return { grubosc: farba / bitmapa.width / skala, srodek: farba ? gora + (moment / farba + 0.5) / skala : NaN };
    },
    { dane: obraz.toString("base64"), gora: y - polowa, wysokosc: 2 * polowa },
  );
}

/** Różne kolory pikseli w podanym fragmencie ekranu, każdy raz, jako „r,g,b”. */
async function odcienie(page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<string[]> {
  const obraz = await page.screenshot({ clip });
  return page.evaluate(async (dane) => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
    const plotno = new OffscreenCanvas(bitmapa.width, bitmapa.height).getContext("2d")!;
    plotno.drawImage(bitmapa, 0, 0);
    const piksele = plotno.getImageData(0, 0, bitmapa.width, bitmapa.height).data;
    const kolory = new Set<string>();
    for (let i = 0; i < piksele.length; i += 4) kolory.add(piksele.slice(i, i + 3).join());
    return [...kolory];
  }, obraz.toString("base64"));
}

async function oczekujKreski(page: Page, ...punkty: Punkt[]) {
  for (const punkt of punkty) {
    await expect.poll(async () => (await przekroj(page, punkt)).grubosc, `kreska w ${punkt.x},${punkt.y}`).toBeGreaterThan(0.15);
  }
}

async function oczekujPustki(page: Page, ...punkty: Punkt[]) {
  for (const punkt of punkty) {
    await expect.poll(async () => (await przekroj(page, punkt)).grubosc, `pusto w ${punkt.x},${punkt.y}`).toBe(0);
  }
}

// Zdarzenia pena z naciskiem, których page.mouse nie potrafi wysłać. Przeglądarka traktuje je jak prawdziwe.
function pen(sesja: CDPSession, type: "mousePressed" | "mouseMoved" | "mouseReleased", { x, y }: Punkt, force: number) {
  const buttons = type === "mouseReleased" ? 0 : 1;
  return sesja.send("Input.dispatchMouseEvent", { type, x, y, force, buttons, button: "left", pointerType: "pen" });
}

// Pozioma linia penem od x=300 do x=900. Nacisk zależy od przebytej części drogi (0–1). Pen zostaje przyłożony.
async function prowadzPen(sesja: CDPSession, y: number, nacisk: (czesc: number) => number) {
  await pen(sesja, "mousePressed", { x: 300, y }, nacisk(0));
  for (let i = 1; i <= 60; i++) await pen(sesja, "mouseMoved", { x: 300 + i * 10, y }, nacisk(i / 60));
}

async function grubosci(page: Page, y: number, iksy: number[]): Promise<number[]> {
  const wynik: number[] = [];
  for (const x of iksy) wynik.push((await przekroj(page, { x, y })).grubosc);
  return wynik;
}

test("kreskę widać w trakcie rysowania i po puszczeniu, a gumka usuwa cały dotknięty element", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  const gorna = [300, 500, 800].map((x) => ({ x, y: 260 }));
  const dolna = [300, 500, 800].map((x) => ({ x, y: 420 }));

  await page.mouse.move(250, 260);
  await page.mouse.down();
  await page.mouse.move(850, 260, { steps: 30 });
  await oczekujKreski(page, ...gorna); // przycisk myszy nadal wciśnięty
  await page.mouse.up();
  await przeciagnij(page, { x: 250, y: 420 }, { x: 850, y: 420 });
  await dwieKlatki(page);
  await oczekujKreski(page, ...gorna, ...dolna);

  await wybierz(page, "Gumka");
  await przeciagnij(page, { x: 400, y: 230 }, { x: 400, y: 290 });

  await oczekujPustki(page, ...gorna); // także daleko od miejsca, którego dotknęła gumka
  await oczekujKreski(page, ...dolna);
});

test.describe("na gęstym ekranie", () => {
  test.use({ deviceScaleFactor: 4 }); // cztery piksele ekranu na piksel CSS pozwalają dokładnie zmierzyć cienką linię

  test("pen o rosnącym nacisku rysuje coraz grubiej, a mysz stale tak samo", async ({ page }) => {
    await otworzTablice(page);
    await wybierz(page, "Ołówek");
    const sesja = await page.context().newCDPSession(page);
    const iksy = [390, 600, 810];

    await prowadzPen(sesja, 260, (czesc) => 0.05 + 0.95 * czesc);
    await pen(sesja, "mouseReleased", { x: 900, y: 260 }, 0);
    await przeciagnij(page, { x: 300, y: 420 }, { x: 900, y: 420 });
    await oczekujKreski(page, ...iksy.flatMap((x) => [{ x, y: 260 }, { x, y: 420 }]));

    const [poczatek, polowa, koniec] = await grubosci(page, 260, iksy);
    expect(polowa).toBeGreaterThan(poczatek * 1.1);
    expect(koniec).toBeGreaterThan(polowa * 1.05);
    expect(koniec).toBeGreaterThan(poczatek * 1.35);
    const mysz = await grubosci(page, 420, iksy);
    expect(Math.max(...mysz)).toBeLessThan(Math.min(...mysz) * 1.1);
  });

  test("usunięcie zbędnych punktów po puszczeniu nie zmienia kształtu", async ({ page }) => {
    await otworzTablice(page);
    await wybierz(page, "Ołówek");
    const sesja = await page.context().newCDPSession(page);
    const iksy = [330, 450, 540, 600, 660, 750, 870];

    // Prosta, na której zmienia się tylko nacisk: punktów ze środka nie wolno wyrzucić.
    await prowadzPen(sesja, 220, (czesc) => (Math.abs(czesc - 0.5) < 0.2 ? 1 : 0.2));
    await oczekujKreski(page, ...iksy.map((x) => ({ x, y: 220 })));
    const przed = await grubosci(page, 220, iksy);
    await pen(sesja, "mouseReleased", { x: 900, y: 220 }, 0);
    await dwieKlatki(page);
    const po = await grubosci(page, 220, iksy);
    iksy.forEach((x, i) => expect(Math.abs(po[i] - przed[i]), `grubość przy x=${x}`).toBeLessThan(przed[i] * 0.2));

    // Łuk myszą: środek linii zostaje tam, gdzie był.
    const luk = (x: number) => ({ x, y: Math.round(450 - 80 * Math.sin((Math.PI * (x - 300)) / 600)) });
    await page.mouse.move(300, 450);
    await page.mouse.down();
    for (let x = 310; x <= 900; x += 10) await page.mouse.move(x, luk(x).y);
    await oczekujKreski(page, ...iksy.map(luk));
    const srodkiPrzed: number[] = [];
    for (const x of iksy) srodkiPrzed.push((await przekroj(page, luk(x))).srodek);
    await page.mouse.up();
    await dwieKlatki(page);
    for (const [i, x] of iksy.entries()) {
      expect(Math.abs((await przekroj(page, luk(x))).srodek - srodkiPrzed[i]), `łuk przy x=${x}`).toBeLessThan(1.5);
    }
  });
});

test.describe("gęstość i rozmiar okna", () => {
  test.use({ deviceScaleFactor: 2 });

  test("płótna mają rozdzielczość ekranu, także po zmianie rozmiaru okna, a kreski zostają", async ({ page }) => {
    const oczekujOstrosci = () =>
      expect
        .poll(() =>
          page.evaluate(() => {
            const plotna = [...document.querySelectorAll("canvas")];
            const pasuje = (piksele: number, css: number) => Math.abs(piksele - css * devicePixelRatio) <= 1;
            return (
              plotna.length > 0 &&
              plotna.every((p) => pasuje(p.width, innerWidth) && pasuje(p.height, innerHeight))
            );
          }),
        )
        .toBe(true);

    await page.setViewportSize({ width: 900, height: 600 });
    await otworzTablice(page);
    await wybierz(page, "Ołówek");
    await przeciagnij(page, { x: 200, y: 250 }, { x: 700, y: 250 });
    await oczekujOstrosci();

    await page.setViewportSize({ width: 1400, height: 800 });
    await oczekujOstrosci();
    await oczekujKreski(page, { x: 450, y: 250 });
    await przeciagnij(page, { x: 1000, y: 500 }, { x: 1300, y: 500 }); // poza dawnym oknem
    await oczekujKreski(page, { x: 1150, y: 500 });
  });
});

test("rysowanie i gumka nie renderują ponownie komponentów Reacta", async ({ page }) => {
  // React zgłasza każde zatwierdzenie renderowania narzędziom programisty, także w zbudowanej aplikacji.
  await page.addInitScript(() => {
    const okno = window as unknown as Record<string, unknown> & { zatwierdzenia: number };
    okno.zatwierdzenia = 0;
    okno.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot: () => okno.zatwierdzenia++,
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
    };
  });
  const zatwierdzenia = () => page.evaluate(() => (window as unknown as { zatwierdzenia: number }).zatwierdzenia);
  await otworzTablice(page);
  expect(await zatwierdzenia(), "licznik renderowań nie działa").toBeGreaterThan(0);

  for (const narzedzie of ["Ołówek", "Gumka"] as const) {
    await wybierz(page, narzedzie);
    const przed = await zatwierdzenia();
    await przeciagnij(page, { x: 300, y: 300 }, { x: 700, y: 400 }, { x: 400, y: 450 });
    await dwieKlatki(page);
    expect(await zatwierdzenia(), narzedzie).toBe(przed);
  }
});

// Zbiera czasy między klatkami od wywołania do `zakoncz`.
async function mierzKlatki(page: Page): Promise<{ zakoncz: () => Promise<number[]> }> {
  await page.evaluate(() => {
    const okno = window as unknown as { odstepy: number[]; mierz: boolean };
    okno.odstepy = [];
    okno.mierz = true;
    let poprzednia: number | undefined;
    const klatka = (czas: number) => {
      if (poprzednia !== undefined) okno.odstepy.push(czas - poprzednia);
      poprzednia = czas;
      if (okno.mierz) requestAnimationFrame(klatka);
    };
    requestAnimationFrame(klatka);
  });
  return {
    zakoncz: () =>
      page.evaluate(() => {
        const okno = window as unknown as { odstepy: number[]; mierz: boolean };
        okno.mierz = false;
        return okno.odstepy;
      }),
  };
}

// Klatka przy 60 na sekundę trwa 16,7 ms. Pojedyncze spóźnienia zdarzają się na obciążonej maszynie.
function oczekujPlynnosci(odstepy: number[]) {
  expect(odstepy.length).toBeGreaterThan(60);
  const spoznione = odstepy.filter((ms) => ms > 25).length;
  expect(spoznione / odstepy.length, `spóźnione klatki: ${spoznione} z ${odstepy.length}`).toBeLessThan(0.05);
}

/**
 * Rysuje krótkie fale po 40 ruchów, co drugą penem: tyle, że narysowanie wszystkich od nowa trwa dużo dłużej niż klatka.
 * Zdarzenia powstają w stronie, bo wysłanie tylu z testu trwałoby minuty. To tylko tło pomiaru, a nie to, co mierzymy.
 */
async function narysujFale(page: Page, poczatki: Punkt[]) {
  await page.evaluate((poczatki) => {
    const { width, height } = document.documentElement.getBoundingClientRect();
    const cel = document.elementFromPoint(width / 2, height / 2)!;
    poczatki.forEach(({ x, y }, i) => {
      const zdarzenie = (typ: string, krok: number, coalescedEvents: PointerEvent[] = []) =>
        new PointerEvent(typ, {
          pointerId: 1, // mysz: jedyny wskaźnik, który przeglądarka zna bez prawdziwego dotknięcia
          pointerType: i % 2 ? "pen" : "mouse",
          pressure: 0.3 + 0.7 * Math.abs(Math.sin(krok / 5)),
          clientX: x + krok,
          clientY: y + 8 * Math.sin(krok / 3),
          bubbles: true,
          coalescedEvents,
        });
      const ruchy = Array.from({ length: 40 }, (_, krok) => zdarzenie("pointermove", krok + 1));
      cel.dispatchEvent(zdarzenie("pointerdown", 0));
      cel.dispatchEvent(zdarzenie("pointermove", 40, ruchy));
      cel.dispatchEvent(zdarzenie("pointerup", 40));
    });
  }, poczatki);
}

test("przy 2000 kresek na ekranie rysowanie następnej nie gubi klatek, także po puszczeniu", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await otworzTablice(page);
  await wybierz(page, "Ołówek");

  const poczatki = Array.from({ length: 2000 }, (_, i) => ({ x: 200 + (i % 50) * 30, y: 150 + Math.floor(i / 50) * 20 }));
  await narysujFale(page, poczatki);
  for (const { x, y } of [poczatki[0], poczatki[1025], poczatki[1999]]) await oczekujKreski(page, { x: x + 9, y });

  // Pod kreskami i na skos przez wszystkie.
  for (const [od, krok] of [
    [{ x: 200, y: 990 }, { x: 12, y: 0 }],
    [{ x: 190, y: 140 }, { x: 12.5, y: 6.7 }],
  ]) {
    await page.mouse.move(od.x, od.y);
    await page.mouse.down();
    const rysowanie = await mierzKlatki(page);
    for (let i = 1; i <= 120; i++) await page.mouse.move(od.x + i * krok.x, od.y + i * krok.y + (i % 2) * 20);
    oczekujPlynnosci(await rysowanie.zakoncz());

    const puszczenie = await mierzKlatki(page);
    await page.mouse.up();
    for (let i = 0; i < 5; i++) await dwieKlatki(page);
    expect(Math.max(...(await puszczenie.zakoncz())), "najdłuższa klatka po puszczeniu").toBeLessThan(50);
  }
  await oczekujKreski(page, { x: 800, y: 1000 });
});

/**
 * Pismo penem o 2000 punktach, a potem 120 klatek dalszego pisania. Zdarzenia powstają w stronie, bo test nie nadąża
 * wysyłać ich tak gęsto jak tablet: osiem punktów na klatkę to 480 na sekundę.
 */
async function piszPenemPrzez120Klatek(page: Page) {
  await page.evaluate(async () => {
    const cel = document.elementFromPoint(innerWidth / 2, innerHeight / 2)!;
    // Wiersze pętelek, co 3 piksele punkt.
    const zdarzenie = (typ: string, i: number, coalescedEvents: PointerEvent[] = []) =>
      new PointerEvent(typ, {
        pointerId: 1, // mysz: jedyny wskaźnik, który przeglądarka zna bez prawdziwego dotknięcia
        pointerType: "pen",
        pressure: 0.5 + 0.4 * Math.sin(i / 9),
        clientX: 200 + ((i * 2) % 1500) + 10 * Math.cos(i / 4),
        clientY: 200 + 60 * Math.floor((i * 2) / 1500) + 15 * Math.sin(i / 4),
        bubbles: true,
        coalescedEvents,
      });
    const ruch = (od: number, ile: number) =>
      cel.dispatchEvent(zdarzenie("pointermove", od, Array.from({ length: ile }, (_, i) => zdarzenie("pointermove", od + i))));
    cel.dispatchEvent(zdarzenie("pointerdown", 0));
    ruch(1, 2000);
    for (let klatka = 0; klatka < 120; klatka++) {
      await new Promise(requestAnimationFrame);
      ruch(2001 + klatka * 8, 8);
    }
    cel.dispatchEvent(zdarzenie("pointerup", 2961));
  });
}

for (const kolor of ["Czarny", "Fioletowy półprzezroczysty"]) {
  test(`długa kreska penem nie gubi klatek w trakcie rysowania, kolor: ${kolor}`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await otworzTablice(page);
    await wybierzKolor(page, kolor);

    const rysowanie = await mierzKlatki(page);
    await piszPenemPrzez120Klatek(page);

    oczekujPlynnosci(await rysowanie.zakoncz());
  });
}

test("półprzezroczysta kreska penem ma na całej długości jeden odcień", async ({ page }) => {
  await otworzTablice(page);
  await wybierzKolor(page, "Fioletowy półprzezroczysty");
  const sesja = await page.context().newCDPSession(page);

  // Punkty leżą gęsto, więc części linii mocno na siebie zachodzą, a jest ich tyle, że linia powstaje w porcjach.
  await pen(sesja, "mousePressed", { x: 300, y: 310 }, 1);
  for (let x = 301; x <= 800; x++) await pen(sesja, "mouseMoved", { x, y: 310 }, x % 2 ? 1 : 0.8);
  await dwieKlatki(page);
  expect(await odcienie(page, { x: 310, y: 310, width: 480, height: 1 }), "w trakcie").toEqual(["230,204,230"]);

  await pen(sesja, "mouseReleased", { x: 800, y: 310 }, 0);
  await dwieKlatki(page);
  expect(await odcienie(page, { x: 310, y: 310, width: 480, height: 1 }), "po puszczeniu").toEqual(["230,204,230"]);
});

test("kolor można wybrać samą klawiaturą", async ({ page }) => {
  await otworzTablice(page);
  const czerwony = page.getByRole("button", { name: "Czerwony" });
  const panel = page.locator("#Panel");
  await expect(panel).toHaveCSS("opacity", "0");

  while (!(await page.getByRole("button", { name: "Ołówek" }).evaluate((e) => e === document.activeElement))) {
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Tab"); // Czarny
  await page.keyboard.press("Tab");
  await expect(czerwony).toBeFocused();
  await expect(panel).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");

  await expect(czerwony).toHaveAttribute("aria-pressed", "true");
});

test("docs/przegladarka.md opisuje, jak dodać rodzaj elementu i narzędzie", () => {
  const opis = readFileSync(join(KORZEN, "KredaEnvironment/docs/przegladarka.md"), "utf8");
  for (const haslo of [/src\/tablica/, /rodzaj/i, /narysuj/i, /obrys/i, /trafi/i, /przesu/i, /naciśnię/i, /puszcz/i]) {
    expect(opis).toMatch(haslo);
  }
});
