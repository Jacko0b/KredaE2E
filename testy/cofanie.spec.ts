/**
 * KRE-023: cofnij i ponów dotyczą tylko własnych działań, a skutek widzą wszyscy i zostaje po odświeżeniu. Obie
 * przeglądarki mają to samo okno i nie przesuwają widoku, więc ten sam punkt ekranu to ten sam punkt tablicy.
 * Potrzebne są przyciski „Cofnij” i „Ponów” obok nazwy tablicy, z atrybutem disabled. Nowych data-testid nie trzeba.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  type Kolor,
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { sprzatajPoTestach } from "./serwer";
import { otworzTablice, przeciagnij, type Punkt, wybierz, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
const CZERWONY: Kolor = [255, 0, 0];
const NIEBIESKI: Kolor = [0, 0, 255];

const poziomo = (y: number): Punkt[] => [300, 500, 700].map((x) => ({ x, y }));
const narysuj = (page: Page, y: number) => przeciagnij(page, { x: 250, y }, { x: 750, y });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });
const ponow = (page: Page) => page.getByRole("button", { name: "Ponów", exact: true });

async function dwieOsoby(browser: Browser, przygotujOle?: (page: Page) => Promise<unknown>) {
  const ola = await wlasciciel(browser, {}, przygotujOle);
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  return { ola: ola.page, kuba: kuba.page };
}

test("Ctrl+Z i Ctrl+Y cofają i ponawiają u obu osób tylko moją kreskę, także po odświeżeniu", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await wybierz(ola, "Ołówek");
  await narysuj(ola, 260);
  await oczekujKoloru(kuba, CZARNY, poziomo(260));
  await wybierz(kuba, "Ołówek");
  await narysuj(kuba, 360); // cudza kreska jest nowsza od mojej
  await oczekujKoloru(ola, CZARNY, poziomo(360));

  const oczekujBezMojej = async (page: Page) => {
    await oczekujPustki(page, poziomo(260));
    await oczekujKoloru(page, CZARNY, poziomo(360));
  };
  const oczekujObu = (page: Page) => oczekujKoloru(page, CZARNY, [...poziomo(260), ...poziomo(360)]);

  // Ctrl+Y i Ctrl+Shift+Z na każdym systemie, a na Macu Cmd+Z i Cmd+Shift+Z.
  for (const [cofajacy, ponawiajacy] of [
    ["Control+z", "Control+y"],
    ["Control+z", "Control+Shift+Z"],
    ["Meta+z", "Meta+Shift+Z"],
  ]) {
    await ola.keyboard.press(cofajacy);
    for (const page of [ola, kuba]) await oczekujBezMojej(page);
    await ola.keyboard.press(ponawiajacy);
    for (const page of [ola, kuba]) await oczekujObu(page);
  }

  await ola.keyboard.press("Control+z");
  await oczekujBezMojej(kuba);
  await kuba.reload();
  await oczekujBezMojej(kuba);

  await ola.keyboard.press("Control+y");
  await oczekujObu(kuba); // zmiana dotarła do Kuby, więc jest już zapisana
  for (const page of [ola, kuba]) {
    await page.reload();
    await oczekujObu(page);
  }
});

test("jedno Ctrl+Z przywraca wszystko, co usunął jeden ruch gumką, w tych samych kolorach i kolejności", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  // Od spodu: czarna pozioma Oli, czerwona pionowa Kuby, niebieska pozioma Oli.
  await wybierz(ola, "Ołówek");
  await narysuj(ola, 260);
  await oczekujKoloru(kuba, CZARNY, poziomo(260));
  await wybierzWPanelu(kuba, "Ołówek", "Czerwony");
  await przeciagnij(kuba, { x: 600, y: 230 }, { x: 600, y: 390 });
  await oczekujKoloru(ola, CZERWONY, [{ x: 600, y: 290 }]);
  await wybierzWPanelu(ola, "Ołówek", "Niebieski");
  await narysuj(ola, 330);
  await oczekujKoloru(kuba, NIEBIESKI, poziomo(330));

  const czarne = [300, 500].map((x) => ({ x, y: 260 }));
  const czerwone = [260, 290, 380].map((y) => ({ x: 600, y })); // w y=260 czerwona leży na czarnej
  const niebieskie = [300, 500, 600].map((x) => ({ x, y: 330 })); // w x=600 niebieska leży na czerwonej
  const oczekujRysunku = async (page: Page) => {
    await oczekujKoloru(page, CZARNY, czarne);
    await oczekujKoloru(page, CZERWONY, czerwone);
    await oczekujKoloru(page, NIEBIESKI, niebieskie);
  };
  const oczekujWytartych = (page: Page) => oczekujPustki(page, [...czarne, ...czerwone, ...niebieskie]);
  for (const page of [ola, kuba]) await oczekujRysunku(page);

  await wybierz(ola, "Gumka");
  await przeciagnij(ola, { x: 400, y: 230 }, { x: 400, y: 365 }, { x: 700, y: 365 });
  for (const page of [ola, kuba]) await oczekujWytartych(page);

  await ola.keyboard.press("Control+z");
  for (const page of [ola, kuba]) await oczekujRysunku(page);
  await kuba.reload();
  await oczekujRysunku(kuba);

  await ola.keyboard.press("Control+y");
  for (const page of [ola, kuba]) await oczekujWytartych(page);
  await kuba.reload();
  await expect(cofnij(kuba)).toBeVisible();
  await oczekujPolaczenia(kuba);
  await oczekujWytartych(kuba);

  await ola.keyboard.press("Control+z");
  for (const page of [ola, kuba]) await oczekujRysunku(page);
  await ola.keyboard.press("Control+z"); // następne działanie to moja niebieska kreska
  for (const page of [ola, kuba]) {
    await oczekujPustki(page, [{ x: 300, y: 330 }]);
    await oczekujKoloru(page, CZERWONY, [{ x: 600, y: 330 }]);
    await oczekujKoloru(page, CZARNY, czarne);
  }
  await ola.keyboard.press("Control+y");
  for (const page of [ola, kuba]) await oczekujRysunku(page);
  await ola.reload();
  await oczekujRysunku(ola);
});

test("przyciski obok nazwy cofają i ponawiają, a są nieaktywne, gdy nie ma czego", async ({ page }) => {
  await otworzTablice(page);
  const nazwa = (await page.getByRole("heading", { name: "Tablica bez nazwy" }).boundingBox())!;
  for (const przycisk of [cofnij(page), ponow(page)]) {
    await expect(przycisk).toBeDisabled();
    const ramka = (await przycisk.boundingBox())!;
    expect(ramka.x, "za nazwą").toBeGreaterThanOrEqual(nazwa.x + nazwa.width);
    expect(Math.abs(ramka.y + ramka.height / 2 - (nazwa.y + nazwa.height / 2)), "w jednym rzędzie z nazwą").toBeLessThan(8);
  }

  await wybierz(page, "Ołówek");
  await narysuj(page, 260);
  await oczekujKoloru(page, CZARNY, poziomo(260));
  await expect(cofnij(page)).toBeEnabled();
  await expect(ponow(page)).toBeDisabled();

  await cofnij(page).click();
  await oczekujPustki(page, poziomo(260));
  await expect(cofnij(page)).toBeDisabled();
  await expect(ponow(page)).toBeEnabled();

  await ponow(page).click();
  await oczekujKoloru(page, CZARNY, poziomo(260));
  await expect(cofnij(page)).toBeEnabled();
  await expect(ponow(page)).toBeDisabled();
});

test("po cofnięciu i narysowaniu nowej kreski nie da się ponowić starej", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 260);
  await page.keyboard.press("Control+z");
  await oczekujPustki(page, poziomo(260));
  await expect(ponow(page)).toBeEnabled();

  await narysuj(page, 360);
  await expect(ponow(page)).toBeDisabled();

  // Gdyby Ctrl+Y przywrócił starą kreskę, to Ctrl+Z cofnąłby ją, a nową zostawił.
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+z");
  await oczekujPustki(page, [...poziomo(360), ...poziomo(260)]);
  await expect(cofnij(page)).toBeDisabled();
});

test("cofnięcie dodania kreski, którą ktoś już usunął, nie daje błędu, a następne cofa wcześniejsze", async ({
  browser,
}) => {
  const bledy: string[] = [];
  const { ola, kuba } = await dwieOsoby(browser, async (page) => {
    page.on("websocket", (ws) => {
      ws.on("framereceived", ({ payload }) => {
        if (JSON.parse(payload.toString()).typ === "blad") bledy.push(payload.toString());
      });
    });
  });
  await wybierz(ola, "Ołówek");
  await narysuj(ola, 260);
  await narysuj(ola, 360);
  await oczekujKoloru(kuba, CZARNY, [...poziomo(260), ...poziomo(360)]);

  await wybierz(kuba, "Gumka");
  await przeciagnij(kuba, { x: 400, y: 335 }, { x: 400, y: 385 });
  await oczekujPustki(ola, poziomo(360));

  await ola.keyboard.press("Control+z"); // dodanie usuniętej już kreski
  await ola.keyboard.press("Control+z"); // od razu następne, bez czekania na serwer
  // Serwer przyjmuje listy po kolei, więc gdy Kuba widzi drugą, pierwsza jest już rozpatrzona.
  for (const page of [ola, kuba]) await oczekujPustki(page, [...poziomo(260), ...poziomo(360)]);
  await expect(cofnij(ola)).toBeDisabled();
  await expect(obecnosc(ola).getByRole("alert")).toHaveCount(0);
  expect(bledy).toEqual([]);
});
