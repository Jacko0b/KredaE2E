/**
 * KRE-132: uchwyty ramki zaznaczenia zmieniają rozmiar elementów. Uchwytów test nie szuka w DOM, bo są na płótnie:
 * środek uchwytu w rogu leży na linii ramki, 7 px na zewnątrz od tego, co narysowane. Rozmiar mierzy po czarnych pikselach,
 * więc pomarańczowa ramka i żółty uchwyt nie mają wpływu na pomiar. Nie potrzebuje nowych data-testid.
 */
import { expect, type Page, test } from "@playwright/test";
import { bezKursorow, type Kolor, oczekujKoloru, oczekujPolaczenia, oczekujPustki, wlasciciel, zaproszona } from "./dwie-osoby";
import { policzPiksele, POLE, type Prostokat, type Wycinek } from "./piksele";
import { narysujFale } from "./plynnosc";
import { oczekujBezRamki, ramkaZaznaczenia } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import {
  dokrecDo,
  dotyk,
  dwieKlatki,
  otworzTablice,
  przeciagnij,
  przekroj,
  przytrzymaj,
  prowadzPen,
  type Punkt,
  wybierz,
} from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
/** Od brzegu narysowanego elementu do środka uchwytu w rogu. */
const DO_UCHWYTU = 7;

type Czern = Prostokat & { ile: number };

/** Prostokąt wokół czarnych pikseli i ich liczba. `x1` i `y1` leżą tuż za ostatnim pikselem. */
async function czern(page: Page, wycinek: Wycinek = POLE): Promise<Czern> {
  const wynik = await policzPiksele(page, wycinek, ({ width, data }) => {
    const w = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9, ile: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 128) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      w.x0 = Math.min(w.x0, x);
      w.y0 = Math.min(w.y0, y);
      w.x1 = Math.max(w.x1, x + 1);
      w.y1 = Math.max(w.y1, y + 1);
      w.ile++;
    }
    return w;
  });
  const { x, y } = wycinek;
  return { x0: x + wynik.x0, y0: y + wynik.y0, x1: x + wynik.x1, y1: y + wynik.y1, ile: wynik.ile };
}

async function oczekujObrysu(page: Page, { x0, y0, x1, y1 }: Prostokat, opis: string, wycinek: Wycinek = POLE) {
  await expect
    .poll(async () => {
      const jest = await czern(page, wycinek);
      const bledy = [jest.x0 - x0, jest.y0 - y0, jest.x1 - x1, jest.y1 - y1];
      return bledy.every((b) => Math.abs(b) <= 3) ? "zgodny" : `różni się o: ${bledy.join(", ")}`;
    }, opis)
    .toBe("zgodny");
}

const rog = ({ x1, y1 }: Prostokat): Punkt => ({ x: x1 + DO_UCHWYTU, y: y1 + DO_UCHWYTU });
const dalej = ({ x, y }: Punkt, dx: number, dy: number): Punkt => ({ x: x + dx, y: y + dy });
/** Obrys po przeciągnięciu prawego dolnego rogu: przeciwległy róg stoi. */
const rozciagniety = (o: Prostokat, dx: number, dy: number) => ({ x0: o.x0, y0: o.y0, x1: o.x1 + dx, y1: o.y1 + dy });
const przesuniety = (o: Prostokat, dx: number, dy: number) => ({ x0: o.x0 + dx, y0: o.y0 + dy, x1: o.x1 + dx, y1: o.y1 + dy });

const oczekujZaznaczenia = (page: Page) =>
  expect(page.getByRole("group", { name: "Zaznaczenie", exact: true }), "element zaznaczony").toBeVisible();

/** Rysuje łamaną przez podane punkty, mierzy ją i zaznacza kliknięciem w pierwszy odcinek. */
async function narysujIZaznacz(page: Page, punkty: [Punkt, Punkt, Punkt], wycinek: Wycinek = POLE) {
  await wybierz(page, "Ołówek");
  await przeciagnij(page, ...punkty);
  const pierwszy = { x: (punkty[0].x + punkty[1].x) / 2, y: (punkty[0].y + punkty[1].y) / 2 };
  await oczekujKoloru(page, CZARNY, [pierwszy]);
  await wybierz(page, "Zaznaczanie");
  const obrys = await czern(page, wycinek);
  await page.mouse.click(pierwszy.x, pierwszy.y);
  await oczekujZaznaczenia(page);
  return obrys;
}

