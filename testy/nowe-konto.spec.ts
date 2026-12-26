/**
 * KRE-063: przy zakładaniu konta powód odmowy nicku lub hasła stoi pod swoim polem, a błąd zawsze widać w oknie.
 * Odmowy pochodzą z prawdziwego serwera. Odrzucone dane nie zajmują miejsca, więc jedno zaproszenie wystarcza na test.
 */
import { expect, type Page, test } from "@playwright/test";
import { HASLO, nowaOsoba, nowyNick, utworzTablice } from "./konta";
import { SERWER } from "./serwer";
import { ramka } from "./uklad";

const NISKIE_OKNO = { width: 844, height: 390 }; // telefon poziomo
const ZLY_NICK = "ola nowak";
const POWOD_NICKU = "Dozwolony nick to od 1 do 30 liter, cyfr, kropek, podkreśleń i myślników.";
const POWOD_HASLA = "Hasło musi mieć co najmniej 10 znaków.";
const PODPOWIEDZ_NICKU = "Do 30 liter, cyfr, kropek, podkreśleń i myślników.";
const PODPOWIEDZ_HASLA = "Co najmniej 10 znaków.";
const BRAK_SIECI = "Brak połączenia z serwerem. Spróbuj ponownie.";
const KOLOR_BLEDU = "rgb(179, 38, 30)";

test.use({ actionTimeout: 10_000, viewport: NISKIE_OKNO, hasTouch: true });

const nick = (page: Page) => page.getByLabel("Nick", { exact: true });
const haslo = (page: Page) => page.getByLabel("Hasło", { exact: true });
const zaloz = (page: Page) => page.getByRole("button", { name: "Załóż konto i dołącz" });

async function otworzZaproszenie(page: Page) {
  const { cookie } = await nowaOsoba(SERWER);
  const tablica = await utworzTablice(SERWER, cookie);
  const odp = await fetch(`${SERWER}/api/tablice/${tablica}/zaproszenia`, {
    method: "POST",
    headers: { Origin: SERWER, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ osoby: 1 }),
  });
  expect(odp.status, "nowe zaproszenie").toBe(200);
  const { klucz } = (await odp.json()) as { klucz: string };
  await page.goto(`/zaproszenie#${klucz}`);
  await expect(zaloz(page)).toBeVisible();
}

async function wyslij(page: Page, dane: { nick: string; haslo: string }) {
  await nick(page).fill(dane.nick);
  await haslo(page).fill(dane.haslo);
  await zaloz(page).scrollIntoViewIfNeeded();
  await zaloz(page).tap();
}

// Całe pole z powodem: etykieta, ramka pola i zdanie pod nią.
async function oczekujWOknie(page: Page, etykieta: "Nick" | "Hasło", powod: string) {
  const czesci = {
    etykieta: page.locator("label", { hasText: etykieta }),
    pole: page.getByLabel(etykieta, { exact: true }),
    powód: page.getByText(powod, { exact: true }),
  };
  for (const [nazwa, czesc] of Object.entries(czesci)) {
    await expect(czesc, `${etykieta}: ${nazwa} w całości w oknie`).toBeInViewport({ ratio: 1 });
  }
}

test("w oknie 844×390 po za krótkim haśle pole i powód są w całości w oknie, także za drugim razem", async ({
  page,
}) => {
  await otworzZaproszenie(page);
  const dane = { nick: nowyNick(), haslo: "krotkie" };

  for (const proba of [1, 2]) {
    await test.step(`próba ${proba}`, async () => {
      await wyslij(page, dane);
      await expect(haslo(page)).toBeFocused();
      await expect(haslo(page)).toHaveAccessibleDescription(POWOD_HASLA);
      await oczekujWOknie(page, "Hasło", POWOD_HASLA);
    });
  }
});

