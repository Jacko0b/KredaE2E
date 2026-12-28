/**
 * KRE-141: koniec strzałki przypina się do prostokąta lub koła i idzie za nim. Sprawdzane po pikselach, po elementach
 * zapisanych na serwerze i przez protokół.
 *
 * Z projektu ekranu test zakłada: element strzałki ma opcjonalne pole
 * `przypiecia: { poczatek?: { element, x, y }, koniec?: { element, x, y } }`, gdzie x i y to część szerokości i wysokości
 * kształtu, a przypięty koniec leży w (lewy górny róg + zaokrąglone x × szerokosc, y × wysokosc). Przed puszczeniem widać
 * pomarańczowy kontur celu i żółte kółko na końcu. Nowych data-testid nie trzeba.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { dodaj, Karta, type Kawalek, zamykajKartyPoTestach } from "./karta";
import { CIASTECZKO, tablicaZOsobami } from "./konta";
import {
  otworzPanelKsztaltow,
  panelKsztaltow,
  ustawGrubosc,
  wybierzKsztalt,
  zamknijPanelKsztaltow,
  zaznacz,
  zaznaczenie,
} from "./ksztalty";
import { oczekujBezRamki, ramkaZaznaczenia } from "./ramka-zaznaczenia";
import { katalogTymczasowy, sprzatajPoTestach, STRONA, uruchom, zakoncz } from "./serwer";
import { przeciagnij, przytrzymaj, type Punkt } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
const ZOLTY_UCHWYT: Kolor = [255, 204, 0];
const POCZATEK_TABLICY = { x: 0, y: 0 };

type Przypiecie = { element: string; x: number; y: number };
type Ksztalt = { id: string; rodzaj: "ksztalt"; figura: string; x: number; y: number; szerokosc: number; wysokosc: number };
type Strzalka = {
  id: string;
  rodzaj: "strzalka";
  x: number;
  y: number;
  dx: number;
  dy: number;
  groty: string;
  przypiecia?: { poczatek?: Przypiecie; koniec?: Przypiecie };
};
type Element = Ksztalt | Strzalka;

const poczatek = (s: Strzalka): Punkt => ({ x: s.x, y: s.y });
const koniec = (s: Strzalka): Punkt => ({ x: s.x + s.dx, y: s.y + s.dy });
const miejsceNa = (k: Ksztalt, p: Przypiecie): Punkt => ({
  x: k.x + Math.round(p.x * k.szerokosc),
  y: k.y + Math.round(p.y * k.wysokosc),
});

async function elementy(karta: Karta, kawalek: Kawalek = POCZATEK_TABLICY) {
  const [odpowiedz] = await karta.patrz([kawalek]);
  return (odpowiedz.elementy ?? []) as unknown as Element[];
}

const ksztalty = (lista: Element[]) => lista.filter((e): e is Ksztalt => e.rodzaj === "ksztalt");
const strzalki = (lista: Element[]) => lista.filter((e): e is Strzalka => e.rodzaj === "strzalka");

/** Druga karta tej samej osoby, która czyta z serwera to, co zapisała przeglądarka. */
async function czytnik(page: Page) {
  const ciasteczko = (await page.context().cookies()).find((c) => c.name === CIASTECZKO)!;
  const adres = new URL(page.url()).origin;
  const tablica = page.url().split("/").pop()!;
  return Karta.otworz({ adres, tablica }, { cookie: `${CIASTECZKO}=${ciasteczko.value}` });
}

/** Czeka, aż na serwerze będzie tyle elementów. */
async function zapisane(karta: Karta, ile: number) {
  let lista: Element[] = [];
  await expect.poll(async () => (lista = await elementy(karta)).length, "elementy na serwerze").toBe(ile);
  return lista;
}