const LAMANA: [Punkt, Punkt, Punkt] = [
  { x: 300, y: 200 },
  { x: 300, y: 300 },
  { x: 500, y: 300 },
];

for (const przyblizenie of [50, 100, 400] as const) {
  test(`róg zmienia rozmiar kreski, a przeciwległy stoi w miejscu, przy ${przyblizenie}%`, async ({ page }) => {
    await otworzTablice(page);
    await oczekujPolaczenia(page);
    if (przyblizenie !== 100) await dokrecDo(page, przyblizenie);
    await wybierz(page, "Ołówek");
    await przeciagnij(page, ...LAMANA);
    // Przy 50% linia jest tak cienka, że żaden piksel nie musi być całkiem czarny.
    await expect.poll(async () => (await czern(page)).ile, "kreska").toBeGreaterThan(0);
    const { grubosc } = await przekroj(page, { x: 400, y: 300 });
    await wybierz(page, "Zaznaczanie");
    const przed = await czern(page);
    await page.mouse.click(300, 250);
    await oczekujZaznaczenia(page);

    await przeciagnij(page, rog(przed), dalej(rog(przed), 200, 80));
    await oczekujObrysu(page, rozciagniety(przed, 200, 80), "powiększona kreska");
    // Grubość linii się nie zmienia. Dolny odcinek leży teraz 80 px niżej.
    await page.keyboard.press("Escape");
    await oczekujBezRamki(page);
    await expect.poll(async () => Math.abs((await przekroj(page, { x: 450, y: 380 })).grubosc - grubosc)).toBeLessThan(1.5);
  });
}

test("zaznaczone elementy skalują się razem z położeniem, a jedno „Cofnij” oddaje rozmiar i miejsce", async ({ page }) => {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 300, y: 200 }, { x: 400, y: 200 });
  await przeciagnij(page, { x: 500, y: 300 }, { x: 600, y: 300 });
  await oczekujKoloru(page, CZARNY, [{ x: 550, y: 300 }]);
  await wybierz(page, "Zaznaczanie");
  const przed = await czern(page);
  await page.keyboard.press("Control+a");
  await oczekujZaznaczenia(page);

  // Wspólne środki linii mają 300×100 px, więc po przeciągnięciu o (300, 100) wszystko jest dwa razy większe.
  await przeciagnij(page, rog(przed), dalej(rog(przed), 300, 100));
  await oczekujKoloru(page, CZARNY, [
    { x: 320, y: 200 },
    { x: 480, y: 200 },
    { x: 720, y: 400 },
    { x: 880, y: 400 },
  ]);
  await oczekujPustki(page, [{ x: 550, y: 300 }, { x: 660, y: 400 }]);
  await oczekujObrysu(page, rozciagniety(przed, 300, 100), "oba powiększone elementy");

  await page.getByRole("button", { name: "Cofnij", exact: true }).click();
  await oczekujObrysu(page, przed, "oba elementy po jednym „Cofnij”");
  await oczekujKoloru(page, CZARNY, [{ x: 320, y: 200 }, { x: 550, y: 300 }]);
  await oczekujPustki(page, [{ x: 480, y: 200 }, { x: 720, y: 400 }]);
});

test("druga osoba widzi nowy rozmiar po puszczeniu, a po odświeżeniu jest taki sam", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  const przed = await narysujIZaznacz(ola.page, LAMANA);
  await oczekujObrysu(kuba.page, przed, "kreska u drugiej osoby");
  const po = rozciagniety(przed, 200, 100);

  await przytrzymaj(ola.page, rog(przed), dalej(rog(przed), 200, 100));
  await oczekujObrysu(ola.page, po, "nowy rozmiar w trakcie ciągnięcia");
  await dwieKlatki(kuba.page);
  await oczekujObrysu(kuba.page, przed, "przed puszczeniem u drugiej osoby bez zmian");
  await ola.page.mouse.up();

  for (const { page } of [ola, kuba]) await oczekujObrysu(page, po, "nowy rozmiar po puszczeniu");
  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujPolaczenia(page);
    await oczekujObrysu(page, po, "nowy rozmiar po odświeżeniu");
  }
});

