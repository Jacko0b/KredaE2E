/**
 * Odczyt pikseli ze zrzutu ekranu w testach płótna. Test sprawdza to, co widać, więc nie zależy od liczby i układu warstw.
 */
import type { Page } from "@playwright/test";

export type Prostokat = { x0: number; y0: number; x1: number; y1: number };

/** Fragment okna 1280×720 bez nagłówka, paska narzędzi z lewej i dolnych paneli. */
export const POLE = { x: 96, y: 80, width: 1184, height: 520 };

/**
 * Piksele fragmentu ekranu wierszami od góry, po cztery liczby (RGBA) na piksel. `width` i `height` to piksele ekranu,
 * więc na gęstym ekranie jest ich więcej niż pikseli CSS.
 */
export async function piksele(page: Page, clip: typeof POLE) {
  const obraz = await page.screenshot({ clip });
  return page.evaluate(async (dane) => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
    const plotno = new OffscreenCanvas(bitmapa.width, bitmapa.height).getContext("2d")!;
    plotno.drawImage(bitmapa, 0, 0);
    const { width, height, data } = plotno.getImageData(0, 0, bitmapa.width, bitmapa.height);
    return { width, height, data };
  }, obraz.toString("base64"));
}

/**
 * Prostokąt wokół wszystkiego, co narysowane we fragmencie okna, we współrzędnych okna, albo `null`, gdy nic tam nie ma.
 * `x0` i `y0` to pierwszy zamalowany piksel, a `x1` i `y1` leżą tuż za ostatnim: prawy i dolny brzeg nie należy do
 * prostokąta, więc `x1 - x0` to szerokość. Blade kropki tła są pomijane. Działa na ekranie o zwykłej gęstości.
 */
export async function farba(page: Page, clip = POLE): Promise<Prostokat | null> {
  const { width, data } = await piksele(page, clip);
  let wynik: Prostokat | null = null;
  for (let i = 0; i < data.length; i += 4) {
    if (Math.min(data[i], data[i + 1], data[i + 2]) > 204) continue;
    const x = clip.x + ((i / 4) % width);
    const y = clip.y + Math.floor(i / 4 / width);
    wynik ??= { x0: x, y0: y, x1: x + 1, y1: y + 1 };
    wynik = { x0: Math.min(wynik.x0, x), y0: wynik.y0, x1: Math.max(wynik.x1, x + 1), y1: y + 1 }; // wiersze idą z góry
  }
  return wynik;
}
