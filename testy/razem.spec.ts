/**
 * KRE-015: wspólne rysowanie w dwóch przeglądarkach, sprawdzane po pikselach: na żywo, po powrocie, bez połączenia
 * i po usunięciu z tablicy, a także to, że niezapisane zmiany przeżywają wygaśnięcie sesji (KRE-053) i wysyła je tylko
 * osoba, która je narysowała. Obie przeglądarki mają to samo okno i widok, więc ten sam punkt ekranu to ten sam punkt tablicy.
 *
 * Z projektu ekranu test zakłada: obszar o nazwie „Osoby” z rolą status („Połączono”, „Łączę ponownie…”) i listą
 * osób (ja pierwsza, jako „nick (to Ty)”) oraz ekran „Nie masz już dostępu do tej tablicy” z przyciskiem lub linkiem
 * „Moje tablice”. Nowych data-testid nie trzeba.
 *
 * Po wygaśnięciu sesji (KRE-053): ramka z rolą status na ekranie logowania, a po zalogowaniu kogoś, kto nie może wysłać
 * czekających zmian, okno z rolą alertdialog o nazwie „Ostatnie zmiany nie zostały zapisane” i przyciskiem „Rozumiem”.
 *
 * Po „Wyloguj” w drugiej karcie (KRE-079) ramka mówi „Wylogowano.” zamiast „Sesja wygasła.”.
 *
 * Zerwanie sieci udaje pośrednik WebSocketu w przeglądarce (routeWebSocket) razem z trybem offline. Testy „utrata łącza”
 * (KRE-048) sprawdzają, że tablica sama zauważa brak sieci: przy samym trybie offline i przy łączu, które tylko milczy.
 */
import { join } from "node:path";
import { type Browser, expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  type Kolor,
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  stan,
  wlasciciel,
  zapytaj,
  zaproszona,
} from "./dwie-osoby";
import { Karta, zamykajKartyPoTestach } from "./karta";
import { CIASTECZKO, HASLO, komenda, nowyNick } from "./konta";
import { farba, policzPiksele, przerwyWDolnymObrysie } from "./piksele";
import { katalogTymczasowy, SERWER, sprzatajPoTestach, STRONA, uruchom, zakoncz } from "./serwer";
import { dotyk, dwieKlatki, naKresce, narysuj, przeciagnij, wybierz, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a w jednym teście działają nawet trzy przeglądarki.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const NIEBIESKI: Kolor = [0, 0, 255];
// Zakreślacz o kryciu 40% na białym. Kreska narysowana dwa razy byłaby wyraźnie ciemniejsza.
const ZOLTY: Kolor = [255, 238, 153];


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

/** Identyfikatory kresek, które serwer ma w okolicy rysunku, odczytane tak, jak czyta je nowa karta. */
async function kreskiNaSerwerze(page: Page, id: string): Promise<string[]> {
  const ciasteczko = (await page.context().cookies()).find((c) => c.name === CIASTECZKO)!;
  const karta = await Karta.otworz({ adres: SERWER, tablica: id }, { cookie: `${CIASTECZKO}=${ciasteczko.value}` });
  const kreski: string[] = [];
  // Po kolei, bo nowa prośba zastępuje poprzednią.
  for (const kawalek of [0, 1].flatMap((x) => [0, 1].map((y) => ({ x, y })))) {
    kreski.push(...(await karta.wczytajCaly(kawalek)));
  }
  return [...new Set(kreski)];
}

/**
 * Pośrednik WebSocketu tej strony. `zerwij` odcina sieć aż do `przywroc`, a `zerwijRozmowe` tylko WebSocket, więc zwykłe
 * żądania działają. Nowe połączenia czekają wtedy bez odpowiedzi. `zgubPotwierdzenie` zrywa połączenie w chwili, gdy serwer
 * potwierdza zmianę, więc przeglądarka nie dowiaduje się, że została zapisana. `zamilcz` niczego nie zamyka: otwarte
 * połączenia przestają przenosić wiadomości w obie strony, a nowe nie dostają odpowiedzi, aż do `przywroc`.
 */
async function posrednik(page: Page) {
  const otwarte = new Set<{ strona: WebSocketRoute; serwer: WebSocketRoute; milczy?: boolean }>();
  const czekajace = new Set<WebSocketRoute>();
  const wyslaneListy: string[] = [];
  let zamknietePrzezStrone = 0;
  let odciete = false;
  let gubic = false;

  const rozlacz = () => {
    for (const { strona, serwer } of otwarte) {
      void serwer.close();
      void strona.close({ code: 1001 });
    }
    otwarte.clear();
  };

  await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
    if (odciete) return void czekajace.add(strona);
    const serwer = strona.connectToServer();
    const polaczenie: { strona: WebSocketRoute; serwer: WebSocketRoute; milczy?: boolean } = { strona, serwer };
    otwarte.add(polaczenie);
    strona.onClose(() => {
      if (!otwarte.delete(polaczenie)) return; // zerwał je pośrednik
      zamknietePrzezStrone++;
      void serwer.close();
    });
    strona.onMessage((dane) => {
      if (polaczenie.milczy) return;
      const wiadomosc = JSON.parse(dane.toString());
      if (wiadomosc.typ === "zmiana") wyslaneListy.push(wiadomosc.id);
      serwer.send(dane);
    });
    serwer.onMessage((dane) => {
      if (polaczenie.milczy) return;
      if (gubic && JSON.parse(dane.toString()).typ === "potwierdzenie") {
        gubic = false;
        rozlacz();
      } else {
        strona.send(dane);
      }
    });
  });

  const zerwijRozmowe = () => {
    odciete = true;
    rozlacz();
  };

  return {
    wyslaneListy,
    zamknietePrzezStrone: () => zamknietePrzezStrone,
    zerwijRozmowe,
    zamilcz() {
      odciete = true;
      for (const polaczenie of otwarte) polaczenie.milczy = true;
    },
    async zerwij() {
      await page.context().setOffline(true);
      zerwijRozmowe();
    },
    async przywroc() {
      odciete = false;
      await page.context().setOffline(false);
      for (const strona of czekajace) void strona.close({ code: 1001 });
      czekajace.clear();
    },
    zgubPotwierdzenie() {
      gubic = true;
    },
  };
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