for (const okno of [NISKIE_OKNO, { width: 390, height: 460 }]) {
  test(`w oknie ${okno.width}×${okno.height} powód stoi przy swoim polu, tylko raz, i znika przy następnym wysłaniu`, async ({
    page,
  }) => {
    await page.setViewportSize(okno);
    await otworzZaproszenie(page);
    await expect(nick(page)).toHaveAccessibleDescription(PODPOWIEDZ_NICKU);
    await expect(haslo(page)).toHaveAccessibleDescription(PODPOWIEDZ_HASLA);

    await wyslij(page, { nick: ZLY_NICK, haslo: HASLO });
    await expect(nick(page)).toBeFocused();
    await expect(nick(page)).toHaveAttribute("aria-invalid", "true");
    await expect(nick(page)).toHaveAccessibleDescription(POWOD_NICKU);
    await expect(haslo(page)).not.toHaveAttribute("aria-invalid", "true");
    await expect(haslo(page)).toHaveAccessibleDescription(PODPOWIEDZ_HASLA);
    await expect(page.getByText(POWOD_NICKU)).toHaveCount(1);
    await expect(page.getByText(PODPOWIEDZ_NICKU, { exact: true })).toBeHidden();
    await oczekujWOknie(page, "Nick", POWOD_NICKU);

    await wyslij(page, { nick: nowyNick(), haslo: "krotkie" });
    await expect(haslo(page)).toBeFocused();
    await expect(haslo(page)).toHaveAttribute("aria-invalid", "true");
    await expect(haslo(page)).toHaveAccessibleDescription(POWOD_HASLA);
    await expect(nick(page)).not.toHaveAttribute("aria-invalid", "true");
    await expect(nick(page)).toHaveAccessibleDescription(PODPOWIEDZ_NICKU);
    await expect(page.getByText(POWOD_HASLA, { exact: true })).toHaveCount(1);
    await expect(page.getByText(POWOD_NICKU)).toHaveCount(0);
    await expect(page.getByText(PODPOWIEDZ_HASLA, { exact: true })).toBeHidden();
    await oczekujWOknie(page, "Hasło", POWOD_HASLA);
  });
}

for (const okno of [{ width: 390, height: 844 }, NISKIE_OKNO, { width: 1440, height: 900 }]) {
  test(`w oknie ${okno.width}×${okno.height} błąd ma znak ostrzeżenia i nie dotyka pola ani „Pokaż hasło”`, async ({
    page,
  }) => {
    await page.setViewportSize(okno);
    await otworzZaproszenie(page);
    await wyslij(page, { nick: nowyNick(), haslo: "krotkie" });

    const blad = page.getByRole("alert");
    await expect(blad).toHaveCount(1);
    await expect(blad).toContainText("⚠");
    await expect(blad).toContainText(POWOD_HASLA);
    await expect(blad).toHaveCSS("color", KOLOR_BLEDU);
    await expect(blad).toHaveCSS("font-size", "14px");
    await expect(blad).toHaveCSS("line-height", "20px");
    await expect(haslo(page)).toHaveCSS("border-top-color", KOLOR_BLEDU);
    await expect(haslo(page)).toHaveCSS("border-top-width", "2px");
    await expect(nick(page)).not.toHaveCSS("border-top-color", KOLOR_BLEDU);

    const pole = await ramka(haslo(page));
    const powod = await ramka(blad);
    const pokaz = await ramka(page.getByRole("button", { name: "Pokaż hasło", exact: true }));
    expect(powod.y - (pole.y + pole.height), "odstęp między polem a błędem").toBeCloseTo(4, 0);
    expect(powod.x, "błąd równo z lewym brzegiem pola").toBeCloseTo(pole.x, 0);
    expect(pokaz.y - (powod.y + powod.height), "„Pokaż hasło” pod błędem").toBeGreaterThanOrEqual(-0.5);
  });
}

test("w oknie 844×390 po wysłaniu bez sieci widać komunikat o awarii nad formularzem", async ({ page }) => {
  await otworzZaproszenie(page);
  await page.route("**/api/konta", (trasa) => trasa.abort());
  await wyslij(page, { nick: nowyNick(), haslo: HASLO });

  const komunikat = page.getByRole("alert");
  await expect(komunikat).toContainText(BRAK_SIECI);
  await expect(komunikat).toBeInViewport({ ratio: 1 });
  expect((await ramka(komunikat)).y, "komunikat nad formularzem").toBeLessThan((await ramka(nick(page))).y);
  await expect(nick(page)).not.toHaveAttribute("aria-invalid", "true");
  await expect(haslo(page)).not.toHaveAttribute("aria-invalid", "true");
});
