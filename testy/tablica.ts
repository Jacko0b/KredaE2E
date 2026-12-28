/** Działania na tablicy w przeglądarce, wspólne dla testów płótna. */
import { type CDPSession, expect, type FileChooser, type Page } from "@playwright/test";
import { nowaTablica, zalogujPrzegladarke } from "./konta";
import { policzPiksele } from "./piksele";

export type Punkt = { x: number; y: number };

export async function otworzTablice(page: Page) {
  await zalogujPrzegladarke(page);
  await nowaTablica(page);
}

export const pasekNarzedzi = (page: Page) => page.getByRole("group", { name: "Narzędzia", exact: true });
export const rysowanie = (page: Page) => page.getByRole("button", { name: "Rysowanie", exact: true });
export const panelRysowania = (page: Page) => page.getByRole("group", { name: "Narzędzia rysowania" });
export const wPanelu = (page: Page, nazwa: string) =>
  panelRysowania(page).getByRole("button", { name: nazwa, exact: true });

export const suwakGrubosci = (page: Page, narzedzie: "ołówka" | "zakreślacza") =>
  panelRysowania(page).getByRole("slider", { name: `Grubość ${narzedzie}` });
export const wlasnyKolor = (page: Page) => panelRysowania(page).getByLabel("Własny kolor", { exact: true });

export async function otworzPanel(page: Page) {
  await rysowanie(page).click();
  await expect(panelRysowania(page)).toBeVisible();
}

export async function zamknijPanel(page: Page) {
  await page.keyboard.press("Escape");
  await expect(panelRysowania(page)).toBeHidden();
  await dwieKlatki(page);
}

/** Otwiera panel rysowania, naciska w nim kolejno przyciski i go zamyka, żeby nie zasłaniał zrzutów i pomiarów. */
export async function wybierzWPanelu(page: Page, ...nazwy: string[]) {
  await otworzPanel(page);
  for (const nazwa of nazwy) await wPanelu(page, nazwa).click();
  await zamknijPanel(page);
}

export async function wybierz(page: Page, nazwa: "Ołówek" | "Zakreślacz" | "Gumka" | "Łapka" | "Zaznaczanie") {
  if (nazwa === "Ołówek" || nazwa === "Zakreślacz") await wybierzWPanelu(page, nazwa);
  else await page.getByRole("button", { name: nazwa }).click();
  const okno = page.viewportSize()!;
  await page.mouse.move(okno.width / 2, okno.height / 2);
  await dwieKlatki(page);
}

export const przyciskObrazu = (page: Page) => page.getByRole("button", { name: "Obraz", exact: true });

/** Podaje plik (ścieżkę albo treść) w oknie wyboru, które domyślnie otwiera przycisk „Obraz”. */
export async function wybierzObraz(
  page: Page,
  plik: Parameters<FileChooser["setFiles"]>[0],
  nacisnij = () => przyciskObrazu(page).click(),
) {
  await expect(przyciskObrazu(page), "przycisk „Obraz” jest czynny").toBeEnabled();
  const [okno] = await Promise.all([page.waitForEvent("filechooser"), nacisnij()]);
  await okno.setFiles(plik);
}

/** Czeka, aż strona narysuje podaną liczbę klatek. */
export async function przeczekajKlatki(page: Page, ile: number) {
  await page.evaluate(async (ile) => {
    for (let i = 0; i < ile; i++) await new Promise(requestAnimationFrame);
  }, ile);
}

export const dwieKlatki = (page: Page) => przeczekajKlatki(page, 2);

export const panelPrzyblizenia = (page: Page) => page.getByRole("group", { name: "Przybliżenie" });
export const napisPrzyblizenia = (page: Page) => panelPrzyblizenia(page).getByText(/^\d+%$/);
export const procentPrzyblizenia = async (page: Page) => parseInt(await napisPrzyblizenia(page).innerText(), 10);

/** Kręci kółkiem i czeka, aż strona dostanie zdarzenie i je narysuje. `klawisz` to trzymany Ctrl lub Cmd. */
export async function kolko(page: Page, deltaY: number, klawisz: "Control" | "Meta" = "Control") {
  const licznik = () => page.evaluate(() => (window as unknown as { kolka: number }).kolka);
  await page.evaluate(() => {
    const okno = window as unknown as { kolka?: number };
    if (okno.kolka !== undefined) return;
    okno.kolka = 0;
    window.addEventListener("wheel", () => okno.kolka!++, { capture: true });
  });
  const przed = await licznik();
  await page.keyboard.down(klawisz);
  await page.mouse.wheel(0, deltaY);
  await expect.poll(licznik, "kółko dotarło do strony").toBeGreaterThan(przed);
  await page.keyboard.up(klawisz);
  await dwieKlatki(page);
}

