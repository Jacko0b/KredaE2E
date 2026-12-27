/**
 * Płótno tablicy: kreska, gumka, nacisk pena, gęste ekrany i płynność. Wynik sprawdzany po pikselach zrzutu ekranu,
 * więc test nie zależy od liczby i układu warstw. Narzędzia wybiera się przyciskami „Rysowanie” i „Gumka”.
 * Domyślny kolor kreski musi być nieprzezroczysty i wyraźny (np. czarny), inaczej pomiar jej nie zobaczy.
 */
import { expect, type Page, test } from "@playwright/test";
import { policzPiksele, type Wycinek } from "./piksele";
import { kwantyl, mierzKlatki, narysuj2000Kresek, oczekujPlynnosci, oczekujPlynnosciPowtorzen } from "./plynnosc";
import {
  dwieKlatki,
  otworzTablice,
  poziomo,
  prowadzPen,
  przeciagnij,
  przekroj,
  type Punkt,
  rysowanie,
  wybierz,
} from "./tablica";
import { liczZatwierdzenia } from "./zatwierdzenia";

// Nagrywanie śladu zrzuca ekran w każdej klatce i samo gubi klatki, więc pomiar płynności mierzyłby ślad.
test.use({ trace: "off" });

/** Różne kolory pikseli w podanym fragmencie ekranu, każdy raz, jako „r,g,b”. */
function odcienie(page: Page, wycinek: Wycinek): Promise<string[]> {
  return policzPiksele(page, wycinek, ({ data }) => {
    const kolory = new Set<string>();
    for (let i = 0; i < data.length; i += 4) kolory.add(data.slice(i, i + 3).join());
    return [...kolory];
  });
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
    const iksy = [390, 600, 810];

    const podniesPen = await prowadzPen(page, poziomo(260), (czesc) => 0.05 + 0.95 * czesc);
    await podniesPen();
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
    const iksy = [330, 450, 540, 600, 660, 750, 870];

    // Prosta, na której zmienia się tylko nacisk: punktów ze środka nie wolno wyrzucić.
    const podniesPen = await prowadzPen(page, poziomo(220), (czesc) => (Math.abs(czesc - 0.5) < 0.2 ? 1 : 0.2));
    await oczekujKreski(page, ...iksy.map((x) => ({ x, y: 220 })));
    const przed = await grubosci(page, 220, iksy);
    await podniesPen();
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

test("wyjście kursorem poza okno z wciśniętym przyciskiem nie urywa kreski", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await page.mouse.move(500, 400);
  await page.mouse.down();
  await page.mouse.move(500, -200, { steps: 10 });
  await page.mouse.move(800, -200, { steps: 10 });
  await page.mouse.move(800, 400, { steps: 10 });
  await page.mouse.move(1000, 400, { steps: 10 });
  await page.mouse.up();

  await oczekujKreski(page, { x: 500, y: 250 }, { x: 800, y: 250 }, { x: 900, y: 400 });
  await oczekujPustki(page, { x: 650, y: 250 });
});

test("rysowanie i gumka nie renderują ponownie komponentów Reacta", async ({ page }) => {
  const zatwierdzenia = await liczZatwierdzenia(page);
  await otworzTablice(page);
  expect(await zatwierdzenia(), "licznik renderowań nie działa").toBeGreaterThan(0);

  // Pierwsze działanie raz odświeża ekran, bo włącza przycisk „Cofnij”. Następne nie mają już czego zmienić.
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 300, y: 550 }, { x: 700, y: 550 });
  await expect(page.getByRole("button", { name: "Cofnij", exact: true })).toBeEnabled();

  for (const narzedzie of ["Ołówek", "Gumka"] as const) {
    await wybierz(page, narzedzie);
    const przed = await zatwierdzenia();
    await przeciagnij(page, { x: 300, y: 300 }, { x: 700, y: 400 }, { x: 400, y: 450 });
    await dwieKlatki(page);
    expect(await zatwierdzenia(), narzedzie).toBe(przed);
  }
});

/** Otwiera tablicę na dużym ekranie i pokrywa ją 2000 kresek. */
async function otworzTabliceZ2000Kresek(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  const poczatki = await narysuj2000Kresek(page);
  for (const { x, y } of [poczatki[0], poczatki[1025], poczatki[1999]]) await oczekujKreski(page, { x: x + 9, y });
}

test("przy 2000 kresek na ekranie przeciąganie gumką na skos nie gubi klatek", async ({ page }) => {
  test.setTimeout(90_000);
  await otworzTabliceZ2000Kresek(page);
  await wybierz(page, "Gumka");
  const naDrodze = { x: 940, y: 542 };

  await oczekujPlynnosciPowtorzen(page, {
    przed: async () => {
      await oczekujKreski(page, naDrodze);
      await page.mouse.move(190, 140);
      await page.mouse.down();
    },
    mierzone: async () => {
      for (let i = 1; i <= 120; i++) await page.mouse.move(190 + i * 12.5, 140 + i * 6.7);
    },
    po: async () => {
      await page.mouse.up();
      await oczekujPustki(page, naDrodze);
      await page.getByRole("button", { name: "Cofnij", exact: true }).click();
    },
  });
});