test("kreska narysowana bez połączenia trafia do innych po jego powrocie, dokładnie raz", async ({ browser }) => {
  let siec!: Awaited<ReturnType<typeof posrednik>>;
  const ola = await wlasciciel(browser, {}, async (page) => (siec = await posrednik(page)));
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierzWPanelu(ola.page, "Zakreślacz", "Żółty");

  await siec.zerwij();
  await expect(stan(ola.page)).toContainText("Łączę ponownie…");
  await narysuj(ola.page, 260);
  await oczekujKoloru(ola.page, ZOLTY, naKresce(260));
  await oczekujPustki(kuba.page, naKresce(260));

  await siec.przywroc();
  await oczekujPolaczenia(ola.page);
  await oczekujKoloru(kuba.page, ZOLTY, naKresce(260));
  await oczekujKoloru(ola.page, ZOLTY, naKresce(260));
  expect(await kreskiNaSerwerze(ola.page, ola.id)).toHaveLength(1);
});

test.describe("utrata łącza", () => {
  /**
   * Ola traci łącze w sposób, który wybiera test: jej pasek ma to pokazać w podanym czasie, a kreski obu osób z przerwy
   * mają po powrocie dojść do obu, każda raz.
   */
  async function przerwaWLaczu(
    browser: Browser,
    najpozniej: number,
    lacze: (page: Page) => Promise<{ utnij(): unknown; przywroc(): Promise<unknown> }>,
  ) {
    let siec!: Awaited<ReturnType<typeof lacze>>;
    const ola = await wlasciciel(browser, {}, async (page) => (siec = await lacze(page)));
    const kuba = await zaproszona(browser, ola);
    await oczekujPolaczenia(ola.page);
    await oczekujPolaczenia(kuba.page);
    await wybierzWPanelu(ola.page, "Zakreślacz", "Żółty");
    await wybierzWPanelu(kuba.page, "Ołówek", "Niebieski");

    await siec.utnij();
    await expect(stan(ola.page)).toContainText("Łączę ponownie…", { timeout: najpozniej });
    await expect(stan(ola.page)).not.toContainText("Połączono");
    await narysuj(ola.page, 260);
    await narysuj(kuba.page, 410);
    await oczekujKoloru(ola.page, ZOLTY, naKresce(260));
    await oczekujKoloru(kuba.page, NIEBIESKI, naKresce(410));
    await oczekujPustki(kuba.page, naKresce(260));
    await oczekujPustki(ola.page, naKresce(410));

    await siec.przywroc();
    await oczekujPolaczenia(ola.page);
    for (const { page } of [ola, kuba]) {
      await oczekujKoloru(page, ZOLTY, naKresce(260));
      await oczekujKoloru(page, NIEBIESKI, naKresce(410));
    }
    await expect.poll(() => kreskiNaSerwerze(kuba.page, ola.id)).toHaveLength(2);
  }

  test("po przejściu w tryb offline pasek w ciągu 15 sekund mówi o ponownym łączeniu, a kreski dochodzą po powrocie", async ({
    browser,
  }) => {
    // Sam tryb offline, bez pośrednika: przeglądarka nie zamyka wtedy otwartego WebSocketu.
    await przerwaWLaczu(browser, 15_000, async (page) => ({
      utnij: () => page.context().setOffline(true),
      przywroc: () => page.context().setOffline(false),
    }));
  });

  test("łącze, które milczy bez zamknięcia i bez zdarzenia offline, zostaje wykryte w ciągu 35 sekund", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    // Opisany czas to 30 sekund ciszy; reszta to zapas dla zajętego komputera.
    await przerwaWLaczu(browser, 35_000, async (page) => {
      const siec = await posrednik(page);
      return { utnij: siec.zamilcz, przywroc: siec.przywroc };
    });
  });

  test("nieruszana karta dostaje od serwera puls, sama nic nie wysyła i zostaje połączona", async ({ browser }) => {
    test.setTimeout(150_000);
    let polaczenia = 0;
    let pulsy = 0;
    let wyslane = 0;
    const { page } = await wlasciciel(browser, {}, async (page) => {
      page.on("websocket", (ws) => {
        polaczenia++;
        ws.on("framesent", () => wyslane++);
        ws.on("framereceived", ({ payload }) => {
          if (JSON.parse(payload.toString()).typ === "puls") pulsy++;
        });
      });
    });
    await oczekujPolaczenia(page);
    await expect.poll(() => pulsy, { message: "pierwszy puls", timeout: 20_000 }).toBeGreaterThan(0);
    const przed = wyslane;

    // Cztery pulsy to ponad 30 sekund, po których sama cisza zerwałaby połączenie.
    await expect.poll(() => pulsy, { message: "kolejne pulsy", timeout: 60_000 }).toBeGreaterThanOrEqual(5);

    expect(wyslane, "wiadomości od nieruszanej karty").toBe(przed);
    expect(polaczenia, "połączenia WebSocket").toBe(1);
    await oczekujPolaczenia(page);
  });
});

