/**
 * KRE-015, KRE-048: utrata i powrót łącza. Tablica sama zauważa brak sieci, a zmiany z przerwy i zmiany bez
 * potwierdzenia trafiają na serwer dokładnie raz.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  kreskiNaSerwerze,
  NIEBIESKI,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  stan,
  wlasciciel,
  zaproszona,
  ZOLTY,
} from "./dwie-osoby";
import { zamykajKartyPoTestach } from "./karta";
import { posrednik } from "./posrednik";
import { sprzatajPoTestach } from "./serwer";
import { naKresce, narysuj, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a w każdym teście działają nawet dwie przeglądarki.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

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
