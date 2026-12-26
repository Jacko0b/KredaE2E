/**
 * KRE-092: laser: świecący ślad w kolorze osoby, widziany na żywo przez patrzących na to miejsce, który sam gaśnie
 * i niczego po sobie nie zostawia.
 *
 * Czas w przeglądarce płynie tu tylko przez `page.clock.runFor`, więc wiek śladu strona musi liczyć zegarem, który
 * Playwright podmienia (`performance.now()`, znacznik z `requestAnimationFrame`), a nie z `event.timeStamp`.
 * Z projektu ekranu: przycisk „Laser”, linie 6 i 2 px ekranu (rdzeń i białe światło 90%, bez poświaty),
 * pełna grubość przez 800 ms i zwężanie do zera do 2000 ms. Nowych data-testid nie trzeba.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  type Kolor,
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { dodaj, idElementow, Karta, type Kawalek, kreska, type Miejsce, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba, utworzTablice } from "./konta";
import { policzPiksele } from "./piksele";
import { mierzKlatki, oczekujPlynnosci } from "./plynnosc";
import { SERWER, sprzatajPoTestach } from "./serwer";
import { otworzTablice, przeciagnij, przytrzymaj, type Punkt, wybierz } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła. Nagrywanie śladu samo gubi klatki i psułoby pomiar płynności.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000, trace: "off" });

const CZARNY: Kolor = [0, 0, 0];
const BIALY: Kolor = [255, 255, 255];

// Ślad biegnie poziomo między rzędami kropek tła (co 30 px), a przekrój w x = 495 leży między ich kolumnami.
const Y = 315;
const X = 495;
const OD = { x: 300, y: Y };
const DO = { x: 700, y: Y };

const przyciskLasera = (page: Page) => page.getByRole("button", { name: "Laser", exact: true });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });

async function wybierzLaser(page: Page) {
  await przyciskLasera(page).click();
  await expect(przyciskLasera(page)).toHaveAttribute("aria-pressed", "true");
}

type Wiadomosc = { typ: string; x: number; przesuniecia: number[][] };

/** Zbiera, co strona wysyła i odbiera przez WebSocket. Trzeba wywołać, zanim otworzy tablicę. */
function podsluch(page: Page) {
  const wyslane: Wiadomosc[] = [];
  const odebrane: Wiadomosc[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => wyslane.push(JSON.parse(payload.toString())));
    ws.on("framereceived", ({ payload }) => odebrane.push(JSON.parse(payload.toString())));
  });
  return { wyslane, odebrane };
}

/** Czeka, aż ostatnia odebrana część śladu kończy się w tym miejscu ekranu (przy 100% i nieprzesuniętej tablicy). */
async function oczekujSladuDo(odebrane: Wiadomosc[], doX: number) {
  await expect
    .poll(
      () => {
        const ostatnia = odebrane.filter((w) => w.typ === "laser").at(-1);
        return ostatnia && ostatnia.przesuniecia.reduce((x, [dx]) => x + dx, ostatnia.x);
      },
      { message: "ślad dotarł do drugiej osoby" },
    )
    .toBe(doX * 10);
}

/** Ola i Kuba na jednej tablicy, oboje z zegarem, który da się zatrzymać. */
async function dwoje(browser: Browser) {
  const przygotuj = async (page: Page) => {
    await page.clock.install();
    await bezKursorow(page);
  };
  const ola = await wlasciciel(browser, {}, przygotuj);
  let siecKuby!: ReturnType<typeof podsluch>;
  const siecOli = podsluch(ola.page);
  await ola.page.reload(); // podsłuch widzi tylko połączenia otwarte po nim
  const kuba = await zaproszona(browser, ola, {}, async (page) => {
    siecKuby = podsluch(page);
    await przygotuj(page);
  });
  for (const { page } of [ola, kuba]) {
    await oczekujPolaczenia(page);
    await expect(obecnosc(page).getByRole("listitem")).toHaveCount(2);
  }
  return { ola: { ...ola, siec: siecOli }, kuba: { ...kuba, siec: siecKuby } };
}

