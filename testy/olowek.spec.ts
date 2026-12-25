/**
 * KRE-019 (F04): gładki ołówek z naciskiem pena, sprawdzany po pikselach, także w drugiej przeglądarce.
 *
 * Pena udaje CDP (`Input.dispatchMouseEvent` z `pointerType: "pen"` i `force`), więc strona dostaje prawdziwe
 * zdarzenia z naciskiem. Nowych data-testid nie trzeba.
 */
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { wlasciciel, zaproszona } from "./osoby";
import { sprzatajPoTestach } from "./kreda";
import { policzPiksele } from "./piksele";
import { dwieKlatki, otworzTablice, przekroj, type Punkt, wybierz } from "./tablica";

sprzatajPoTestach();

test.describe.configure({ timeout: 90_000 });
// Gęsty ekran, żeby załamania o ułamek piksela dały się zmierzyć.
test.use({ deviceScaleFactor: 2, actionTimeout: 15_000, navigationTimeout: 15_000 });

type Nacisk = (czesc: number) => number;

/** Przeciąga penem przez podane punkty i zostawia go przyciśniętego. Zwraca podniesienie pena. */
async function penem(page: Page, punkty: Punkt[], nacisk: Nacisk) {
  const sesja: CDPSession = await page.context().newCDPSession(page);
  const zdarzenie = (type: "mousePressed" | "mouseMoved" | "mouseReleased", i: number) =>
    sesja.send("Input.dispatchMouseEvent", {
      type,
      ...punkty[i],
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      force: nacisk(i / (punkty.length - 1)),
      pointerType: "pen",
    });
  await zdarzenie("mousePressed", 0);
  for (let i = 1; i < punkty.length; i++) await zdarzenie("mouseMoved", i);
  return () => zdarzenie("mouseReleased", punkty.length - 1);
}

async function mysza(page: Page, [poczatek, ...reszta]: Punkt[]) {
  await page.mouse.move(poczatek.x, poczatek.y);
  await page.mouse.down();
  for (const { x, y } of reszta) await page.mouse.move(x, y);
  await page.mouse.up();
}

const poziomo = (y: number, od = 300, doX = 900, krok = 10): Punkt[] =>
  Array.from({ length: (doX - od) / krok + 1 }, (_, i) => ({ x: od + i * krok, y }));

// Łuk, którego szczyt leży w środku okna. Przyciski przybliżają wokół środka, więc szczyt zostaje na miejscu.
const SZCZYT = { x: 640, y: 360 };
const PROMIEN = 300;
const POL_KATA = 70;
const LUK: Punkt[] = Array.from({ length: 11 }, (_, i) => {
  const kat = ((-POL_KATA + (i * 2 * POL_KATA) / 10) * Math.PI) / 180;
  return { x: SZCZYT.x + PROMIEN * Math.sin(kat), y: SZCZYT.y + PROMIEN * (1 - Math.cos(kat)) };
});

/**
 * O ile pikseli CSS środek linii oddala się i zbliża do środka okręgu, licząc co stopień od -`doKata` do `doKata`.
 * Łamana przez 11 punktów łuku waha się o strzałkę cięciwy, czyli 2,2 px razy przybliżenie, a gładka krzywa prawie
 * wcale. NaN, gdy w którymś miejscu nie ma linii.
 */
async function falowanie(page: Page, skala: number, doKata: number): Promise<number> {
  const okno = page.viewportSize()!;
  const luk = { x: SZCZYT.x, y: SZCZYT.y + PROMIEN * skala, promien: PROMIEN * skala, doKata, zapas: 8 * skala + 4 };
  return policzPiksele(
    page,
    { x: 0, y: 0, ...okno },
    ({ width, data }, { x, y, promien, doKata, zapas, szerokosc }) => {
      const gestosc = width / szerokosc;
      const krycie = (px: number, py: number) => {
        const i = 4 * (Math.floor(py * gestosc) * width + Math.floor(px * gestosc));
        const k = 1 - Math.min(data[i], data[i + 1], data[i + 2]) / 255;
        return k < 0.2 ? 0 : k; // blade kropki tła
      };
      const promienie: number[] = [];
      for (let stopnie = -doKata; stopnie <= doKata; stopnie++) {
        const kat = (stopnie * Math.PI) / 180;
        let farba = 0;
        let moment = 0;
        for (let r = promien - zapas; r <= promien + zapas; r += 0.25) {
          const k = krycie(x + r * Math.sin(kat), y - r * Math.cos(kat));
          farba += k;
          moment += k * r;
        }
        promienie.push(farba ? moment / farba : NaN);
      }
      return Math.max(...promienie) - Math.min(...promienie);
    },
    { ...luk, szerokosc: okno.width },
  );
}

