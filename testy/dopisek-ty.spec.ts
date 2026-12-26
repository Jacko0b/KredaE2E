/**
 * KRE-056: dopisek „(Ty)” w panelu „Obecność” i w oknie „Zaproś” widać w całości także przy najdłuższym nicku.
 * Testy zakładają, że nick i „(Ty)” to osobne elementy. Bez nowych data-testid.
 */
import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { obecnosc, oczekujPolaczenia, zaproszona, zapytaj } from "./dwie-osoby";
import { nowaTablica, nowyNick, zalogujPrzegladarke } from "./konta";
import { sprzatajPoTestach, SERWER } from "./serwer";
import { oczekujWSrodku, ramka } from "./uklad";

sprzatajPoTestach();

// Każde konto i logowanie liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

// 30 znaków, czyli najwięcej. Losowa końcówka: nick jest wolny w bazie.
const dlugiNick = () => `Wlasciciel-z-dlugim-nick-${randomUUID().slice(0, 5)}`;

async function naNowejTablicy(page: Page, nick: string) {
  await zalogujPrzegladarke(page, SERWER, process.env.KREDA_DANE, nick);
  const id = (await nowaTablica(page)).split("/").pop()!;
  await oczekujPolaczenia(page);
  return id;
}

const wierszWPanelu = (page: Page) => obecnosc(page).getByRole("listitem").first();

async function wierszWOknie(page: Page, nick: string) {
  await page.getByRole("button", { name: "Zaproś", exact: true }).click();
  const wiersz = page.getByRole("dialog").getByRole("listitem").filter({ hasText: nick });
  await expect(wiersz).toContainText("(Ty)");
  return wiersz;
}

const napisy = (wiersz: Locator, nick: string) => ({
  nick: wiersz.getByText(nick, { exact: true }),
  ty: wiersz.getByText("(Ty)", { exact: true }),
});

// Ucięty tekst też jest „widoczny”. `toBeInViewport` liczy przycięcie przez przodków, a ramki pokazują, gdzie stoi.
async function oczekujSkroconegoNickuICalegoTy(wiersz: Locator, nick: string, gdzie: string) {
  const napis = napisy(wiersz, nick);
  await expect(napis.ty, `„(Ty)” ${gdzie}`).toBeInViewport({ ratio: 1 });
  oczekujWSrodku(await ramka(napis.ty), await ramka(wiersz), `„(Ty)” ${gdzie}`);
  await expect(napis.nick, `wielokropek ${gdzie}`).toHaveCSS("text-overflow", "ellipsis");
  const skrocony = await napis.nick.evaluate((e) => e.scrollWidth > e.clientWidth);
  expect(skrocony, `nick skrócony ${gdzie}`).toBe(true);
  const [n, t] = [await ramka(napis.nick), await ramka(napis.ty)];
  expect(n.x + n.width, `nick kończy się przed „(Ty)” ${gdzie}`).toBeLessThanOrEqual(t.x);
}

async function oczekujTyTuzZaNickiem(wiersz: Locator, nick: string, gdzie: string) {
  const napis = napisy(wiersz, nick);
  const [n, t] = [await ramka(napis.nick), await ramka(napis.ty)];
  const odstep = t.x - (n.x + n.width);
  expect(Math.abs(odstep - 4), `odstęp ${odstep} px zamiast 4 px ${gdzie}`).toBeLessThanOrEqual(1);
  expect(Math.abs(t.y - n.y), `„(Ty)” w linii nicku ${gdzie}`).toBeLessThanOrEqual(1);
}

test("panel „Obecność” przy nicku z 30 znaków skraca nick, a „(Ty)” pokazuje w całości", async ({ page }) => {
  const nick = dlugiNick();
  await naNowejTablicy(page, nick);

  for (const ekran of [{ width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(ekran);
    await oczekujSkroconegoNickuICalegoTy(wierszWPanelu(page), nick, `w panelu na ${ekran.width} px`);
  }
});

test("okno „Zaproś” na ekranie 320 px pokazuje całe „(Ty)” przy nicku z 30 znaków", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const nick = dlugiNick();
  await naNowejTablicy(page, nick);

  await oczekujSkroconegoNickuICalegoTy(await wierszWOknie(page, nick), nick, "w oknie na 320 px");
});

test("przy krótkim nicku „(Ty)” stoi tuż za nim, w panelu i w oknie", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const nick = nowyNick();
  await naNowejTablicy(page, nick);

  await oczekujTyTuzZaNickiem(wierszWPanelu(page), nick, "w panelu");
  await oczekujTyTuzZaNickiem(await wierszWOknie(page, nick), nick, "w oknie");
});

test("na telefonie osoby idą po przecinku, najwyżej w dwóch liniach, z całym „(Ty)”", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const nick = dlugiNick();
  const id = await naNowejTablicy(page, nick);
  const { klucz } = await zapytaj(page, "POST", `/api/tablice/${id}/zaproszenia`, { osoby: 1 });
  await zaproszona(browser, { id, klucz });

  const osoby = obecnosc(page).getByRole("listitem");
  await expect(osoby).toHaveCount(2);
  const lista = obecnosc(page).getByRole("list");
  const { ty } = napisy(osoby.first(), nick);
  await expect(ty).toBeInViewport({ ratio: 1 });
  oczekujWSrodku(await ramka(ty), await ramka(lista), "„(Ty)” w liście");
  expect((await ramka(lista)).height, "najwyżej dwie linie po 20 px").toBeLessThanOrEqual(40);
  const przecinek = await osoby.first().evaluate((e) => getComputedStyle(e, "::after").content);
  expect(przecinek, "przecinek po pierwszej osobie").toBe('", "');
  await expect(osoby.first()).toHaveCSS("display", "inline");
});