async function zatrzymajZegar(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

/** Kolor kółka Kuby w panelu osób. Kuba wszedł drugi, więc to nie jest domyślny kolor pierwszej osoby. */
async function kolorKuby(page: Page, nick: string): Promise<Kolor> {
  // Gdy przychodzi widok Kuby, jego wiersz staje się przyciskiem z nowym kółkiem. Stare, odpięte, nie ma koloru.
  await expect(obecnosc(page).getByRole("button", { name: `Przejdź do widoku: ${nick}` })).toBeVisible();
  return obecnosc(page)
    .getByRole("listitem")
    .filter({ hasText: nick })
    .getByTestId("kolor-osoby")
    .evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g)!.map(Number) as Kolor);
}

const naBieli = (kolor: Kolor, krycie: number) => kolor.map((c) => 255 - krycie * (255 - c)) as Kolor;

/** Pionowy przekrój przez ślad: kolory kolejnych pikseli. */
const przekrojSladu = (page: Page) =>
  policzPiksele(page, { x: X, y: Y - 13, width: 1, height: 26 }, ({ data }) => [...data]);

/** Ile farby przybyło w przekroju względem stanu sprzed śladu. */
async function farbaSladu(page: Page, przed: number[]) {
  return (await przekrojSladu(page)).reduce((suma, v, i) => suma + Math.abs(v - przed[i]), 0);
}

test("przytrzymanie rysuje ślad w moim kolorze, druga osoba widzi go na żywo, a on sam płynnie gaśnie", async ({
  browser,
}) => {
  const { ola, kuba } = await dwoje(browser);
  const strony = [ola.page, kuba.page];
  const kolor = await kolorKuby(ola.page, kuba.nick);
  await wybierzLaser(kuba.page);
  for (const page of strony) await zatrzymajZegar(page);
  const przed = [await przekrojSladu(ola.page), await przekrojSladu(kuba.page)];

  await przytrzymaj(kuba.page, OD, DO);
  await kuba.page.clock.runFor(100);
  await oczekujSladuDo(ola.siec.odebrane, DO.x);
  await ola.page.clock.runFor(50);

  for (const page of strony) {
    await oczekujKoloru(page, naBieli(kolor, 0.1), [{ x: X, y: Y }]); // światło
    await oczekujKoloru(page, kolor, [{ x: X, y: Y + 2 }]); // rdzeń
    await oczekujKoloru(page, BIALY, [{ x: X, y: Y + 6 }]); // obok rdzenia tło jest nietknięte
  }

  // Przycisk zostaje wciśnięty: ślad gaśnie sam, po trochu, a nie dopiero po puszczeniu.
  for (const [i, page] of strony.entries()) {
    const ilosci = [await farbaSladu(page, przed[i])];
    for (const krok of [1000, 300, 300]) {
      await page.clock.runFor(krok);
      ilosci.push(await farbaSladu(page, przed[i]));
    }
    expect(ilosci.at(-1), `farba w kolejnych chwilach: ${ilosci}`).toBeGreaterThan(0);
    for (let j = 1; j < ilosci.length; j++) expect(ilosci[j], `farba: ${ilosci}`).toBeLessThan(ilosci[j - 1]);
    await page.clock.runFor(600);
    expect(await farbaSladu(page, przed[i]), "po zniknięciu jak przed śladem").toBe(0);
  }
  await kuba.page.mouse.up();
});

