/**
 * KRE-135: przeglądarka przed wysłaniem zmniejsza zdjęcie i usuwa z niego miejsce zrobienia. Testy oglądają plik pobrany
 * z serwera i to, co widać na tablicy. Nie potrzebują nowych data-testid.
 */
import { writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { type Kolor, oczekujKoloru, oczekujPolaczenia, oczekujPustki } from "./dwie-osoby";
import { animowanyGif, JPEG, kolorowyPng, WSPOLRZEDNE, zdjecieZTelefonu } from "./obrazy-pliki";
import { policzPiksele } from "./piksele";
import { sprzatajPoTestach } from "./serwer";
import { otworzTablice, przeciagnij, wybierz } from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła, a duże zdjęcia powstają w przeglądarce.
test.describe.configure({ timeout: 120_000 });
// Ślad zapisywałby wielomegabajtowe pliki i zrzuty każdej klatki, co psuje pomiar zacięć.
test.use({ actionTimeout: 30_000, navigationTimeout: 15_000, trace: "off" });

const ZIELONY: Kolor = [0, 160, 60];
const FIOLETOWY: Kolor = [130, 40, 200];
const ADRES_OBRAZU = /\/api\/tablice\/[^/]+\/obrazy\//;
const NAJWIECEJ_BAJTOW = 10 * 1024 * 1024;

interface Wzor {
  szerokosc: number;
  wysokosc: number;
  typ: "image/jpeg" | "image/png" | "image/webp";
  /** Kolory lewej i prawej połowy. `null` to połowa przezroczysta. */
  lewy: Kolor | null;
  prawy: Kolor;
  /** Ziarno jak na zdjęciu: plik robi się wielki i trudny do przetworzenia. */
  ziarno?: boolean;
}

/** Obraz zapisany przez płótno przeglądarki, taki jak z aparatu albo programu graficznego. */
async function namaluj(page: Page, wzor: Wzor): Promise<Buffer> {
  const dane = await page.evaluate(async ({ szerokosc, wysokosc, typ, lewy, prawy, ziarno }) => {
    const plotno = new OffscreenCanvas(szerokosc, wysokosc);
    const rysunek = plotno.getContext("2d")!;
    for (const [i, kolor] of [lewy, prawy].entries()) {
      if (!kolor) continue;
      rysunek.fillStyle = `rgb(${kolor.join(",")})`;
      rysunek.fillRect((i * szerokosc) / 2, 0, szerokosc / 2, wysokosc);
    }
    if (ziarno) {
      const obraz = rysunek.getImageData(0, 0, szerokosc, wysokosc);
      let los = 1;
      for (let i = 0; i < obraz.data.length; i++) {
        los = (Math.imul(los, 1664525) + 1013904223) >>> 0;
        if (i % 4 !== 3) obraz.data[i] += (los >>> 24) - 128;
      }
      rysunek.putImageData(obraz, 0, 0);
    }
    const blob = await plotno.convertToBlob({ type: typ, quality: 0.92 });
    return new Promise<string>((gotowe) => {
      const czytnik = new FileReader();
      czytnik.onload = () => gotowe((czytnik.result as string).split(",")[1]);
      czytnik.readAsDataURL(blob);
    });
  }, wzor);
  return Buffer.from(dane, "base64");
}

/** Zapisuje plik na dysku: przekazany w pamięci sam zatrzymywałby stronę na czas przesyłania z testu. */
async function naDysku(nazwa: string, tresc: Buffer): Promise<string> {
  const sciezka = test.info().outputPath(nazwa);
  await writeFile(sciezka, tresc);
  return sciezka;
}

async function wybierzPlik(page: Page, sciezka: string) {
  const przycisk = page.getByRole("button", { name: "Obraz", exact: true });
  await expect(przycisk).toBeEnabled();
  const [okno] = await Promise.all([page.waitForEvent("filechooser"), przycisk.click()]);
  await okno.setFiles(sciezka);
}

/** Dodaje plik przyciskiem i pobiera z serwera to, co na niego trafiło. */
async function dodajIPobierz(page: Page, nazwa: string, tresc: Buffer): Promise<Buffer> {
  const sciezka = await naDysku(nazwa, tresc);
  const wyslane = page.waitForResponse((odp) => ADRES_OBRAZU.test(odp.url()) && odp.request().method() === "PUT");
  await wybierzPlik(page, sciezka);
  const odpowiedz = await wyslane;
  expect(odpowiedz.status(), `${nazwa}: serwer przyjął plik`).toBe(204);
  await expect(page.getByRole("progressbar", { name: "Wysyłanie obrazu" })).toBeHidden();
  await expect(page.getByRole("alert")).toBeHidden();
  const pobrany = await page.evaluate(async (adres) => {
    const bajty = new Uint8Array(await (await fetch(adres)).arrayBuffer());
    let napis = "";
    for (const bajt of bajty) napis += String.fromCharCode(bajt);
    return btoa(napis);
  }, odpowiedz.url());
  return Buffer.from(pobrany, "base64");
}

/** Wymiary pliku po uwzględnieniu obrotu oraz piksele (RGBA) w punktach podanych jako części szerokości i wysokości. */
function obejrzyj(page: Page, plik: Buffer, punkty: [number, number][] = []) {
  return page.evaluate(
    async ({ dane, punkty }) => {
      const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
      const bitmapa = await createImageBitmap(new Blob([bajty]));
      const { width: szerokosc, height: wysokosc } = bitmapa;
      const rysunek = new OffscreenCanvas(szerokosc, wysokosc).getContext("2d")!;
      rysunek.drawImage(bitmapa, 0, 0);
      const piksele = punkty.map(([x, y]) => [...rysunek.getImageData(x * szerokosc, y * wysokosc, 1, 1).data]);
      return { szerokosc, wysokosc, piksele };
    },
    { dane: plik.toString("base64"), punkty },
  );
}

function oczekujPiksela(jest: number[], ma: number[], opis: string) {
  const roznica = Math.max(...ma.map((skladowa, i) => Math.abs(skladowa - jest[i])));
  expect(roznica, `${opis}: jest ${jest}, ma być ${ma}`).toBeLessThan(16);
}

/** Zdjęcie 6000×4000 o rozmiarze ponad 15 MB. */
async function duzeZdjecie(page: Page) {
  const zdjecie = await namaluj(page, {
    szerokosc: 6000, wysokosc: 4000, typ: "image/jpeg", lewy: ZIELONY, prawy: FIOLETOWY, ziarno: true,
  });
  expect(zdjecie.length, "zdjęcie testowe jest większe niż limit").toBeGreaterThan(15 * 1024 * 1024);
  return zdjecie;
}

async function mojaTablica(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
}

test("zdjęcie 6000×4000 o ponad 15 MB trafia na serwer z dłuższym bokiem 2560 px", async ({ page }) => {
  await mojaTablica(page);
  const pobrany = await dodajIPobierz(page, "zdjecie.jpg", await duzeZdjecie(page));
  const { szerokosc, wysokosc } = await obejrzyj(page, pobrany);
  expect(szerokosc).toBe(2560);
  expect(Math.abs(wysokosc - 2560 / 1.5), `proporcje zostają, wysokość ${wysokosc}`).toBeLessThan(1);
  expect(pobrany.length).toBeLessThanOrEqual(NAJWIECEJ_BAJTOW);
});

test("pionowe zdjęcie z telefonu z miejscem zrobienia jest na tablicy pionowe, a plik na serwerze nie ma miejsca", async ({
  page,
}) => {
  await mojaTablica(page);
  // Piksele leżą na boku: po obrocie lewa połowa jest na górze.
  const naBoku = await namaluj(page, { szerokosc: 4000, wysokosc: 3000, typ: "image/jpeg", lewy: ZIELONY, prawy: FIOLETOWY });
  const zdjecie = zdjecieZTelefonu(naBoku);
  expect(zdjecie.includes(WSPOLRZEDNE), "zdjęcie testowe ma miejsce").toBe(true);

  const pobrany = await dodajIPobierz(page, "telefon.jpg", zdjecie);
  expect(pobrany.includes(WSPOLRZEDNE), "plik na serwerze nie ma miejsca").toBe(false);
  const { szerokosc, wysokosc, piksele } = await obejrzyj(page, pobrany, [[0.5, 0.25], [0.5, 0.75]]);
  expect([szerokosc, wysokosc]).toEqual([1920, 2560]);
  oczekujPiksela(piksele[0], ZIELONY, "góra pliku");
  oczekujPiksela(piksele[1], FIOLETOWY, "dół pliku");

  // Na środku okna 1280×720 obraz 3 : 4 o wysokości 432 px ma 324 px szerokości.
  await oczekujKoloru(page, ZIELONY, [{ x: 500, y: 200 }, { x: 780, y: 200 }]);
  await oczekujKoloru(page, FIOLETOWY, [{ x: 500, y: 520 }, { x: 780, y: 520 }]);
  await oczekujPustki(page, [{ x: 450, y: 360 }, { x: 830, y: 360 }]);
});

for (const typ of ["image/png", "image/webp"] as const) {
  test(`duży obraz ${typ} jest zmniejszany i nadal ma przezroczystość`, async ({ page }) => {
    await mojaTablica(page);
    const duzy = await namaluj(page, { szerokosc: 4000, wysokosc: 2000, typ, lewy: null, prawy: ZIELONY });
    const pobrany = await dodajIPobierz(page, `przezroczysty.${typ.split("/")[1]}`, duzy);
    const { szerokosc, wysokosc, piksele } = await obejrzyj(page, pobrany, [[0.25, 0.5], [0.75, 0.5]]);
    expect([szerokosc, wysokosc]).toEqual([2560, 1280]);
    expect(piksele[0][3], "lewa połowa jest przezroczysta").toBe(0);
    oczekujPiksela(piksele[1], [...ZIELONY, 255], "prawa połowa");
  });
}

test("mały obraz bez danych o miejscu trafia na serwer bez zmian, a animowany GIF nie traci animacji", async ({ page }) => {
  await mojaTablica(page);
  for (const [nazwa, tresc] of [["maly.png", kolorowyPng(200, 100, ZIELONY)], ["maly.jpg", JPEG]] as const) {
    expect((await dodajIPobierz(page, nazwa, tresc)).equals(tresc), `${nazwa}: te same bajty`).toBe(true);
  }
  // Szerszy niż 2560 px, więc zmniejszanie nie może go potraktować jak zwykłego obrazu.
  const gif = await dodajIPobierz(page, "animacja.gif", animowanyGif(3000, 20));
  const klatki = await page.evaluate(async (dane) => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    const dekoder = new ImageDecoder({ data: bajty, type: "image/gif" });
    await Promise.all([dekoder.completed, dekoder.tracks.ready]);
    return dekoder.tracks.selectedTrack!.frameCount;
  }, gif.toString("base64"));
  expect(klatki).toBe(2);
});

