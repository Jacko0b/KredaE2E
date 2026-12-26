/** Wspólne dla testów położenia paneli: ramka elementu w oknie oraz sprawdzenia, że mieści się w innej i na nic nie nachodzi. */
import { expect, type Locator } from "@playwright/test";

export type Ramka = { x: number; y: number; width: number; height: number };

export async function ramka(element: Locator): Promise<Ramka> {
  await expect(element).toBeVisible();
  return (await element.boundingBox())!;
}

/** `co` mówi, co w czym ma się mieścić, i trafia do treści błędu. */
export function oczekujWSrodku(wewnatrz: Ramka, na: Ramka, co: string) {
  expect(wewnatrz.x, `${co}: lewa krawędź`).toBeGreaterThanOrEqual(na.x);
  expect(wewnatrz.y, `${co}: górna krawędź`).toBeGreaterThanOrEqual(na.y);
  expect(wewnatrz.x + wewnatrz.width, `${co}: prawa krawędź`).toBeLessThanOrEqual(na.x + na.width);
  expect(wewnatrz.y + wewnatrz.height, `${co}: dolna krawędź`).toBeLessThanOrEqual(na.y + na.height);
}

/** Klucze `inne` to nazwy elementów, a `opis` mówi, co sprawdzamy. Oba trafiają do treści błędu. */
export async function oczekujBrakuNachodzenia(element: Locator, inne: Record<string, Locator>, opis: string) {
  const a = await ramka(element);
  for (const [nazwa, inny] of Object.entries(inne)) {
    const b = await ramka(inny);
    const nachodza = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(nachodza, `${opis} nachodzi na: ${nazwa}`).toBe(false);
  }
}
