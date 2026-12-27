/**
 * KRE-015, KRE-049: wspólne rysowanie w kilku przeglądarkach, sprawdzane po pikselach: na żywo, także palcem, po
 * odświeżeniu i restarcie serwera oraz po usunięciu osoby z tablicy. Wszystkie przeglądarki mają to samo okno i widok,
 * więc ten sam punkt ekranu to ten sam punkt tablicy.
 *
 * KRE-079: po „Wyloguj” w drugiej karcie ramka na ekranie logowania mówi „Wylogowano.” zamiast „Sesja wygasła.”.
 */
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  kreskiNaSerwerze,
  NIEBIESKI,
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  stan,
  wlasciciel,
  zapytaj,
  zaproszona,
  ZOLTY,
} from "./dwie-osoby";
import { zamykajKartyPoTestach } from "./karta";
import { HASLO, komenda } from "./konta";
import { niezapisanaKreskaOli, zalogujWFormularzu } from "./niezapisana-kreska";
import { farba, policzPiksele } from "./piksele";
import { katalogTymczasowy, sprzatajPoTestach, STRONA, uruchom, zakoncz } from "./serwer";
import { dotyk, dwieKlatki, naKresce, narysuj, przeciagnij, wybierz, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a w jednym teście działają nawet trzy przeglądarki.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

/**
 * Piksele środka tablicy, na którym rysują testy, bez paneli. Z przeglądarki idą jako tekst, znak na liczbę, bo tablica
 * setek tysięcy liczb szłaby kilka sekund.
 */
async function rysunek(page: Page): Promise<Buffer> {
  const srodek = { x: 200, y: 200, width: 600, height: 320 };
  const tekst = await policzPiksele(page, srodek, ({ data }) =>
    Array.from(data, (liczba) => String.fromCharCode(liczba)).join(""),
  );
  return Buffer.from(tekst, "latin1");
}

async function oczekujTegoSamego(page: Page, wzor: Buffer) {
  await expect
    .poll(async () => {
      const teraz = await rysunek(page);
      return wzor.filter((wartosc, i) => Math.abs(wartosc - teraz[i]) > 64).length;
    }, { message: "różniące się piksele" })
    .toBeLessThan(10);
}

test("dwie zaproszone osoby widzą nawzajem swoje kreski, także w trakcie rysowania, i gumkę", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);

  for (const [ja, druga] of [[ola, kuba], [kuba, ola]]) {
    await oczekujPolaczenia(ja.page);
    const usun = ja === ola ? "×" : ""; // tylko właściciel ma przycisk usuwania
    await expect(obecnosc(ja.page).getByRole("listitem")).toHaveText([`${ja.nick} (to Ty)`, `${druga.nick}${usun}`]);
  }

  await wybierzWPanelu(ola.page, "Ołówek", "Czerwony");
  await ola.page.mouse.move(250, 260);
  await ola.page.mouse.down();
  await ola.page.mouse.move(750, 260, { steps: 30 });
  await oczekujKoloru(kuba.page, CZERWONY, naKresce(260)); // Ola nadal trzyma przycisk
  await ola.page.mouse.up();

  await wybierzWPanelu(kuba.page, "Ołówek", "Niebieski");
  await narysuj(kuba.page, 420);
  for (const { page } of [ola, kuba]) {
    await oczekujKoloru(page, CZERWONY, naKresce(260));
    await oczekujKoloru(page, NIEBIESKI, naKresce(420));
  }

  await wybierz(kuba.page, "Gumka");
  await przeciagnij(kuba.page, { x: 400, y: 230 }, { x: 400, y: 290 });
  for (const { page } of [ola, kuba]) {
    await oczekujPustki(page, naKresce(260));
    await oczekujKoloru(page, NIEBIESKI, naKresce(420));
  }
});

test("przeglądarka prosi o widoczne kawałki z jednym rzędem zapasu, także po przesunięciu", async ({ browser }) => {
  const prosby: { x: number; y: number }[][] = [];
  const { page } = await wlasciciel(browser, {}, async (page) => {
    page.on("websocket", (ws) =>
      ws.on("framesent", ({ payload }) => {
        const wiadomosc = JSON.parse(payload.toString());
        if (wiadomosc.typ === "kawalki") prosby.push(wiadomosc.kawalki);
      }),
    );
  });
  const ostatnia = () => (prosby.at(-1) ?? []).map(({ x, y }) => `${x},${y}`);

  // Okno 1280×720 przy 100% widzi kawałki (0,0) i (1,0).
  const zZapasem = [-1, 0, 1, 2].flatMap((x) => [-1, 0, 1].map((y) => `${x},${y}`));
  await expect.poll(() => ostatnia().sort()).toEqual(zZapasem.sort());
  expect(ostatnia().slice(0, 2).sort(), "widoczne na początku listy").toEqual(["0,0", "1,0"]);

  await wybierz(page, "Łapka");
  await przeciagnij(page, { x: 1000, y: 400 }, { x: 100, y: 400 });
  await przeciagnij(page, { x: 1000, y: 400 }, { x: 100, y: 400 });
  // Lewa krawędź ekranu to teraz x=1800, czyli widać kawałki 1–3.
  await expect.poll(ostatnia).toEqual(expect.arrayContaining(["0,0", "3,0", "4,0"]));
});

