/**
 * Odczyt pikseli ze zrzutu ekranu w testach płótna. Test sprawdza to, co widać, więc nie zależy od liczby i układu warstw.
 */
import type { Locator, Page } from "@playwright/test";
import { ramka } from "./uklad";

export type Prostokat = { x0: number; y0: number; x1: number; y1: number };

/** Fragment okna w pikselach CSS. */
export type Wycinek = { x: number; y: number; width: number; height: number };

/** Fragment okna 1280×720 bez nagłówka, paska narzędzi z lewej i dolnych paneli. */
export const POLE: Wycinek = { x: 96, y: 80, width: 1184, height: 520 };

/**
 * Piksele wierszami od góry, po cztery liczby (RGBA) na piksel. `width` i `height` to piksele ekranu, więc na gęstym
 * ekranie jest ich więcej niż pikseli CSS.
 */
type Piksele = { width: number; height: number; data: Uint8ClampedArray };

/**
 * Wynik funkcji `licz` dla pikseli fragmentu okna. `licz` działa w przeglądarce, więc nie widzi zmiennych testu:
 * przesłanie wszystkich pikseli do testu trwałoby kilka razy dłużej niż samo liczenie. To, czego potrzebuje, dostaje w `dane`.
 */
export async function policzPiksele<Wynik, Dane = undefined>(
  page: Page,
  wycinek: Wycinek,
  licz: (obraz: Piksele, dane: Dane) => Wynik,
  dane?: Dane,
) {
  // Panele leżą nad tablicą: tekst listy osób i próbki kolorów zaznaczenia (np. pomarańczowa, jak ramka) wyglądałyby
  // jak rysunek.
  const panele = [page.getByRole("region", { name: "Osoby" }), page.getByRole("group", { name: "Zaznaczenie", exact: true })];
  const zrzut = await page.screenshot({ clip: wycinek, mask: panele, maskColor: "white" });
  const obraz = await page.evaluateHandle(async (dane): Promise<Piksele> => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
    const plotno = new OffscreenCanvas(bitmapa.width, bitmapa.height).getContext("2d")!;
    plotno.drawImage(bitmapa, 0, 0);
    return plotno.getImageData(0, 0, bitmapa.width, bitmapa.height);
  }, zrzut.toString("base64"));
  const wynik = await obraz.evaluate(licz as (obraz: Piksele, dane: unknown) => Wynik, dane as unknown);
  await obraz.dispose(); // inaczej strona trzymałaby w pamięci każdy odczytany obraz
  return wynik;
}

/**
 * Prostokąt wokół wszystkiego, co narysowane we fragmencie okna, we współrzędnych okna, albo `null`, gdy nic tam nie ma.
 * `x0` i `y0` to pierwszy zamalowany piksel, a `x1` i `y1` leżą tuż za ostatnim: prawy i dolny brzeg nie należy do
 * prostokąta, więc `x1 - x0` to szerokość. Blade kropki tła są pomijane. Działa na ekranie o zwykłej gęstości.
 */
export async function farba(page: Page, wycinek = POLE): Promise<Prostokat | null> {
  const zajete = await policzPiksele(page, wycinek, ({ width, data }) => {
    let wynik: Prostokat | null = null;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.min(data[i], data[i + 1], data[i + 2]) > 204) continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      wynik ??= { x0: x, y0: y, x1: x + 1, y1: y + 1 };
      wynik = { x0: Math.min(wynik.x0, x), y0: wynik.y0, x1: Math.max(wynik.x1, x + 1), y1: y + 1 }; // wiersze idą z góry
    }
    return wynik;
  });
  if (!zajete) return null;
  const { x, y } = wycinek;
  return { x0: x + zajete.x0, y0: y + zajete.y0, x1: x + zajete.x1, y1: y + zajete.y1 };
}

/**
 * Liczba kolumn pikseli pod polem formularza, w których nie widać ciemnego obrysu fokusu: 0 znaczy, że dolna krawędź
 * obrysu jest cała. Zaokrąglone rogi są pominięte. Działa na ekranie o zwykłej gęstości.
 */
export async function przerwyWDolnymObrysie(page: Page, pole: Locator) {
  const { x, y, width, height } = await ramka(pole);
  const lewy = Math.ceil(x + 24);
  const gora = Math.ceil(y + height + 1);
  const pas = { x: lewy, y: gora, width: Math.floor(x + width - 24) - lewy, height: Math.floor(y + height + 7) - gora };
  return policzPiksele(page, pas, ({ width, height, data }) => {
    let przerwy = 0;
    for (let kolumna = 0; kolumna < width; kolumna++) {
      let widac = false;
      for (let wiersz = 0; wiersz < height; wiersz++) {
        const i = (wiersz * width + kolumna) * 4;
        // Obrys jest prawie czarny. Ramka pola jest jaśniejsza, więc nie zostanie za niego wzięta.
        if (Math.max(data[i], data[i + 1], data[i + 2]) < 80) widac = true;
      }
      if (!widac) przerwy++;
    }
    return przerwy;
  });
}