test("zmiana bez potwierdzenia idzie ponownie z tym samym identyfikatorem i zapisuje się raz", async ({ browser }) => {
  let siec!: Awaited<ReturnType<typeof posrednik>>;
  const ola = await wlasciciel(browser, {}, async (page) => (siec = await posrednik(page)));
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(ola.page);
  await wybierzWPanelu(ola.page, "Zakreślacz", "Żółty");

  siec.zgubPotwierdzenie();
  await narysuj(ola.page, 260);
  await expect.poll(() => siec.wyslaneListy.length, { message: "wysłane listy zmian" }).toBe(2);
  expect(siec.wyslaneListy[1]).toBe(siec.wyslaneListy[0]);
  await oczekujPolaczenia(ola.page);
  await oczekujKoloru(ola.page, ZOLTY, naKresce(260));
  await oczekujKoloru(kuba.page, ZOLTY, naKresce(260));
  expect(await kreskiNaSerwerze(ola.page, ola.id)).toHaveLength(1);
});

/** Ola zostawia na swojej tablicy kreskę, której serwer nie zna, a w jej przeglądarce loguje się potem Kuba. */
async function niezapisanaKreskaOli(browser: Browser) {
  let siec!: Awaited<ReturnType<typeof posrednik>>;
  const ola = await wlasciciel(browser, {}, async (page) => (siec = await posrednik(page)));
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(ola.page);
  await wybierzWPanelu(ola.page, "Ołówek", "Czerwony");
  siec.zerwijRozmowe();
  await expect(stan(ola.page)).toContainText("Łączę ponownie…");
  await narysuj(ola.page, 260);
  await oczekujKoloru(ola.page, CZERWONY, naKresce(260));
  return { ola, kuba, siec };
}

