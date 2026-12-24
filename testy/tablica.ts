/** Wspólne dla testów płótna: otwarcie tablicy, wybór narzędzia, przeciąganie, gęsty ekran i pomiar płynności. */
import { expect, type Page } from "@playwright/test";
import { zalogujPrzegladarke } from "./kreda";

export type Punkt = { x: number; y: number };

export async function otworzTablice(page: Page) {
  await zalogujPrzegladarke(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Nowa tablica" }).click();
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeVisible();
}

// Po wyborze mysz wraca na tablicę, żeby nad narzędziem nie został otwarty panel kolorów.
export async function wybierz(page: Page, nazwa: "Ołówek" | "Gumka" | "Łapka") {
  await page.getByRole("button", { name: nazwa }).click();
  const okno = page.viewportSize()!;
  await page.mouse.move(okno.width / 2, okno.height / 2);
  await dwieKlatki(page);
}

export async function dwieKlatki(page: Page) {
  await page.evaluate(() => new Promise((dalej) => requestAnimationFrame(() => requestAnimationFrame(dalej))));
}

export async function przeciagnij(page: Page, od: Punkt, ...przez: Punkt[]) {
  await page.mouse.move(od.x, od.y);
  await page.mouse.down();
  for (const punkt of przez) await page.mouse.move(punkt.x, punkt.y, { steps: 20 });
  await page.mouse.up();
}

// Zbiera czasy między klatkami od wywołania do `zakoncz`.
export async function mierzKlatki(page: Page): Promise<{ zakoncz: () => Promise<number[]> }> {
  await page.evaluate(() => {
    const okno = window as unknown as { odstepy: number[]; mierz: boolean };
    okno.odstepy = [];
    okno.mierz = true;
    let poprzednia: number | undefined;
    const klatka = (czas: number) => {
      if (poprzednia !== undefined) okno.odstepy.push(czas - poprzednia);
      poprzednia = czas;
      if (okno.mierz) requestAnimationFrame(klatka);
    };
    requestAnimationFrame(klatka);
  });
  return {
    zakoncz: () =>
      page.evaluate(() => {
        const okno = window as unknown as { odstepy: number[]; mierz: boolean };
        okno.mierz = false;
        return okno.odstepy;
      }),
  };
}

// Klatka przy 60 na sekundę trwa 16,7 ms. Pojedyncze spóźnienia zdarzają się na obciążonej maszynie.
export function oczekujPlynnosci(odstepy: number[]) {
  expect(odstepy.length).toBeGreaterThan(60);
  const spoznione = odstepy.filter((ms) => ms > 25).length;
  expect(spoznione / odstepy.length, `spóźnione klatki: ${spoznione} z ${odstepy.length}`).toBeLessThan(0.05);
}

/**
 * Rysuje krótkie fale po 40 ruchów, co drugą penem: tyle, że narysowanie wszystkich od nowa trwa dużo dłużej niż klatka.
 * Zdarzenia powstają w stronie, bo wysłanie tylu z testu trwałoby minuty. To tylko tło pomiaru, a nie to, co mierzymy.
 */
export async function narysujFale(page: Page, poczatki: Punkt[]) {
  await page.evaluate((poczatki) => {
    const { width, height } = document.documentElement.getBoundingClientRect();
    const cel = document.elementFromPoint(width / 2, height / 2)!;
    poczatki.forEach(({ x, y }, i) => {
      const zdarzenie = (typ: string, krok: number, coalescedEvents: PointerEvent[] = []) =>
        new PointerEvent(typ, {
          pointerId: 1, // mysz: jedyny wskaźnik, który przeglądarka zna bez prawdziwego dotknięcia
          pointerType: i % 2 ? "pen" : "mouse",
          pressure: 0.3 + 0.7 * Math.abs(Math.sin(krok / 5)),
          clientX: x + krok,
          clientY: y + 8 * Math.sin(krok / 3),
          bubbles: true,
          coalescedEvents,
        });
      const ruchy = Array.from({ length: 40 }, (_, krok) => zdarzenie("pointermove", krok + 1));
      cel.dispatchEvent(zdarzenie("pointerdown", 0));
      cel.dispatchEvent(zdarzenie("pointermove", 40, ruchy));
      cel.dispatchEvent(zdarzenie("pointerup", 40));
    });
  }, poczatki);
}