/** Czeka, aż jedyna strzałka i jedyny kształt na serwerze będą w tych miejscach ekranu (przy 100% piksel to 10 jednostek). */
async function oczekujNaSerwerze(karta: Karta, rog: Punkt, od: Punkt, doPunktu: Punkt, przypiety: boolean) {
  await expect
    .poll(async () => {
      const lista = await elementy(karta);
      const [k] = ksztalty(lista);
      const [s] = strzalki(lista);
      const roznice = [
        [k, rog],
        [poczatek(s), od],
        [koniec(s), doPunktu],
      ].flatMap(([jest, ma]) => [jest.x - ma.x * 10, jest.y - ma.y * 10]);
      const przypiecie = s.przypiecia?.koniec?.element === k.id;
      return roznice.every((r) => Math.abs(r) <= 10) && przypiecie === przypiety
        ? "zgodne"
        : `różnice: ${roznice.join(", ")}, przypięta: ${przypiecie}`;
    })
    .toBe("zgodne");
}

// Koło o środku (580, 280) i promieniu 80, a strzałka z lewej, puszczona 6 px przed jego obrysem.
const ROG_KOLA = { x: 500, y: 200 };
const START = { x: 200, y: 280 };
const NA_OBRYSIE = { x: 500, y: 280 };
/** Punkt obrysu koła z dala od strzałki i uchwytów zaznaczenia, za który się je przesuwa. */
const ZA_KOLO = { x: 523, y: 223 };
const PRZESUNIECIE = { x: 100, y: 200 };
const dalej = ({ x, y }: Punkt, o: Punkt = PRZESUNIECIE) => ({ x: x + o.x, y: y + o.y });
// Punkty na strzałce przed przesunięciem koła i po nim.
const NA_PRZED = [{ x: 300, y: 280 }, { x: 420, y: 280 }];
const NA_PO = [{ x: 300, y: 330 }, { x: 400, y: 380 }];

async function narysujKoloZeStrzalka(page: Page) {
  await oczekujPolaczenia(page);
  await ustawGrubosc(page, 6);
  await wybierzKsztalt(page, "Koło");
  await przeciagnij(page, ROG_KOLA, { x: 660, y: 360 });
  await wybierzKsztalt(page, "Strzałka");
  await przeciagnij(page, START, { x: 494, y: 280 });
}

async function przesunKsztalt(page: Page, za: Punkt, o: Punkt) {
  await zaznacz(page, za);
  await przeciagnij(page, za, dalej(za, o));
  await page.keyboard.press("Escape");
  await oczekujBezRamki(page);
}

