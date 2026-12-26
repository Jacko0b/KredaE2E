/**
 * KRE-013: rozmowa na żywo przez WebSocket pod GET /api/tablice/{id}/ws. Każda Karta to jedno połączenie, jak karta
 * przeglądarki. Wiadomości to tekst JSON z polem "typ". Test zakłada tylko te pola (inne mogą być dowolne):
 *
 * Od przeglądarki:
 * - {"typ":"kawalki","kawalki":[{"x","y","wersja"}]}: wszystko, co karta teraz widzi. x i y to numery kawałka,
 *   wersja 0 znaczy, że karta nic o nim nie wie.
 * - {"typ":"punkty", ...pola kreski: "id","x","y","przesuniecia","kolor","grubosc","krycie"}: część rysowanej kreski,
 *   x i y to punkt, od którego liczą się te przesunięcia.
 * - {"typ":"zmiana","id","zmiany"}: lista zmian jak w PROTOKOL.md.
 * - {"typ":"kursor","x","y"}
 *
 * Od serwera:
 * - {"typ":"kawalek","x","y","wersja","odNowa","dalej","elementy":[...],"usuniete":[id]}: jedna wiadomość na każdy
 *   kawałek z prośby, a przy bardzo dużym kilka, wszystkie oprócz ostatniej z "dalej". Element ma "id" i pola jak
 *   w "zmiana".
 * - {"typ":"punkty", ...pola jak wyżej}: ruch innej osoby.
 * - {"typ":"zmiana","zmiany":[{"operacja","element":{"id",...}} albo {"operacja":"usun","id"}]}: cudza zmiana.
 * - {"typ":"potwierdzenie","id","wersja"}: id zapisanej listy i wersja tablicy po niej. Dostaje je tylko autor,
 *   który nie dostaje własnej listy jako "zmiana".
 * - {"typ":"blad","powod"}
 *
 * Serwer może poza tym wysyłać "osoby" i inny ruch na żywo.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import WebSocket from "ws";
import { nowaOsoba, utworzTablice } from "./konta";
import { katalogTymczasowy, KORZEN, SERWER, sprzatajPoTestach, uruchom, zakoncz, zakonczony } from "./serwer";

sprzatajPoTestach();

// Każde konto i logowanie liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });

const karty: Karta[] = [];
test.afterEach(() => {
  for (const karta of karty.splice(0)) karta.ws.terminate();
});

type Kawalek = { x: number; y: number };
type Element = { id: string } & Record<string, unknown>;
type Wiadomosc = {
  typ: string;
  id?: string;
  x?: number;
  y?: number;
  wersja?: number;
  odNowa?: boolean;
  dalej?: boolean;
  powod?: string;
  przesuniecia?: number[][];
  elementy?: Element[] | null;
  usuniete?: string[] | null;
  zmiany?: { operacja: string; id?: string; element?: Element }[];
};
type Osoba = { nick: string; cookie: string };
type Miejsce = { adres: string; tablica: string };

const adresWs = ({ adres, tablica }: Miejsce) => `${adres.replace("http", "ws")}/api/tablice/${tablica}/ws`;

class Karta {
  readonly odebrane: Wiadomosc[] = [];
  zamknieta = false;
  private powodZamkniecia = "";
  private sluchacze = new Set<() => void>();

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (dane) => {
      this.odebrane.push(JSON.parse(dane.toString()));
      this.powiadom();
    });
    ws.on("close", (kod, opis) => {
      this.zamknieta = true;
      this.powodZamkniecia = `${kod} ${opis}`;
      this.powiadom();
    });
    ws.on("error", () => {}); // zerwanie widać po zdarzeniu "close"
  }

  static otworz(miejsce: Miejsce, osoba: Osoba): Promise<Karta> {
    const ws = new WebSocket(adresWs(miejsce), {
      headers: { Cookie: osoba.cookie, Origin: miejsce.adres },
      perMessageDeflate: false, // skompresowane wiadomości nie zapełniłyby buforów nieodbierającego
      handshakeTimeout: 10_000,
    });
    const karta = new Karta(ws);
    karty.push(karta);
    return new Promise((gotowe, blad) => {
      ws.once("open", () => gotowe(karta));
      ws.once("error", (e) => blad(new Error(`połączenie z ${adresWs(miejsce)}: ${e.message}`)));
    });
  }

  private powiadom() {
    for (const sluchacz of [...this.sluchacze]) sluchacz();
  }

  wyslij(wiadomosc: object | string) {
    this.ws.send(typeof wiadomosc === "string" ? wiadomosc : JSON.stringify(wiadomosc));
  }

  // Czeka, aż to, co karta odebrała, da wynik inny niż undefined.
  czekaj<T>(co: string, wynik: () => T | undefined, limit = 10_000): Promise<T> {
    return new Promise((gotowe, blad) => {
      const koniec = (zrob: () => void) => {
        clearTimeout(budzik);
        this.sluchacze.delete(sprawdz);
        zrob();
      };
      const porazka = (powod: string) => {
        const ostatnie = JSON.stringify(this.odebrane.slice(-3)).slice(0, 600);
        koniec(() => blad(new Error(`${co}: ${powod}. Ostatnie wiadomości: ${ostatnie}`)));
      };
      const sprawdz = () => {
        const w = wynik();
        if (w !== undefined) koniec(() => gotowe(w));
        else if (this.zamknieta) porazka(`połączenie zamknięte (${this.powodZamkniecia})`);
      };
      const budzik = setTimeout(() => porazka(`brak w ciągu ${limit} ms`), limit);
      this.sluchacze.add(sprawdz);
      sprawdz();
    });
  }

  wiadomosc(co: string, pasuje: (w: Wiadomosc) => boolean, limit?: number) {
    return this.czekaj(co, () => this.odebrane.find(pasuje), limit);
  }

  // Prosi o kawałki i czeka na odpowiedź o każdym z nich.
  async patrz(kawalki: Kawalek[], wersja = 0): Promise<Wiadomosc[]> {
    const od = this.odebrane.length;
    this.wyslij({ typ: "kawalki", kawalki: kawalki.map(({ x, y }) => ({ x, y, wersja })) });
    return this.czekaj("odpowiedzi o kawałkach", () => {
      const nowe = this.odebrane.slice(od).filter((w) => w.typ === "kawalek");
      const odpowiedzi = kawalki.map((k) => nowe.find((w) => w.x === k.x && w.y === k.y));
      return odpowiedzi.every((w) => w !== undefined) ? (odpowiedzi as Wiadomosc[]) : undefined;
    });
  }

  // Wczytuje kawałek ze wszystkich porcji i zwraca identyfikatory jego elementów.
  async wczytajCaly({ x, y }: Kawalek, limit?: number): Promise<string[]> {
    const od = this.odebrane.length;
    this.wyslij({ typ: "kawalki", kawalki: [{ x, y, wersja: 0 }] });
    const porcje = () => this.odebrane.slice(od).filter((w) => w.typ === "kawalek" && w.x === x && w.y === y);
    await this.czekaj("ostatnia porcja kawałka", () => porcje().find((w) => !w.dalej), limit);
    return idElementow(porcje());
  }

  potwierdzenie(lista: string, limit?: number) {
    return this.wiadomosc(`potwierdzenie listy ${lista}`, (w) => w.typ === "potwierdzenie" && w.id === lista, limit);
  }

  // Zapisuje listę i zwraca wersję tablicy po niej.
  async zapisz(zmiany: object[], id: string = randomUUID(), limit?: number): Promise<number> {
    this.wyslij({ typ: "zmiana", id, zmiany });
    return (await this.potwierdzenie(id, limit)).wersja!;
  }

  zmianaElementu(element: string, operacja = "dodaj") {
    return this.wiadomosc(`zmiana "${operacja}" elementu ${element}`, (w) => dotyczy(w, element, operacja));
  }
}

const dotyczy = (w: Wiadomosc, element: string, operacja: string) =>
  w.typ === "zmiana" && !!w.zmiany?.some((z) => z.operacja === operacja && (z.element?.id ?? z.id) === element);

const idElementow = (odpowiedzi: Wiadomosc[]) => odpowiedzi.flatMap((w) => (w.elementy ?? []).map((e) => e.id));

// Krótka kreska w środku kawałka (x, y). Kawałek ma bok 10240 dziesiątych części jednostki.
function kreska({ x, y }: Kawalek, punkty = 3) {
  return {
    id: randomUUID(),
    rodzaj: "kreska",
    x: x * 10240 + 1000,
    y: y * 10240 + 1000,
    przesuniecia: Array.from({ length: punkty }, (_, i) => [i % 200 < 100 ? 10 : -10, i % 2, 500]),
    kolor: "#000000",
    grubosc: 40,
    krycie: 100,
  };
}

const dodaj = (element: object) => ({ operacja: "dodaj", element });

function szczytPamieciKB(pid: number): number {
  return Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]);
}

async function zapytaj(adres: string, metoda: string, sciezka: string, osoba: Osoba, tresc?: object) {
  const odp = await fetch(`${adres}${sciezka}`, {
    method: metoda,
    headers: { Origin: adres, Cookie: osoba.cookie, "Content-Type": "application/json" },
    body: tresc && JSON.stringify(tresc),
  });
  expect(odp.ok, `${metoda} ${sciezka}: ${odp.status}`).toBe(true);
  return odp.status === 204 ? undefined : odp.json();
}

// Nowa tablica z tyloma osobami, ile trzeba. Pierwsza jest właścicielem.
async function tablicaZOsobami(ile: number, adres = SERWER, dane = process.env.KREDA_DANE) {
  const osoby = await Promise.all(Array.from({ length: ile }, () => nowaOsoba(adres, { dane })));
  const [wlasciciel, ...goscie] = osoby;
  const tablica = await utworzTablice(adres, wlasciciel.cookie);
  if (goscie.length > 0) {
    const sciezka = `/api/tablice/${tablica}/zaproszenia`;
    const { klucz } = await zapytaj(adres, "POST", sciezka, wlasciciel, { osoby: goscie.length });
    for (const gosc of goscie) await zapytaj(adres, "POST", "/api/dolaczenie", gosc, { klucz });
  }
  return { miejsce: { adres, tablica }, osoby };
}

const otworzKarty = (miejsce: Miejsce, osoby: Osoba[]) => Promise.all(osoby.map((o) => Karta.otworz(miejsce, o)));

const TU: Kawalek = { x: 0, y: 0 };
const DALEKO: Kawalek = { x: 50, y: -50 };

// Dodaje do kawałka TU 360 długich kresek, razem około 20 MB, i zwraca ich identyfikatory. Rysuje sześć osób, żeby żadna
// nie zbliżyła się do limitu 100 wiadomości na sekundę.
async function wypelnijKawalek(miejsce: Miejsce, osoby: Osoba[]): Promise<string[]> {
  const autorzy = await otworzKarty(miejsce, osoby.slice(0, 6));
  const dodane = await Promise.all(
    autorzy.map(async (karta) => {
      const moje: string[] = [];
      for (let i = 0; i < 60; i++) {
        const element = kreska(TU, 5000);
        await karta.zapisz([dodaj(element)]);
        moje.push(element.id);
      }
      return moje;
    }),
  );
  return dodane.flat();
}

// Karta, która prosi o cały kawałek TU i niczego nie odbiera.
async function otworzNieodbierajaca(miejsce: Miejsce, osoba: Osoba) {
  const karta = await Karta.otworz(miejsce, osoba);
  karta.ws.pause();
  karta.wyslij({ typ: "kawalki", kawalki: [{ ...TU, wersja: 0 }] });
}

test("patrzący na ten sam kawałek widzą kreskę w trakcie i po zakończeniu, a patrzący gdzie indziej nic", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(3);
  const [ola, kuba, iza] = await otworzKarty(miejsce, osoby);
  const drugaKartaOli = await Karta.otworz(miejsce, osoby[0]);
  for (const karta of [ola, kuba, drugaKartaOli]) await karta.patrz([TU]);
  await iza.patrz([DALEKO]);

  const kreskaOli = kreska(TU);
  const { rodzaj: _, ...wTrakcie } = kreskaOli;
  ola.wyslij({ typ: "punkty", ...wTrakcie });
  for (const karta of [kuba, drugaKartaOli]) {
    const punkty = await karta.wiadomosc("punkty Oli", (w) => w.typ === "punkty" && w.id === kreskaOli.id);
    expect(punkty).toMatchObject({ x: kreskaOli.x, y: kreskaOli.y, przesuniecia: kreskaOli.przesuniecia });
  }
  // Niedokończona kreska nie trafia do bazy.
  const nowaKarta = await Karta.otworz(miejsce, osoby[1]);
  expect(idElementow(await nowaKarta.patrz([TU]))).toEqual([]);

  const lista = randomUUID();
  const wersja = await ola.zapisz([dodaj(kreskaOli)], lista);
  for (const karta of [kuba, drugaKartaOli, nowaKarta]) {
    const zmiana = await karta.zmianaElementu(kreskaOli.id);
    expect(zmiana.zmiany![0].element).toMatchObject(kreskaOli);
  }
  expect(await ola.zapisz([dodaj(kreskaOli)], lista), "ta sama lista wysłana ponownie").toBe(wersja);

  const kreskaKuby = kreska(TU);
  const { rodzaj: __, ...punktyKuby } = kreskaKuby;
  kuba.wyslij({ typ: "punkty", ...punktyKuby });
  await ola.wiadomosc("punkty Kuby", (w) => w.typ === "punkty" && w.id === kreskaKuby.id);
  await kuba.zapisz([dodaj(kreskaKuby)]);
  await ola.zmianaElementu(kreskaKuby.id);
  expect(ola.odebrane.filter((w) => dotyczy(w, kreskaOli.id, "dodaj")), "własna zmiana wraca do autora").toEqual([]);

  // Przeniesienie do kawałka Izy dostają oglądający stary i nowy kawałek. Dla Izy to pierwsza wiadomość o rysunku,
  // więc wszystkiego, co działo się wcześniej gdzie indziej, nie dostała.
  const przeniesiona = { ...kreskaOli, x: kreska(DALEKO).x, y: kreska(DALEKO).y };
  await ola.zapisz([{ operacja: "zmien", element: przeniesiona }]);
  await iza.zmianaElementu(kreskaOli.id, "zmien");
  await kuba.zmianaElementu(kreskaOli.id, "zmien");
  const rysunekIzy = iza.odebrane.filter((w) => w.typ === "zmiana" || w.typ === "punkty");
  expect(rysunekIzy).toHaveLength(1);
});

test("potwierdzona zmiana jest w bazie po natychmiastowym zabiciu serwera", async () => {
  const dane = katalogTymczasowy();
  const pierwszy = await uruchom({ dane });
  const { miejsce, osoby } = await tablicaZOsobami(1, pierwszy.adres, dane);
  const karta = await Karta.otworz(miejsce, osoby[0]);

  const element = kreska(TU);
  await karta.zapisz([dodaj(element)]);
  await zakoncz(pierwszy.proces, "SIGKILL");

  const drugi = await uruchom({ dane });
  const po = await Karta.otworz({ ...miejsce, adres: drugi.adres }, osoby[0]);
  const [odpowiedz] = await po.patrz([TU]);
  expect(odpowiedz.elementy).toEqual([expect.objectContaining(element)]);
});

test("po SIGTERM serwer z otwartymi połączeniami kończy w 5 sekund i nie traci zmian", async () => {
  const dane = katalogTymczasowy();
  const pierwszy = await uruchom({ dane });
  const { miejsce, osoby } = await tablicaZOsobami(1, pierwszy.adres, dane);
  const karta = await Karta.otworz(miejsce, osoby[0]);
  await karta.patrz([TU]);
  const element = kreska(TU);
  await karta.zapisz([dodaj(element)]);

  pierwszy.proces.kill("SIGTERM");
  await expect.poll(() => zakonczony(pierwszy.proces), { timeout: 5_000, intervals: [100] }).toBe(true);
  expect(pierwszy.proces.exitCode, pierwszy.log()).toBe(0);
  await karta.czekaj("zamknięcie połączenia", () => karta.zamknieta || undefined);

  const drugi = await uruchom({ dane });
  const po = await Karta.otworz({ ...miejsce, adres: drugi.adres }, osoby[0]);
  expect(idElementow(await po.patrz([TU]))).toEqual([element.id]);
});

test("zmiana wysłana w chwili wejścia na kawałek zawsze dociera do wchodzącego", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(2);
  const piszacy = await Karta.otworz(miejsce, osoby[0]);

  for (let i = 0; i < 30; i++) {
    const wchodzacy = await Karta.otworz(miejsce, osoby[1]);
    const element = kreska(TU);
    const lista = randomUUID();
    const zmiana = () => piszacy.wyslij({ typ: "zmiana", id: lista, zmiany: [dodaj(element)] });
    const wejscie = () => wchodzacy.wyslij({ typ: "kawalki", kawalki: [{ ...TU, wersja: 0 }] });
    for (const wyslij of i % 2 ? [zmiana, wejscie] : [wejscie, zmiana]) wyslij();

    await wchodzacy.czekaj(`próba ${i + 1}: element w kawałku albo w zmianie`, () =>
      wchodzacy.odebrane.some((w) => dotyczy(w, element.id, "dodaj") || idElementow([w]).includes(element.id))
        || undefined,
    );
    await piszacy.potwierdzenie(lista);
    wchodzacy.ws.close();
  }
});

test("osoba, która nie odbiera, nie spowalnia innych, a po powrocie dostaje różnice", async () => {
  test.setTimeout(180_000);
  // Czterech piszących, żeby żaden nie zbliżył się do limitu 100 wiadomości na sekundę.
  const { miejsce, osoby } = await tablicaZOsobami(6);
  const [sluchacz, odbiorca, ...piszacy] = await otworzKarty(miejsce, osoby);
  const kawalki = Array.from({ length: 40 }, (_, x) => ({ x, y: 0 }));

  const pierwsza = kreska(TU);
  const wersja = await piszacy[0].zapisz([dodaj(pierwsza)]);
  await sluchacz.patrz(kawalki);
  await odbiorca.patrz(kawalki);
  sluchacz.ws.pause();

  // Razem około 17 MB, czyli dużo więcej, niż mieszczą bufory połączenia i rozsądna kolejka.
  const dodane: string[] = [];
  await Promise.all(
    piszacy.map(async (karta, p) => {
      for (let i = 0; i < 80; i++) {
        const element = kreska(kawalki[(p * 80 + i) % kawalki.length], 5000);
        await karta.zapisz([dodaj(element)], randomUUID(), 5_000);
        dodane.push(element.id);
      }
    }),
  );
  for (const id of dodane) await odbiorca.zmianaElementu(id);

  sluchacz.ws.resume();
  await sluchacz.czekaj("serwer rozłącza nieodbierającego", () => sluchacz.zamknieta || undefined, 15_000);

  const poPowrocie = await Karta.otworz(miejsce, osoby[0]);
  const roznice = await poPowrocie.patrz(kawalki, wersja);
  expect(roznice.filter((w) => w.odNowa), "różnice, a nie całe kawałki").toEqual([]);
  expect(idElementow(roznice).sort()).toEqual(dodane.sort());
});

test("usunięty członek i wylogowana osoba tracą połączenia w ciągu sekundy", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(3);
  const [wlasciciel, czlonek, wychodzacy] = osoby;
  const [ola, kuba, iza] = await otworzKarty(miejsce, osoby);
  const drugaKartaKuby = await Karta.otworz(miejsce, czlonek);
  for (const karta of [ola, kuba, drugaKartaKuby, iza]) await karta.patrz([TU]);

  const czlonkowie = `/api/tablice/${miejsce.tablica}/czlonkowie`;
  const lista: { id: number; nick: string }[] = await zapytaj(SERWER, "GET", czlonkowie, wlasciciel);
  await zapytaj(SERWER, "DELETE", `${czlonkowie}/${lista.find((c) => c.nick === czlonek.nick)!.id}`, wlasciciel);
  for (const karta of [kuba, drugaKartaKuby]) {
    await karta.czekaj("rozłączenie usuniętego", () => karta.zamknieta || undefined, 1_000);
  }

  const element = kreska(TU);
  await ola.zapisz([dodaj(element)]);
  await iza.zmianaElementu(element.id);
  for (const karta of [kuba, drugaKartaKuby]) {
    expect(karta.odebrane.filter((w) => w.typ === "zmiana")).toEqual([]);
  }

  await zapytaj(SERWER, "DELETE", "/api/logowanie", wychodzacy);
  await iza.czekaj("rozłączenie wylogowanego", () => iza.zamknieta || undefined, 1_000);
  expect(ola.zamknieta, "pozostali zostają").toBe(false);
});

// Status odpowiedzi na próbę połączenia: 101 znaczy, że serwer je przyjął.
function statusPolaczenia(miejsce: Miejsce, naglowki: Record<string, string>): Promise<number> {
  const ws = new WebSocket(adresWs(miejsce), { headers: naglowki, handshakeTimeout: 10_000 });
  return new Promise((gotowe, blad) => {
    ws.on("open", () => gotowe(101));
    ws.on("unexpected-response", (_, odpowiedz) => gotowe(odpowiedz.statusCode!));
    ws.on("error", blad);
  }).finally(() => ws.terminate()) as Promise<number>;
}

test("połączenie dostaje tylko zalogowany członek ze strony Kredy", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(1);
  const obcy = await nowaOsoba(SERWER);
  const { cookie } = osoby[0];

  expect(await statusPolaczenia(miejsce, { Cookie: cookie, Origin: SERWER })).toBe(101);
  expect(await statusPolaczenia(miejsce, { Cookie: cookie, Origin: "https://obca.example" })).toBe(403);
  expect(await statusPolaczenia(miejsce, { Cookie: cookie }), "bez Origin").toBe(403);
  expect(await statusPolaczenia(miejsce, { Origin: SERWER }), "bez sesji").toBe(401);
  expect(await statusPolaczenia(miejsce, { Cookie: obcy.cookie, Origin: SERWER }), "obcy").toBe(404);
});

test("błędne, zbyt duże i zbyt częste wiadomości kończą się błędem lub rozłączeniem, a pokój działa dalej", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(2);
  const [ola, kuba] = await otworzKarty(miejsce, osoby);
  await ola.patrz([TU]);

  const zmiana = (z: object) => ({ typ: "zmiana", id: randomUUID(), zmiany: [z] });
  const bledne: Record<string, (object | string)[]> = {
    "to nie JSON": ["{"],
    "nieznany typ": [{ typ: "nieznany" }],
    "zły kolor": [zmiana(dodaj({ ...kreska(TU), kolor: "czarny" }))],
    "zmiana nieistniejącego": [zmiana({ operacja: "zmien", element: kreska(TU) })],
    "ponad 64 KB": [{ typ: "kursor", x: 0, y: 0, smiec: "a".repeat(70_000) }],
    "500 wiadomości naraz": Array.from({ length: 500 }, () => ({ typ: "kursor", x: 0, y: 0 })),
  };
  for (const [nazwa, wiadomosci] of Object.entries(bledne)) {
    const karta = await Karta.otworz(miejsce, osoby[1]);
    for (const w of wiadomosci) karta.wyslij(w);
    const skutek = await karta.czekaj(`${nazwa}: błąd albo rozłączenie`, () =>
      karta.odebrane.find((w) => w.typ === "blad") ?? (karta.zamknieta ? "rozłączenie" : undefined),
    );
    if (skutek !== "rozłączenie") expect(skutek.powod, nazwa).toEqual(expect.stringMatching(/\S/));
    karta.ws.terminate();
  }

  // Karta Kuby z początku też mogła stracić prawo wysyłania po serii, więc pisze nowa osoba w pokoju: Ola.
  const element = kreska(TU);
  const nowaKarta = await Karta.otworz(miejsce, osoby[0]);
  await nowaKarta.zapisz([dodaj(element)]);
  await ola.zmianaElementu(element.id);
  expect(idElementow(await nowaKarta.patrz([TU])), "błędne zmiany niczego nie zapisały").toEqual([element.id]);
  expect(kuba.odebrane.filter((w) => w.typ === "zmiana"), "karta bez prośby o kawałki").toEqual([]);
});

test("dziesięć rysujących osób na tablicy z 50 000 kresek mieści się w 60 MB pamięci serwera", async () => {
  test.setTimeout(240_000);
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const pierwszy = await uruchom({ dane, program });
  const { miejsce, osoby } = await tablicaZOsobami(10, pierwszy.adres, dane);

  // 10 osób po 25 list po 200 kresek, rozłożonych na 20×20 kawałków. Nikt nie przekracza 100 wiadomości na sekundę.
  const zapelniajacy = await otworzKarty(miejsce, osoby);
  await Promise.all(
    zapelniajacy.map(async (karta, o) => {
      for (let l = 0; l < 25; l++) {
        const zmiany = Array.from({ length: 200 }, (_, i) => {
          const nr = (o * 25 + l) * 200 + i;
          return dodaj(kreska({ x: nr % 20, y: Math.floor(nr / 20) % 20 }, 8));
        });
        await karta.zapisz(zmiany, randomUUID(), 30_000);
      }
    }),
  );
  // Nowy proces, żeby pomiar nie obejmował jednorazowego zapełniania tablicy.
  await zakoncz(pierwszy.proces, "SIGTERM");
  const drugi = await uruchom({ dane, program });
  const rysujacy = await otworzKarty({ ...miejsce, adres: drugi.adres }, osoby);

  // Ekran 1920×1080 z rzędem zapasu to około 4×3 kawałki. Wszyscy patrzą na to samo miejsce, więc dostają
  // nawzajem cały swój ruch.
  const widok = Array.from({ length: 12 }, (_, i) => ({ x: i % 4, y: Math.floor(i / 4) }));
  const naKarte = await Promise.all(rysujacy.map(async (karta) => idElementow(await karta.patrz(widok)).length));
  expect(naKarte, "każdy dostaje wszystkie kreski z widoku").toEqual(Array(10).fill(12 * 125));

  const dodane = await Promise.all(
    rysujacy.map(async (karta, o) => {
      const moje: string[] = [];
      for (let i = 0; i < 20; i++) {
        const element = kreska(widok[(o + i) % widok.length], 100);
        const { rodzaj: _, ...punkty } = element;
        karta.wyslij({ typ: "punkty", ...punkty });
        await karta.zapisz([dodaj(element)]);
        moje.push(element.id);
      }
      return moje;
    }),
  );
  for (const [o, karta] of rysujacy.entries()) {
    for (const id of dodane.filter((_, inny) => inny !== o).flat()) await karta.zmianaElementu(id);
  }

  expect(szczytPamieciKB(drugi.proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});

test("dwadzieścia nieodbierających kart na dużym kawałku mieści się w 60 MB i nie wstrzymuje innych", async () => {
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const pierwszy = await uruchom({ dane, program });
  const { miejsce, osoby } = await tablicaZOsobami(6, pierwszy.adres, dane);
  const dodane = await wypelnijKawalek(miejsce, osoby);
  await zakoncz(pierwszy.proces, "SIGTERM");

  // Nowy proces, żeby pomiar nie obejmował zapełniania kawałka.
  const drugi = await uruchom({ dane, program });
  const adres = { ...miejsce, adres: drugi.adres };
  await Promise.all(Array.from({ length: 20 }, () => otworzNieodbierajaca(adres, osoby[0])));
  const inna = await Karta.otworz(adres, osoby[1]);
  expect((await inna.wczytajCaly(TU, 20_000)).sort()).toEqual(dodane.sort());
  expect(szczytPamieciKB(drugi.proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});

test("nieodbierające karty wielu osób mieszczą się w 60 MB, a na innej tablicy można rysować", async () => {
  test.setTimeout(180_000);
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const { adres, proces } = await uruchom({ dane, program });
  const nieodbierajacy = await Promise.all(Array.from({ length: 6 }, () => tablicaZOsobami(1, adres, dane)));
  const inna = await tablicaZOsobami(2, adres, dane);
  const [rysujaca, ogladajaca] = await otworzKarty(inna.miejsce, inna.osoby);
  await ogladajaca.patrz([TU]);

  // Każda osoba ma na własnej tablicy 19 kart, które przestały odbierać, i jedną, która zapisuje.
  const autorzy = await Promise.all(
    nieodbierajacy.map(async ({ miejsce, osoby: [osoba] }) => {
      const [autor, ...milczace] = await otworzKarty(miejsce, Array.from({ length: 20 }, () => osoba));
      for (const karta of milczace) {
        await karta.patrz([TU]);
        karta.ws.pause();
      }
      return autor;
    }),
  );
  // Z prośbami 19 kart o kawałek każda osoba wysyła mniej niż 100 wiadomości, więc nie przekroczy limitu na sekundę.
  for (let i = 0; i < 80; i++) {
    const element = kreska(TU);
    await Promise.all([
      rysujaca.zapisz([dodaj(element)]).then(() => ogladajaca.zmianaElementu(element.id)),
      ...autorzy.map((autor) => autor.zapisz([dodaj(kreska(TU, 5000))])),
    ]);
  }
  expect(szczytPamieciKB(proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});

test("nieodbierające karty dziesięciu osób, które wciąż łączą się od nowa, nie wstrzymują kawałków innej tablicy", async () => {
  test.setTimeout(180_000);
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const pierwszy = await uruchom({ dane, program });
  const { miejsce, osoby } = await tablicaZOsobami(10, pierwszy.adres, dane);
  await wypelnijKawalek(miejsce, osoby);
  const inna = await tablicaZOsobami(1, pierwszy.adres, dane);
  const [autor] = await otworzKarty(inna.miejsce, inna.osoby);
  const element = kreska(TU);
  await autor.zapisz([dodaj(element)]);
  await zakoncz(pierwszy.proces, "SIGTERM");

  // Nowy proces, żeby pomiar nie obejmował zapełniania kawałka.
  const { adres, proces } = await uruchom({ dane, program });
  const wczytujaca = await Karta.otworz({ ...inna.miejsce, adres }, inna.osoby[0]);
  // Każda osoba stale dokłada karty, a serwer zamyka te ponad limit. Rund jest mniej niż 100, więc wczytująca karta nie
  // przekroczy limitu wiadomości na sekundę.
  for (let runda = 0; runda < 90; runda++) {
    const [elementy] = await Promise.all([
      wczytujaca.wczytajCaly(TU, 1_000),
      ...osoby.flatMap((osoba) => Array.from({ length: 5 }, () => otworzNieodbierajaca({ ...miejsce, adres }, osoba))),
    ]);
    expect(elementy, `runda ${runda}`).toEqual([element.id]);
  }
  expect(szczytPamieciKB(proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});

test("duże przywrócenie oglądane przez karty z różnymi kawałkami mieści się w 60 MB", async () => {
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const { adres, proces } = await uruchom({ dane, program });
  const { miejsce, osoby } = await tablicaZOsobami(3, adres, dane);
  const autor = await Karta.otworz(miejsce, osoby[0]);

  // Duże kreski są wspólne i zajmują razem prawie 1 MB. Mała na własnym kawałku sprawia, że każda karta widzi inny zestaw.
  const wlasneKawalki = Array.from({ length: osoby.length * 19 }, (_, i) => ({ x: i + 1, y: 0 }));
  const duze = Array.from({ length: 17 }, () => kreska(TU, 5000));
  const male = wlasneKawalki.map((kawalek) => kreska(kawalek));
  for (const element of duze) await autor.zapisz([dodaj(element)]);
  await autor.zapisz(male.map(dodaj));
  const ids = [...duze, ...male].map(({ id }) => id);
  await autor.zapisz(ids.map((id) => ({ operacja: "usun", id })));

  const ogladajace = await otworzKarty(miejsce, wlasneKawalki.map((_, i) => osoby[i % osoby.length]));
  await Promise.all(ogladajace.map((karta, i) => karta.patrz([TU, wlasneKawalki[i]])));
  for (const karta of ogladajace) karta.ws.pause();

  await autor.zapisz(ids.map((id) => ({ operacja: "dodaj", id })));
  await autor.patrz([DALEKO]); // pokój odpowiada dopiero po rozesłaniu przywróconych kresek
  expect(szczytPamieciKB(proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});

test("duże przywrócenia na wielu tablicach naraz mieszczą się w 60 MB", async () => {
  test.setTimeout(180_000);
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const pierwszy = await uruchom({ dane, program });
  const osoby = await Promise.all(Array.from({ length: 12 }, () => nowaOsoba(pierwszy.adres, { dane })));
  // Każda osoba usuwa na 5 swoich tablicach kreski, które na każdej zajmują prawie 1 MB. Wysyła przy tym 90 wiadomości,
  // więc nawet na najszybszym komputerze nie przekroczy limitu 100 na sekundę.
  const usuniete = await Promise.all(
    osoby.map(async (osoba) => {
      const tablice: { osoba: Osoba; tablica: string; ids: string[] }[] = [];
      for (let t = 0; t < 5; t++) {
        const tablica = await utworzTablice(pierwszy.adres, osoba.cookie);
        const karta = await Karta.otworz({ adres: pierwszy.adres, tablica }, osoba);
        const kreski = Array.from({ length: 17 }, () => kreska(TU, 5000));
        for (const element of kreski) await karta.zapisz([dodaj(element)]);
        const ids = kreski.map(({ id }) => id);
        await karta.zapisz(ids.map((id) => ({ operacja: "usun", id })));
        karta.ws.close();
        tablice.push({ osoba, tablica, ids });
      }
      return tablice;
    }),
  );
  await zakoncz(pierwszy.proces, "SIGTERM");

  // Nowy proces, żeby pomiar nie obejmował rysowania.
  const { adres, proces } = await uruchom({ dane, program });
  const przywracajace = await Promise.all(
    usuniete.flat().map(async ({ osoba, tablica, ids }) => ({ karta: await Karta.otworz({ adres, tablica }, osoba), ids })),
  );
  await Promise.all(
    przywracajace.map(({ karta, ids }) => karta.zapisz(ids.map((id) => ({ operacja: "dodaj", id })), randomUUID(), 30_000)),
  );
  expect(szczytPamieciKB(proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});

test("po SIGTERM z wieloma czekającymi dużymi listami serwer kończy w 5 sekund, a potwierdzone są w bazie", async () => {
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const pierwszy = await uruchom({ dane, program });
  const { miejsce, osoby } = await tablicaZOsobami(3, pierwszy.adres, dane);
  const autorzy = await otworzKarty(miejsce, osoby.flatMap((osoba) => Array.from({ length: 20 }, () => osoba)));

  // Kreska przechodzi przez 60 kawałków, więc 68 takich to prawie największa dozwolona lista.
  const listy = autorzy.map((karta) => {
    const elementy = Array.from({ length: 68 }, () => ({ ...kreska(TU), przesuniecia: [[59 * 10240, 0]] }));
    const id = randomUUID();
    karta.wyslij({ typ: "zmiana", id, zmiany: elementy.map(dodaj) });
    return { karta, id, elementy };
  });
  const potwierdzona = ({ karta, id }: (typeof listy)[number]) =>
    karta.odebrane.some((w) => w.typ === "potwierdzenie" && w.id === id);
  await expect.poll(() => listy.some(potwierdzona), { timeout: 20_000, intervals: [20] }).toBe(true);

  pierwszy.proces.kill("SIGTERM");
  await expect.poll(() => zakonczony(pierwszy.proces), { timeout: 5_000, intervals: [50] }).toBe(true);
  expect(pierwszy.proces.exitCode, pierwszy.log()).toBe(0);
  await Promise.all(autorzy.map((k) => k.czekaj("zamknięcie połączenia", () => k.zamknieta || undefined)));
  const potwierdzone = listy.filter(potwierdzona);
  expect(potwierdzone.length, "przy zamykaniu żadna lista już nie czekała").toBeLessThan(listy.length);

  const drugi = await uruchom({ dane, program });
  const po = await Karta.otworz({ ...miejsce, adres: drugi.adres }, osoby[0]);
  const wBazie = new Set(await po.wczytajCaly(TU));
  const brakujace = potwierdzone.filter(({ elementy }) => !elementy.every((e) => wBazie.has(e.id)));
  expect(brakujace.map(({ id }) => id), "potwierdzone listy, których nie ma w bazie").toEqual([]);
});

test("usunięcie elementu, którego już nie ma, nie blokuje reszty listy", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(2);
  const [ola, kuba] = await otworzKarty(miejsce, osoby);
  for (const karta of [ola, kuba]) await karta.patrz([TU]);
  const [dawna, druga, nowa] = [kreska(TU), kreska(TU), kreska(TU)];
  await ola.zapisz([dodaj(dawna), dodaj(druga)]);
  await ola.zapisz([{ operacja: "usun", id: dawna.id }]);

  await ola.zapisz([{ operacja: "usun", id: dawna.id }, { operacja: "usun", id: druga.id }, dodaj(nowa)]);

  await kuba.zmianaElementu(druga.id, "usun");
  await kuba.zmianaElementu(nowa.id);
  expect(idElementow(await (await Karta.otworz(miejsce, osoby[1])).patrz([TU]))).toEqual([nowa.id]);
});
