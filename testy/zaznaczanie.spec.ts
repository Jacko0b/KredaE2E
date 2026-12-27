/**
 * KRE-097: narzędzie „Zaznaczanie” zaznacza kliknięciem element i przesuwa go przeciągnięciem. Ramkę poznaje po jej
 * pomarańczowych pikselach (#f76c00), które otaczają obrys kreski w odległości kilku pikseli.
 *
 * KRE-098: przeciągnięcie po pustym miejscu zaznacza ramką wiele elementów (Shift dodaje i odejmuje), a przesunięcie
 * wszystkich to jedna lista operacji `przesun` z nowym miejscem punktu początkowego (`id`, `x`, `y`).
 */
import { expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { Karta, dodaj, idElementow, kreska, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba, utworzTablice } from "./konta";
import { policzPiksele, POLE, type Prostokat, type Wycinek } from "./piksele";
import { mierzKlatki, narysujFale, oczekujPlynnosci } from "./plynnosc";
import { SERWER, sprzatajPoTestach } from "./serwer";
import {
  dotyk,
  dwieKlatki,
  naKresce,
  narysuj,
  otworzTablice,
  prowadzPen,
  przeciagnij,
  przytrzymaj,
  type Punkt,
  wybierz,
  wybierzWPanelu,
} from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła. Nagrywanie śladu samo gubi klatki i psułoby pomiar płynności.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000, trace: "off" });

const CZARNY: Kolor = [0, 0, 0];

/** Prostokąt wokół pomarańczowych pikseli tablicy, czyli wokół ramki zaznaczenia, albo `null`, gdy jej nie widać. */
async function ramkaZaznaczenia(page: Page, wycinek: Wycinek = POLE): Promise<Prostokat | null> {
  const znaleziona = await policzPiksele(page, wycinek, ({ width, data }) => {
    let wynik: Prostokat | null = null;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      // Rozmyty brzeg czerwonej kreski ma tyle samo zieleni co błękitu, a pomarańczowy dużo więcej zieleni.
      if (r < 220 || g < 80 || g > 170 || b > 110 || g - b < 40) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      wynik ??= { x0: x, y0: y, x1: x + 1, y1: y + 1 };
      wynik = { x0: Math.min(wynik.x0, x), y0: wynik.y0, x1: Math.max(wynik.x1, x + 1), y1: y + 1 };
    }
    return wynik;
  });
  if (!znaleziona) return null;
  const { x, y } = wycinek;
  return { x0: x + znaleziona.x0, y0: y + znaleziona.y0, x1: x + znaleziona.x1, y1: y + znaleziona.y1 };
}

/** Czeka na ramkę wokół linii od `od` do `doPunktu`: z każdej strony kilka pikseli dalej niż sama kreska. */
async function oczekujRamki(page: Page, od: Punkt, doPunktu: Punkt) {
  await expect
    .poll(
      async () => {
        const r = await ramkaZaznaczenia(page);
        if (!r) return "nie ma ramki";
        const odstepy = [od.x - r.x0, od.y - r.y0, r.x1 - doPunktu.x, r.y1 - doPunktu.y];
        return odstepy.every((o) => o >= 5 && o <= 12) ? "otacza" : `odstępy ramki: ${odstepy.join(", ")}`;
      },
      { message: `ramka wokół ${od.x},${od.y} – ${doPunktu.x},${doPunktu.y}` },
    )
    .toBe("otacza");
}

/** Ramka kreski z `narysuj(page, y)`. */
const oczekujRamkiKreski = (page: Page, y: number) => oczekujRamki(page, { x: 250, y }, { x: 750, y });

const oczekujBezRamki = (page: Page) => expect.poll(() => ramkaZaznaczenia(page), "bez ramki").toBeNull();

/** Kreska z `narysuj` stoi na wysokości `jest`, a na `nieMa` nic po niej nie zostało. */
async function oczekujKreski(page: Page, jest: number, nieMa: number) {
  await oczekujKoloru(page, CZARNY, naKresce(jest));
  await oczekujPustki(page, naKresce(nieMa));
}

type Wiadomosc = { typ: string; zmiany?: { operacja: string }[] };