test("koniec puszczony blisko obrysu ląduje na nim w dowolnym miejscu, a przed puszczeniem widać, że się przypnie", async ({
  browser,
}) => {
  const { page } = await wlasciciel(browser, {}, bezKursorow);
  await oczekujPolaczenia(page);
  await ustawGrubosc(page, 6);
  const serwer = await czytnik(page);
  await wybierzKsztalt(page, "Koło");
  await przeciagnij(page, ROG_KOLA, { x: 660, y: 360 });
  await wybierzKsztalt(page, "Prostokąt");
  await przeciagnij(page, { x: 200, y: 420 }, { x: 360, y: 540 });
  const [kolo, prostokat] = ksztalty(await zapisane(serwer, 2)).sort((a, b) => a.y - b.y);
  expect(kolo).toMatchObject({ x: 5000, y: 2000, szerokosc: 1600, wysokosc: 1600 });
  expect(prostokat).toMatchObject({ x: 2000, y: 4200, szerokosc: 1600, wysokosc: 1200 });

  await wybierzKsztalt(page, "Strzałka");
  await przytrzymaj(page, START, { x: 494, y: 280 });
  const konturKola = () =>
    expect
      .poll(async () => {
        const r = await ramkaZaznaczenia(page);
        if (!r) return "nic pomarańczowego";
        const bledy = [r.x0 - 494, r.y0 - 199, r.x1 - 661, r.y1 - 361];
        return bledy.every((b) => Math.abs(b) <= 4) ? "kontur całego koła" : `różni się o: ${bledy.join(", ")}`;
      })
      .toBe("kontur całego koła");
  await konturKola();
  await oczekujKoloru(page, ZOLTY_UCHWYT, [NA_OBRYSIE]);
  await page.mouse.move(475, 280, { steps: 5 });
  await oczekujBezRamki(page);
  await page.mouse.move(494, 280, { steps: 5 });
  await konturKola();
  await page.mouse.up();
  await oczekujBezRamki(page);

  // Każda następna strzałka: skąd, dokąd, który koniec ma się przypiąć, do czego i w którym miejscu ekranu.
  const skos = 80 / Math.SQRT2;
  const proby = [
    { od: { x: 300, y: 120 }, do: { x: 519, y: 219 }, ktory: "koniec", cel: kolo, ma: { x: 580 - skos, y: 280 - skos } },
    { od: { x: 800, y: 500 }, do: { x: 580, y: 354 }, ktory: "koniec", cel: kolo, ma: { x: 580, y: 360 } }, // od środka
    { od: { x: 666, y: 280 }, do: { x: 850, y: 280 }, ktory: "poczatek", cel: kolo, ma: { x: 660, y: 280 } },
    { od: { x: 130, y: 340 }, do: { x: 310, y: 414 }, ktory: "koniec", cel: prostokat, ma: { x: 310, y: 420 } },
    { od: { x: 480, y: 580 }, do: { x: 364, y: 544 }, ktory: "koniec", cel: prostokat, ma: { x: 360, y: 540 } }, // róg
  ] as const;
  const znane = new Set([kolo.id, prostokat.id]);
  const nowa = async (ile: number) => {
    const s = strzalki(await zapisane(serwer, ile)).find((s) => !znane.has(s.id))!;
    znane.add(s.id);
    return s;
  };
  const sprawdz = (s: Strzalka, ktory: "poczatek" | "koniec", cel: Ksztalt, ma: Punkt, opis: string) => {
    const przypiecie = s.przypiecia?.[ktory];
    expect(przypiecie?.element, `${opis}: przypięty element`).toBe(cel.id);
    const jest = ktory === "poczatek" ? poczatek(s) : koniec(s);
    expect(jest, `${opis}: miejsce wynika z przypięcia`).toEqual(miejsceNa(cel, przypiecie!));
    expect(Math.hypot(jest.x - ma.x * 10, jest.y - ma.y * 10), `${opis}: najbliższe miejsce obrysu`).toBeLessThanOrEqual(10);
    const { x, y } = przypiecie!;
    const odObrysu =
      cel.figura === "kolo"
        ? Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.5)
        : Math.min(x, 1 - x, y, 1 - y);
    expect(Math.abs(odObrysu), `${opis}: na obrysie`).toBeLessThan(0.002);
    expect(s.przypiecia?.[ktory === "poczatek" ? "koniec" : "poczatek"], `${opis}: drugi koniec wolny`).toBeUndefined();
  };
  sprawdz(await nowa(3), "koniec", kolo, NA_OBRYSIE, "z lewej");
  for (const [i, proba] of proby.entries()) {
    await przeciagnij(page, proba.od, proba.do);
    sprawdz(await nowa(4 + i), proba.ktory, proba.cel, proba.ma, `próba ${i + 1}`);
  }
  await oczekujBezRamki(page);
});

