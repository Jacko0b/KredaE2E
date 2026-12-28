/**
 * KRE-136: ten sam obraz nie wysyła się drugi raz. Przeglądarki łączą się z serwerem przez licznik bajtów, więc test
 * widzi, czy szła treść pliku, bez względu na to, jakimi żądaniami klient rozmawia z serwerem. Nie potrzebuje nowych
 * data-testid.
 */
import { readdirSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { type Browser, expect, type Page, type Response, test } from "@playwright/test";
import { bezKursorow, type Kolor, oczekujKoloru, oczekujPolaczenia, wlasciciel, zapytaj, zaproszona } from "./dwie-osoby";
import { HASLO, nowaTablica, zapytajZeStrony } from "./konta";
import { pngZSzumem } from "./obrazy-pliki";
import { katalogTymczasowy, KORZEN, nowaPrzegladarka, sprzatajPoTestach, STRONA, uruchom } from "./serwer";
import { wybierzObraz } from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const ZIELONY: Kolor = [0, 160, 60];
const FIOLETOWY: Kolor = [130, 40, 200];
/** Więcej niż wszystko, co strona wysyła przy dodawaniu poza plikiem, a mniej niż którykolwiek plik w tych testach. */
const BEZ_PLIKU = 100_000;

const liczniki: { serwer: Server; gniazda: Set<Socket> }[] = [];

test.afterEach(() => {
  for (const { serwer, gniazda } of liczniki.splice(0)) {
    for (const gniazdo of gniazda) gniazdo.destroy();
    serwer.close();
  }
});

/** Własny serwer na pustym folderze, a przed nim przekaźnik, który liczy bajty idące od przeglądarek. */
async function serwerZLicznikiem() {
  let port = 0;
  let wyslane = 0;
  const gniazda = new Set<Socket>();
  const przekaznik = createServer((odPrzegladarki) => {
    const doSerwera = connect(port, "localhost");
    for (const [jedno, drugie] of [[odPrzegladarki, doSerwera], [doSerwera, odPrzegladarki]]) {
      gniazda.add(jedno);
      jedno.on("error", () => drugie.destroy());
      jedno.pipe(drugie);
    }
    odPrzegladarki.on("data", (dane) => (wyslane += dane.length));
  });
  liczniki.push({ serwer: przekaznik, gniazda });
  await new Promise<void>((gotowe) => przekaznik.listen(0, "127.0.0.1", gotowe));
  const adres = `http://localhost:${(przekaznik.address() as AddressInfo).port}`;
  const dane = katalogTymczasowy();
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  ({ port } = await uruchom({ dane, program, strona: STRONA, adresy: adres }));
  return {
    miejsce: { adres, dane },
    pliki: () => readdirSync(join(dane, "obrazy")),
    /** Wykonuje działanie i mówi, ile bajtów przeglądarki wysłały w jego trakcie. */
    async ileWyslano(dzialanie: () => Promise<unknown>) {
      const przed = wyslane;
      await dzialanie();
      return wyslane - przed;
    },
  };
}

/** Obraz 400×300 z kolorową górą i szumem na dole, razem około 180 KB. */
const maly = () => pngZSzumem(400, 300, ZIELONY, 150);
const plik = (buffer: Buffer) => ({ name: "obraz.png", mimeType: "image/png", buffer });

/** Kolor w dwóch punktach górnej połowy obrazu leżącego na środku okna. */
const widacObraz = (page: Page, kolor: Kolor = ZIELONY) =>
  oczekujKoloru(page, kolor, [{ x: 540, y: 260 }, { x: 740, y: 260 }]);

/**
 * Dodaje obraz i czeka, aż powstanie element i będzie go widać. Na stronie nic nie może być wcześniej zaznaczone: nowy
 * element poznaje po zaznaczeniu, bo ten sam obraz może już leżeć w tym miejscu.
 */
async function dodajObraz(page: Page, tresc: Buffer, kolor?: Kolor) {
  await wybierzObraz(page, plik(tresc));
  await expect(page.getByRole("group", { name: "Zaznaczenie", exact: true })).toBeVisible();
  await widacObraz(page, kolor);
}

async function przejdzNaNowaTablice(page: Page) {
  await nowaTablica(page);
  await oczekujPolaczenia(page);
  return page.url().split("/").pop()!;
}

async function otworz(page: Page, tablica: string) {
  await page.goto(`/tablica/${tablica}`);
  await oczekujPolaczenia(page);
}

type Miejsce = { adres: string; dane: string };

async function osoba(browser: Browser, miejsce: Miejsce) {
  const ola = await wlasciciel(browser, miejsce, bezKursorow);
  await oczekujPolaczenia(ola.page);
  return ola;
}

test("drugie dodanie przez tę samą osobę nie wysyła treści, a na innej jej tablicy obraz widzą jej członkowie", async ({
  browser,
}) => {
  const { miejsce, ileWyslano } = await serwerZLicznikiem();
  const ola = await osoba(browser, miejsce);
  const obraz = maly();

  expect(await ileWyslano(() => dodajObraz(ola.page, obraz)), "pierwsze dodanie wysyła plik").toBeGreaterThan(obraz.length);
  await ola.page.reload();
  await oczekujPolaczenia(ola.page);
  await widacObraz(ola.page);
  expect(await ileWyslano(() => dodajObraz(ola.page, obraz)), "drugie dodanie na tej samej tablicy").toBeLessThan(BEZ_PLIKU);

  const druga = await przejdzNaNowaTablice(ola.page);
  expect(await ileWyslano(() => dodajObraz(ola.page, obraz)), "dodanie na innej tablicy").toBeLessThan(BEZ_PLIKU);

  const { klucz } = await zapytaj(ola.page, "POST", `/api/tablice/${druga}/zaproszenia`, { osoby: 1 });
  const kuba = await zaproszona(browser, { id: druga, klucz }, miejsce, bezKursorow);
  await widacObraz(kuba.page);
});

test("druga osoba z dostępem do obrazu dodaje go bez wysyłania treści", async ({ browser }) => {
  const { miejsce, ileWyslano } = await serwerZLicznikiem();
  const ola = await osoba(browser, miejsce);
  const obraz = maly();
  await dodajObraz(ola.page, obraz);
  const kuba = await zaproszona(browser, ola, miejsce, bezKursorow);
  await widacObraz(kuba.page);

  const tablicaKuby = await przejdzNaNowaTablice(kuba.page);
  expect(await ileWyslano(() => dodajObraz(kuba.page, obraz)), "dodanie przez drugą osobę").toBeLessThan(BEZ_PLIKU);
  await otworz(kuba.page, tablicaKuby);
  await widacObraz(kuba.page);
});

/** Odpowiedzi API, które strona dostaje w trakcie działania, bez identyfikatorów, które za każdym razem są inne. */
async function odpowiedziPodczas(page: Page, dzialanie: () => Promise<unknown>) {
  const odpowiedzi: Promise<string>[] = [];
  const zapisz = (odp: Response) => {
    const { pathname } = new URL(odp.url());
    if (!pathname.startsWith("/api/")) return; // pliki strony przychodzą z serwera albo z pamięci przeglądarki
    const adres = pathname
      .replace(/[0-9a-f]{64}/g, "SKROT")
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "ID");
    const opis = `${odp.request().method()} ${adres} ${odp.status()}`;
    // Treść ma znaczenie tylko tam, gdzie nie jest samym obrazem. Odpowiedzi bez treści jej nie oddają.
    const tresc = odp.headers()["content-type"]?.startsWith("image/") ? Promise.resolve("") : odp.text().catch(() => "");
    odpowiedzi.push(tresc.then((t) => `${opis} ${t.replace(/[0-9a-f]{64}/g, "SKROT")}`));
  };
  page.on("response", zapisz);
  await dzialanie();
  page.off("response", zapisz);
  return (await Promise.all(odpowiedzi)).sort();
}

