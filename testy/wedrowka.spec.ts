/**
 * Długa wędrówka po gęstej tablicy z 50 000 kresek: strona trzyma w pamięci najwyżej 200 kawałków i tylko ich kreski,
 * powrót w zapomniane miejsce pokazuje aktualny rysunek, a przesuwanie, rysowanie i gumka pozostają płynne.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { oczekujKoloru } from "./dwie-osoby";
import {
  BOK_KAWALKA,
  type DuzaTablica,
  EKRAN,
  type KreskaPisma,
  przegladarkaWlasciciela,
  przygotujDuzaTablice,
  widoczneKawalki,
} from "./duza-tablica";
import { dodaj, Karta, type Kawalek, kreska, zamykajKartyPoTestach } from "./karta";
import { mierzKlatki, oczekujPlynnosci } from "./plynnosc";
import { policzPiksele } from "./piksele";
import { SERWER, sprzatajPoTestach } from "./serwer";
import {
  dokrecDo,
  dwieKlatki,
  napisPrzyblizenia,
  panelPrzyblizenia,
  przeciagnij,
  type Punkt,
  wybierz,
} from "./tablica";

const NAJWIECEJ_KAWALKOW = 200;
/** Fragment ekranu bez nagłówka, paska narzędzi z lewej i dolnych paneli. */
const RYSUNEK = { x: 96, y: 80, width: EKRAN.width - 96, height: 900 };

sprzatajPoTestach();
zamykajKartyPoTestach();
// Nagrywanie śladu zrzuca ekran w każdej klatce i samo gubi klatki, więc pomiar płynności mierzyłby ślad.
test.use({ trace: "off" });
test.setTimeout(90_000);

let duza: DuzaTablica;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  duza = await przygotujDuzaTablice(16); // około 200 kresek w kawałku, więc pełna pamięć to prawie 40 000
});

const nazwa = ({ x, y }: Kawalek) => `${x},${y}`;

/** Strona na dużej tablicy, oddalona do 50%, z rogiem ekranu w punkcie 0,0. Podsłuchuje rozmowę z serwerem. */
class Wedrowiec {
  /** Wszystkie kawałki, o które strona kiedykolwiek prosiła. */
  readonly odwiedzone = new Set<string>();
  /** Kawałki z ostatniej prośby, które jeszcze nie przyszły w całości. */
  private czekajace = new Set<string>();
  /** Ostatnia prośba: kawałki i wersje, które strona zna. */
  private prosba = new Map<string, number>();
  private rog: Punkt = { x: 0, y: 0 };
  /** Ile kawałków przyszło od nowa, w całości. */
  odNowa = 0;
  /** Ile moich zmian zapisał serwer. */
  potwierdzone = 0;

  private constructor(readonly page: Page) {
    page.on("websocket", (ws) => {
      ws.on("framesent", ({ payload }) => this.wyslano(JSON.parse(payload.toString())));
      ws.on("framereceived", ({ payload }) => this.odebrano(JSON.parse(payload.toString())));
    });
  }

  static async otworz(browser: Browser, przygotuj?: (page: Page) => Promise<void>) {
    const page = await przegladarkaWlasciciela(browser, duza);
    await przygotuj?.(page);
    const wedrowiec = new Wedrowiec(page);
    await page.goto(`${SERWER}/tablica/${duza.tablica}`);
    await page.mouse.move(0, 0); // przybliżanie nie rusza punktu pod kursorem
    await dokrecDo(page, 50);
    await wedrowiec.czekajNaRysunek();
    return wedrowiec;
  }

  private wyslano({ typ, kawalki }: { typ: string; kawalki: (Kawalek & { wersja: number })[] }) {
    if (typ !== "kawalki") return;
    this.prosba = new Map(kawalki.map((kawalek) => [nazwa(kawalek), kawalek.wersja]));
    this.czekajace = new Set(this.prosba.keys());
    for (const kawalek of this.prosba.keys()) this.odwiedzone.add(kawalek);
  }

  private odebrano({ typ, x, y, odNowa, dalej }: Kawalek & { typ: string; odNowa: boolean; dalej: boolean }) {
    if (typ === "potwierdzenie") this.potwierdzone++;
    if (typ !== "kawalek") return;
    if (odNowa) this.odNowa++;
    if (!dalej) this.czekajace.delete(nazwa({ x, y }));
  }

  /** Wersja kawałka w ostatniej prośbie. 0 znaczy, że strona go nie pamięta. */
  wersja(kawalek: Kawalek) {
    return this.prosba.get(nazwa(kawalek));
  }

  private async czekajNaRysunek() {
    const widoczne = widoczneKawalki(this.rog, 0.5).map(nazwa);
    await expect
      .poll(() => widoczne.every((kawalek) => this.prosba.has(kawalek)) && this.czekajace.size, {
        message: "kawałki w drodze",
        intervals: [50], // przystanków jest dużo, a każdy trwa krótko
      })
      .toBe(0);
    await dwieKlatki(this.page);
  }