test("klik zaznacza najwyższy element pod kursorem, a klik w puste miejsce odznacza", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 300);
  // Czerwona pionowa leży na czarnej poziomej.
  await wybierzWPanelu(page, "Ołówek", "Czerwony");
  await przeciagnij(page, { x: 500, y: 200 }, { x: 500, y: 400 });
  await oczekujKoloru(page, CZERWONY, [{ x: 500, y: 300 }]);

  await wybierz(page, "Zaznaczanie");
  await oczekujBezRamki(page);

  await page.mouse.click(500, 300);
  await oczekujRamki(page, { x: 500, y: 200 }, { x: 500, y: 400 });
  await page.mouse.click(350, 300);
  await oczekujRamkiKreski(page, 300);
  await page.mouse.click(900, 500);
  await oczekujBezRamki(page);
  await oczekujKoloru(page, CZARNY, naKresce(300).slice(0, 1));
});

test("przeciągnięcie przesuwa element, druga osoba widzi to po puszczeniu, a jedno „Cofnij” oddaje miejsce", async ({
  browser,
}) => {
  const wyslane: Wiadomosc[] = [];
  const ola = await wlasciciel(browser, {}, async (page) => {
    await bezKursorow(page);
    page.on("websocket", (ws) => ws.on("framesent", ({ payload }) => wyslane.push(JSON.parse(payload.toString()))));
  });
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await oczekujKoloru(kuba.page, CZARNY, naKresce(260));

  await wybierz(ola.page, "Zaznaczanie");
  const przed = wyslane.length;
  await przytrzymaj(ola.page, { x: 400, y: 260 }, { x: 400, y: 360 });
  await oczekujKreski(ola.page, 360, 260);
  await oczekujRamkiKreski(ola.page, 360);
  await oczekujKreski(kuba.page, 260, 360);
  await ola.page.mouse.up();

  for (const { page } of [ola, kuba]) await oczekujKreski(page, 360, 260);
  await oczekujRamkiKreski(ola.page, 360);
  await oczekujBezRamki(kuba.page); // zaznaczenie jest tylko moje
  // Ruch na żywo nie wychodzi do innych: od naciśnięcia poszła tylko jedna zmiana.
  const tablicy = wyslane.slice(przed).filter(({ typ }) => ["punkty", "porzuc", "zmiana"].includes(typ));
  expect(tablicy.map(({ typ, zmiany }) => [typ, zmiany?.map((z) => z.operacja)])).toEqual([["zmiana", ["przesun"]]]);
  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujPolaczenia(page);
    await oczekujKreski(page, 360, 260);
  }

  // Po odświeżeniu nie ma historii, więc cofanie sprawdza drugie przesunięcie.
  await wybierz(ola.page, "Zaznaczanie");
  await przeciagnij(ola.page, { x: 400, y: 360 }, { x: 400, y: 460 });
  for (const { page } of [ola, kuba]) await oczekujKreski(page, 460, 360);
  await ola.page.getByRole("button", { name: "Cofnij", exact: true }).click();
  for (const { page } of [ola, kuba]) await oczekujKreski(page, 360, 460);
  await oczekujRamkiKreski(ola.page, 360);
});

test("ramka idzie za elementem, który ktoś przesunął, i znika, gdy ktoś go usunie", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await oczekujKoloru(kuba.page, CZARNY, naKresce(260));

  await wybierz(ola.page, "Zaznaczanie");
  await ola.page.mouse.click(400, 260);
  await oczekujRamkiKreski(ola.page, 260);

  await wybierz(kuba.page, "Zaznaczanie");
  await przeciagnij(kuba.page, { x: 400, y: 260 }, { x: 400, y: 360 });
  await oczekujKreski(ola.page, 360, 260);
  await oczekujRamkiKreski(ola.page, 360);

  await wybierz(kuba.page, "Gumka");
  await przeciagnij(kuba.page, { x: 400, y: 335 }, { x: 400, y: 385 });
  await oczekujPustki(ola.page, naKresce(360));
  await oczekujBezRamki(ola.page);
});

test("cofnięcie przesunięcia kreski, którą ktoś usunął, nie zatrzymuje cofania wcześniejszych", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await narysuj(ola.page, 360);
  await wybierz(ola.page, "Zaznaczanie");
  await przeciagnij(ola.page, { x: 400, y: 360 }, { x: 400, y: 460 });
  await oczekujKreski(kuba.page, 460, 360);

  await wybierz(kuba.page, "Gumka");
  await przeciagnij(kuba.page, { x: 400, y: 435 }, { x: 400, y: 485 });
  await oczekujPustki(ola.page, naKresce(460));

  // Przesunięcie i narysowanie usuniętej kreski, a potem narysowanie pierwszej.
  const cofnij = ola.page.getByRole("button", { name: "Cofnij", exact: true });
  await cofnij.click();
  await cofnij.click();
  await dwieKlatki(ola.page);
  await oczekujKreski(ola.page, 260, 360);
  await cofnij.click();
  for (const { page } of [ola, kuba]) await oczekujPustki(page, naKresce(260));
  await expect(cofnij).toBeDisabled();
  await expect(ola.page.getByText("Nie udało się zapisać")).toHaveCount(0);
});

