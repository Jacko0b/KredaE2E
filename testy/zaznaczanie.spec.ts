/**
 * KRE-097: narzędzie „Zaznaczanie” zaznacza kliknięciem element i przesuwa go przeciągnięciem. Ramkę poznaje po jej
 * pomarańczowych pikselach (#f76c00), które otaczają obrys kreski w odległości kilku pikseli.
 */
import { expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { policzPiksele, POLE, type Prostokat } from "./piksele";
import { sprzatajPoTestach } from "./serwer";
import {
  dotyk,
  dwieKlatki,
  naKresce,
  narysuj,
  otworzTablice,
  prowadzPen,
  przeciagnij,
  przytrzymaj,
  type Punkt,
  wybierz,
  wybierzWPanelu,
} from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];

/** Prostokąt wokół pomarańczowych pikseli tablicy, czyli wokół ramki zaznaczenia, albo `null`, gdy jej nie widać. */
async function ramkaZaznaczenia(page: Page): Promise<Prostokat | null> {
  const znaleziona = await policzPiksele(page, POLE, ({ width, data }) => {
    let wynik: Prostokat | null = null;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      // Rozmyty brzeg czerwonej kreski ma tyle samo zieleni co błękitu, a pomarańczowy dużo więcej zieleni.
      if (r < 220 || g < 80 || g > 170 || b > 110 || g - b < 40) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      wynik ??= { x0: x, y0: y, x1: x + 1, y1: y + 1 };
      wynik = { x0: Math.min(wynik.x0, x), y0: wynik.y0, x1: Math.max(wynik.x1, x + 1), y1: y + 1 };
    }
    return wynik;
  });
  if (!znaleziona) return null;
  const { x, y } = POLE;
  return { x0: x + znaleziona.x0, y0: y + znaleziona.y0, x1: x + znaleziona.x1, y1: y + znaleziona.y1 };
}

/** Czeka na ramkę wokół linii od `od` do `doPunktu`: z każdej strony kilka pikseli dalej niż sama kreska. */
async function oczekujRamki(page: Page, od: Punkt, doPunktu: Punkt) {
  await expect
    .poll(
      async () => {
        const r = await ramkaZaznaczenia(page);
        if (!r) return "nie ma ramki";
        const odstepy = [od.x - r.x0, od.y - r.y0, r.x1 - doPunktu.x, r.y1 - doPunktu.y];
        return odstepy.every((o) => o >= 5 && o <= 12) ? "otacza" : `odstępy ramki: ${odstepy.join(", ")}`;
      },
      { message: `ramka wokół ${od.x},${od.y} – ${doPunktu.x},${doPunktu.y}` },
    )
    .toBe("otacza");
}

/** Ramka kreski z `narysuj(page, y)`. */
const oczekujRamkiKreski = (page: Page, y: number) => oczekujRamki(page, { x: 250, y }, { x: 750, y });

const oczekujBezRamki = (page: Page) => expect.poll(() => ramkaZaznaczenia(page), "bez ramki").toBeNull();

/** Kreska z `narysuj` stoi na wysokości `jest`, a na `nieMa` nic po niej nie zostało. */
async function oczekujKreski(page: Page, jest: number, nieMa: number) {
  await oczekujKoloru(page, CZARNY, naKresce(jest));
  await oczekujPustki(page, naKresce(nieMa));
}

type Wiadomosc = { typ: string; zmiany?: { operacja: string }[] };

test("klik zaznacza najwyższy element pod kursorem, a klik w puste miejsce odznacza", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 300);
  // Czerwona pionowa leży na czarnej poziomej.
  await wybierzWPanelu(page, "Ołówek", "Czerwony");
  await przeciagnij(page, { x: 500, y: 200 }, { x: 500, y: 400 });
  await oczekujKoloru(page, CZERWONY, [{ x: 500, y: 300 }]);

  await wybierz(page, "Zaznaczanie");
  await oczekujBezRamki(page);

  await page.mouse.click(500, 300);
  await oczekujRamki(page, { x: 500, y: 200 }, { x: 500, y: 400 });
  await page.mouse.click(350, 300);
  await oczekujRamkiKreski(page, 300);
  await page.mouse.click(900, 500);
  await oczekujBezRamki(page);
  await oczekujKoloru(page, CZARNY, naKresce(300).slice(0, 1));
});

test("przeciągnięcie przesuwa element, druga osoba widzi to po puszczeniu, a jedno „Cofnij” oddaje miejsce", async ({
  browser,
}) => {
  const wyslane: Wiadomosc[] = [];
  const ola = await wlasciciel(browser, {}, async (page) => {
    await bezKursorow(page);
    page.on("websocket", (ws) => ws.on("framesent", ({ payload }) => wyslane.push(JSON.parse(payload.toString()))));
  });
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await oczekujKoloru(kuba.page, CZARNY, naKresce(260));

  await wybierz(ola.page, "Zaznaczanie");
  const przed = wyslane.length;
  await przytrzymaj(ola.page, { x: 400, y: 260 }, { x: 400, y: 360 });
  await oczekujKreski(ola.page, 360, 260);
  await oczekujRamkiKreski(ola.page, 360);
  await oczekujKreski(kuba.page, 260, 360);
  await ola.page.mouse.up();

  for (const { page } of [ola, kuba]) await oczekujKreski(page, 360, 260);
  await oczekujRamkiKreski(ola.page, 360);
  await oczekujBezRamki(kuba.page); // zaznaczenie jest tylko moje
  // Ruch na żywo nie wychodzi do innych: od naciśnięcia poszła tylko jedna zmiana.
  const tablicy = wyslane.slice(przed).filter(({ typ }) => ["punkty", "porzuc", "zmiana"].includes(typ));
  expect(tablicy.map(({ typ, zmiany }) => [typ, zmiany?.map((z) => z.operacja)])).toEqual([["zmiana", ["zmien"]]]);
  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujPolaczenia(page);
    await oczekujKreski(page, 360, 260);
  }

  // Po odświeżeniu nie ma historii, więc cofanie sprawdza drugie przesunięcie.
  await wybierz(ola.page, "Zaznaczanie");
  await przeciagnij(ola.page, { x: 400, y: 360 }, { x: 400, y: 460 });
  for (const { page } of [ola, kuba]) await oczekujKreski(page, 460, 360);
  await ola.page.getByRole("button", { name: "Cofnij", exact: true }).click();
  for (const { page } of [ola, kuba]) await oczekujKreski(page, 360, 460);
  await oczekujRamkiKreski(ola.page, 360);
});