test("śladu nie ma po odświeżeniu ani u wchodzącej później, a „Cofnij” i baza go nie dotyczą", async ({ browser }) => {
  const przygotuj = (page: Page) => bezKursorow(page);
  let siec!: ReturnType<typeof podsluch>;
  const ola = await wlasciciel(browser, {}, async (page) => {
    siec = podsluch(page);
    await page.clock.install();
    await przygotuj(page);
  });
  await ola.page.reload();
  await oczekujPolaczenia(ola.page);
  const naSladzie: Punkt[] = [{ x: 400, y: Y + 2 }, { x: X, y: Y + 2 }, { x: 600, y: Y + 2 }];
  const naKresce: Punkt[] = [{ x: 400, y: 450 }, { x: 600, y: 450 }];
  const zmiany = () => siec.wyslane.filter((w) => w.typ === "zmiana").length;

  // Sam laser niczego nie dodaje do cofania i niczego nie zapisuje.
  await wybierzLaser(ola.page);
  await przeciagnij(ola.page, OD, DO);
  await expect(cofnij(ola.page)).toBeDisabled();
  expect(zmiany(), "listy zmian po samym laserze").toBe(0);

  await wybierz(ola.page, "Ołówek");
  await przeciagnij(ola.page, { x: 300, y: 450 }, { x: 700, y: 450 });
  await oczekujKoloru(ola.page, CZARNY, naKresce);
  await expect.poll(() => siec.odebrane.filter((w) => w.typ === "potwierdzenie").length).toBe(1);

  // „Cofnij” w trakcie śladu cofa kreskę ołówka, a laser świeci dalej.
  await wybierzLaser(ola.page);
  await zatrzymajZegar(ola.page);
  await ola.page.clock.runFor(3000); // poprzedni ślad już zgasł
  await oczekujPustki(ola.page, naSladzie);
  await przytrzymaj(ola.page, OD, DO);
  await ola.page.clock.runFor(50);
  await ola.page.keyboard.press("Control+z");
  await ola.page.clock.runFor(50);
  await oczekujPustki(ola.page, naKresce);
  for (const punkt of naSladzie) await oczekujCzegos(ola.page, punkt);
  await ola.page.mouse.up();
  await expect(cofnij(ola.page)).toBeDisabled();
  await ola.page.getByRole("button", { name: "Ponów", exact: true }).click();
  await ola.page.clock.runFor(50);
  await oczekujKoloru(ola.page, CZARNY, naKresce);
  expect(zmiany(), "kreska, jej cofnięcie i ponowienie, nic od lasera").toBe(3);

  // Świeży ślad tuż przed wejściem drugiej osoby i przed odświeżeniem.
  await przeciagnij(ola.page, OD, DO);
  await ola.page.clock.runFor(50);
  for (const punkt of naSladzie) await oczekujCzegos(ola.page, punkt);
  const kuba = await zaproszona(browser, ola, {}, przygotuj);
  await oczekujKoloru(kuba.page, CZARNY, naKresce); // rysunek się wczytał
  await oczekujPustki(kuba.page, naSladzie);

  await ola.page.clock.resume();
  await ola.page.reload();
  await oczekujKoloru(ola.page, CZARNY, naKresce);
  await oczekujPustki(ola.page, naSladzie);
});

/** W tym punkcie coś jest narysowane. */
async function oczekujCzegos(page: Page, { x, y }: Punkt) {
  await expect
    .poll(
      () => policzPiksele(page, { x, y, width: 1, height: 1 }, ({ data }) => Math.min(...data.slice(0, 3))),
      { message: `ślad w ${x},${y}` },
    )
    .toBeLessThan(200);
}

