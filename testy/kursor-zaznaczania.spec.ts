/**
 * KRE-118: przy „Zaznaczaniu” kursor to `move` tam, gdzie naciśnięcie złapie element, i zostaje taki do końca
 * przesuwania. Test czyta obliczony styl w miejscu myszy, bo zrzut ekranu nie pokazuje kursora systemowego.
 */
import { expect, type Page, test } from "@playwright/test";
import { mierzKlatki, narysuj2000Kresek, oczekujPlynnosci } from "./plynnosc";
import { oczekujBezRamki, ramkaZaznaczenia } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import {
  dotyk,
  dwieKlatki,
  narysuj,
  otworzTablice,
  przeciagnij,
  przytrzymaj,
  type Punkt,
  wybierz,
} from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła. Nagrywanie śladu samo gubi klatki i psułoby pomiar płynności.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000, trace: "off" });

/** Kursor zmienia się najwyżej o klatkę po myszy, więc dwie klatki odsiewają stan sprzed ostatniego działania. */
async function oczekujKursora(page: Page, punkt: Punkt, kursor: string, opis: string) {
  await dwieKlatki(page);
  await expect
    .poll(() => page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, punkt), opis)
    .toBe(kursor);
}

async function najedz(page: Page, punkt: Punkt, kursor: string, opis: string) {
  await page.mouse.move(punkt.x, punkt.y);
  await oczekujKursora(page, punkt, kursor, opis);
}

/** Pozioma kreska na wysokości 300 i wybrane „Zaznaczanie”. */
async function tablicaZKreska(page: Page) {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 300);
  await wybierz(page, "Zaznaczanie");
}

const NA_KRESCE = { x: 500, y: 300 };
const PUSTE = { x: 900, y: 500 };

test("`move` jest nad kreską i we wnętrzu ramki zaznaczenia, a nad pustym miejscem `default`", async ({ page }) => {
  await tablicaZKreska(page);
  await najedz(page, PUSTE, "default", "puste miejsce");
  await najedz(page, NA_KRESCE, "move", "na kresce");
  await najedz(page, { x: 500, y: 304 }, "move", "tuż obok kreski");
  await najedz(page, { x: 500, y: 315 }, "default", "kawałek od kreski");

  // Łamana ma ramkę z pustym środkiem.
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 600, y: 150 }, { x: 600, y: 250 }, { x: 800, y: 250 });
  await wybierz(page, "Zaznaczanie");
  const srodek = { x: 720, y: 180 };
  await najedz(page, srodek, "default", "przed zaznaczeniem łamanej");
  // Z dala od uchwytu w środku lewego boku, który ma własny kursor.
  await page.mouse.click(600, 170);
  await oczekujKursora(page, { x: 600, y: 170 }, "move", "po kliknięciu, bez ruchu myszy");
  await najedz(page, srodek, "move", "wnętrze ramki z dala od linii");
  const ramka = (await ramkaZaznaczenia(page))!;
  await najedz(page, { x: ramka.x1 + 4, y: 180 }, "default", "tuż za ramką");

  // Wspólna ramka obu kresek: między elementami też da się je złapać.
  await przeciagnij(page, { x: 150, y: 100 }, { x: 1100, y: 400 });
  await najedz(page, { x: 450, y: 200 }, "move", "wnętrze ramki między elementami");
});

test("`move` zostaje przez całe przesuwanie, a ramka wybierania i przerwane przesuwanie dają `default`", async ({
  page,
}) => {
  await tablicaZKreska(page);
  await page.mouse.move(NA_KRESCE.x, NA_KRESCE.y);
  await page.mouse.down();
  await oczekujKursora(page, NA_KRESCE, "move", "od naciśnięcia");
  await najedz(page, { x: 700, y: 520 }, "move", "duży skok myszy w trakcie przesuwania");
  await najedz(page, { x: 560, y: 420 }, "move", "dalej w trakcie przesuwania");
  await page.mouse.up();
  await oczekujKursora(page, { x: 560, y: 420 }, "move", "po puszczeniu kreska jest pod myszą");
  await najedz(page, NA_KRESCE, "default", "stare miejsce kreski");

  // Ramka wybierania zaczęta na pustym miejscu i ciągnięta nad kreską.
  await page.mouse.click(PUSTE.x, PUSTE.y);
  await oczekujBezRamki(page);
  await przytrzymaj(page, PUSTE, { x: 560, y: 420 });
  await oczekujKursora(page, { x: 560, y: 420 }, "default", "ramka wybierania nad kreską");
  await page.mouse.up();

  await przytrzymaj(page, { x: 560, y: 420 }, { x: 560, y: 480 });
  await oczekujKursora(page, { x: 560, y: 480 }, "move", "przesuwanie przed Escape");
  await page.keyboard.press("Escape");
  await oczekujKursora(page, { x: 560, y: 480 }, "default", "przesuwanie przerwane");
  await page.mouse.up();
});