test("osoba bez dostępu dostaje to samo co przy nowym pliku, wysyła go, a na dysku jest jedna kopia", async ({ browser }) => {
  const { miejsce, ileWyslano, pliki } = await serwerZLicznikiem();
  const ola = await osoba(browser, miejsce);
  const obraz = maly();
  await dodajObraz(ola.page, obraz);
  const iza = await osoba(browser, miejsce);

  let cudzy: string[] = [];
  const wyslane = await ileWyslano(async () => {
    cudzy = await odpowiedziPodczas(iza.page, () => dodajObraz(iza.page, obraz));
  });
  expect(wyslane, "plik idzie w całości").toBeGreaterThan(obraz.length);
  expect(pliki(), "jedna kopia").toHaveLength(1);

  await przejdzNaNowaTablice(iza.page);
  const nowy = await odpowiedziPodczas(iza.page, () => dodajObraz(iza.page, maly()));
  expect(cudzy, "odpowiedzi nie zdradzają, że plik już był").toEqual(nowy);
});

const SZEROKOSC_ZDJECIA = 3000;

/**
 * Udaje przeglądarkę, w której zmniejszanie daje inne bajty: górna połowa dużego zdjęcia wychodzi fioletowa. Przy okazji
 * widać, z czyjego zmniejszenia pochodzi obraz na tablicy.
 */