test("po odświeżeniu, po restarcie serwera i u osoby, która wchodzi później, rysunek jest taki sam", async ({
  browser,
}) => {
  // Własny serwer na osobnych danych, bo test go zatrzymuje.
  const dane = join(katalogTymczasowy(), "dane");
  const serwer = await uruchom({ dane, strona: STRONA });
  const miejsce = { adres: serwer.adres, dane };
  const ola = await wlasciciel(browser, miejsce);
  const kuba = await zaproszona(browser, ola, miejsce);
  await oczekujPolaczenia(ola.page);

  await wybierzWPanelu(ola.page, "Ołówek", "Czerwony");
  await narysuj(ola.page, 260);
  // Nie na wysokości kropek tła (co 30 px), bo prześwitują przez półprzezroczystą kreskę.
  await wybierzWPanelu(ola.page, "Zakreślacz", "Żółty");
  await narysuj(ola.page, 410);
  await oczekujKoloru(kuba.page, CZERWONY, naKresce(260));
  await oczekujKoloru(kuba.page, ZOLTY, naKresce(410));
  const wzor = await rysunek(ola.page);

  await ola.page.reload();
  await oczekujTegoSamego(ola.page, wzor);

  await zakoncz(serwer.proces, "SIGTERM");
  await expect(stan(ola.page)).toContainText("Łączę ponownie…");
  await oczekujTegoSamego(ola.page, wzor); // rysunek nie znika bez serwera
  await uruchom({ dane, strona: STRONA, port: serwer.port });
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await oczekujTegoSamego(ola.page, wzor);
  await oczekujTegoSamego(kuba.page, wzor);

  const pozniej = await zaproszona(browser, ola, miejsce);
  await oczekujTegoSamego(pozniej.page, wzor);
});