test("Shift trzyma proporcje, a przeciągnięcie za przeciwległą krawędź nie odwraca ani nie gubi elementu", async ({
  page,
}) => {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
  await przeciagnij(page, ...LAMANA);
  await oczekujKoloru(page, CZARNY, [{ x: 400, y: 300 }]);
  const { grubosc } = await przekroj(page, { x: 400, y: 300 });
  await wybierz(page, "Zaznaczanie");
  const przed = await czern(page);
  await page.mouse.click(300, 250);
  await oczekujZaznaczenia(page);
  /** Wymiary bez grubości linii. */
  const boki = async () => {
    const o = await czern(page);
    return { x0: o.x0, y0: o.y0, szerokosc: o.x1 - o.x0 - grubosc, wysokosc: o.y1 - o.y0 - grubosc };
  };

  // Ruch tylko w poziomie, a mimo to rośnie też wysokość.
  await page.keyboard.down("Shift");
  await przeciagnij(page, rog(przed), dalej(rog(przed), 200, 0));
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await boki()).szerokosc, "element urósł").toBeGreaterThan(300);
  const zShiftem = await boki();
  expect(zShiftem.szerokosc / zShiftem.wysokosc, "proporcje 2 : 1").toBeCloseTo(2, 1);
  expect(Math.abs(zShiftem.x0 - przed.x0)).toBeLessThanOrEqual(3);
  expect(Math.abs(zShiftem.y0 - przed.y0)).toBeLessThanOrEqual(3);

  const duzy = await czern(page);
  await przeciagnij(page, rog(duzy), { x: 150, y: 110 });
  await expect.poll(async () => (await boki()).szerokosc, "element zmalał").toBeLessThan(20);
  const maly = await boki();
  expect(maly.szerokosc, "nie do zera").toBeGreaterThan(3);
  expect(maly.wysokosc, "nie do zera").toBeGreaterThan(3);
  expect(maly.wysokosc).toBeLessThan(20);
  expect(Math.abs(maly.x0 - przed.x0), "lewa krawędź stoi, element nie jest odwrócony").toBeLessThanOrEqual(3);
  expect(Math.abs(maly.y0 - przed.y0), "górna krawędź stoi, element nie jest odwrócony").toBeLessThanOrEqual(3);

  await page.getByRole("button", { name: "Cofnij", exact: true }).click();
  await oczekujObrysu(page, duzy, "element nie zginął: „Cofnij” oddaje rozmiar");
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true });

  test("uchwyt da się złapać myszą, penem i palcem, a małą kreskę nadal można przesunąć", async ({ page }) => {
    await otworzTablice(page);
    await oczekujPolaczenia(page);
    const sesja = await page.context().newCDPSession(page);
    async function palcem(od: Punkt, doPunktu: Punkt) {
      await dotyk(sesja, "touchStart", { ...od, id: 1 });
      for (const czesc of [0.5, 1]) {
        const punkt = { x: od.x + (doPunktu.x - od.x) * czesc, y: od.y + (doPunktu.y - od.y) * czesc, id: 1 };
        await dotyk(sesja, "touchMove", punkt);
        await dwieKlatki(page);
      }
      await dotyk(sesja, "touchEnd");
    }

    const LEWA: Wycinek = { x: 96, y: 80, width: 600, height: 500 };
    let duza: Prostokat = await narysujIZaznacz(
      page,
      [
        { x: 300, y: 200 },
        { x: 300, y: 260 },
        { x: 400, y: 260 },
      ],
      LEWA,
    );

    await przeciagnij(page, rog(duza), dalej(rog(duza), 60, 40));
    duza = rozciagniety(duza, 60, 40);
    await oczekujObrysu(page, duza, "mysz", LEWA);

    const podnies = await prowadzPen(page, [rog(duza), dalej(rog(duza), 30, 20), dalej(rog(duza), 60, 40)], () => 0.6);
    await podnies();
    duza = rozciagniety(duza, 60, 40);
    await oczekujObrysu(page, duza, "pen", LEWA);

    // Palec trafia obok uchwytu: ma większy cel niż mysz.
    const obok = dalej(rog(duza), 14, 14);
    await palcem(obok, dalej(obok, 60, 40));
    duza = rozciagniety(duza, 60, 40);
    await oczekujObrysu(page, duza, "palec", LEWA);

    const PRAWA: Wycinek = { x: 700, y: 300, width: 400, height: 280 };
    let mala: Prostokat = await narysujIZaznacz(
      page,
      [
        { x: 800, y: 400 },
        { x: 800, y: 428 },
        { x: 830, y: 428 },
      ],
      PRAWA,
    );
    const srodek = () => ({ x: (mala.x0 + mala.x1) / 2, y: (mala.y0 + mala.y1) / 2 });

    await przeciagnij(page, srodek(), dalej(srodek(), 60, 40));
    mala = przesuniety(mala, 60, 40);
    await oczekujObrysu(page, mala, "mała kreska przesunięta myszą", PRAWA);

    await palcem(srodek(), dalej(srodek(), 60, 40));
    mala = przesuniety(mala, 60, 40);
    await oczekujObrysu(page, mala, "mała kreska przesunięta palcem", PRAWA);

    await przeciagnij(page, rog(mala), dalej(rog(mala), 40, 30));
    await oczekujObrysu(page, rozciagniety(mala, 40, 30), "mała kreska powiększona rogiem", PRAWA);
  });
});