/** Puszcza rysowaną kreskę i zwraca najdłuższą pracę strony w jednej z klatek po tym, razem z malowaniem. */
async function najdluzszaPracaPoPuszczeniu(page: Page): Promise<number> {
  const puszczenie = await mierzKlatki(page);
  await page.mouse.up();
  for (let i = 0; i < 5; i++) await dwieKlatki(page);
  const { kod, malowanie } = await puszczenie.zakoncz();
  return Math.max(...kod.map((czas, i) => czas + malowanie[i]));
}

for (const { gdzie, od, dlugosc } of [
  { gdzie: "pod kreskami", od: { x: 200, y: 990 }, dlugosc: { x: 1440, y: 0 } },
  { gdzie: "na skos przez wszystkie", od: { x: 190, y: 140 }, dlugosc: { x: 1500, y: 804 } },
]) {
  test(`przy 2000 kresek na ekranie rysowanie następnej ${gdzie} nie gubi klatek, także po puszczeniu`, async ({ page }) => {
    await otworzTabliceZ2000Kresek(page);
    const zacznij = async () => {
      await page.mouse.move(od.x, od.y);
      await page.mouse.down();
    };
    /** Ciągnie zaczętą kreskę zygzakiem przez całą jej długość. */
    const ciagnij = async (ruchy: number) => {
      for (let i = 1; i <= ruchy; i++) {
        await page.mouse.move(od.x + (i * dlugosc.x) / ruchy, od.y + (i * dlugosc.y) / ruchy + (i % 2) * 20);
      }
    };

    await zacznij();
    const rysowanie = await mierzKlatki(page);
    await ciagnij(120);
    oczekujPlynnosci(await rysowanie.zakoncz());

    // Jedna klatka po jednym puszczeniu bywa długa z winy komputera, więc ocenia mediana z pięciu puszczeń.
    const prace = [await najdluzszaPracaPoPuszczeniu(page)];
    while (prace.length < 5) {
      await zacznij();
      await ciagnij(30);
      prace.push(await najdluzszaPracaPoPuszczeniu(page));
    }
    expect(kwantyl(prace, 0.5), `najdłuższa praca strony w klatce po puszczeniu, mediana z ${prace}`).toBeLessThan(50);
    await oczekujKreski(page, od);
  });
}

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
        // Pierwszy nacisk nie może wynosić 0,5, bo to znaczy, że pen go nie mierzy i rysuje jak mysz.
        pressure: 0.5 + 0.4 * Math.sin((i + 1) / 9),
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

for (const narzedzie of ["Ołówek", "Zakreślacz"] as const) {
  test(`długa kreska penem nie gubi klatek w trakcie rysowania, narzędzie: ${narzedzie}`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await otworzTablice(page);
    await wybierz(page, narzedzie);

    const rysowanie = await mierzKlatki(page);
    await piszPenemPrzez120Klatek(page);

    oczekujPlynnosci(await rysowanie.zakoncz());
  });
}

/** Zapisuje na otwartej tablicy gotową kreskę, tak jak robi to przeglądarka, i czeka na potwierdzenie serwera. */
async function zapiszKreske(page: Page, kreska: object) {
  await page.evaluate(async (kreska) => {
    const tablica = location.pathname.split("/").pop();
    const ws = new WebSocket(`/api/tablice/${tablica}/ws`);
    const element = { id: crypto.randomUUID(), rodzaj: "kreska", ...kreska };
    await new Promise<void>((gotowe, blad) => {
      ws.onopen = () =>
        ws.send(JSON.stringify({ typ: "zmiana", id: crypto.randomUUID(), zmiany: [{ operacja: "dodaj", element }] }));
      ws.onmessage = ({ data }) => {
        const { typ, powod } = JSON.parse(data);
        if (typ === "potwierdzenie") gotowe();
        if (typ === "blad") blad(new Error(powod));
      };
      ws.onclose = () => blad(new Error("serwer zamknął połączenie przed potwierdzeniem"));
    });
    ws.close();
  }, kreska);
}

// Takiej kreski nie rysuje już żadne narzędzie, ale zostały na tablicach z czasu, gdy ołówek miał półprzezroczysty kolor.
test("zapisana półprzezroczysta kreska z naciskiem ma na całej długości jeden odcień", async ({ page }) => {
  await otworzTablice(page);

  // Punkty leżą gęsto, więc części linii mocno na siebie zachodzą, a jest ich tyle, że linia powstaje w porcjach.
  const przesuniecia = [[0, 0, 800], ...Array.from({ length: 500 }, (_, i) => [10, 0, i % 2 ? 800 : 1000])];
  await zapiszKreske(page, { x: 3000, y: 3100, przesuniecia, kolor: "#800080", grubosc: 60, krycie: 20 });
  await page.reload();

  await expect.poll(() => odcienie(page, { x: 310, y: 310, width: 480, height: 1 })).toEqual(["230,204,230"]);
});

test("kolor można wybrać samą klawiaturą", async ({ page }) => {
  await otworzTablice(page);
  const czerwony = page.getByRole("button", { name: "Czerwony" });
  while (!(await rysowanie(page).evaluate((e) => e === document.activeElement))) {
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Enter"); // otwiera panel
  for (const _ of ["Ołówek", "Zakreślacz", "suwak grubości", "Czarny", "Czerwony"]) await page.keyboard.press("Tab");
  await expect(czerwony).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(czerwony).toHaveAttribute("aria-pressed", "true");
});