test("w trakcie przygotowania dużego zdjęcia da się dalej rysować, a strona się nie zacina", async ({ page }) => {
  await mojaTablica(page);
  const sciezka = await naDysku("zdjecie.jpg", await duzeZdjecie(page));
  const przerwy: number[] = [];

  // Kilka powtórzeń i mediana, bo jedną długą przerwę może dać zajęty komputer.
  for (let powtorzenie = 0; powtorzenie < 3; powtorzenie++) {
    await page.evaluate(() => {
      const okno = window as unknown as { najdluzszaPrzerwa: number; mierz: boolean };
      // Od chwili wyboru pliku, żeby nie liczyć otwierania okna wyboru.
      document.addEventListener(
        "change",
        () => {
          okno.mierz = true;
          okno.najdluzszaPrzerwa = 0;
          let poprzednia = performance.now();
          const klatka = () => {
            const teraz = performance.now();
            okno.najdluzszaPrzerwa = Math.max(okno.najdluzszaPrzerwa, teraz - poprzednia);
            poprzednia = teraz;
            if (okno.mierz) requestAnimationFrame(klatka);
          };
          requestAnimationFrame(klatka);
        },
        { capture: true, once: true },
      );
    });
    // Pierwsze pytanie o obraz na serwerze znaczy, że przygotowanie się skończyło.
    const przygotowane = page.waitForRequest(ADRES_OBRAZU, { timeout: 60_000 });
    await wybierzPlik(page, sciezka);
    // Wybór pliku przełącza na zaznaczanie, więc ołówek bierzemy od razu z powrotem i rysujemy na lewo od miejsca zdjęcia.
    await wybierz(page, "Ołówek");
    const y = 200 + powtorzenie * 60;
    await przeciagnij(page, { x: 130, y }, { x: 280, y });
    await przygotowane;
    przerwy.push(
      await page.evaluate(() => {
        const okno = window as unknown as { najdluzszaPrzerwa: number; mierz: boolean };
        okno.mierz = false;
        return okno.najdluzszaPrzerwa;
      }),
    );
    await expect(page.getByRole("progressbar", { name: "Wysyłanie obrazu" })).toBeHidden();
    await expect
      .poll(
        () =>
          policzPiksele(page, { x: 200, y: y - 5, width: 1, height: 10 }, ({ data }) => Math.min(...data.filter((_, i) => i % 4 !== 3))),
        "narysowana kreska",
      )
      .toBeLessThan(60);
  }
  expect([...przerwy].sort((a, b) => a - b)[1], `najdłuższe przerwy między klatkami: ${przerwy}`).toBeLessThan(200);
});
