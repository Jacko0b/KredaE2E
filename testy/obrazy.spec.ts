/**
 * KRE-133: obrazy tablic. Adresy HEAD, PUT i GET /api/tablice/{id}/obrazy/{skrot}, pliki w KREDA_DANE/obrazy, limity
 * i element {"rodzaj": "obraz", "skrot", "x", "y", "szerokosc", "wysokosc"} (wymiary w dziesiątych częściach jednostki).
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { type ClientRequest, request } from "node:http";
import { join, relative } from "node:path";
import { expect, test } from "@playwright/test";
import { dodaj, idElementow, Karta, kreska, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba, tablicaZOsobami, utworzTablice } from "./konta";
import {
  duzyPng,
  GIF,
  gifOWymiarach,
  JPEG,
  jpegOWymiarach,
  jpegZExif,
  png,
  pngZExif,
  skrot,
  WEBP,
  webpZExif,
} from "./obrazy-pliki";
import { katalogTymczasowy, KORZEN, sprzatajPoTestach, uruchom } from "./serwer";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto i logowanie liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });

const MB = 1024 * 1024;
const TU = { x: 0, y: 0 };

/** Własny serwer na pustym folderze danych, żeby w teście było widać wszystkie pliki, które po nim zostają. */
async function serwerObrazow() {
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  return { ...(await uruchom({ dane, program })), dane };
}

type Osoba = { cookie: string };
type Miejsce = { adres: string; tablica: string };

const sciezkaObrazu = (tablica: string, nazwa: string) => `/api/tablice/${tablica}/obrazy/${nazwa}`;

async function pobierz({ adres, tablica }: Miejsce, nazwa: string, osoba?: Osoba, metoda = "GET") {
  const odp = await fetch(`${adres}${sciezkaObrazu(tablica, nazwa)}`, {
    method: metoda,
    headers: osoba ? { Cookie: osoba.cookie } : {},
  });
  return { status: odp.status, typ: odp.headers.get("content-type") ?? "", tresc: Buffer.from(await odp.arrayBuffer()) };
}

function zadaniePut({ adres, tablica }: Miejsce, nazwa: string, naglowki: Record<string, string | number>) {
  return request(`${adres}${sciezkaObrazu(tablica, nazwa)}`, { method: "PUT", headers: naglowki, agent: false });
}

// Z "Expect: 100-continue" treść idzie dopiero, gdy serwer po nią sięgnie. Bez tego odmowa przed odebraniem pliku
// potrafi zginąć razem z zerwanym połączeniem, a fetch tego nagłówka nie obsługuje.
function wyslij(
  miejsce: Miejsce,
  plik: Buffer,
  osoba?: Osoba,
  { nazwa = skrot(plik), origin = miejsce.adres, bezDlugosci = false } = {},
): Promise<{ status: number; typ: string; tekst: string }> {
  const zadanie = zadaniePut(miejsce, nazwa, {
    ...(osoba && { Cookie: osoba.cookie }),
    ...(origin && { Origin: origin }),
    ...(!bezDlugosci && { "Content-Length": plik.length }),
    Expect: "100-continue",
  });
  return new Promise((gotowe, blad) => {
    zadanie.on("response", (odp) => {
      const czesci: Buffer[] = [];
      odp.on("data", (c) => czesci.push(c));
      odp.on("end", () =>
        gotowe({ status: odp.statusCode!, typ: odp.headers["content-type"] ?? "", tekst: Buffer.concat(czesci).toString() }),
      );
    });
    zadanie.on("error", blad);
    zadanie.setTimeout(30_000, () => zadanie.destroy(new Error("serwer nie odpowiada na wysyłanie obrazu")));
    // Zapis przed końcem sprawia, że bez Content-Length treść idzie w częściach.
    zadanie.on("continue", () => {
      zadanie.write(plik);
      zadanie.end();
    });
    zadanie.flushHeaders();
  });
}

async function przyjety(miejsce: Miejsce, plik: Buffer, osoba: Osoba) {
  const odp = await wyslij(miejsce, plik, osoba);
  expect(odp.status, `wysłanie obrazu: ${odp.tekst}`).toBeGreaterThanOrEqual(200);
  expect(odp.status, `wysłanie obrazu: ${odp.tekst}`).toBeLessThan(300);
}

/** Wszystkie pliki w folderze danych poza bazą, także tymczasowe, z rozmiarami. */
function plikiDanych(dane: string) {
  return readdirSync(dane, { recursive: true, withFileTypes: true })
    .filter((p) => p.isFile() && !p.name.startsWith("kreda.db"))
    .map((p) => join(p.parentPath, p.name))
    .map((sciezka) => ({ nazwa: relative(dane, sciezka), bajty: statSync(sciezka, { throwIfNoEntry: false })?.size ?? 0 }));
}