test.describe("wylogowanie w drugiej karcie", () => {
  async function wylogujWDrugiejKarcie(page: Page) {
    const drugaKarta = await page.context().newPage();
    await drugaKarta.goto("/");
    await drugaKarta.getByRole("button", { name: "Wyloguj" }).click();
    await expect(drugaKarta.getByRole("button", { name: "Zaloguj się" })).toBeVisible();
  }

  /** Zapamiętuje, czy napis był na stronie choć przez chwilę, bo czytnik ekranu przeczytałby także taki. */
  async function sledzNapis(page: Page, napis: string) {
    const byl = await page.evaluateHandle((napis) => {
      const wynik = { byl: false };
      new MutationObserver(() => {
        wynik.byl ||= !!document.body.textContent?.includes(napis);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
      return wynik;
    }, napis);
    return () => byl.evaluate((wynik) => wynik.byl);
  }

  test("tablica mówi o wylogowaniu, a sesja, która po ponownym zalogowaniu kończy się sama, o wygaśnięciu", async ({
    browser,
  }) => {
    const ola = await wlasciciel(browser);
    await oczekujPolaczenia(ola.page);
    const adres = ola.page.url();
    const bylaWygasla = await sledzNapis(ola.page, "Sesja wygasła");

    await wylogujWDrugiejKarcie(ola.page);

    await expect(ola.page.getByRole("button", { name: "Zaloguj się" })).toBeVisible({ timeout: 30_000 });
    await expect(ola.page.getByRole("status")).toHaveText("Wylogowano. Zaloguj się ponownie.");
    expect(await bylaWygasla(), "„Sesja wygasła” choć przez chwilę").toBe(false);

    await zalogujWFormularzu(ola.page, ola.nick);
    await oczekujPolaczenia(ola.page);
    await expect(ola.page).toHaveURL(adres);

    komenda("haslo", ola.nick, HASLO); // zmiana hasła kończy wszystkie sesje
    await expect(ola.page.getByRole("status")).toHaveText("Sesja wygasła. Zaloguj się ponownie.", { timeout: 30_000 });
  });

  test("niewysłana kreska czeka po wylogowaniu na autora i zapisuje się raz", async ({ browser }) => {
    const { ola, siec } = await niezapisanaKreskaOli(browser);

    await wylogujWDrugiejKarcie(ola.page);
    await siec.przywroc();

    await expect(ola.page.getByRole("button", { name: "Zaloguj się" })).toBeVisible({ timeout: 30_000 });
    const ramka = ola.page.getByRole("status");
    await expect(ramka).toContainText("Wylogowano. Masz niewysłane zmiany.");
    await expect(ramka).toContainText(`Zaloguj się jako ${ola.nick}, a wyślą się same.`);
    await expect(ola.page.getByLabel("Nick")).toHaveValue(ola.nick);
    await expect(ola.page.getByLabel("Hasło")).toBeFocused();
    expect(siec.wyslaneListy).toEqual([]);

    await zalogujWFormularzu(ola.page, ola.nick);

    await oczekujPolaczenia(ola.page);
    await oczekujKoloru(ola.page, CZERWONY, naKresce(260));
    await expect.poll(() => kreskiNaSerwerze(ola.page, ola.id)).toHaveLength(1);
  });
});

test("osoba usunięta z tablicy widzi komunikat i nie dostaje nowych zmian", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  let odebrane = 0;
  const kuba = await zaproszona(browser, ola, {}, async (page) => {
    page.on("websocket", (ws) => ws.on("framereceived", () => odebrane++));
  });
  await oczekujPolaczenia(kuba.page);

  const czlonkowie: { id: number; nick: string }[] = await zapytaj(ola.page, "GET", `/api/tablice/${ola.id}/czlonkowie`);
  const { id: konto } = czlonkowie.find(({ nick }) => nick === kuba.nick)!;
  await zapytaj(ola.page, "DELETE", `/api/tablice/${ola.id}/czlonkowie/${konto}`);

  await expect(kuba.page.getByRole("alert")).toContainText("Właściciel mógł usunąć Cię z tablicy");
  await expect(kuba.page.getByRole("heading", { name: "Nie masz już dostępu do tej tablicy" })).toBeVisible();
  await expect(kuba.page.locator("canvas")).toHaveCount(0);
  const przed = odebrane;

  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await expect.poll(() => kreskiNaSerwerze(ola.page, ola.id)).toHaveLength(1);
  expect(odebrane, "wiadomości po usunięciu").toBe(przed);
  await expect(kuba.page.getByRole("button", { name: "Moje tablice" }).or(
    kuba.page.getByRole("link", { name: "Moje tablice" }),
  )).toBeVisible();
});

// KRE-049: kreska rysowana palcem u Kuby, oglądana przez Olę.
test.describe("kreska na ekranie dotykowym", () => {
  test.use({ hasTouch: true });

  const Y = 300;
  const palec = (id: number, x: number) => ({ id, x, y: Y });

  /** Kuba z czerwonym ołówkiem na ekranie dotykowym i Ola na tej samej tablicy. */
  async function kubaIOla(browser: Browser, przygotujOle?: (page: Page) => Promise<unknown>) {
    const kuba = await wlasciciel(browser);
    const ola = await zaproszona(browser, kuba, {}, przygotujOle);
    for (const { page } of [kuba, ola]) await oczekujPolaczenia(page);
    await wybierzWPanelu(kuba.page, "Ołówek", "Czerwony");
    return { kuba, ola, ekran: await kuba.page.context().newCDPSession(kuba.page) };
  }

  for (const [opis, dlugosc] of [["po 200 px", 200], ["zaraz na początku", 15]] as const) {
    test(`kreska przerwana drugim palcem ${opis} znika u innych w ciągu sekundy`, async ({ browser }) => {
      const { ola, ekran } = await kubaIOla(browser, bezKursorow);
      const koniec = 250 + dlugosc;

      await dotyk(ekran, "touchStart", palec(1, 250));
      for (let i = 1; i <= 5; i++) await dotyk(ekran, "touchMove", palec(1, 250 + (dlugosc * i) / 5));
      await oczekujKoloru(ola.page, CZERWONY, [{ x: koniec - 5, y: Y }]);

      await dotyk(ekran, "touchStart", palec(1, koniec), palec(2, 700));
      await dotyk(ekran, "touchEnd");
      await expect.poll(() => farba(ola.page), { message: "przerwana kreska u Oli", timeout: 1000 }).toBeNull();
    });
  }

  test("dokończona kreska nie znika u innych, zanim przyjdzie z serwera gotowa", async ({ browser }) => {
    // Gotowa kreska czeka w pośredniku, więc to, co Ola widzi w tym czasie, to nadal kreska z ruchu na żywo.
    let gotowa: (() => void) | undefined;
    const { kuba, ola, ekran } = await kubaIOla(browser, (page) =>
      page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
        const serwer = strona.connectToServer();
        serwer.onMessage((dane) => {
          if (JSON.parse(dane.toString()).typ === "zmiana") gotowa = () => strona.send(dane);
          else strona.send(dane);
        });
      }),
    );

    await dotyk(ekran, "touchStart", palec(1, 250));
    for (let x = 300; x <= 750; x += 50) await dotyk(ekran, "touchMove", palec(1, x));
    await oczekujKoloru(ola.page, CZERWONY, naKresce(Y));
    await dotyk(ekran, "touchEnd");
    await oczekujKoloru(kuba.page, CZERWONY, naKresce(Y));

    // Serwer obsługuje wiadomości karty po kolei, więc wszystko, co Kuba wysłał przed zmianą, Ola już dostała.
    await expect.poll(() => gotowa !== undefined, { message: "gotowa kreska dotarła do pośrednika" }).toBe(true);
    await dwieKlatki(ola.page);
    await oczekujKoloru(ola.page, CZERWONY, naKresce(Y));

    gotowa!();
    await dwieKlatki(ola.page);
    await oczekujKoloru(ola.page, CZERWONY, naKresce(Y));
  });
});
