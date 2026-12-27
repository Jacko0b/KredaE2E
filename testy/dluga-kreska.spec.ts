/**
 * KRE-103: bardzo długa kreska rysuje się płynnie do końca, a po puszczeniu i odświeżeniu wygląda jak w trakcie
 * rysowania. Nowych data-testid nie trzeba.
 */
import { expect, type Page, test } from "@playwright/test";
import { bezKursorow, type Kolor, oczekujKoloru, oczekujPolaczenia, wlasciciel, zaproszona } from "./dwie-osoby";
import { policzPiksele } from "./piksele";
import { kwantyl, mierzKlatki } from "./plynnosc";
import { sprzatajPoTestach } from "./serwer";
import { dwieKlatki, otworzPanel, otworzTablice, suwakGrubosci, wybierz, wybierzWPanelu, zamknijPanel } from "./tablica";

sprzatajPoTestach();

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

type Wskaznik = "mouse" | "pen";

/**
 * Prowadzi wciśnięty wskaźnik cieniowaniem i podaje stronie punkty od `od` do `doPunktu`, po `naKlatke` w każdej klatce.
 * Punkt 0 to naciśnięcie. Przejścia w dół i w górę mają po 50 punktów co 8 px, a lekkie drżenie w poziomie sprawia, że
 * po puszczeniu punktów nie da się po prostu wyrzucić. Zdarzenia powstają w stronie, bo tysiące ruchów wysyłane z testu
 * trwałyby minuty.
 */
async function cieniuj(page: Page, od: number, doPunktu: number, naKlatke: number, wskaznik: Wskaznik = "mouse") {
  await page.evaluate(
    async ({ od, doPunktu, naKlatke, wskaznik }) => {
      const cel = document.elementFromPoint(640, 360)!;
      const zdarzenie = (typ: string, i: number, coalescedEvents: PointerEvent[] = []) => {
        const przejscie = Math.floor(i / 50);
        const krok = przejscie % 2 ? 49 - (i % 50) : i % 50;
        return new PointerEvent(typ, {
          pointerId: 1,
          pointerType: wskaznik,
          pressure: 0.6 + 0.3 * Math.sin(i / 20),
          clientX: 120 + przejscie * 3.6 + (i % 2) * 2,
          clientY: 150 + krok * 8,
          bubbles: true,
          coalescedEvents,
        });
      };
      if (od === 0) cel.dispatchEvent(zdarzenie("pointerdown", 0));
      for (let i = Math.max(od, 1); i < doPunktu; i += naKlatke) {
        const ile = Math.min(naKlatke, doPunktu - i);
        const ruchy = Array.from({ length: ile }, (_, j) => zdarzenie("pointermove", i + j));
        cel.dispatchEvent(zdarzenie("pointermove", i + ile - 1, ruchy));
        await new Promise(requestAnimationFrame);
      }
    },
    { od, doPunktu, naKlatke, wskaznik },
  );
}

async function pusc(page: Page) {
  await page.evaluate(() => {
    document.elementFromPoint(640, 360)!.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
  });
  await dwieKlatki(page);
}

/**
 * Mediany czasu procesora strony na jeden ruch, w milisekundach: samego kodu oraz kodu razem z malowaniem. Każdy ruch
 * ma własną klatkę.
 */
async function pracaNaRuch(page: Page, od: number, doPunktu: number, wskaznik: Wskaznik) {
  const pomiar = await mierzKlatki(page);
  await cieniuj(page, od, doPunktu, 1, wskaznik);
  const { kod, malowanie } = await pomiar.zakoncz();
  expect(kod.length, "zmierzone klatki").toBeGreaterThan((doPunktu - od) * 0.9);
  const razem = kod.map((ms, i) => ms + malowanie[i]);
  return { kod: kwantyl(kod, 0.5), razem: kwantyl(razem, 0.5) };
}