const nazwyPlikow = (dane: string) => plikiDanych(dane).map((p) => p.nazwa).sort();
const nazwyObrazow = (pliki: Buffer[]) => pliki.map((p) => `obrazy/${skrot(p)}`).sort();

test("członek wysyła obraz i członkowie odbierają te same bajty z właściwym typem", async () => {
  const { adres, dane } = await serwerObrazow();
  const { miejsce, osoby } = await tablicaZOsobami(2, adres, dane);
  const [ola, kuba] = osoby;
  const formaty = [
    { plik: png(), typ: "image/png" },
    { plik: JPEG, typ: "image/jpeg" },
    { plik: WEBP, typ: "image/webp" },
    { plik: GIF, typ: "image/gif" },
  ];

  for (const { plik, typ } of formaty) {
    expect((await pobierz(miejsce, skrot(plik), ola, "HEAD")).status, `${typ} przed wysłaniem`).toBe(404);
    await przyjety(miejsce, plik, ola);
    expect((await pobierz(miejsce, skrot(plik), kuba, "HEAD")).status, `HEAD ${typ}`).toBe(200);
    const pobrany = await pobierz(miejsce, skrot(plik), kuba);
    expect(pobrany).toMatchObject({ status: 200, typ });
    expect(pobrany.tresc.equals(plik), `te same bajty ${typ}`).toBe(true);
  }
  await przyjety(miejsce, png(), kuba); // ponowne wysłanie niczego nie psuje
  expect(nazwyPlikow(dane)).toEqual(nazwyObrazow(formaty.map((f) => f.plik)));
});

test("obcy i członek innej tablicy dostają o obrazie to samo 404 co o nieistniejącej tablicy", async () => {
  const { adres, dane } = await serwerObrazow();
  const { miejsce, osoby } = await tablicaZOsobami(1, adres, dane);
  const [ola] = osoby;
  const plik = png();
  await przyjety(miejsce, plik, ola);

  const obcy = await nowaOsoba(adres, { dane });
  const iza = await nowaOsoba(adres, { dane });
  const tablicaIzy = { adres, tablica: await utworzTablice(adres, iza.cookie) };
  const nieistniejaca = { adres, tablica: randomUUID() };

  for (const metoda of ["GET", "HEAD"]) {
    const wzor = await pobierz(nieistniejaca, skrot(plik), ola, metoda);
    expect(wzor.status).toBe(404);
    for (const osoba of [obcy, iza]) {
      expect(await pobierz(miejsce, skrot(plik), osoba, metoda), metoda).toEqual(wzor);
    }
    expect((await pobierz(miejsce, skrot(plik), undefined, metoda)).status, `${metoda} bez sesji`).toBe(401);
    // Sam skrót nie daje dostępu: przez własną tablicę cudzego obrazu nie widać.
    expect((await pobierz(tablicaIzy, skrot(plik), iza, metoda)).status, `${metoda} przez własną tablicę`).toBe(404);
  }

  const inny = png(4, 4);
  const wzor = await wyslij(nieistniejaca, inny, ola);
  expect(wzor.status).toBe(404);
  for (const osoba of [obcy, iza]) expect(await wyslij(miejsce, inny, osoba)).toEqual(wzor);
  expect((await wyslij(miejsce, inny)).status, "PUT bez sesji").toBe(401);
  expect((await wyslij(miejsce, inny, ola, { origin: "" })).status, "PUT bez Origin").toBe(403);
  expect((await wyslij(miejsce, inny, ola, { origin: "https://obca.example" })).status, "PUT z obcej strony").toBe(403);
  expect(nazwyPlikow(dane)).toEqual(nazwyObrazow([plik]));
});

test("ten sam plik wysłany na dwie tablice leży w folderze raz", async () => {
  const { adres, dane } = await serwerObrazow();
  const ola = await nowaOsoba(adres, { dane });
  const kuba = await nowaOsoba(adres, { dane });
  const plik = duzyPng(MB);

  for (const osoba of [ola, kuba]) {
    const miejsce = { adres, tablica: await utworzTablice(adres, osoba.cookie) };
    await przyjety(miejsce, plik, osoba);
    expect((await pobierz(miejsce, skrot(plik), osoba)).tresc.equals(plik)).toBe(true);
  }
  expect(nazwyPlikow(dane)).toEqual(nazwyObrazow([plik]));
  expect(readFileSync(join(dane, "obrazy", skrot(plik))).equals(plik)).toBe(true);
});