test("animacja znikania stoi, gdy nie ma czego rysować, u mnie i u drugiej osoby", async ({ browser }) => {
  const { ola, kuba } = await dwoje(browser);
  const strony = [ola.page, kuba.page];
  // Liczy zamówione klatki. Skrypt trafia na stronę po zegarze Playwright, więc owija jego `requestAnimationFrame`.
  for (const page of strony) {
    await page.evaluate(() => {
      const okno = window as unknown as { klatki: number };
      const zamow = window.requestAnimationFrame.bind(window);
      okno.klatki = 0;
      window.requestAnimationFrame = (klatka) => {
        okno.klatki++;
        return zamow(klatka);
      };
    });
  }
  const klatkiPrzez = async (page: Page, ms: number) => {
    const licz = () => page.evaluate(() => (window as unknown as { klatki: number }).klatki);
    const przed = await licz();
    await page.clock.runFor(ms);
    return (await licz()) - przed;
  };
  await wybierzLaser(kuba.page);
  for (const page of strony) await zatrzymajZegar(page);

  await przeciagnij(kuba.page, OD, DO);
  await kuba.page.clock.runFor(50);
  await oczekujSladuDo(ola.siec.odebrane, DO.x);

  for (const page of strony) {
    expect(await klatkiPrzez(page, 1000), "klatki, gdy ślad gaśnie").toBeGreaterThan(5);
    await page.clock.runFor(2000);
    expect(await klatkiPrzez(page, 2000), "klatki po zniknięciu śladu").toBe(0);
  }
});

/**
 * Prowadzi mysz po elipsie przez podany czas: jedno okrążenie na sekundę i punkt co 8 ms. Zdarzenia powstają w stronie,
 * bo test nie nadąża wysyłać ich tak gęsto jak mysz.
 */
async function zakreslajElipse(page: Page, ms: number) {
  await page.evaluate(async (ms) => {
    const cel = document.elementFromPoint(innerWidth / 2, innerHeight / 2)!;
    const zdarzenie = (typ: string, czas: number, coalescedEvents: PointerEvent[] = []) =>
      new PointerEvent(typ, {
        pointerId: 1, // mysz: jedyny wskaźnik, który przeglądarka zna bez prawdziwego dotknięcia
        pointerType: "mouse",
        clientX: 960 + 600 * Math.cos((czas / 1000) * 2 * Math.PI),
        clientY: 540 + 400 * Math.sin((czas / 1000) * 2 * Math.PI),
        bubbles: true,
        coalescedEvents,
      });
    cel.dispatchEvent(zdarzenie("pointerdown", 0));
    const start = performance.now();
    for (let czas = 0; czas < ms; ) {
      await new Promise(requestAnimationFrame);
      const posrednie: PointerEvent[] = [];
      for (; czas < performance.now() - start; czas += 8) posrednie.push(zdarzenie("pointermove", czas));
      if (posrednie.length > 0) cel.dispatchEvent(zdarzenie("pointermove", czas, posrednie));
    }
    cel.dispatchEvent(zdarzenie("pointerup", ms));
  }, ms);
}

test("świecenie na dużym ekranie nie gubi klatek", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await otworzTablice(page);
  await wybierzLaser(page);

  await zakreslajElipse(page, 2000); // odtąd ślad ma pełną długość
  const swiecenie = await mierzKlatki(page);
  await zakreslajElipse(page, 3000);
  await oczekujCzegos(page, { x: 1558, y: 540 }); // rdzeń, a nie białe światło
  oczekujPlynnosci(await swiecenie.zakoncz());
});

// Protokół

type Osoba = { nick: string; cookie: string };

const TU: Kawalek = { x: 0, y: 0 };
const DALEKO: Kawalek = { x: 50, y: -50 };

async function tablicaZOsobami(ile: number) {
  const osoby = await Promise.all(Array.from({ length: ile }, () => nowaOsoba(SERWER)));
  const [pierwsza, ...goscie] = osoby;
  const miejsce: Miejsce = { adres: SERWER, tablica: await utworzTablice(SERWER, pierwsza.cookie) };
  const zapytaj = async (sciezka: string, osoba: Osoba, tresc: object) => {
    const odp = await fetch(`${SERWER}${sciezka}`, {
      method: "POST",
      headers: { Origin: SERWER, Cookie: osoba.cookie, "Content-Type": "application/json" },
      body: JSON.stringify(tresc),
    });
    expect(odp.ok, `${sciezka}: ${odp.status}`).toBe(true);
    return odp.json();
  };
  const { klucz } = await zapytaj(`/api/tablice/${miejsce.tablica}/zaproszenia`, pierwsza, { osoby: goscie.length });
  for (const gosc of goscie) await zapytaj("/api/dolaczenie", gosc, { klucz });
  return { miejsce, osoby };
}