test("przesunięcie kształtu przez drugą osobę zabiera przypięty koniec u wszystkich, a jedno „Cofnij” oddaje oba", async ({
  browser,
}) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(kuba.page);
  await narysujKoloZeStrzalka(ola.page);
  await oczekujKoloru(kuba.page, CZARNY, NA_PRZED);
  const serwer = await czytnik(ola.page);

  await zaznacz(kuba.page, ZA_KOLO);
  await przytrzymaj(kuba.page, ZA_KOLO, dalej(ZA_KOLO));
  await oczekujKoloru(kuba.page, CZARNY, NA_PO); // już w trakcie ciągnięcia
  await kuba.page.mouse.up();
  await kuba.page.keyboard.press("Escape");
  await oczekujNaSerwerze(serwer, dalej(ROG_KOLA), START, dalej(NA_OBRYSIE), true);
  for (const { page } of [ola, kuba]) {
    await oczekujKoloru(page, CZARNY, NA_PO);
    await oczekujPustki(page, NA_PRZED);
  }

  await kuba.page.getByRole("button", { name: "Cofnij", exact: true }).click();
  await oczekujNaSerwerze(serwer, ROG_KOLA, START, NA_OBRYSIE, true);
  for (const { page } of [ola, kuba]) {
    await oczekujKoloru(page, CZARNY, NA_PRZED);
    await oczekujPustki(page, NA_PO);
  }
});

test("po odświeżeniu i ponownym uruchomieniu serwera strzałka nadal jest przypięta", async ({ browser }) => {
  // Własny serwer na osobnych danych, bo test go zatrzymuje.
  const dane = join(katalogTymczasowy(), "dane");
  const serwer = await uruchom({ dane, strona: STRONA });
  const { page } = await wlasciciel(browser, { adres: serwer.adres, dane }, bezKursorow);
  await narysujKoloZeStrzalka(page);
  await oczekujNaSerwerze(await czytnik(page), ROG_KOLA, START, NA_OBRYSIE, true);

  await zakoncz(serwer.proces, "SIGTERM");
  await uruchom({ dane, strona: STRONA, port: serwer.port });
  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujKoloru(page, CZARNY, NA_PRZED);

  await przesunKsztalt(page, ZA_KOLO, PRZESUNIECIE);
  await oczekujKoloru(page, CZARNY, NA_PO);
  await oczekujPustki(page, NA_PRZED);
  await oczekujNaSerwerze(await czytnik(page), dalej(ROG_KOLA), START, dalej(NA_OBRYSIE), true);
});

test("odciągnięcie końca od kształtu go odpina, więc kształt przesuwa się potem sam", async ({ browser }) => {
  const { page } = await wlasciciel(browser, {}, bezKursorow);
  await narysujKoloZeStrzalka(page);
  const serwer = await czytnik(page);
  await oczekujNaSerwerze(serwer, ROG_KOLA, START, NA_OBRYSIE, true);

  // Uchwyt końca leży 8 px za nim, a koniec przesuwa się o drogę wskaźnika.
  await zaznacz(page, NA_PRZED[0]);
  await przeciagnij(page, { x: 508, y: 280 }, { x: 508, y: 480 });
  await page.keyboard.press("Escape");
  const odciagniety = { x: 500, y: 480 };
  await oczekujNaSerwerze(serwer, ROG_KOLA, START, odciagniety, false);

  await przesunKsztalt(page, ZA_KOLO, PRZESUNIECIE);
  await oczekujNaSerwerze(serwer, dalej(ROG_KOLA), START, odciagniety, false);
  await oczekujKoloru(page, CZARNY, [{ x: 350, y: 380 }]);
});