/** Po przesunięciu penem albo palcem: kreska i ramka są w nowym miejscu, także po odświeżeniu. */
async function oczekujZapisanegoPrzesuniecia(page: Page) {
  await oczekujKreski(page, 360, 260);
  await oczekujRamkiKreski(page, 360);
  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujKreski(page, 360, 260);
}

async function tablicaZKreskaDoZaznaczenia(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 260);
  await oczekujKoloru(page, CZARNY, naKresce(260));
  await wybierz(page, "Zaznaczanie");
}

test("penem da się zaznaczyć i przesunąć element", async ({ page }) => {
  await tablicaZKreskaDoZaznaczenia(page);
  const stuknij = async (punkt: Punkt) => (await prowadzPen(page, [punkt], () => 0.6))();

  await stuknij({ x: 400, y: 260 });
  await oczekujRamkiKreski(page, 260);
  await stuknij({ x: 900, y: 500 });
  await oczekujBezRamki(page);

  const droga = [260, 285, 310, 335, 360].map((y) => ({ x: 400, y }));
  const podnies = await prowadzPen(page, droga, () => 0.6);
  await podnies();
  await oczekujZapisanegoPrzesuniecia(page);
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true });

  test("palcem da się zaznaczyć cienką kreskę, także trafiając obok, i ją przesunąć", async ({ page }) => {
    await tablicaZKreskaDoZaznaczenia(page);
    const sesja = await page.context().newCDPSession(page);
    const stuknij = async (punkt: Punkt) => {
      await dotyk(sesja, "touchStart", { ...punkt, id: 1 });
      await dotyk(sesja, "touchEnd");
    };

    await stuknij({ x: 400, y: 275 }); // 15 px pod kreską: palec ma większy cel niż mysz
    await oczekujRamkiKreski(page, 260);
    await stuknij({ x: 900, y: 500 });
    await oczekujBezRamki(page);

    await dotyk(sesja, "touchStart", { x: 400, y: 260, id: 1 });
    for (const y of [285, 310, 335, 360]) {
      await dotyk(sesja, "touchMove", { x: 400, y, id: 1 });
      await dwieKlatki(page);
    }
    await dotyk(sesja, "touchEnd");
    await oczekujZapisanegoPrzesuniecia(page);
  });
});

async function zShiftem(page: Page, zrob: () => Promise<unknown>) {
  await page.keyboard.down("Shift");
  await zrob();
  await page.keyboard.up("Shift");
}

/** Czeka, aż pomarańczowa ramka obejmie dokładnie ten prostokąt, z dokładnością do grubości linii. */
async function oczekujRamkiWybierania(page: Page, { x0, y0, x1, y1 }: Prostokat) {
  await expect
    .poll(async () => {
      const r = await ramkaZaznaczenia(page);
      if (!r) return "nie ma ramki";
      const bledy = [r.x0 - x0, r.y0 - y0, r.x1 - x1, r.y1 - y1];
      return bledy.every((b) => Math.abs(b) <= 3) ? "jest" : `ramka różni się o: ${bledy.join(", ")}`;
    }, "ramka wybierania")
    .toBe("jest");
}