test("za duże zaznaczenie daje komunikat, a elementy zostają zaznaczone i bez zmian", async ({ page }) => {
  test.setTimeout(150_000);
  const zmiany: string[] = [];
  let potwierdzone = 0;
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => {
      if (JSON.parse(payload.toString()).typ === "zmiana") zmiany.push(payload.toString());
    });
    ws.on("framereceived", ({ payload }) => {
      if (JSON.parse(payload.toString()).typ === "potwierdzenie") potwierdzone++;
    });
  });
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
  // 300 fal w całości nie mieści się w jednej wiadomości, choć samo ich przesunięcie by się zmieściło. Leżą na lewo od
  // panelu „Osoby”, który po komunikacie rośnie i zasłoniłby część z nich przed pomiarem.
  const fale = Array.from({ length: 300 }, (_, i) => ({ x: 200 + (i % 20) * 35, y: 150 + Math.floor(i / 20) * 25 }));
  await narysujFale(page, fale);
  await expect.poll(() => potwierdzone, { message: "zapisane kreski", timeout: 60_000 }).toBe(fale.length);
  await wybierz(page, "Zaznaczanie");
  const przed = await czern(page);
  await page.keyboard.press("Control+a");
  await oczekujZaznaczenia(page);
  const wyslane = zmiany.length;

  await przeciagnij(page, rog(przed), dalej(rog(przed), -200, -100));

  await expect(page.getByRole("region", { name: "Osoby" }).getByRole("alert")).toContainText(
    "Za dużo elementów naraz, więc nic się nie zmieniło. Spróbuj z mniejszą częścią.",
  );
  await oczekujZaznaczenia(page);
  await expect.poll(() => ramkaZaznaczenia(page), "ramka została").not.toBeNull();
  expect(zmiany.length, "nic nie poszło do serwera, także w częściach").toBe(wyslane);

  /** Te same miejsca i ta sama liczba czarnych pikseli, z dokładnością do wygładzania. */
  async function oczekujBezZmian() {
    await oczekujObrysu(page, przed, "rysunek bez zmian");
    await expect.poll(async () => Math.abs((await czern(page)).ile - przed.ile)).toBeLessThan(przed.ile * 0.01);
  }
  await page.keyboard.press("Escape");
  await oczekujBezRamki(page);
  await oczekujBezZmian();
  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujBezZmian();
});