// Powód ma być zdaniem po polsku, z którego wiadomo, co jest nie tak. Wzorce są celowo szerokie.
const POWODY = {
  skrot: /skrót/i,
  rozmiar: /za du[żz]|10 ?MB/i,
  piksele: /piksel|za du[żz]/i,
  format: /PNG|format|rodzaj|typ|obraz/i,
  miejsce: /miejsc|lokalizac|położeni|GPS/i,
};

test("zły, za duży i udający obraz plik oraz zdjęcie z miejscem są odrzucane z powodem i nie zostają na dysku", async () => {
  const { adres, dane } = await serwerObrazow();
  const { miejsce, osoby } = await tablicaZOsobami(1, adres, dane);
  const [ola] = osoby;
  const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"/>');
  const zly: { co: string; plik: Buffer; powod: RegExp; nazwa?: string; bezDlugosci?: boolean }[] = [
    { co: "cudzy skrót w adresie", plik: png(), nazwa: skrot(JPEG), powod: POWODY.skrot },
    { co: "ponad 10 MB", plik: duzyPng(10 * MB + 1), powod: POWODY.rozmiar },
    { co: "ponad 10 MB bez Content-Length", plik: duzyPng(10 * MB + 1), bezDlugosci: true, powod: POWODY.rozmiar },
    { co: "PNG ponad 50 megapikseli", plik: png(10_000, 5_001), powod: POWODY.piksele },
    { co: "JPEG ponad 50 megapikseli", plik: jpegOWymiarach(10_000, 5_001), powod: POWODY.piksele },
    { co: "GIF ponad 50 megapikseli", plik: gifOWymiarach(10_000, 5_001), powod: POWODY.piksele },
    { co: "SVG", plik: svg, powod: POWODY.format },
    { co: "tekst udający obraz", plik: Buffer.from("to nie jest obraz"), powod: POWODY.format },
    { co: "sam początek PNG i śmieci", plik: Buffer.concat([png().subarray(0, 8), Buffer.alloc(100, 7)]), powod: POWODY.format },
    { co: "pusty plik", plik: Buffer.alloc(0), powod: POWODY.format },
    { co: "JPEG z miejscem", plik: jpegZExif(true), powod: POWODY.miejsce },
    { co: "PNG z miejscem", plik: pngZExif(true), powod: POWODY.miejsce },
    { co: "WebP z miejscem", plik: webpZExif(true), powod: POWODY.miejsce },
  ];

  for (const { co, plik, powod, nazwa, bezDlugosci } of zly) {
    const odp = await wyslij(miejsce, plik, ola, { nazwa, bezDlugosci });
    expect([400, 409, 413, 415, 422], `${co}: ${odp.status} ${odp.tekst}`).toContain(odp.status);
    expect(odp.typ, co).toContain("text/plain");
    expect(odp.tekst, co).toMatch(powod);
    expect((await pobierz(miejsce, nazwa ?? skrot(plik), ola)).status, `${co}: nie da się pobrać`).toBe(404);
  }
  expect(nazwyPlikow(dane)).toEqual([]);

  // To samo tuż przy granicach i EXIF bez miejsca serwer przyjmuje, więc odmowy wyżej mają właściwe przyczyny.
  const dobre = [duzyPng(9_900_000), png(10_000, 5_000), jpegZExif(false), pngZExif(false), webpZExif(false)];
  for (const plik of dobre) await przyjety(miejsce, plik, ola);
  expect(nazwyPlikow(dane)).toEqual(nazwyObrazow(dobre));
});