test("środek wypełnionego kształtu nie przypina końca, a przeciągnięty tam przypięty koniec się odpina", async ({ browser }) => {
  const { page } = await wlasciciel(browser, {}, bezKursorow);
  await oczekujPolaczenia(page);
  await otworzPanelKsztaltow(page);
  await panelKsztaltow(page).getByRole("button", { name: "Wypełnienie", exact: true }).click();
  await zamknijPanelKsztaltow(page);
  const rog = { x: 500, y: 200 };
  await wybierzKsztalt(page, "Prostokąt");
  await przeciagnij(page, rog, { x: 900, y: 360 });
  const serwer = await czytnik(page);
  const srodek = { x: 700, y: 280 };
  const wWypelnieniu = { x: 850, y: 330 };
  const ruch = { x: 40, y: 20 };

  await wybierzKsztalt(page, "Strzałka");
  await przeciagnij(page, START, srodek);
  await zapisane(serwer, 2);
  await oczekujNaSerwerze(serwer, rog, START, srodek, false);
  await przesunKsztalt(page, wWypelnieniu, ruch);
  await oczekujNaSerwerze(serwer, dalej(rog, ruch), START, srodek, false);

  // Uchwyt leży 8 px za końcem. Koniec staje najpierw 6 px od lewego boku, od środka kształtu, a potem wraca na środek.
  await zaznacz(page, NA_PRZED[0]);
  await przeciagnij(page, { x: 708, y: 280 }, { x: 554, y: 280 });
  await oczekujNaSerwerze(serwer, dalej(rog, ruch), START, { x: 540, y: 280 }, true);
  await przeciagnij(page, { x: 548, y: 280 }, { x: 708, y: 280 });
  await oczekujNaSerwerze(serwer, dalej(rog, ruch), START, srodek, false);
  await page.keyboard.press("Escape");
  await przesunKsztalt(page, dalej(wWypelnieniu, ruch), ruch);
  await oczekujNaSerwerze(serwer, dalej(dalej(rog, ruch), ruch), START, srodek, false);
});

async function usun(page: Page, punkt: Punkt) {
  await zaznacz(page, punkt);
  await page.keyboard.press("Delete");
  await oczekujBezRamki(page);
}

const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true }).click();

/** Zmienia groty strzałki stojącej w dawnym miejscu i czeka, aż serwer to zapisze. */
async function dajGrotyNaObuKoncach(page: Page, serwer: Karta) {
  await zaznacz(page, NA_PRZED[0]);
  await zaznaczenie(page).getByRole("button", { name: "Groty na obu końcach" }).click();
  await page.keyboard.press("Escape");
  await expect.poll(async () => strzalki(await elementy(serwer))[0].groty).toBe("oba");
}

/** Strzałka idzie za kołem już w trakcie ciągnięcia, więc przeglądarka tej osoby wie, że jest przypięta. */
async function oczekujPrzypietejU(page: Page, za: Punkt, naMiejsce: Punkt, slad: Punkt[]) {
  await zaznacz(page, za);
  await przytrzymaj(page, za, naMiejsce);
  await oczekujKoloru(page, CZARNY, slad);
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await oczekujBezRamki(page);
}

test("przywrócona strzałka zostaje przypięta u obu osób, choć kształt zniknął i wrócił w różnej kolejności", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(kuba.page);
  await narysujKoloZeStrzalka(ola.page);
  await oczekujKoloru(kuba.page, CZARNY, [...NA_PRZED, ZA_KOLO]);
  const serwer = await czytnik(ola.page);

  await test.step("kształt wraca, gdy strzałki nie ma", async () => {
    await usun(kuba.page, ZA_KOLO);
    await oczekujPustki(ola.page, [ZA_KOLO]);
    await usun(ola.page, NA_PRZED[0]);
    await oczekujPustki(kuba.page, NA_PRZED);
    await cofnij(kuba.page);
    await oczekujKoloru(ola.page, CZARNY, [ZA_KOLO]);
    await cofnij(ola.page);
    await oczekujKoloru(kuba.page, CZARNY, NA_PRZED);

    await dajGrotyNaObuKoncach(ola.page, serwer);
    await oczekujNaSerwerze(serwer, ROG_KOLA, START, NA_OBRYSIE, true);
    await oczekujPrzypietejU(ola.page, ZA_KOLO, dalej(ZA_KOLO), NA_PO);
    await oczekujKoloru(kuba.page, CZARNY, NA_PO);
    await oczekujPrzypietejU(kuba.page, dalej(ZA_KOLO), ZA_KOLO, NA_PRZED);
    await oczekujNaSerwerze(serwer, ROG_KOLA, START, NA_OBRYSIE, true);
    await oczekujKoloru(ola.page, CZARNY, NA_PRZED);
  });

  await test.step("kształt znika, gdy strzałki nie ma, i wraca po niej", async () => {
    await usun(ola.page, NA_PRZED[0]);
    await oczekujPustki(kuba.page, NA_PRZED);
    await usun(kuba.page, ZA_KOLO);
    await oczekujPustki(ola.page, [ZA_KOLO]);
    await cofnij(ola.page);
    await oczekujKoloru(kuba.page, CZARNY, NA_PRZED);
    const [wolna] = strzalki(await zapisane(serwer, 1));
    expect(wolna.przypiecia, "bez kształtu strzałka jest wolna").toBeUndefined();

    await cofnij(kuba.page);
    await oczekujKoloru(ola.page, CZARNY, [ZA_KOLO]);
    await oczekujNaSerwerze(serwer, ROG_KOLA, START, NA_OBRYSIE, true);
    await oczekujPrzypietejU(ola.page, ZA_KOLO, dalej(ZA_KOLO), NA_PO);
  });
});

