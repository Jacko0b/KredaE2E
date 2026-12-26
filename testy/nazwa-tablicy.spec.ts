/**
 * KRE-093: zmiana nazwy tablicy: pole po kliknięciu w nazwę, zapis i odrzucenie, druga osoba na żywo, prawa do
 * PATCH /api/tablice/{id} i skróty podczas pisania.
 *
 * Z projektu ekranu test zakłada: w nagłówku h1 przycisk o nazwie równej nazwie tablicy, po kliknięciu pole „Nazwa
 * tablicy”, przy błędzie element z rolą alert i przycisk „Przywróć poprzednią”. Nowych data-testid nie trzeba.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { oczekujPolaczenia, pikselW, wlasciciel, zapytaj, zaproszona } from "./dwie-osoby";
import { Karta, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba, utworzTablice } from "./konta";
import { SERWER, sprzatajPoTestach } from "./serwer";
import { dwieKlatki, naKresce, narysuj, otworzTablice, type Punkt } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto i logowanie liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 10_000 });

const DOMYSLNA = "Tablica bez nazwy";

const naglowek = (page: Page) => page.getByRole("heading", { level: 1 });
const przyciskNazwy = (page: Page, nazwa: string) => naglowek(page).getByRole("button", { name: nazwa, exact: true });
const pole = (page: Page) => page.getByRole("textbox", { name: "Nazwa tablicy" });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });

/** Liczy wysłane przez stronę żądania zmiany nazwy. */
function liczZapisy(page: Page) {
  const zapisy: string[] = [];
  page.on("request", (zadanie) => {
    if (zadanie.method() === "PATCH") zapisy.push(zadanie.postData() ?? "");
  });
  return zapisy;
}

async function edytuj(page: Page, obecna: string) {
  await przyciskNazwy(page, obecna).click();
  await expect(pole(page)).toBeFocused();
  await expect(pole(page)).toHaveValue(obecna);
}

async function oczekujNazwy(page: Page, nazwa: string, limit?: number) {
  await expect(przyciskNazwy(page, nazwa)).toBeVisible({ timeout: limit });
  await expect(page).toHaveTitle(`${nazwa} – Kreda`, { timeout: limit });
}

// Blade kropki tła są dużo jaśniejsze niż kreska.
async function oczekujKreski(page: Page, punkty: Punkt[]) {
  for (const punkt of punkty) {
    await expect
      .poll(async () => Math.min(...(await pikselW(page, punkt))), { message: `kreska w ${punkt.x},${punkt.y}` })
      .toBeLessThan(200);
  }
}

test("klik w nazwę pozwala ją zmienić, Enter i wyjście z pola zapisują, a Escape przywraca poprzednią", async ({ page }) => {
  await otworzTablice(page);
  const zapisy = liczZapisy(page);

  await edytuj(page, DOMYSLNA);
  await expect(cofnij(page), "na czas pisania „Cofnij” znika").toBeHidden();
  await page.keyboard.type("Plan lekcji"); // zaznaczony cały tekst, więc pisanie go zastępuje
  await page.keyboard.press("Enter");
  await oczekujNazwy(page, "Plan lekcji");
  await expect(przyciskNazwy(page, "Plan lekcji")).toBeFocused();
  await expect(cofnij(page)).toBeVisible();
  expect(zapisy, "jeden zapis po Enter").toHaveLength(1);

  await edytuj(page, "Plan lekcji");
  await pole(page).fill("Burza mózgów");
  await page.keyboard.press("Tab");
  await oczekujNazwy(page, "Burza mózgów");
  expect(zapisy, "wyjście z pola zapisuje").toHaveLength(2);

  await edytuj(page, "Burza mózgów");
  await pole(page).fill("Do kosza");
  await page.keyboard.press("Escape");
  await oczekujNazwy(page, "Burza mózgów");
  await expect(przyciskNazwy(page, "Burza mózgów")).toBeFocused();

  await edytuj(page, "Burza mózgów");
  await page.keyboard.press("Enter");
  await oczekujNazwy(page, "Burza mózgów");
  expect(zapisy, "Escape i niezmieniona nazwa niczego nie wysyłają").toHaveLength(2);

  await page.reload();
  await oczekujNazwy(page, "Burza mózgów");
});

test("druga osoba widzi nową nazwę w ciągu sekundy, a po odświeżeniu i na liście jest ta sama", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  const zapisyOli = liczZapisy(ola.page);

  // Ola ma otwarte pole, gdy Kuba (członek, nie właściciel) zmienia nazwę.
  await edytuj(ola.page, DOMYSLNA);
  await edytuj(kuba.page, DOMYSLNA);
  await pole(kuba.page).fill("Wspólny szkic");
  await pole(kuba.page).press("Enter");

  await expect(ola.page).toHaveTitle("Wspólny szkic – Kreda", { timeout: 1000 });
  await expect(pole(ola.page), "cudza zmiana nie rusza pola").toHaveValue(DOMYSLNA);
  await pole(ola.page).press("Tab");
  await oczekujNazwy(ola.page, "Wspólny szkic");
  expect(zapisyOli, "wyjście z nietkniętego pola nie cofa cudzej zmiany").toHaveLength(0);

  await edytuj(ola.page, "Wspólny szkic");
  await pole(ola.page).fill("Mapa projektu");
  await pole(ola.page).press("Enter");
  await oczekujNazwy(kuba.page, "Mapa projektu", 1000);

  await kuba.page.reload();
  await oczekujNazwy(kuba.page, "Mapa projektu");
  await kuba.page.goto("/");
  await expect(kuba.page.getByRole("link", { name: /Mapa projektu/ })).toBeVisible();
});