async function przybliz(page: Page, przycisk: "Przybliż" | "Oddal", procent: number) {
  const panel = page.getByRole("group", { name: "Przybliżenie" });
  const napis = panel.getByText(/^\d+%$/);
  for (let i = 0; i < 10 && (await napis.innerText()) !== `${procent}%`; i++) {
    await panel.getByRole("button", { name: przycisk }).click();
  }
  await expect(napis).toHaveText(`${procent}%`);
  await dwieKlatki(page);
}

const NARZEDZIA: [string, (page: Page) => Promise<unknown>][] = [
  ["myszą", (page) => mysza(page, LUK)],
  ["penem", async (page) => (await penem(page, LUK, () => 0.8))()],
];

for (const [nazwa, narysujLuk] of NARZEDZIA) {
  test(`szybki łuk narysowany ${nazwa} nie ma załamań przy 50%, 100% i 400%`, async ({ page }) => {
    await otworzTablice(page);
    await wybierz(page, "Ołówek");
    await narysujLuk(page);

    // Pierwszy i ostatni odcinek pomijamy: krzywa zaczyna się i kończy w punktach, a nie w środku cięciwy.
    await expect.poll(() => falowanie(page, 1, 49), { message: "przy 100%" }).toBeLessThan(0.9);
    await przybliz(page, "Oddal", 50);
    await expect.poll(() => falowanie(page, 0.5, 49), { message: "przy 50%" }).toBeLessThan(0.6);
    await przybliz(page, "Przybliż", 400);
    await expect.poll(() => falowanie(page, 4, 20), { message: "przy 400%" }).toBeLessThan(2.5);
  });
}

// Miejsca, w których mierzymy grubość poziomych kresek od x = 300 do x = 900.
const MIEJSCA = poziomo(0, 330, 870, 30).map(({ x }) => x);

/**
 * Grubość poziomej kreski w każdym z MIEJSC, w pikselach CSS, uśredniona po 10 px, żeby nie zależała od pojedynczej
 * kolumny. Jeden zrzut na całą kreskę, bo cudza niedokończona kreska znika po 10 sekundach bez nowych punktów.
 */
function grubosci(page: Page, y: number) {
  const pas = { x: MIEJSCA[0] - 5, y: y - 8, width: MIEJSCA[MIEJSCA.length - 1] - MIEJSCA[0] + 10, height: 16 };
  return policzPiksele(
    page,
    pas,
    ({ width, height, data }, { pas, miejsca }) => {
      const gestosc = width / pas.width;
      return miejsca.map((x) => {
        const od = (x - 5 - pas.x) * gestosc;
        let farba = 0;
        for (let kolumna = od; kolumna < od + 10 * gestosc; kolumna++) {
          for (let wiersz = 0; wiersz < height; wiersz++) {
            const i = 4 * (wiersz * width + kolumna);
            const krycie = 1 - Math.min(data[i], data[i + 1], data[i + 2]) / 255;
            if (krycie >= 0.2) farba += krycie; // blade kropki tła są pomijane
          }
        }
        return farba / (10 * gestosc) / gestosc;
      });
    },
    { pas, miejsca: MIEJSCA },
  );
}

/** Czeka, aż grubość kreski będzie w każdym miejscu taka jak wzór, z dokładnością do 0,45 px. */
async function oczekujGrubosci(page: Page, y: number, wzor: number[], opis: string) {
  await expect
    .poll(async () => Math.max(...(await grubosci(page, y)).map((g, i) => Math.abs(g - wzor[i]))), { message: opis })
    .toBeLessThan(0.45);
}