  /** Przesuwa róg ekranu w podane miejsce, liczone w kawałkach. */
  async idzDo(rog: Punkt) {
    const naPiksele = (kawalki: number) => (kawalki * BOK_KAWALKA) / 20;
    await this.page.mouse.wheel(naPiksele(rog.x - this.rog.x), naPiksele(rog.y - this.rog.y));
    this.rog = rog;
    await this.czekajNaRysunek();
  }

  /** Obchodzi całą tablicę. Środek mija na początku, a po nim ponad 200 innych kawałków, więc strona go zapomina. */
  async obejdzTablice() {
    for (const [i, y] of [1, -2, -5, -8, 4, 6].entries()) {
      const rzad = [-8, -4, 0, 4];
      for (const x of i % 2 ? rzad.reverse() : rzad) await this.idzDo({ x, y });
    }
    expect(this.odwiedzone.size, "odwiedzone kawałki").toBeGreaterThan(NAJWIECEJ_KAWALKOW);
  }

  /**
   * Średnia jasność kolejnych pól 10×10 pikseli. Pojedyncze piksele tej samej kreski mogą się trochę różnić na brzegu
   * fragmentu, który strona akurat dorysowała.
   */
  rysunek(): Promise<number[]> {
    return policzPiksele(this.page, RYSUNEK, ({ width, data }) => {
      const pola: number[] = Array(Math.ceil(width / 10) * Math.ceil(data.length / 4 / width / 10)).fill(0);
      for (let i = 0; i < data.length; i += 4) {
        const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
        pola[Math.floor(y / 10) * Math.ceil(width / 10) + Math.floor(x / 10)] += (data[i] + data[i + 1] + data[i + 2]) / 300;
      }
      return pola;
    });
  }

  /** Czeka, bo strona rysuje kawałek chwilę po tym, jak przyszedł. Brak jednej kreski zmienia pole o kilkadziesiąt. */
  async oczekujRysunku(rysunek: () => Promise<number[]>, opis: string) {
    await expect
      .poll(async () => {
        const [jest, ma] = await Promise.all([this.rysunek(), rysunek()]);
        return Math.max(...jest.map((jasnosc, i) => Math.abs(jasnosc - ma[i])));
      }, `${opis}: największa różnica jasności pola`)
      .toBeLessThan(12);
  }

  /** Identyfikatory wszystkich kresek, które są w pamięci strony, gdziekolwiek by je trzymała. */
  async kreskiWPamieci(): Promise<Set<string>> {
    const sesja = await this.page.context().newCDPSession(this.page);
    const { result: prototyp } = await sesja.send("Runtime.evaluate", { expression: "Object.prototype" });
    const { objects } = await sesja.send("Runtime.queryObjects", { prototypeObjectId: prototyp.objectId! });
    const { result } = await sesja.send("Runtime.callFunctionOn", {
      objectId: objects.objectId,
      functionDeclaration: `function () { return this.filter((o) => o.rodzaj === "kreska").map((o) => o.id); }`,
      returnByValue: true,
    });
    await sesja.detach();
    return new Set(result.value as string[]);
  }
}

/** Kawałki, przez które przechodzi kreska razem ze swoją grubością. */
function kawalkiKreski({ x, y, przesuniecia, grubosc }: KreskaPisma): string[] {
  const [xs, ys] = [[x], [y]];
  for (const [dx, dy] of przesuniecia) {
    xs.push((x += dx));
    ys.push((y += dy));
  }
  const numer = (wspolrzedna: number) => Math.floor(wspolrzedna / BOK_KAWALKA);
  const kawalki: string[] = [];
  for (let kx = numer(Math.min(...xs) - grubosc / 2); kx <= numer(Math.max(...xs) + grubosc / 2); kx++) {
    for (let ky = numer(Math.min(...ys) - grubosc / 2); ky <= numer(Math.max(...ys) + grubosc / 2); ky++) {
      kawalki.push(nazwa({ x: kx, y: ky }));
    }
  }
  return kawalki;
}