test("pusta i za długa nazwa są odrzucane, a błąd zapisu widać po polsku", async ({ page }) => {
  await otworzTablice(page);
  const blad = page.getByRole("alert");

  await edytuj(page, DOMYSLNA);
  for (const [nazwa, powod] of [
    ["   ", "Wpisz nazwę tablicy."],
    ["a".repeat(74), "Nazwa może mieć najwyżej 60 znaków. Ta ma 74."],
  ]) {
    await pole(page).fill(nazwa);
    await expect(blad, "zmiana tekstu usuwa błąd").toBeHidden();
    await pole(page).press("Enter");
    await expect(blad).toContainText(powod);
    await expect(pole(page)).toHaveValue(nazwa);
    await expect(pole(page)).toHaveAttribute("aria-invalid", "true");
  }

  const zapisy = liczZapisy(page);
  await page.getByRole("button", { name: "Przywróć poprzednią" }).click();
  await oczekujNazwy(page, DOMYSLNA);
  await expect(blad).toBeHidden();
  expect(zapisy, "przywrócenie niczego nie zapisuje").toHaveLength(0);

  await page.route(/\/api\/tablice\/[^/]+$/, (trasa) =>
    trasa.request().method() === "PATCH" ? trasa.fulfill({ status: 500, body: "boom" }) : trasa.fallback(),
  );
  await edytuj(page, DOMYSLNA);
  await pole(page).fill("Nie zapisze się");
  await pole(page).press("Enter");
  await expect(blad).toContainText("Coś poszło nie tak. Spróbuj ponownie.");
  await expect(pole(page)).toHaveValue("Nie zapisze się");
});

test("PATCH nazwy: członek zmienia, serwer pilnuje długości, obcy dostaje 404 jak przy braku tablicy", async () => {
  const wlasc = await nowaOsoba(SERWER);
  const obcy = await nowaOsoba(SERWER);
  const tablica = await utworzTablice(SERWER, wlasc.cookie);
  const zmien = async (nazwa: string, cookie = wlasc.cookie, id = tablica) => {
    const odp = await fetch(`${SERWER}/api/tablice/${id}`, {
      method: "PATCH",
      headers: { Origin: SERWER, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ nazwa }),
    });
    return { status: odp.status, tresc: await odp.text() };
  };
  const obecna = async () => {
    const odp = await fetch(`${SERWER}/api/tablice/${tablica}`, { headers: { Cookie: wlasc.cookie } });
    return ((await odp.json()) as { nazwa: string }).nazwa;
  };
  const karta = await Karta.otworz({ adres: SERWER, tablica }, wlasc);
  const drugaWiadomosc = await karta.czekaj("nazwa zaraz po osobach", () => karta.odebrane[1]);
  expect(drugaWiadomosc).toEqual({ typ: "nazwa", nazwa: DOMYSLNA });

  const najdluzsza = "ż".repeat(59) + "🎨"; // 60 znaków, ale dużo więcej bajtów
  const przyjeta = await zmien(`  ${najdluzsza}  `);
  expect(przyjeta.status, przyjeta.tresc).toBe(200);
  expect(JSON.parse(przyjeta.tresc)).toEqual({ nazwa: najdluzsza });
  expect(await obecna()).toBe(najdluzsza);
  await karta.wiadomosc("nowa nazwa", (w) => w.typ === "nazwa" && w.nazwa === najdluzsza);

  for (const [nazwa, powod] of [
    ["", "Wpisz nazwę tablicy."],
    ["\u200B \u200B", "Wpisz nazwę tablicy."],
    ["a".repeat(61), "Nazwa może mieć najwyżej 60 znaków. Ta ma 61."],
    ["dwie\nlinie", "Nazwa zawiera niedozwolone znaki."],
  ]) {
    const odmowa = await zmien(nazwa);
    expect(odmowa.status, JSON.stringify(nazwa)).toBe(422);
    expect(JSON.parse(odmowa.tresc)).toEqual({ pole: "nazwa", powod });
  }

  const cudza = await zmien("Przejęta", obcy.cookie);
  const nieistniejaca = await zmien("Przejęta", obcy.cookie, randomUUID());
  expect(cudza.status).toBe(404);
  expect(cudza).toEqual(nieistniejaca);
  expect(await obecna()).toBe(najdluzsza);
});

test("skróty tablicy i spacja nie działają podczas pisania nazwy", async ({ browser }) => {
  const { page, id } = await wlasciciel(browser);
  await oczekujPolaczenia(page);
  await narysuj(page, 350);
  await oczekujKreski(page, naKresce(350));

  await edytuj(page, DOMYSLNA);
  await page.keyboard.type("Nowa");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+Shift+z");
  await dwieKlatki(page);
  await oczekujKreski(page, naKresce(350));
  await expect(pole(page)).toBeFocused();

  await pole(page).fill("Dwa");
  await pole(page).press("End");
  await page.keyboard.down("Space");
  await expect(pole(page)).toHaveValue("Dwa ");
  await page.keyboard.type("słowa");
  // Spacja wciśnięta w polu nie włącza łapki: przeciągnięcie po płótnie rysuje, a tablica stoi.
  await narysuj(page, 450);
  await page.keyboard.up("Space");
  await oczekujKreski(page, [...naKresce(350), ...naKresce(450)]);
  await oczekujNazwy(page, "Dwa słowa");
  expect((await zapytaj(page, "GET", `/api/tablice/${id}`)).nazwa).toBe("Dwa słowa");
});