for (const [nazwa, wskaznik] of [
  ["myszą", "mouse"],
  ["penem", "pen"],
] as const) {
  test(`ruch przy 14 000 punktów kreski rysowanej ${nazwa} kosztuje stronę tyle co na początku`, async ({ page }) => {
    await otworzTablice(page);
    await wybierz(page, "Ołówek");

    await cieniuj(page, 0, 500, 1, wskaznik); // rozgrzewka
    const poczatek = await pracaNaRuch(page, 500, 800, wskaznik);
    await cieniuj(page, 800, 13_700, 100, wskaznik);
    const koniec = await pracaNaRuch(page, 13_700, 14_000, wskaznik);
    await pusc(page);

    const opis = (co: "kod" | "razem") =>
      `${co}, ms na ruch: ${poczatek[co].toFixed(1)} na początku, ${koniec[co].toFixed(1)} przy 14 000 punktów`;
    console.log(`${nazwa}: ${opis("kod")}; ${opis("razem")}`);
    // Sam kod mierzy się równo. Malowanie szumi mocniej, więc razem z nim zapas jest większy, ale bez niego
    // przeszłoby rysowanie, które w każdej klatce maluje całą kreskę.
    expect.soft(koniec.kod, opis("kod")).toBeLessThan(poczatek.kod + 2);
    expect.soft(koniec.razem, opis("razem")).toBeLessThan(poczatek.razem + 4);
  });
}

// Pięć tysięcy punktów to więcej, niż mieści jeden element, i dokładnie tyle, ile druga osoba widzi na żywo.
const PUNKTY = 5000;
const POLE_KRESKI = { x: 100, y: 130, width: 500, height: 440 };

/** Znak na piksel: „c” ciemny, „j” jasny, „p” pośredni, np. brzeg linii. */
async function obraz(page: Page): Promise<string> {
  return policzPiksele(page, POLE_KRESKI, ({ data }) => {
    let znaki = "";
    for (let i = 0; i < data.length; i += 4) {
      const jasnosc = Math.min(data[i], data[i + 1], data[i + 2]);
      znaki += jasnosc < 80 ? "c" : jasnosc > 200 ? "j" : "p";
    }
    return znaki;
  });
}

const ileCiemnych = (znaki: string) => znaki.split("c").length - 1;

/** Czeka, aż nigdzie nie będzie ciemnego piksela tam, gdzie wzór ma jasny, ani na odwrót (z drobnym zapasem). */
async function oczekujObrazu(page: Page, wzor: string, opis: string) {
  await expect
    .poll(
      async () => {
        const teraz = await obraz(page);
        let inne = 0;
        for (let i = 0; i < wzor.length; i++) {
          if ((wzor[i] === "c" && teraz[i] === "j") || (wzor[i] === "j" && teraz[i] === "c")) inne++;
        }
        return inne / ileCiemnych(wzor);
      },
      { message: opis },
    )
    .toBeLessThan(0.002);
}

test("długa kreska po puszczeniu i po odświeżeniu wygląda u obu osób tak jak w trakcie rysowania", async ({
  browser,
}) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  for (const { page } of [ola, kuba]) await oczekujPolaczenia(page);
  await wybierz(ola.page, "Ołówek");

  await cieniuj(ola.page, 0, PUNKTY - 200, 100);
  await cieniuj(ola.page, PUNKTY - 200, PUNKTY, 1);
  await dwieKlatki(ola.page);
  const wzor = await obraz(ola.page); // przycisk nadal wciśnięty
  expect(ileCiemnych(wzor), "kreskę widać w trakcie rysowania").toBeGreaterThan(20_000);

  await pusc(ola.page);
  await oczekujObrazu(ola.page, wzor, "autor po puszczeniu");
  await oczekujObrazu(kuba.page, wzor, "druga osoba po puszczeniu");
  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujObrazu(page, wzor, "po odświeżeniu");
  }
});

// Żółty o kryciu 40% na białym. Druga warstwa byłaby wyraźnie ciemniejsza.
const ZOLTY: Kolor = [255, 238, 153];
// Przejścia leżą co 3,6 px, a linia ma 32 px, więc każde miejsce jest zamalowane wiele razy. Punkty omijają kropki tła.
const ZAMALOWANE = [155, 275, 395, 455].flatMap((x) => [185, 335, 515].map((y) => ({ x, y })));

test("długa kreska zakreślacza nie ciemnieje tam, gdzie przecina samą siebie", async ({ page }) => {
  await otworzTablice(page);
  await wybierzWPanelu(page, "Zakreślacz");
  await otworzPanel(page);
  await suwakGrubosci(page, "zakreślacza").fill("32");
  await zamknijPanel(page);

  await cieniuj(page, 0, PUNKTY - 200, 100);
  await cieniuj(page, PUNKTY - 200, PUNKTY, 1);
  await oczekujKoloru(page, ZOLTY, ZAMALOWANE); // przycisk nadal wciśnięty
  await pusc(page);
  await oczekujKoloru(page, ZOLTY, ZAMALOWANE);
  await page.reload();
  await oczekujKoloru(page, ZOLTY, ZAMALOWANE);
});
