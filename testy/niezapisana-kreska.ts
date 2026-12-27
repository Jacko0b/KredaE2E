/** Wspólne dla testów, w których kreska czeka w przeglądarce na wysłanie, a jej autor loguje się ponownie. */
import { type Browser, expect, type Page } from "@playwright/test";
import { CZERWONY, oczekujKoloru, oczekujPolaczenia, stan, wlasciciel, zaproszona } from "./dwie-osoby";
import { HASLO } from "./konta";
import { posrednik } from "./posrednik";
import { naKresce, narysuj, wybierzWPanelu } from "./tablica";

/** Ola zostawia na swojej tablicy kreskę, której serwer nie zna, a w jej przeglądarce loguje się potem Kuba. */
export async function niezapisanaKreskaOli(browser: Browser) {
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

export async function zalogujWFormularzu(page: Page, nick: string) {
  await page.getByLabel("Nick").fill(nick);
  await page.getByLabel("Hasło").fill(HASLO);
  await page.getByRole("button", { name: "Zaloguj" }).click();
}