test("ramka zaznacza elementy leżące w niej w całości, a Shift z kliknięciem i z ramką dodaje i odejmuje", async ({
  page,
}) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  for (const y of [200, 300, 400]) await narysuj(page, y);
  await przeciagnij(page, { x: 250, y: 350 }, { x: 1000, y: 350 }); // wystaje poza ramkę
  await wybierz(page, "Zaznaczanie");

  await przytrzymaj(page, { x: 200, y: 150 }, { x: 800, y: 450 });
  await oczekujRamkiWybierania(page, { x0: 200, y0: 150, x1: 800, y1: 450 });
  await page.mouse.up();
  await oczekujRamki(page, { x: 250, y: 200 }, { x: 750, y: 400 }); // bez przeciętej kreski

  // Shift + klik odejmuje środkową, więc przesuwają się tylko skrajne.
  await zShiftem(page, () => page.mouse.click(400, 300));
  await przeciagnij(page, { x: 400, y: 200 }, { x: 400, y: 330 });
  await oczekujKoloru(page, CZARNY, [...naKresce(330), ...naKresce(530), ...naKresce(300), ...naKresce(350)]);
  await oczekujPustki(page, [...naKresce(200), ...naKresce(400)]);

  // Shift + ramka wokół dwóch wyższych: niezaznaczoną (300) dodaje, zaznaczoną (330) odejmuje, a 530 zostawia.
  await zShiftem(page, () => przeciagnij(page, { x: 200, y: 270 }, { x: 800, y: 340 }));
  await oczekujRamki(page, { x: 250, y: 300 }, { x: 750, y: 530 });
  await przeciagnij(page, { x: 400, y: 530 }, { x: 500, y: 530 });
  for (const y of [300, 530]) {
    await oczekujKoloru(page, CZARNY, [{ x: 820, y }]);
    await oczekujPustki(page, [{ x: 300, y }]);
  }
  await oczekujKoloru(page, CZARNY, naKresce(330));
  await oczekujPustki(page, [{ x: 820, y: 330 }]);
});

test("zaznaczone kliknięciami z Shiftem ruszają się razem i zachowują wzajemne położenie i kolejność", async ({
  page,
}) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 300);
  await wybierzWPanelu(page, "Ołówek", "Czerwony");
  await przeciagnij(page, { x: 500, y: 200 }, { x: 500, y: 400 });
  await wybierz(page, "Zaznaczanie");

  // Kliknięcia w odwrotnej kolejności niż rysowanie: czerwona i tak ma zostać na wierzchu.
  await page.mouse.click(500, 220);
  await zShiftem(page, () => page.mouse.click(350, 300));
  await oczekujRamki(page, { x: 250, y: 200 }, { x: 750, y: 400 });
  await przeciagnij(page, { x: 350, y: 300 }, { x: 450, y: 400 });

  await oczekujRamki(page, { x: 350, y: 300 }, { x: 850, y: 500 });
  await oczekujKoloru(page, CZERWONY, [
    { x: 600, y: 320 },
    { x: 600, y: 400 }, // skrzyżowanie
    { x: 600, y: 480 },
  ]);
  await oczekujKoloru(page, CZARNY, [
    { x: 400, y: 400 },
    { x: 800, y: 400 },
  ]);
  await oczekujPustki(page, [...naKresce(300), { x: 500, y: 220 }]);
});

// Duże zaznaczenia: ekran 1920×1080 i wiele krótkich fal, co druga penem.
const DUZY_EKRAN = { width: 1920, height: 1080 };
const DUZE_POLE: Wycinek = { x: 96, y: 80, width: 1700, height: 920 };

const siatka = (kolumny: number, wiersze: number, dx: number, dy: number) =>
  Array.from({ length: kolumny * wiersze }, (_, i) => ({
    x: 200 + (i % kolumny) * dx,
    y: 150 + Math.floor(i / kolumny) * dy,
  }));
const PIECSET = siatka(25, 20, 50, 30);

/** Prostokąt i liczba ciemnych pikseli, czyli samych czarnych kresek: bez kropek tła i pomarańczowych ramek. */
const czarne = (page: Page) =>
  policzPiksele(page, DUZE_POLE, ({ width, data }) => {
    const wynik = { x0: Infinity, y0: Infinity, x1: 0, y1: 0, ile: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 128) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      wynik.x0 = Math.min(wynik.x0, x);
      wynik.y0 = Math.min(wynik.y0, y);
      wynik.x1 = Math.max(wynik.x1, x);
      wynik.y1 = Math.max(wynik.y1, y);
      wynik.ile++;
    }
    return wynik;
  });
type Czarne = Awaited<ReturnType<typeof czarne>>;

/** Czeka, aż wszystkie czarne kreski będą tam, gdzie `wzor`, przesunięte o (dx, dy). */
async function oczekujRysunku(page: Page, wzor: Czarne, dx = 0, dy = 0) {
  await expect
    .poll(async () => {
      const jest = await czarne(page);
      const bledy = [jest.x0 - wzor.x0 - dx, jest.y0 - wzor.y0 - dy, jest.x1 - wzor.x1 - dx, jest.y1 - wzor.y1 - dy];
      const tyleSamo = Math.abs(jest.ile - wzor.ile) <= wzor.ile * 0.01;
      return tyleSamo && bledy.every((b) => Math.abs(b) <= 1) ? "jest" : `różnice: ${bledy}, piksele ${jest.ile}/${wzor.ile}`;
    }, `rysunek przesunięty o ${dx}, ${dy}`)
    .toBe("jest");
}