/** Kształt i strzałka do protokołu, w dziesiątych częściach jednostki. */
const prostokat = () => ({
  id: randomUUID(),
  rodzaj: "ksztalt",
  figura: "prostokat",
  x: 5000,
  y: 2000,
  szerokosc: 1000,
  wysokosc: 600,
  kolor: "#000000",
  grubosc: 30,
  krycie: 100,
});
const strzalka = <T extends object>(zmienione = {} as T) => ({
  id: randomUUID(),
  rodzaj: "strzalka",
  x: 1000,
  y: 2300,
  dx: 4000,
  dy: 0,
  groty: "brak",
  kolor: "#000000",
  grubosc: 30,
  krycie: 100,
  ...zmienione,
});
/** Lewy bok prostokąta, w połowie jego wysokości. */
const doBoku = (element: string) => ({ element, x: 0, y: 0.5 });
const przesun = (id: string, x: number, y: number) => ({ operacja: "przesun", id, x, y });

async function odpowiedzNa(karta: Karta, zmiany: object[]) {
  const id = randomUUID();
  karta.wyslij({ typ: "zmiana", id, zmiany });
  return karta.wiadomosc("odpowiedź na listę", (w) => (w.typ === "blad" || w.typ === "potwierdzenie") && w.id === id);
}

test("serwer liczy przypięty koniec i odsyła przesuniętą strzałkę także autorowi ruchu", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(2);
  const autor = await Karta.otworz(miejsce, osoby[0]);
  const widz = await Karta.otworz(miejsce, osoby[1]);
  await autor.patrz([POCZATEK_TABLICY]);
  const cel = prostokat();
  // Położenie przysłane przez przeglądarkę nie zgadza się z przypięciem, bo ktoś mógł właśnie przesunąć cel.
  const s = strzalka({ dx: 100, dy: 100, przypiecia: { koniec: doBoku(cel.id) } });
  await autor.zapisz([dodaj(cel), dodaj(s)]);
  const jedna = async (kawalek?: Kawalek) => strzalki(await elementy(widz, kawalek))[0];
  expect(await jedna()).toMatchObject({ x: 1000, y: 2300, dx: 4000, dy: 0, przypiecia: s.przypiecia });

  // Widz patrzy tylko tam, gdzie strzałki jeszcze nie ma, a dokąd sięgnie po przesunięciu.
  await widz.patrz([{ x: 0, y: 1 }]);
  const od = autor.odebrane.length;
  const lista = randomUUID();
  await autor.zapisz([przesun(cel.id, 5000, 15_000)], lista);
  const poPrzesunieciu = { id: s.id, x: 1000, y: 2300, dx: 4000, dy: 13_000 };
  const nowe = autor.odebrane.slice(od);
  const potwierdzenie = nowe.findIndex((w) => w.typ === "potwierdzenie" && w.id === lista);
  const uAutora = nowe.slice(0, potwierdzenie).flatMap((w) => (w.typ === "zmiana" ? (w.zmiany ?? []) : []));
  expect(uAutora.map((z) => z.element), "autor dostaje strzałkę przed potwierdzeniem").toContainEqual(
    expect.objectContaining(poPrzesunieciu),
  );
  const uWidza = await widz.zmianaElementu(s.id, "zmien");
  expect(uWidza.zmiany!.find((z) => z.element?.id === s.id)!.element).toMatchObject(poPrzesunieciu);
  expect(await jedna({ x: 0, y: 1 })).toMatchObject({ ...poPrzesunieciu, przypiecia: s.przypiecia });

  // Zmiana rozmiaru celu przesuwa koniec tak samo jak przesunięcie.
  await autor.zapisz([{ operacja: "zmien", element: { ...cel, x: 7000, y: 1000, wysokosc: 2000 } }]);
  expect(await jedna()).toMatchObject({ x: 1000, y: 2300, dx: 6000, dy: -300 });
});

