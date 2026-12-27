/**
 * KRE-053: niewysłane zmiany po zmianie konta i po wygaśnięciu sesji wysyła tylko osoba, która je narysowała. Ekran
 * logowania mówi w ramce z rolą status, co się z nimi stanie, a gdy przepadną, pojawia się okno alertdialog.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  CZERWONY,
  kreskiNaSerwerze,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  stan,
  wlasciciel,
  zaproszona,
  ZOLTY,
} from "./dwie-osoby";
import { zamykajKartyPoTestach } from "./karta";
import { HASLO, komenda, nowyNick } from "./konta";
import { przerwyWDolnymObrysie } from "./piksele";
import { posrednik } from "./posrednik";
import { sprzatajPoTestach } from "./serwer";
import { naKresce, narysuj, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a w każdym teście działają nawet dwie przeglądarki.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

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