type Zapisy = { wyslane: Wiadomosc[]; odebrane: Wiadomosc[] };

/** Listy zmian, które strona wysłała i dostała, oraz potwierdzenia. Wywołaj przed otwarciem tablicy. */
function podsluchaj(page: Page): Zapisy {
  const zapisy: Zapisy = { wyslane: [], odebrane: [] };
  page.on("websocket", (ws) => {
    const zbieraj = (gdzie: Wiadomosc[]) => ({ payload }: { payload: string | Buffer }) => {
      const wiadomosc: Wiadomosc = JSON.parse(payload.toString());
      if (wiadomosc.typ === "zmiana" || wiadomosc.typ === "potwierdzenie") gdzie.push(wiadomosc);
    };
    ws.on("framesent", zbieraj(zapisy.wyslane));
    ws.on("framereceived", zbieraj(zapisy.odebrane));
  });
  return zapisy;
}

/** Rysuje fale, czeka na potwierdzenie wszystkich i wybiera „Zaznaczanie”. */
async function narysujDoZaznaczenia(page: Page, zapisy: Zapisy, poczatki: Punkt[]) {
  await wybierz(page, "Ołówek");
  await narysujFale(page, poczatki);
  await expect
    .poll(() => zapisy.odebrane.filter((w) => w.typ === "potwierdzenie").length, {
      message: "zapisane kreski",
      timeout: 60_000,
    })
    .toBe(poczatki.length);
  await wybierz(page, "Zaznaczanie");
}

const zaznaczWszystkie = (page: Page) => przeciagnij(page, { x: 170, y: 120 }, { x: 1700, y: 900 });
const odznaczWszystkie = (page: Page) => page.mouse.click(1750, 950);

/** Operacje w każdej liście zmian od podanego miejsca. */
const operacje = (wiadomosci: Wiadomosc[], od: number) =>
  wiadomosci
    .slice(od)
    .filter((w) => w.typ === "zmiana")
    .map((w) => w.zmiany!.map((z) => z.operacja));

test("przesunięcie 500 kresek to jedna wiadomość, druga osoba widzi wszystkie naraz, a jedno „Cofnij” je oddaje", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  let oli!: Zapisy;
  let kuby!: Zapisy;
  const ola = await wlasciciel(browser, {}, async (page) => {
    await page.setViewportSize(DUZY_EKRAN);
    await bezKursorow(page);
    oli = podsluchaj(page);
  });
  const kuba = await zaproszona(browser, ola, {}, async (page) => {
    await page.setViewportSize(DUZY_EKRAN);
    await bezKursorow(page);
    kuby = podsluchaj(page);
  });
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await narysujDoZaznaczenia(ola.page, oli, PIECSET);
  await expect.poll(() => kuby.odebrane.length, "Kuba dostał kreski").toBe(PIECSET.length);
  const przed = await czarne(kuba.page);
  await oczekujRysunku(ola.page, przed);

  const wyslane = oli.wyslane.length;
  const odebrane = kuby.odebrane.length;
  await zaznaczWszystkie(ola.page);
  await przeciagnij(ola.page, { x: 700, y: 400 }, { x: 800, y: 600 });
  await oczekujRysunku(kuba.page, przed, 100, 200);
  expect(operacje(oli.wyslane, wyslane)).toEqual([Array(500).fill("przesun")]);
  expect(operacje(kuby.odebrane, odebrane)).toEqual([Array(500).fill("zmien")]);

  await kuba.page.reload();
  await oczekujPolaczenia(kuba.page);
  await oczekujRysunku(kuba.page, przed, 100, 200);

  await ola.page.getByRole("button", { name: "Cofnij", exact: true }).click();
  await oczekujRysunku(kuba.page, przed);
  expect(operacje(oli.wyslane, wyslane).map((lista) => lista.length)).toEqual([500, 500]);
  await odznaczWszystkie(ola.page);
  await oczekujRysunku(ola.page, przed);
});

test("przeciąganie 500 zaznaczonych kresek nie gubi klatek", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize(DUZY_EKRAN);
  const zapisy = podsluchaj(page);
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await narysujDoZaznaczenia(page, zapisy, PIECSET);
  const przed = await czarne(page);

  await zaznaczWszystkie(page);
  await page.mouse.move(900, 500);
  await page.mouse.down();
  const przeciaganie = await mierzKlatki(page);
  for (let i = 1; i <= 120; i++) await page.mouse.move(900 + (i % 40) * 6, 500 + i);
  oczekujPlynnosci(await przeciaganie.zakoncz());
  await page.mouse.up();

  await odznaczWszystkie(page);
  await oczekujRysunku(page, przed, 0, 120);
});

