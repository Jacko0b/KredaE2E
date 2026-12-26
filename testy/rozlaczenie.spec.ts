/**
 * Stan „Rozłączono”: panel „Obecność” ostrzega przed utratą zmian i daje główny przycisk „Połącz ponownie”, a wszystko
 * mieści się obok otwartego panelu rysowania, paska narzędzi i przybliżania. Bez nowych data-testid.
 */
import { expect, type Locator, test } from "@playwright/test";
import { obecnosc, oczekujPolaczenia, stan } from "./dwie-osoby";
import { otworzPanel, otworzTablice, panelPrzyblizenia, panelRysowania, pasekNarzedzi } from "./tablica";
import { oczekujBrakuNachodzenia, type Ramka, ramka } from "./uklad";

const OSTRZEZENIE = "Połącz ponownie, zanim zamkniesz kartę lub wyjdziesz z tablicy, bo niewysłane zmiany przepadną.";

const OKNA = [
  [320, 568],
  [390, 844],
  [844, 390],
  [820, 1180],
  [1440, 900],
];

function oczekujWSrodku(wewnatrz: Ramka, na: Ramka, co: string) {
  expect(wewnatrz.x, `${co}: lewa krawędź`).toBeGreaterThanOrEqual(na.x);
  expect(wewnatrz.y, `${co}: górna krawędź`).toBeGreaterThanOrEqual(na.y);
  expect(wewnatrz.x + wewnatrz.width, `${co}: prawa krawędź`).toBeLessThanOrEqual(na.x + na.width);
  expect(wewnatrz.y + wewnatrz.height, `${co}: dolna krawędź`).toBeLessThanOrEqual(na.y + na.height);
}

/** Ile pikseli treści nie widać bez przewijania, w poziomie i w pionie. */
const ucieta = (element: Locator) =>
  element.evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]);

for (const [width, height] of OKNA) {
  test(`w oknie ${width}×${height} po rozłączeniu widać ostrzeżenie i główny przycisk, który łączy ponownie`, async ({ page }) => {
    // Zamknięcie z kodem odmowy (1008), gdy tablica nadal jest dostępna, daje stan „Rozłączono”.
    let rozlacz = async () => {};
    await page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
      strona.connectToServer();
      rozlacz = () => strona.close({ code: 1008 });
    });
    await page.setViewportSize({ width, height });
    await otworzTablice(page);
    await oczekujPolaczenia(page);
    await otworzPanel(page);

    await rozlacz();
    await expect(stan(page)).toHaveText("Rozłączono");

    const panel = obecnosc(page);
    const ostrzezenie = panel.getByText(OSTRZEZENIE, { exact: true });
    const przycisk = panel.getByRole("button", { name: "Połącz ponownie" });
    await expect(ostrzezenie).toBeVisible();
    await expect(przycisk, "pomarańczowe tło przycisku głównego").toHaveCSS("background-color", "rgb(247, 108, 0)");
    expect((await ramka(przycisk)).height, "wysokość przycisku").toBeGreaterThanOrEqual(44);

    const ramkaPanelu = await ramka(panel);
    oczekujWSrodku(ramkaPanelu, { x: 0, y: 0, width, height }, "panel w oknie");
    oczekujWSrodku(await ramka(ostrzezenie), ramkaPanelu, "ostrzeżenie w panelu");
    oczekujWSrodku(await ramka(przycisk), ramkaPanelu, "przycisk w panelu");
    expect(await ucieta(panel), "panel pokazuje całą treść bez przewijania").toEqual([0, 0]);
    expect(await ucieta(przycisk), "napis mieści się w przycisku").toEqual([0, 0]);

    await expect(panelRysowania(page), "panel rysowania nadal otwarty").toBeVisible();
    const inne = {
      "panel rysowania": panelRysowania(page),
      "pasek narzędzi": pasekNarzedzi(page),
      "panel przybliżania": panelPrzyblizenia(page),
    };
    await oczekujBrakuNachodzenia(panel, inne, "„Obecność”");

    await przycisk.click();
    await oczekujPolaczenia(page);
    await expect(przycisk).toBeHidden();
  });
}