async function zalogujWFormularzu(page: Page, nick: string) {
  await page.getByLabel("Nick").fill(nick);
  await page.getByLabel("Hasło").fill(HASLO);
  await page.getByRole("button", { name: "Zaloguj" }).click();
}

/** Na liście tablic wylogowuje obecną osobę i loguje inną. */
async function zmienKonto(page: Page, nick: string) {
  await page.getByRole("button", { name: "Wyloguj" }).click();
  await zalogujWFormularzu(page, nick);
  await expect(page.getByRole("button", { name: "Wyloguj" })).toBeVisible();
}

test("po zmianie konta w tej samej karcie niezapisana kreska poprzedniej osoby nie trafia na serwer", async ({ browser }) => {
  const { ola, kuba, siec } = await niezapisanaKreskaOli(browser);
  await ola.page.getByRole("link", { name: "Moje tablice" }).click();
  await zmienKonto(ola.page, kuba.nick);

  await siec.przywroc();

  await expect.poll(siec.zamknietePrzezStrone, { message: "koniec rozmowy w tle", timeout: 30_000 }).toBe(1);
  expect(siec.wyslaneListy).toEqual([]);
  expect(await kreskiNaSerwerze(kuba.page, ola.id)).toEqual([]);
});

test("po zmianie konta w drugiej karcie otwarta tablica mówi o tym i nie wysyła zmian poprzedniej osoby", async ({
  browser,
}) => {
  const { ola, kuba, siec } = await niezapisanaKreskaOli(browser);
  const drugaKarta = await ola.page.context().newPage();
  await drugaKarta.goto("/");
  await zmienKonto(drugaKarta, kuba.nick);

  await siec.przywroc();

  await expect(ola.page.getByRole("heading", { name: "W tej przeglądarce zalogowano inne konto" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(ola.page.getByRole("alert")).toContainText("Ostatnie zmiany nie zostały zapisane.");
  await expect(ola.page.locator("canvas")).toHaveCount(0);
  expect(siec.wyslaneListy).toEqual([]);
  expect(await kreskiNaSerwerze(kuba.page, ola.id)).toEqual([]);
  await ola.page.getByRole("link", { name: "Moje tablice" }).click();
  await expect(ola.page.getByRole("button", { name: "Wyloguj" })).toBeVisible();
});

test.describe("niewysłane zmiany po wygaśnięciu sesji", () => {
  /** Ola rysuje bez sieci, jej sesja się kończy, a po powrocie sieci ta sama karta pokazuje ekran logowania. */
  async function kreskaOliPrzedLogowaniem(browser: Browser) {
    let siec!: Awaited<ReturnType<typeof posrednik>>;
    const ola = await wlasciciel(browser, {}, async (page) => (siec = await posrednik(page)));
    const kuba = await zaproszona(browser, ola);
    await oczekujPolaczenia(ola.page);
    await oczekujPolaczenia(kuba.page);
    await wybierzWPanelu(ola.page, "Zakreślacz", "Żółty");

    await siec.zerwij();
    await expect(stan(ola.page)).toContainText("Łączę ponownie…");
    await narysuj(ola.page, 260);
    await oczekujKoloru(ola.page, ZOLTY, naKresce(260));
    komenda("haslo", ola.nick, HASLO); // zmiana hasła kończy wszystkie sesje
    await siec.przywroc();
    await expect(ola.page.getByRole("button", { name: "Zaloguj się" })).toBeVisible({ timeout: 30_000 });
    return { ola, kuba, siec };
  }

  const pytaPrzedZamknieciem = (page: Page) =>
    page.evaluate(() => {
      const zdarzenie = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(zdarzenie);
      return zdarzenie.defaultPrevented;
    });

  test("po zalogowaniu tej samej osoby kreska trafia do obu osób, raz, i zostaje po odświeżeniu", async ({ browser }) => {
    const { ola, kuba } = await kreskaOliPrzedLogowaniem(browser);
    await oczekujPustki(kuba.page, naKresce(260));

    await zalogujWFormularzu(ola.page, ola.nick);

    await oczekujPolaczenia(ola.page);
    await oczekujKoloru(kuba.page, ZOLTY, naKresce(260));
    await oczekujKoloru(ola.page, ZOLTY, naKresce(260));
    expect(await kreskiNaSerwerze(ola.page, ola.id)).toHaveLength(1);
    await expect(ola.page.getByRole("alertdialog")).toHaveCount(0);
    await expect.poll(() => pytaPrzedZamknieciem(ola.page), { message: "pytanie po wysłaniu" }).toBe(false);

    for (const { page } of [ola, kuba]) {
      await page.reload();
      await oczekujPolaczenia(page);
      await oczekujKoloru(page, ZOLTY, naKresce(260));
    }
  });

  test("ekran logowania mówi, co się stanie ze zmianami, a odświeżenie i zamknięcie karty wymagają zgody", async ({
    browser,
  }) => {
    const { ola } = await kreskaOliPrzedLogowaniem(browser);
    const ramka = ola.page.getByRole("status");
    await expect(ramka).toContainText("Sesja wygasła. Masz niewysłane zmiany.");
    await expect(ramka).toContainText(`Zaloguj się jako ${ola.nick}, a wyślą się same.`);
    await expect(ramka).toContainText("Przepadną, gdy zaloguje się ktoś inny albo zamkniesz lub odświeżysz tę kartę.");
    await expect(ola.page.getByLabel("Nick")).toHaveValue(ola.nick);
    await expect(ola.page.getByLabel("Hasło")).toBeFocused();
    await expect
      .poll(() => przerwyWDolnymObrysie(ola.page, ola.page.getByLabel("Hasło")), { message: "przerwy w obrysie fokusu" })
      .toBe(0);

    const proby = [
      () => ola.page.evaluate(() => location.reload()),
      () => ola.page.close({ runBeforeUnload: true }),
    ];
    for (const proba of proby) {
      const pytanie = ola.page.waitForEvent("dialog");
      const dzialanie = proba(); // kończy się dopiero po odpowiedzi na pytanie
      const okno = await pytanie;
      expect(okno.type()).toBe("beforeunload");
      await okno.dismiss();
      await dzialanie;
    }
    await expect(ramka).toContainText("Masz niewysłane zmiany.");
  });

  for (const { kto, czlonek, powod } of [
    { kto: "innego członka tablicy", czlonek: true, powod: "a teraz zalogowane jest inne" },
    { kto: "osoby bez dostępu do tablicy", czlonek: false, powod: "Zalogowane konto nie ma dostępu do tablicy" },
  ]) {
    test(`po zalogowaniu ${kto} zmiany nie są wysyłane, a okno mówi, że przepadły`, async ({ browser }) => {
      const { ola, kuba, siec } = await kreskaOliPrzedLogowaniem(browser);
      let nick = kuba.nick;
      if (!czlonek) {
        nick = nowyNick();
        komenda("konto", nick, HASLO);
      }

      await zalogujWFormularzu(ola.page, nick);

      const okno = ola.page.getByRole("alertdialog", { name: "Ostatnie zmiany nie zostały zapisane" });
      await expect(okno).toBeVisible({ timeout: 30_000 });
      await expect(okno).toContainText(powod);
      if (czlonek) await expect(okno).toContainText(ola.nick);
      expect(siec.wyslaneListy).toEqual([]);
      expect(await kreskiNaSerwerze(kuba.page, ola.id)).toEqual([]);
      await okno.getByRole("button", { name: "Rozumiem" }).click();
      await expect(okno).toBeHidden();
      expect(await pytaPrzedZamknieciem(ola.page), "pytanie po utracie zmian").toBe(false);
    });
  }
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