function laser({ x, y }: Kawalek) {
  return { typ: "laser", x: x * 10240 + 1000, y: y * 10240 + 1000, przesuniecia: [[10, 0], [-5, 7]] };
}

const lasery = (karta: Karta) => karta.odebrane.filter((w) => w.typ === "laser");

test("serwer przekazuje laser tylko patrzącym na to miejsce, z numerem karty, i nigdzie go nie zapisuje", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(3);
  const [ola, kuba, iza] = await Promise.all(osoby.map((o) => Karta.otworz(miejsce, o)));
  await ola.patrz([TU]);
  await kuba.patrz([TU]);
  await iza.patrz([DALEKO]);

  // Koloru w wiadomości nie ma: dopisany przez nadawcę serwer pomija.
  ola.wyslij({ ...laser(TU), kolor: "#000000" });
  await kuba.wiadomosc("laser Oli", (w) => w.typ === "laser");
  expect(lasery(kuba)).toEqual([{ ...laser(TU), karta: expect.any(Number) }]);

  // Drugi ślad, w kawałku Izy, to pierwszy, jaki ona dostaje: droga działa, a pierwszy do niej nie poszedł.
  ola.wyslij(laser(DALEKO));
  await iza.wiadomosc("laser w kawałku Izy", (w) => w.typ === "laser");
  expect(lasery(iza)).toEqual([expect.objectContaining(laser(DALEKO))]);
  expect(lasery(ola), "własny ślad nie wraca").toEqual([]);

  const element = kreska(TU);
  await ola.zapisz([dodaj(element)]);
  const pozniejsza = await Karta.otworz(miejsce, osoby[1]);
  expect(idElementow(await pozniejsza.patrz([TU])), "w bazie jest tylko kreska").toEqual([element.id]);
  expect(lasery(pozniejsza)).toEqual([]);
});

test("błędną wiadomość „laser” serwer odrzuca i nikomu nie przekazuje, a rozmowa trwa", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(2);
  const [ola, kuba] = await Promise.all(osoby.map((o) => Karta.otworz(miejsce, o)));
  await ola.patrz([TU]);
  await kuba.patrz([TU]);

  const dobry = laser(TU);
  const bledne: Record<string, object> = {
    "bez x": { ...dobry, x: undefined },
    "bez y": { ...dobry, y: undefined },
    "x poza zakresem": { ...dobry, x: 1_000_000_001 },
    "punkt poza zakresem": { ...dobry, x: 1_000_000_000 },
    "x nie jest liczbą": { ...dobry, x: "1000" },
    "x ułamkowy": { ...dobry, x: 1000.5 },
    "przesunięcie z jedną liczbą": { ...dobry, przesuniecia: [[10]] },
    "ponad 5000 przesunięć": { ...dobry, przesuniecia: Array.from({ length: 5001 }, () => [1, 0]) },
  };
  for (const [nazwa, wiadomosc] of Object.entries(bledne)) {
    const od = ola.odebrane.length;
    ola.wyslij(wiadomosc);
    const blad = await ola.czekaj(`błąd: ${nazwa}`, () => ola.odebrane.slice(od).find((w) => w.typ === "blad"));
    expect(blad.powod, nazwa).toEqual(expect.stringMatching(/\S/));
  }

  ola.wyslij(dobry);
  await kuba.wiadomosc("poprawny laser po błędnych", (w) => w.typ === "laser");
  expect(lasery(kuba), "doszła tylko poprawna wiadomość").toEqual([expect.objectContaining(dobry)]);
});
