/** Rozpoznaje ramkę zaznaczenia po jej pomarańczowych pikselach (#f76c00). Wspólne dla testów zaznaczania i schowka. */
import { expect, type Page } from "@playwright/test";
import { policzPiksele, POLE, type Prostokat, type Wycinek } from "./piksele";
import type { Punkt } from "./tablica";

/** Prostokąt wokół pomarańczowych pikseli tablicy, czyli wokół ramki zaznaczenia, albo `null`, gdy jej nie widać. */
export async function ramkaZaznaczenia(page: Page, wycinek: Wycinek = POLE): Promise<Prostokat | null> {
  const znaleziona = await policzPiksele(page, wycinek, ({ width, data }) => {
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
  const { x, y } = wycinek;
  return { x0: x + znaleziona.x0, y0: y + znaleziona.y0, x1: x + znaleziona.x1, y1: y + znaleziona.y1 };
}

/**
 * Czeka na ramkę wokół linii od `od` do `doPunktu`: z każdej strony kilka pikseli dalej niż sama kreska. Sama linia ramki
 * sięga około 10 px, a uchwyty, które na niej stoją i mają ten sam kolor, do około 15 px.
 */
export async function oczekujRamki(page: Page, od: Punkt, doPunktu: Punkt, wycinek: Wycinek = POLE) {
  await expect
    .poll(
      async () => {
        const r = await ramkaZaznaczenia(page, wycinek);
        if (!r) return "nie ma ramki";
        const odstepy = [od.x - r.x0, od.y - r.y0, r.x1 - doPunktu.x, r.y1 - doPunktu.y];
        return odstepy.every((o) => o >= 5 && o <= 16) ? "otacza" : `odstępy ramki: ${odstepy.join(", ")}`;
      },
      { message: `ramka wokół ${od.x},${od.y} – ${doPunktu.x},${doPunktu.y}` },
    )
    .toBe("otacza");
}

/** Ramka kreski z `narysuj(page, y)`. */
export const oczekujRamkiKreski = (page: Page, y: number) => oczekujRamki(page, { x: 250, y }, { x: 750, y });

export const oczekujBezRamki = (page: Page) => expect.poll(() => ramkaZaznaczenia(page), "bez ramki").toBeNull();