test("spacja, Łapka i środkowy przycisk mają pierwszeństwo, a Shift i inne narzędzie nie dają `move`", async ({
  page,
}) => {
  await tablicaZKreska(page);
  const gumka = page.getByRole("button", { name: "Gumka" });
  const zaznaczanie = page.getByRole("button", { name: "Zaznaczanie" });
  await wybierz(page, "Gumka");
  await page.mouse.move(NA_KRESCE.x, NA_KRESCE.y);
  await dwieKlatki(page);
  const kursorGumki = await page.evaluate(
    ({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor,
    NA_KRESCE,
  );
  await wybierz(page, "Zaznaczanie");
  await najedz(page, NA_KRESCE, "move", "na kresce");

  await page.keyboard.down("Space");
  await oczekujKursora(page, NA_KRESCE, "grab", "spacja nad elementem");
  await page.mouse.down();
  await oczekujKursora(page, NA_KRESCE, "grabbing", "spacja i przycisk");
  await page.mouse.up();
  await page.keyboard.up("Space");
  await oczekujKursora(page, NA_KRESCE, "move", "po puszczeniu spacji, bez ruchu myszy");

  await page.mouse.down({ button: "middle" });
  await oczekujKursora(page, NA_KRESCE, "grabbing", "środkowy przycisk");
  await page.mouse.up({ button: "middle" });

  // Narzędzie zmienia klawiatura, więc mysz zostaje nad kreską.
  await gumka.press("Enter");
  await oczekujKursora(page, NA_KRESCE, kursorGumki, "po zmianie na gumkę");
  await zaznaczanie.press("Enter");
  await oczekujKursora(page, NA_KRESCE, "move", "po powrocie do zaznaczania");
  await page.getByRole("button", { name: "Łapka" }).press("Enter");
  await oczekujKursora(page, NA_KRESCE, "grab", "Łapka nad elementem");
  await zaznaczanie.press("Enter");
  await oczekujKursora(page, NA_KRESCE, "move", "zaznaczanie po Łapce");

  await page.keyboard.down("Shift");
  await najedz(page, { x: 501, y: 300 }, "default", "Shift nad elementem ciągnie ramkę");
  await page.keyboard.up("Shift");
  await najedz(page, NA_KRESCE, "move", "bez Shifta");
});

test("gdy element pod nieruchomą myszą znika, następny ruch przywraca `default`", async ({ page }) => {
  await tablicaZKreska(page);
  await page.mouse.click(NA_KRESCE.x, NA_KRESCE.y);
  await oczekujKursora(page, NA_KRESCE, "move", "na zaznaczonej kresce");
  await page.keyboard.press("Delete");
  await oczekujBezRamki(page);
  await najedz(page, { x: 501, y: 300 }, "default", "po usunięciu kreski");
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true });

  test("dotknięcie palcem kasuje `move` po myszy i samo go nie ustawia", async ({ page }) => {
    await tablicaZKreska(page);
    await najedz(page, NA_KRESCE, "move", "mysz na kresce");
    const sesja = await page.context().newCDPSession(page);

    await dotyk(sesja, "touchStart", { ...NA_KRESCE, id: 1 });
    await oczekujKursora(page, NA_KRESCE, "default", "palec na kresce");
    await dotyk(sesja, "touchMove", { x: 500, y: 360, id: 1 });
    await oczekujKursora(page, NA_KRESCE, "default", "przesuwanie palcem");
    await dotyk(sesja, "touchEnd");
    await oczekujKursora(page, NA_KRESCE, "default", "po podniesieniu palca");
  });
});

test("przy 2000 kresek na ekranie ruch myszy przy „Zaznaczaniu” nie gubi klatek", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj2000Kresek(page);
  await wybierz(page, "Zaznaczanie");

  const ruch = await mierzKlatki(page);
  // Ostatni ruch staje na początku jednej z kresek.
  for (let i = 1; i <= 120; i++) await page.mouse.move(890 + (i % 40) * 6, 490 + (i % 10) * 2);
  oczekujPlynnosci(await ruch.zakoncz());
  await oczekujKursora(page, { x: 890, y: 490 }, "move", "nad kreską po ruchach");
});
