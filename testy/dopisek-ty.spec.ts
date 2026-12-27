/**
 * KRE-056: dopisek „(to Ty)” w panelu „Osoby” i w oknie „Zaproś” widać w całości także przy najdłuższym nicku.
 * Testy zakładają, że nick i „(to Ty)” to osobne elementy. Bez nowych data-testid.
 */
import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { obecnosc, oczekujPolaczenia } from "./dwie-osoby";
import { nowaTablica, nowyNick, zalogujPrzegladarke } from "./konta";
import { sprzatajPoTestach, SERWER } from "./serwer";
import { oczekujWSrodku, ramka } from "./uklad";

sprzatajPoTestach();

// Każde konto i logowanie liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

// 30 znaków, czyli najwięcej, z szerokimi literami, żeby nie zmieściły się także na szerokiej liście. Losowa końcówka:
// nick jest wolny w bazie.
const dlugiNick = () => `${"W".repeat(25)}${randomUUID().slice(0, 5)}`;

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
  await expect(wiersz).toContainText("(to Ty)");
  return wiersz;
}

const napisy = (wiersz: Locator, nick: string) => ({
  nick: wiersz.getByText(nick, { exact: true }),
  ty: wiersz.getByText("(to Ty)", { exact: true }),
});

// Ucięty tekst też jest „widoczny”. `toBeInViewport` liczy przycięcie przez przodków, a ramki pokazują, gdzie stoi.
async function oczekujSkroconegoNickuICalegoTy(wiersz: Locator, nick: string, gdzie: string) {
  const napis = napisy(wiersz, nick);
  await expect(napis.ty, `„(to Ty)” ${gdzie}`).toBeInViewport({ ratio: 1 });
  oczekujWSrodku(await ramka(napis.ty), await ramka(wiersz), `„(to Ty)” ${gdzie}`);
  await expect(napis.nick, `wielokropek ${gdzie}`).toHaveCSS("text-overflow", "ellipsis");
  const skrocony = await napis.nick.evaluate((e) => e.scrollWidth > e.clientWidth);
  expect(skrocony, `nick skrócony ${gdzie}`).toBe(true);
  const [n, t] = [await ramka(napis.nick), await ramka(napis.ty)];
  expect(n.x + n.width, `nick kończy się przed „(to Ty)” ${gdzie}`).toBeLessThanOrEqual(t.x);
}

async function oczekujTyTuzZaNickiem(wiersz: Locator, nick: string, gdzie: string) {
  const napis = napisy(wiersz, nick);
  const [n, t] = [await ramka(napis.nick), await ramka(napis.ty)];
  const odstep = t.x - (n.x + n.width);
  expect(Math.abs(odstep - 4), `odstęp ${odstep} px zamiast 4 px ${gdzie}`).toBeLessThanOrEqual(1);
  expect(Math.abs(t.y - n.y), `„(to Ty)” w linii nicku ${gdzie}`).toBeLessThanOrEqual(1);
}

test("panel „Osoby” przy nicku z 30 znaków skraca nick, a „(to Ty)” pokazuje w całości", async ({ page }) => {
  const nick = dlugiNick();
  await naNowejTablicy(page, nick);

  for (const ekran of [{ width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(ekran);
    await oczekujSkroconegoNickuICalegoTy(wierszWPanelu(page), nick, `w panelu na ${ekran.width} px`);
  }
});

test("okno „Zaproś” na ekranie 320 px pokazuje całe „(to Ty)” przy nicku z 30 znaków", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const nick = dlugiNick();
  await naNowejTablicy(page, nick);

  await oczekujSkroconegoNickuICalegoTy(await wierszWOknie(page, nick), nick, "w oknie na 320 px");
});

test("przy krótkim nicku „(to Ty)” stoi tuż za nim, w panelu i w oknie", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const nick = nowyNick();
  await naNowejTablicy(page, nick);

  await oczekujTyTuzZaNickiem(wierszWPanelu(page), nick, "w panelu");
  await oczekujTyTuzZaNickiem(await wierszWOknie(page, nick), nick, "w oknie");
});

test("na telefonie rozwinięta lista skraca nick, a „(to Ty)” pokazuje w całości", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const nick = dlugiNick();
  await naNowejTablicy(page, nick);

  await obecnosc(page).getByRole("button", { name: /^Osoby/ }).click();

  await oczekujSkroconegoNickuICalegoTy(wierszWPanelu(page), nick, "na telefonie");
});