test("przypięcie do elementu, którego nie ma na tej tablicy, odrzuca całą listę", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(1);
  const obca = await tablicaZOsobami(1);
  const cudzy = prostokat();
  await (await Karta.otworz(obca.miejsce, obca.osoby[0])).zapisz([dodaj(cudzy)]);
  const karta = await Karta.otworz(miejsce, osoby[0]);
  const cel = prostokat();
  const przypieta = strzalka({ przypiecia: { koniec: doBoku(cel.id) } });
  await karta.zapisz([dodaj(cel), dodaj(przypieta)]);

  for (const [opis, id] of [["inna tablica", cudzy.id], ["nigdzie", randomUUID()]]) {
    for (const zmiana of [
      dodaj(strzalka({ przypiecia: { koniec: doBoku(id) } })),
      dodaj(strzalka({ przypiecia: { poczatek: doBoku(id) } })),
      { operacja: "zmien", element: { ...przypieta, przypiecia: { koniec: doBoku(id) } } },
    ]) {
      const odpowiedz = await odpowiedzNa(karta, [dodaj(strzalka()), zmiana]);
      expect(odpowiedz.typ, `${opis}, ${zmiana.operacja}`).toBe("blad");
    }
  }
  const lista = await elementy(karta);
  expect(lista.map((e) => e.id).sort()).toEqual([cel.id, przypieta.id].sort());
  expect(strzalki(lista)[0].przypiecia).toEqual(przypieta.przypiecia);
});

test("strzałki przypięte do kształtu liczą się do limitu listy, która go przesuwa", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(1);
  const karta = await Karta.otworz(miejsce, osoby[0]);
  const cel = prostokat();
  await karta.zapisz([dodaj(cel)]);
  // Każda przechodzi przez około 60 kawałków, więc przesunięcie jednej to około 120 wpisów z limitu 4096.
  const przypnij = (ile: number, y: number) =>
    karta.zapisz(
      Array.from({ length: ile }, () => dodaj(strzalka({ x: 5000, y, dx: 600_000, przypiecia: { poczatek: doBoku(cel.id) } }))),
    );
  await przypnij(10, 2300);
  await karta.zapisz([przesun(cel.id, 5000, 2100)]);
  const stan = async () => {
    const lista = await elementy(karta);
    return { cel: ksztalty(lista)[0].y, strzalki: strzalki(lista).map((s) => s.y) };
  };
  expect(await stan()).toEqual({ cel: 2100, strzalki: Array(10).fill(2400) });

  await przypnij(20, 2400);
  await przypnij(20, 2400);
  const odmowa = await odpowiedzNa(karta, [przesun(cel.id, 5000, 2200)]);
  expect(odmowa).toMatchObject({ typ: "blad", zaDuza: true });
  expect(await stan(), "nic się nie ruszyło").toEqual({ cel: 2100, strzalki: Array(50).fill(2400) });
});