test("zbyt duże zaznaczenie daje komunikat, a elementy zostają na miejscu", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(DUZY_EKRAN);
  const zapisy = podsluchaj(page);
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  // 1200 przesunięć nie mieści się w jednej wiadomości.
  await narysujDoZaznaczenia(page, zapisy, siatka(40, 30, 36, 24));
  const przed = await czarne(page);

  const wyslane = zapisy.wyslane.length;
  await zaznaczWszystkie(page);
  await przeciagnij(page, { x: 700, y: 400 }, { x: 800, y: 550 });
  await expect(page.getByRole("region", { name: "Osoby" }).getByRole("alert")).toContainText(
    "Za dużo elementów naraz, więc nic się nie zmieniło. Spróbuj z mniejszą częścią.",
  );
  await odznaczWszystkie(page);
  await oczekujRysunku(page, przed);
  expect(operacje(zapisy.wyslane, wyslane), "nic nie poszło do serwera, także w częściach").toEqual([]);

  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujRysunku(page, przed);
});

test("serwer przesuwa listę w całości albo wcale, a zbyt ciężką odrzuca z `zaDuza`", async () => {
  const osoba = await nowaOsoba(SERWER);
  const miejsce = { adres: SERWER, tablica: await utworzTablice(SERWER, osoba.cookie) };
  const autor = await Karta.otworz(miejsce, osoba);
  const kawalek = { x: 0, y: 0 };
  const zapiszPorcjami = async (kreski: ReturnType<typeof kreska>[], porcja: number) => {
    for (let i = 0; i < kreski.length; i += porcja) await autor.zapisz(kreski.slice(i, i + porcja).map(dodaj));
  };
  const lekkie = Array.from({ length: 500 }, () => kreska(kawalek));
  await zapiszPorcjami(lekkie, 100);
  const widz = await Karta.otworz(miejsce, osoba);
  await widz.patrz([kawalek]);

  const przesun = (kreski: { id: string }[], x: number) => kreski.map(({ id }) => ({ operacja: "przesun", id, x, y: 2000 }));
  await autor.zapisz(przesun(lekkie, 3000));
  const uWidza = await widz.wiadomosc("przesunięcie u drugiej karty", (w) => w.typ === "zmiana");
  expect(uWidza.zmiany!.map((z) => [z.operacja, z.element!.x, z.element!.y])).toEqual(
    Array(500).fill(["zmien", 3000, 2000]),
  );

  // Ostatnia kreska wyszłaby poza zakres współrzędnych, więc żadna się nie rusza.
  const poza = [...przesun(lekkie.slice(0, -1), 4000), ...przesun(lekkie.slice(-1), 1_000_000_000)];
  autor.wyslij({ typ: "zmiana", id: "0b0e7c5e-8f0a-4d0e-9a53-0d7f2f0c8a11", zmiany: poza });
  await autor.wiadomosc("odmowa listy poza zakresem", (w) => w.typ === "blad");

  const ciezkie = Array.from({ length: 100 }, () => kreska(kawalek, 500)); // razem ponad 512 KB wyglądu
  await zapiszPorcjami(ciezkie, 8);
  const lista = "5f0f5c0e-2b7a-4a53-9d55-9f6a2f6c1d22";
  autor.wyslij({ typ: "zmiana", id: lista, zmiany: przesun(ciezkie, 5000) });
  const odmowa = await autor.wiadomosc("odmowa zbyt ciężkiej listy", (w) => w.typ === "blad" && w.id === lista);
  expect(odmowa.zaDuza).toBe(true);

  const pozniej = await Karta.otworz(miejsce, osoba);
  const od = pozniej.odebrane.length;
  await pozniej.wczytajCaly(kawalek);
  const porcje = pozniej.odebrane.slice(od).filter((w) => w.typ === "kawalek");
  const miejsca = new Map(porcje.flatMap((w) => w.elementy ?? []).map((e) => [e.id, e.x]));
  expect(idElementow(porcje)).toHaveLength(600);
  expect(lekkie.map(({ id }) => miejsca.get(id))).toEqual(Array(500).fill(3000));
  expect(ciezkie.map(({ id }) => miejsca.get(id))).toEqual(Array(100).fill(1000));
});
