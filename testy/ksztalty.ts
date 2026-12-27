/**
 * Wspólne dla testów narzędzia „Kształty”: jego panel, obrys tego, co narysowane, i zmiany wysłane przez stronę.
 */
import { expect, type Page } from "@playwright/test";
import { farba, POLE, type Prostokat, type Wycinek } from "./piksele";
import { dwieKlatki, pasekNarzedzi, type Punkt, wybierz } from "./tablica";

export const przyciskKsztaltow = (page: Page) => pasekNarzedzi(page).getByRole("button", { name: "Kształty", exact: true });
export const panelKsztaltow = (page: Page) => page.getByRole("group", { name: "Rodzaj i wygląd kształtu" });

export async function otworzPanelKsztaltow(page: Page) {
  await przyciskKsztaltow(page).click();
  await expect(panelKsztaltow(page)).toBeVisible();
}

export async function zamknijPanelKsztaltow(page: Page) {
  await page.keyboard.press("Escape");
  await expect(panelKsztaltow(page)).toBeHidden();
  await dwieKlatki(page);
}

export async function wybierzKsztalt(page: Page, nazwa: string) {
  await otworzPanelKsztaltow(page);
  const przycisk = panelKsztaltow(page).getByRole("button", { name: nazwa, exact: true });
  await przycisk.click();
  await expect(przycisk).toHaveAttribute("aria-pressed", "true");
  await zamknijPanelKsztaltow(page);
}

export async function ustawGrubosc(page: Page, grubosc: number) {
  await otworzPanelKsztaltow(page);
  await panelKsztaltow(page).getByRole("slider", { name: "Grubość obrysu" }).fill(`${grubosc}`);
  await zamknijPanelKsztaltow(page);
}

export const zaznaczenie = (page: Page) => page.getByRole("group", { name: "Zaznaczenie", exact: true });

/** Wybiera „Zaznaczanie” i klika element w tym punkcie. */
export async function zaznacz(page: Page, { x, y }: Punkt) {
  await wybierz(page, "Zaznaczanie");
  await page.mouse.click(x, y);
  await expect(zaznaczenie(page)).toBeVisible();
}

/** Wszystko narysowane we fragmencie okna zajmuje dokładnie taki prostokąt, z dokładnością do `luz` pikseli. */
export async function oczekujObrysu(page: Page, { x0, y0, x1, y1 }: Prostokat, opis: string, wycinek: Wycinek = POLE, luz = 4) {
  await expect
    .poll(async () => {
      const jest = await farba(page, wycinek);
      if (!jest) return "pusto";
      const bledy = [jest.x0 - x0, jest.y0 - y0, jest.x1 - x1, jest.y1 - y1];
      return bledy.every((b) => Math.abs(b) <= luz) ? "zgodny" : `różni się o: ${bledy.join(", ")}`;
    }, opis)
    .toBe("zgodny");
}

/** Listy zmian, które strona wysłała do serwera. Wywołaj przed otwarciem tablicy. */
export function wyslaneZmiany(page: Page) {
  const zmiany: { zmiany: { operacja: string; element?: { rodzaj: string } }[] }[] = [];
  const inne: string[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => {
      const wiadomosc = JSON.parse(payload.toString());
      if (wiadomosc.typ === "zmiana") zmiany.push(wiadomosc);
      else inne.push(wiadomosc.typ);
    });
  });
  return { zmiany, inne };
}