test("element „obraz” przyjmuje się tylko ze skrótem obrazu dodanego na tej tablicy", async () => {
  const { adres, dane } = await serwerObrazow();
  const { miejsce, osoby } = await tablicaZOsobami(2, adres, dane);
  const [ola, kuba] = osoby;
  const tutaj = png();
  const gdzieIndziej = JPEG;
  await przyjety(miejsce, tutaj, ola);
  // Ola ma dostęp do drugiego pliku, ale dodała go na innej tablicy.
  await przyjety({ adres, tablica: await utworzTablice(adres, ola.cookie) }, gdzieIndziej, ola);

  const karta = await Karta.otworz(miejsce, ola);
  const druga = await Karta.otworz(miejsce, kuba);
  const SASIAD = { x: 1, y: 0 };
  await druga.patrz([TU, SASIAD]);
  // Szeroki na tyle, że wchodzi na sąsiedni kawałek.
  const obraz = (plik: Buffer) => ({
    id: randomUUID(), rodzaj: "obraz", skrot: skrot(plik), x: 1000, y: 1000, szerokosc: 15_000, wysokosc: 2000,
  });
  const odrzucony = async (co: string, zmiana: object) => {
    const id = randomUUID();
    karta.wyslij({ typ: "zmiana", id, zmiany: [zmiana] });
    const odp = await karta.wiadomosc(
      `odpowiedź na: ${co}`,
      (w) => (w.typ === "blad" || w.typ === "potwierdzenie") && w.id === id,
    );
    expect(odp.typ, co).toBe("blad");
  };

  const dobry = obraz(tutaj);
  await karta.zapisz([dodaj(dobry)]);
  expect((await druga.zmianaElementu(dobry.id)).zmiany![0].element).toMatchObject(dobry);

  await odrzucony("obraz z innej tablicy", dodaj(obraz(gdzieIndziej)));
  await odrzucony("obraz, którego nikt nie dodał", dodaj(obraz(GIF)));
  await odrzucony("zmiana na obraz z innej tablicy", { operacja: "zmien", element: { ...dobry, skrot: skrot(gdzieIndziej) } });
  await odrzucony("zerowa szerokość", dodaj({ ...obraz(tutaj), szerokosc: 0 }));
  // Lista zapisuje się w całości albo wcale.
  const kreskaObok = kreska(TU);
  const lista = randomUUID();
  karta.wyslij({ typ: "zmiana", id: lista, zmiany: [dodaj(kreskaObok), dodaj(obraz(GIF))] });
  await karta.wiadomosc("błąd całej listy", (w) => w.typ === "blad" && w.id === lista);

  const nowa = await Karta.otworz(miejsce, kuba);
  const odpowiedzi = await nowa.patrz([TU, SASIAD]);
  expect(idElementow(odpowiedzi)).toEqual([dobry.id, dobry.id]);
  expect(odpowiedzi[0].elementy![0]).toMatchObject(dobry);
});

const szczytPamieciKB = (pid: number) => Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]);

/** Wysyła nagłówki i pierwszą połowę pliku, a potem milknie. */
function urwaneWyslanie(miejsce: Miejsce, plik: Buffer, osoba: Osoba): ClientRequest {
  const zadanie = zadaniePut(miejsce, skrot(plik), {
    Cookie: osoba.cookie,
    Origin: miejsce.adres,
    "Content-Length": plik.length,
  });
  zadanie.on("error", () => {}); // test sam je zrywa
  zadanie.write(plik.subarray(0, plik.length / 2));
  return zadanie;
}

test("wiele wysyłań naraz i klienci urywający w połowie mieszczą się w 60 MB i nie wstrzymują innych", async () => {
  test.setTimeout(180_000);
  const { adres, dane, proces } = await serwerObrazow();
  // Każda osoba na własnej tablicy, więc żaden limit na osobę nie ma tu znaczenia.
  const osobyZTablicami = (ile: number) =>
    Promise.all(
      Array.from({ length: ile }, async () => {
        const osoba = await nowaOsoba(adres, { dane });
        return { osoba, miejsce: { adres, tablica: await utworzTablice(adres, osoba.cookie) } };
      }),
    );
  const urywajacy = await osobyZTablicami(12);
  const wysylajacy = await osobyZTablicami(10);

  // 12 połówek po 4 MB to więcej, niż serwer zmieściłby w pamięci, więc muszą trafiać do plików tymczasowych.
  const urwane = urywajacy.map(({ osoba, miejsce }) => {
    const plik = duzyPng(8 * MB);
    return { plik, zadanie: urwaneWyslanie(miejsce, plik, osoba) };
  });
  await expect
    .poll(() => plikiDanych(dane).reduce((suma, p) => suma + p.bajty, 0), { timeout: 20_000 })
    .toBeGreaterThan(12 * 4 * MB * 0.9);
  for (const { plik } of urwane) {
    expect(nazwyPlikow(dane), "połowa pliku nie udaje gotowego").not.toContain(`obrazy/${skrot(plik)}`);
  }

  // Urwane wysyłania nadal trwają, a inni wysyłają, pobierają i rysują.
  const wyslane: Buffer[] = [];
  for (let runda = 0; runda < 3; runda++) {
    await Promise.all(
      wysylajacy.map(async ({ osoba, miejsce }) => {
        const plik = duzyPng(8 * MB);
        await przyjety(miejsce, plik, osoba);
        expect((await pobierz(miejsce, skrot(plik), osoba)).tresc.equals(plik)).toBe(true);
        wyslane.push(plik);
      }),
    );
  }
  const karta = await Karta.otworz(wysylajacy[0].miejsce, wysylajacy[0].osoba);
  await karta.zapisz([dodaj(kreska(TU))]);

  for (const { zadanie } of urwane) zadanie.destroy();
  await expect.poll(() => nazwyPlikow(dane), { message: "po urwanych nic nie zostaje" }).toEqual(nazwyObrazow(wyslane));
  expect(szczytPamieciKB(proces.pid!), "szczyt pamięci serwera w kB").toBeLessThanOrEqual(60 * 1024);
});