const inneZmniejszanie = (page: Page) =>
  page.addInitScript(
    ({ szerokosc, kolor }) => {
      const dekoduj = window.createImageBitmap.bind(window);
      window.createImageBitmap = (async (zrodlo: ImageBitmapSource) => {
        const bitmapa = await dekoduj(zrodlo);
        if (bitmapa.width !== szerokosc) return bitmapa;
        const plotno = new OffscreenCanvas(bitmapa.width, bitmapa.height);
        const rysunek = plotno.getContext("2d")!;
        rysunek.drawImage(bitmapa, 0, 0);
        rysunek.fillStyle = `rgb(${kolor.join(",")})`;
        rysunek.fillRect(0, 0, plotno.width, plotno.height / 2);
        bitmapa.close();
        return plotno.transferToImageBitmap();
      }) as typeof window.createImageBitmap;
    },
    { szerokosc: SZEROKOSC_ZDJECIA, kolor: FIOLETOWY },
  );

/** Ta sama osoba w drugiej przeglądarce, już bez udawania. */
async function zalogujPonownie(browser: Browser, { adres }: Miejsce, nick: string) {
  const page = await nowaPrzegladarka(browser, { baseURL: adres });
  await bezKursorow(page);
  await page.goto("/zdrowie");
  const { ok } = await zapytajZeStrony(page, "POST", "/api/logowanie", JSON.stringify({ nick, haslo: HASLO }));
  expect(ok, "logowanie w drugiej przeglądarce").toBe(true);
  return page;
}

test("oryginał pozwala tej samej osobie nie wysyłać zdjęcia, a nie zmienia tego, co dodaje inna", async ({ browser }) => {
  const { miejsce, ileWyslano } = await serwerZLicznikiem();
  const ola = await wlasciciel(browser, miejsce, async (page) => {
    await bezKursorow(page);
    await inneZmniejszanie(page);
  });
  await oczekujPolaczenia(ola.page);
  const zdjecie = pngZSzumem(SZEROKOSC_ZDJECIA, 2000, ZIELONY, 200);
  await dodajObraz(ola.page, zdjecie, FIOLETOWY);

  // Kuba ma dostęp do pliku Oli i dodaje to samo zdjęcie u siebie: dostaje własne zmniejszenie, nie jej.
  const kuba = await zaproszona(browser, ola, miejsce, bezKursorow);
  await widacObraz(kuba.page, FIOLETOWY);
  await przejdzNaNowaTablice(kuba.page);
  expect(await ileWyslano(() => dodajObraz(kuba.page, zdjecie, ZIELONY)), "Kuba wysyła swój plik").toBeGreaterThan(
    BEZ_PLIKU,
  );

  const olaGdzieIndziej = await zalogujPonownie(browser, miejsce, ola.nick);
  await przejdzNaNowaTablice(olaGdzieIndziej);
  expect(
    await ileWyslano(() => dodajObraz(olaGdzieIndziej, zdjecie, FIOLETOWY)),
    "Ola w drugiej przeglądarce nie wysyła zdjęcia i dostaje to, co dodała wcześniej",
  ).toBeLessThan(BEZ_PLIKU);
});