test("pen grubieje płynnie z naciskiem, mysz ma stałą grubość, a druga osoba widzi to samo", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  for (const { page } of [ola, kuba]) {
    await expect(page.getByRole("region", { name: "Obecność" }).getByRole("status")).toContainText("Połączono");
    await wybierz(page, "Ołówek");
  }

  const podniesPen = await penem(ola.page, poziomo(260), (czesc) => 0.05 + 0.95 * czesc);
  // Pen jest nadal przyciśnięty. Czekamy, aż kreska sięgnie końca, i dopiero wtedy ją mierzymy.
  await expect.poll(async () => (await grubosci(ola.page, 260)).at(-1)).toBeGreaterThan(2.4);
  const wzor = await grubosci(ola.page, 260);

  expect(wzor[0], "lekki początek jest czytelny").toBeGreaterThan(1);
  expect(wzor[wzor.length - 1] / wzor[0], "koniec wyraźnie grubszy od początku").toBeGreaterThan(1.8);
  for (let i = 1; i < wzor.length; i++) {
    expect(Math.abs(wzor[i] - wzor[i - 1]), `bez skoku grubości przy x=${MIEJSCA[i]}`).toBeLessThan(0.4);
  }

  await oczekujGrubosci(kuba.page, 260, wzor, "druga osoba w trakcie rysowania");
  await podniesPen();
  await oczekujGrubosci(kuba.page, 260, wzor, "druga osoba po puszczeniu");
  await oczekujGrubosci(ola.page, 260, wzor, "autor po puszczeniu");

  await mysza(ola.page, poziomo(420));
  const stala = MIEJSCA.map(() => 3); // domyślny ołówek ma 3 jednostki
  for (const { page } of [ola, kuba]) await oczekujGrubosci(page, 420, stala, "kreska myszą");

  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujGrubosci(page, 260, wzor, "pen po odświeżeniu");
    await oczekujGrubosci(page, 420, stala, "mysz po odświeżeniu");
  }
});

// Przeglądarka podaje dokładnie 0,5 za pen, który nie mierzy nacisku.
test("pen bez nacisku rysuje tak grubo jak mysz", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await (await penem(page, poziomo(260), () => 0.5))();
  await oczekujGrubosci(page, 260, MIEJSCA.map(() => 3), "pen ze stałym 0,5");
});

test("samo kliknięcie ołówkiem zostawia kropkę u obu osób, także po odświeżeniu", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  await wybierz(kuba.page, "Ołówek");
  await wybierz(ola.page, "Ołówek");
  await ola.page.mouse.click(500, 300);

  const oczekujKropki = async (page: Page) => {
    await expect.poll(async () => (await przekroj(page, { x: 500, y: 300 })).grubosc).toBeGreaterThan(1.5);
  };
  for (const { page } of [ola, kuba]) await oczekujKropki(page);
  await kuba.page.reload();
  await oczekujKropki(kuba.page);
});

/**
 * Zygzak o 4000 ostrych wierzchołków, więc żadnego punktu nie da się usunąć i kreska musi się podzielić.
 * Zdarzenia powstają w stronie, bo wysłanie tylu z testu trwałoby minuty.
 */
async function narysujDlugaKreske(page: Page) {
  await page.evaluate(() => {
    const cel = document.elementFromPoint(640, 310)!;
    const zdarzenie = (typ: string, i: number, coalescedEvents: PointerEvent[] = []) =>
      new PointerEvent(typ, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 200 + i * 0.2,
        clientY: i % 2 ? 320 : 300,
        bubbles: true,
        coalescedEvents,
      });
    cel.dispatchEvent(zdarzenie("pointerdown", 0));
    cel.dispatchEvent(zdarzenie("pointermove", 4000, Array.from({ length: 4000 }, (_, i) => zdarzenie("pointermove", i + 1))));
    cel.dispatchEvent(zdarzenie("pointerup", 4000));
  });
}

test("bardzo długa kreska bez przerwy zapisuje się w całości", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  await wybierz(kuba.page, "Ołówek");
  await wybierz(ola.page, "Ołówek");
  await narysujDlugaKreske(ola.page);

  const oczekujCalej = async (page: Page) => {
    // 680 to okolice podziału po 3000 punktów.
    for (const x of [205, 500, 680, 800, 800.5, 995]) {
      await expect
        .poll(async () => (await przekroj(page, { x, y: 310 })).grubosc, { message: `linia przy x=${x}` })
        .toBeGreaterThan(5);
    }
  };
  await oczekujCalej(kuba.page);
  await ola.page.reload(); // po odświeżeniu widać tylko to, co zapisał serwer
  await oczekujCalej(ola.page);
});