test("po wędrówce strona pamięta najwyżej 200 kawałków, a powrót pokazuje rysunek razem ze zmianami innych", async ({ browser }) => {
  const wedrowiec = await Wedrowiec.otworz(browser);
  await wedrowiec.obejdzTablice();

  const wPamieci = await wedrowiec.kreskiWPamieci();
  const brakujace = new Set(duza.kreski.filter(({ id }) => !wPamieci.has(id)).flatMap(kawalkiKreski));
  const zRysunkiem = new Set(duza.kreski.flatMap(kawalkiKreski));
  const pelne = new Set([...zRysunkiem].filter((kawalek) => !brakujace.has(kawalek)));
  const zbedne = duza.kreski.filter((k) => wPamieci.has(k.id) && !kawalkiKreski(k).some((kawalek) => pelne.has(kawalek)));
  expect(pelne.size, "kawałki, których wszystkie kreski są w pamięci").toBeLessThanOrEqual(NAJWIECEJ_KAWALKOW);
  expect(pelne.size, "pamięć jest wykorzystana").toBeGreaterThan(NAJWIECEJ_KAWALKOW / 2);
  expect(zbedne, "kreski spoza zapamiętanych kawałków").toEqual([]);

  const inny = await Karta.otworz({ adres: SERWER, tablica: duza.tablica }, duza.osoba);
  const naPoczatku = duza.kreski.filter((k) => kawalkiKreski(k).includes("1,1"));
  const nowa = { ...kreska({ x: 1, y: 1 }), kolor: "#ff0000", grubosc: 1000 };
  await inny.zapisz([...naPoczatku.slice(0, 50).map(({ id }) => ({ operacja: "usun", id })), dodaj(nowa)]);
  await wedrowiec.idzDo({ x: 0, y: 0 });

  expect(wedrowiec.wersja({ x: 1, y: 1 }), "początek był zapomniany").toBe(0);
  await oczekujKoloru(wedrowiec.page, [255, 0, 0], [{ x: (nowa.x + 10) / 20, y: nowa.y / 20 }]);
  const swiezy = await Wedrowiec.otworz(browser);
  await wedrowiec.oczekujRysunku(() => swiezy.rysunek(), "po powrocie tak samo jak po otwarciu na nowo");
});

test("po wędrówce przesuwanie na nowe kawałki, rysowanie i gumka nie gubią klatek", async ({ browser }) => {
  const wedrowiec = await Wedrowiec.otworz(browser);
  await wedrowiec.obejdzTablice();
  await wedrowiec.idzDo({ x: -8, y: -1 }); // stąd w prawo leżą zapomniane kawałki
  const { page } = wedrowiec;
  await panelPrzyblizenia(page).getByRole("button", { name: "Przybliż" }).click({ clickCount: 2 });
  await expect(napisPrzyblizenia(page)).toHaveText("100%");
  await page.mouse.move(960, 540); // kółko nad panelem nie przesuwa tablicy

  await test.step("przesuwanie", async () => {
    const wczesniej = wedrowiec.odNowa;
    const przesuwanie = await mierzKlatki(page);
    for (let i = 1; i <= 120; i++) await page.mouse.wheel(75, 4);
    const pomiar = await przesuwanie.zakoncz();
    expect(wedrowiec.odNowa - wczesniej, "kawałki, które przyszły w trakcie").toBeGreaterThan(10);
    oczekujPlynnosci(pomiar);
  });

  for (const narzedzie of ["Ołówek", "Gumka"] as const) {
    await test.step(narzedzie, async () => {
      await wybierz(page, narzedzie);
      await page.mouse.move(190, 140);
      await page.mouse.down();
      const ruch = await mierzKlatki(page);
      for (let i = 1; i <= 120; i++) await page.mouse.move(190 + i * 12.5, 140 + i * 6.7);
      await page.mouse.up();
      oczekujPlynnosci(await ruch.zakoncz());
    });
  }
});

test("moja zmiana, która czeka na potwierdzenie, przeżywa zapomnienie jej kawałka i zapisuje się po powrocie", async ({ browser }) => {
  let wstrzymaj = true;
  const wstrzymane: (() => void)[] = [];
  const wedrowiec = await Wedrowiec.otworz(browser, (page) =>
    page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
      const serwer = strona.connectToServer();
      strona.onMessage((dane) => {
        const wyslij = () => serwer.send(dane);
        if (wstrzymaj && JSON.parse(dane.toString()).typ === "zmiana") wstrzymane.push(wyslij);
        else wyslij();
      });
    }),
  );
  const { page } = wedrowiec;
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 600, y: 500 }, { x: 1300, y: 500 });
  await page.mouse.move(960, 540);
  await dwieKlatki(page);
  const zKreska = await wedrowiec.rysunek();

  await wedrowiec.obejdzTablice();
  await wedrowiec.idzDo({ x: 0, y: 0 });
  expect(wedrowiec.wersja({ x: 1, y: 1 }), "początek był zapomniany").toBe(0);
  await wedrowiec.oczekujRysunku(async () => zKreska, "niepotwierdzona kreska");

  expect(wstrzymane).toHaveLength(1);
  wstrzymaj = false;
  wstrzymane[0]();
  await expect.poll(() => wedrowiec.potwierdzone, "potwierdzenia").toBe(1);
  const swiezy = await Wedrowiec.otworz(browser);
  await swiezy.oczekujRysunku(async () => zKreska, "zapisana kreska");
});