test("ramka idzie za elementem, który ktoś przesunął, i znika, gdy ktoś go usunie", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await oczekujKoloru(kuba.page, CZARNY, naKresce(260));

  await wybierz(ola.page, "Zaznaczanie");
  await ola.page.mouse.click(400, 260);
  await oczekujRamkiKreski(ola.page, 260);

  await wybierz(kuba.page, "Zaznaczanie");
  await przeciagnij(kuba.page, { x: 400, y: 260 }, { x: 400, y: 360 });
  await oczekujKreski(ola.page, 360, 260);
  await oczekujRamkiKreski(ola.page, 360);

  await wybierz(kuba.page, "Gumka");
  await przeciagnij(kuba.page, { x: 400, y: 335 }, { x: 400, y: 385 });
  await oczekujPustki(ola.page, naKresce(360));
  await oczekujBezRamki(ola.page);
});

test("cofnięcie przesunięcia kreski, którą ktoś usunął, nie zatrzymuje cofania wcześniejszych", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await narysuj(ola.page, 360);
  await wybierz(ola.page, "Zaznaczanie");
  await przeciagnij(ola.page, { x: 400, y: 360 }, { x: 400, y: 460 });
  await oczekujKreski(kuba.page, 460, 360);

  await wybierz(kuba.page, "Gumka");
  await przeciagnij(kuba.page, { x: 400, y: 435 }, { x: 400, y: 485 });
  await oczekujPustki(ola.page, naKresce(460));

  // Przesunięcie i narysowanie usuniętej kreski, a potem narysowanie pierwszej.
  const cofnij = ola.page.getByRole("button", { name: "Cofnij", exact: true });
  await cofnij.click();
  await cofnij.click();
  await dwieKlatki(ola.page);
  await oczekujKreski(ola.page, 260, 360);
  await cofnij.click();
  for (const { page } of [ola, kuba]) await oczekujPustki(page, naKresce(260));
  await expect(cofnij).toBeDisabled();
  await expect(ola.page.getByText("Nie udało się zapisać")).toHaveCount(0);
});

/** Po przesunięciu penem albo palcem: kreska i ramka są w nowym miejscu, także po odświeżeniu. */
async function oczekujZapisanegoPrzesuniecia(page: Page) {
  await oczekujKreski(page, 360, 260);
  await oczekujRamkiKreski(page, 360);
  await page.reload();
  await oczekujPolaczenia(page);
  await oczekujKreski(page, 360, 260);
}

async function tablicaZKreskaDoZaznaczenia(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await wybierz(page, "Ołówek");
  await narysuj(page, 260);
  await oczekujKoloru(page, CZARNY, naKresce(260));
  await wybierz(page, "Zaznaczanie");
}

test("penem da się zaznaczyć i przesunąć element", async ({ page }) => {
  await tablicaZKreskaDoZaznaczenia(page);
  const stuknij = async (punkt: Punkt) => (await prowadzPen(page, [punkt], () => 0.6))();

  await stuknij({ x: 400, y: 260 });
  await oczekujRamkiKreski(page, 260);
  await stuknij({ x: 900, y: 500 });
  await oczekujBezRamki(page);

  const droga = [260, 285, 310, 335, 360].map((y) => ({ x: 400, y }));
  const podnies = await prowadzPen(page, droga, () => 0.6);
  await podnies();
  await oczekujZapisanegoPrzesuniecia(page);
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true });

  test("palcem da się zaznaczyć cienką kreskę, także trafiając obok, i ją przesunąć", async ({ page }) => {
    await tablicaZKreskaDoZaznaczenia(page);
    const sesja = await page.context().newCDPSession(page);
    const stuknij = async (punkt: Punkt) => {
      await dotyk(sesja, "touchStart", { ...punkt, id: 1 });
      await dotyk(sesja, "touchEnd");
    };

    await stuknij({ x: 400, y: 275 }); // 15 px pod kreską: palec ma większy cel niż mysz
    await oczekujRamkiKreski(page, 260);
    await stuknij({ x: 900, y: 500 });
    await oczekujBezRamki(page);

    await dotyk(sesja, "touchStart", { x: 400, y: 260, id: 1 });
    for (const y of [285, 310, 335, 360]) {
      await dotyk(sesja, "touchMove", { x: 400, y, id: 1 });
      await dwieKlatki(page);
    }
    await dotyk(sesja, "touchEnd");
    await oczekujZapisanegoPrzesuniecia(page);
  });
});
