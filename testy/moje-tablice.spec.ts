/**
 * KRE-094: „Moje tablice” od ostatnio używanej. Druga linia wiersza to „Używana <data>” albo „Utworzona <data>”,
 * a GET /api/tablice podaje w polu "uzyto", kiedy pytająca osoba ostatnio używała tablicy. Bez nowych data-testid.
 */
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { widok } from "./cudzy-widok";
import { osobaWPrzegladarce, zapytaj } from "./dwie-osoby";
import { Karta, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba, utworzTablice } from "./konta";
import { katalogTymczasowy, sprzatajPoTestach, STRONA, uruchom, zakoncz } from "./serwer";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });

type Wpis = { id: string; nazwa: string; utworzono: string; uzyto?: string };

const DATA = String.raw`\d{1,2} \p{L}+ \d{4}, \d{2}:\d{2}`;
const wiersz = (nazwa: string, slowo: "Używana" | "Utworzona") => new RegExp(`^${nazwa}\\s*${slowo} ${DATA}`, "u");
const wiersze = (page: Page) => page.getByRole("main").getByRole("link");

const mojaLista = async (page: Page): Promise<Wpis[]> => (await zapytaj(page, "GET", "/api/tablice")).tablice;

/** Nowa tablica założona przez API, więc nikt na niej jeszcze nie był. */
async function zalozTablice(page: Page, nazwa: string): Promise<string> {
  const id: string = await zapytaj(page, "POST", "/api/tablice");
  await zapytaj(page, "PATCH", `/api/tablice/${id}`, { nazwa });
  return id;
}

/** Wchodzi na tablicę i czeka, aż serwer zapisze, że ta osoba jej używa. */
async function wejdz(page: Page, id: string) {
  await page.goto(`/tablica/${id}`);
  await expect(page.getByRole("button", { name: "Rysowanie" })).toBeVisible();
  await expect
    .poll(async () => (await mojaLista(page)).find((t) => t.id === id)?.uzyto, { message: "zapisana wizyta" })
    .toBeDefined();
}

test("starsza tablica, na którą wszedłem, jest pierwsza i mówi, kiedy jej używałem", async ({ browser }) => {
  const { page } = await osobaWPrzegladarce(browser);
  const starsza = await zalozTablice(page, "Starsza");
  await zalozTablice(page, "Nowsza");
  await page.goto("/");
  await expect(wiersze(page)).toHaveText([wiersz("Nowsza", "Utworzona"), wiersz("Starsza", "Utworzona")]);

  await wejdz(page, starsza);
  await page.getByRole("link", { name: "Moje tablice" }).click();

  await expect(wiersze(page)).toHaveText([wiersz("Starsza", "Używana"), wiersz("Nowsza", "Utworzona")]);
  const [uzywana, nieodwiedzona] = await mojaLista(page);
  expect(Math.abs(Date.parse(uzywana.uzyto!) - Date.now()), `użyto ${uzywana.uzyto}`).toBeLessThan(60_000);
  expect(nieodwiedzona.uzyto, "na tej jeszcze nie byłem").toBeUndefined();
  for (const [numer, chwila] of [uzywana.uzyto!, nieodwiedzona.utworzono].entries()) {
    const pokazana = await wiersze(page).nth(numer).locator("time").getAttribute("datetime");
    expect(Date.parse(pokazana!), "dateTime to pokazywana chwila").toBe(Date.parse(chwila));
  }
});

test("użycie tablicy przez inną osobę nie zmienia mojej kolejności", async ({ browser }) => {
  const { page: ola } = await osobaWPrzegladarce(browser);
  const { page: kuba } = await osobaWPrzegladarce(browser);
  const starsza = await zalozTablice(ola, "Starsza");
  const nowsza = await zalozTablice(ola, "Nowsza");
  for (const id of [starsza, nowsza]) {
    const { klucz } = await zapytaj(ola, "POST", `/api/tablice/${id}/zaproszenia`, { osoby: 1 });
    await zapytaj(kuba, "POST", "/api/dolaczenie", { klucz });
  }

  await wejdz(kuba, starsza);

  await kuba.goto("/");
  await expect(wiersze(kuba)).toHaveText([wiersz("Starsza", "Używana"), wiersz("Nowsza", "Utworzona")]);
  await ola.goto("/");
  await expect(wiersze(ola)).toHaveText([wiersz("Nowsza", "Utworzona"), wiersz("Starsza", "Utworzona")]);
});

/** Własny serwer i osoba z dwiema tablicami, o które pyta bez przeglądarki. */
async function osobaZTablicami() {
  const dane = join(katalogTymczasowy(), "dane");
  const serwer = await uruchom({ dane, strona: STRONA });
  const { adres } = serwer;
  const { cookie } = await nowaOsoba(adres, { dane });
  const starsza = await utworzTablice(adres, cookie);
  const nowsza = await utworzTablice(adres, cookie);
  const lista = async (): Promise<Wpis[]> => {
    const odp = await fetch(`${adres}/api/tablice`, { headers: { Cookie: cookie } });
    return (await odp.json()).tablice;
  };
  const uzyto = async (id: string) => (await lista()).find((t) => t.id === id)?.uzyto;
  const otworz = (tablica: string) => Karta.otworz({ adres, tablica }, { cookie });
  return { serwer, dane, starsza, nowsza, lista, uzyto, otworz };
}

test("kolejność zostaje po ponownym uruchomieniu serwera", async () => {
  const { serwer, dane, starsza, nowsza, lista, uzyto, otworz } = await osobaZTablicami();
  (await otworz(starsza)).wyslij(widok(0, 0));
  await expect.poll(() => uzyto(starsza), { message: "zapisana wizyta" }).toBeDefined();
  const przed = await lista();
  expect(przed.map((t) => t.id)).toEqual([starsza, nowsza]);

  await zakoncz(serwer.proces, "SIGTERM");
  await uruchom({ dane, strona: STRONA, port: serwer.port });

  expect(await lista()).toEqual(przed);
});

test("samo połączenie i widok sprzed dawna nie są użyciem tablicy", async () => {
  const { starsza, nowsza, uzyto, otworz } = await osobaZTablicami();
  const zapomniana = await otworz(starsza);
  zapomniana.wyslij(widok(0, 0, 120_000));
  await zapomniana.patrz([{ x: 0, y: 0 }]); // odpowiedź znaczy, że serwer ma już za sobą widok
  // Świeże działanie na drugiej tablicy pokazuje, że zapis działa i że był na niego czas.
  (await otworz(nowsza)).wyslij(widok(0, 0));
  await expect.poll(() => uzyto(nowsza), { message: "zapisana wizyta" }).toBeDefined();
  expect(await uzyto(starsza)).toBeUndefined();

  zapomniana.wyslij(widok(0, 0));
  await expect.poll(() => uzyto(starsza), { message: "świeży widok to działanie" }).toBeDefined();
});