/** Kręci, aż napis pokaże granicę zakresu. */
export async function dokrecDo(page: Page, granica: 50 | 400) {
  for (let i = 0; i < 20 && (await procentPrzyblizenia(page)) !== granica; i++) await kolko(page, granica === 400 ? -100 : 100);
  await expect(napisPrzyblizenia(page)).toHaveText(`${granica}%`);
}

/**
 * Przekrój pionowy przez ekran w punkcie (x, y): ile pikseli CSS jest zamalowanych (grubość poziomej kreski)
 * i na jakiej wysokości leży środek farby. Blade kropki tła są pomijane.
 */
export async function przekroj(page: Page, { x, y }: Punkt, polowa = 15): Promise<{ grubosc: number; srodek: number }> {
  const wycinek = { x, y: y - polowa, width: 1, height: 2 * polowa };
  const { width, height, farba, moment } = await policzPiksele(page, wycinek, ({ width, height, data }) => {
    let farba = 0;
    let moment = 0;
    for (let i = 0; i < data.length; i += 4) {
      const krycie = 1 - Math.min(data[i], data[i + 1], data[i + 2]) / 255;
      if (krycie < 0.2) continue;
      farba += krycie;
      moment += krycie * Math.floor(i / 4 / width);
    }
    return { width, height, farba, moment };
  });
  const skala = height / (2 * polowa);
  return { grubosc: farba / width / skala, srodek: farba ? y - polowa + (moment / farba + 0.5) / skala : NaN };
}

/** Naciska w pierwszym punkcie i prowadzi przez następne. Przycisk zostaje wciśnięty. */
export async function przytrzymaj(page: Page, od: Punkt, ...przez: Punkt[]) {
  await page.mouse.move(od.x, od.y);
  await page.mouse.down();
  for (const punkt of przez) await page.mouse.move(punkt.x, punkt.y, { steps: 20 });
}

export async function przeciagnij(page: Page, od: Punkt, ...przez: Punkt[]) {
  await przytrzymaj(page, od, ...przez);
  await page.mouse.up();
}

/** Punkty poziomej linii, od lewej do prawej. */
export function poziomo(y: number, od = 300, doX = 900, krok = 10): Punkt[] {
  return Array.from({ length: (doX - od) / krok + 1 }, (_, i) => ({ x: od + i * krok, y }));
}

/** Pozioma kreska przez środek ekranu na wysokości `y`. */
export const narysuj = (page: Page, y: number) => przeciagnij(page, { x: 250, y }, { x: 750, y });
/** Trzy punkty, w których widać kreskę z `narysuj`. */
export const naKresce = (y: number) => poziomo(y, 300, 700, 200);

/**
 * Prowadzi pen przez podane punkty i zostawia go przyciśniętego. Zwraca podniesienie pena. Nacisk (0–1) zależy od przebytej
 * części punktów (0–1). Takich zdarzeń nie wysyła `page.mouse`, a przeglądarka traktuje je jak prawdziwe.
 */
export async function prowadzPen(page: Page, punkty: Punkt[], nacisk: (czesc: number) => number) {
  const sesja = await page.context().newCDPSession(page);
  const zdarzenie = (type: "mousePressed" | "mouseMoved" | "mouseReleased", i: number) =>
    sesja.send("Input.dispatchMouseEvent", {
      type,
      ...punkty[i],
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      force: nacisk(i / (punkty.length - 1)),
      pointerType: "pen",
    });
  await zdarzenie("mousePressed", 0);
  for (let i = 1; i < punkty.length; i++) await zdarzenie("mouseMoved", i);
  return () => zdarzenie("mouseReleased", punkty.length - 1);
}

// CDP przyjmuje w „touchStart” i „touchMove” wszystkie palce na ekranie, a w „touchEnd” te, które się podnoszą
// (pusta lista znaczy: wszystkie).
export function dotyk(
  sesja: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  ...touchPoints: (Punkt & { id: number })[]
) {
  return sesja.send("Input.dispatchTouchEvent", { type, touchPoints });
}

/**
 * Zygzak o 4000 ostrych wierzchołków, więc żadnego punktu nie da się usunąć i kreska musi się podzielić.
 * Zdarzenia powstają w stronie, bo wysłanie tylu z testu trwałoby minuty.
 */
export async function narysujDlugaKreske(page: Page) {
  await page.evaluate(() => {
    const cel = document.elementFromPoint(640, 310)!;
    const zdarzenie = (typ: string, i: number, coalescedEvents: PointerEvent[] = []) =>
      new PointerEvent(typ, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 200 + i * 0.2,
        clientY: i % 2 ? 320 : 300,
        bubbles: true,
        coalescedEvents,
      });
    cel.dispatchEvent(zdarzenie("pointerdown", 0));
    cel.dispatchEvent(zdarzenie("pointermove", 4000, Array.from({ length: 4000 }, (_, i) => zdarzenie("pointermove", i + 1))));
    cel.dispatchEvent(zdarzenie("pointerup", 4000));
  });
}
