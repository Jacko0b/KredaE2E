/**
 * Wspólne dla testów płótna: otwarcie tablicy, wybór narzędzia, przybliżanie, przeciąganie, pen, dotyk, gęsty ekran
 * i pomiar płynności.
 */
import { type CDPSession, expect, type Page } from "@playwright/test";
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

export async function wybierz(page: Page, nazwa: "Ołówek" | "Zakreślacz" | "Gumka" | "Łapka") {
  if (nazwa === "Ołówek" || nazwa === "Zakreślacz") await wybierzWPanelu(page, nazwa);
  else await page.getByRole("button", { name: nazwa }).click();
  const okno = page.viewportSize()!;
  await page.mouse.move(okno.width / 2, okno.height / 2);
  await dwieKlatki(page);
}

export async function dwieKlatki(page: Page) {
  await page.evaluate(() => new Promise((dalej) => requestAnimationFrame(() => requestAnimationFrame(dalej))));
}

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

export async function przeciagnij(page: Page, od: Punkt, ...przez: Punkt[]) {
  await page.mouse.move(od.x, od.y);
  await page.mouse.down();
  for (const punkt of przez) await page.mouse.move(punkt.x, punkt.y, { steps: 20 });
  await page.mouse.up();
}

/** Punkty poziomej linii, od lewej do prawej. */
export function poziomo(y: number, od = 300, doX = 900, krok = 10): Punkt[] {
  return Array.from({ length: (doX - od) / krok + 1 }, (_, i) => ({ x: od + i * krok, y }));
}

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

/*
 * Płynność mierzymy dwiema liczbami, bo na komputerze zajętym czym innym pojedyncze klatki spóźniają się także wtedy,
 * gdy strona nic nie robi:
 * - średni odstęp między klatkami: stale za wolny kod albo za drogie malowanie mocno go wydłuża, a kilka spóźnień
 *   z winy komputera prawie wcale. Mediana by nie wystarczyła, bo w wielu klatkach testu nic się nie dzieje,
 * - czas procesora, który kod strony zajmuje w klatce, ze śladu Chromium: łapie pojedyncze zacięcia z winy kodu,
 *   a czekania na procesor nie liczy. Malowanie liczymy osobno: bez karty graficznej przeglądarka rasteryzuje płótna
 *   na wątku strony i na ekranie 1920×1080 potrafi to trwać ponad klatkę nawet przy pustej tablicy.
 */
interface Pomiar {
  /** Czasy między kolejnymi klatkami. Wszystkie czasy są w milisekundach. */
  odstepy: number[];
  /** Czas procesora na kod strony w każdej klatce: obsługa zdarzeń, skrypty, układ, sprzątanie pamięci. */
  kod: number[];
  /** Czas procesora na malowanie w każdej klatce. */
  malowanie: number[];
}

type ZdarzenieSladu = {
  name: string;
  pid: number;
  tid: number;
  ts: number;
  dur: number;
  tdur: number;
  args: { data?: { message?: string } };
};

/** Zbiera pomiar od wywołania do `zakoncz`. */
export async function mierzKlatki(page: Page): Promise<{ zakoncz: () => Promise<Pomiar> }> {
  const przegladarka = page.context().browser()!;
  await przegladarka.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] });
  await page.evaluate(() => {
    const okno = window as unknown as { klatki: number[]; mierz: boolean };
    okno.klatki = [];
    okno.mierz = true;
    const klatka = (czas: number) => {
      okno.klatki.push(czas);
      console.timeStamp("klatka"); // granica klatki w śladzie
      if (okno.mierz) requestAnimationFrame(klatka);
    };
    requestAnimationFrame(klatka);
  });
  return {
    async zakoncz() {
      const klatki = await page.evaluate(() => {
        const okno = window as unknown as { klatki: number[]; mierz: boolean };
        okno.mierz = false;
        return okno.klatki;
      });
      const slad = JSON.parse((await przegladarka.stopTracing()).toString()) as { traceEvents: ZdarzenieSladu[] };
      return { odstepy: klatki.slice(1).map((czas, i) => czas - klatki[i]), ...pracaWKlatkach(slad.traceEvents) };
    },
  };
}

// Do klatki należy to, co wątek strony skończył między jej znacznikiem a następnym. „RunTask” to całe zadania wątku,
// a „Commit” to ta ich część, w której powstaje obraz.
function pracaWKlatkach(zdarzenia: ZdarzenieSladu[]): Pick<Pomiar, "kod" | "malowanie"> {
  const znaczniki = zdarzenia.filter((z) => z.name === "TimeStamp" && z.args.data?.message === "klatka");
  const { pid, tid } = znaczniki[0];
  const watek = zdarzenia.filter((z) => z.pid === pid && z.tid === tid);
  const wKlatkach = (nazwa: string) => {
    const zNazwa = watek.filter((z) => z.name === nazwa);
    return znaczniki.slice(1).map(({ ts }, i) =>
      zNazwa
        .filter((z) => z.ts + z.dur >= znaczniki[i].ts && z.ts + z.dur < ts)
        .reduce((suma, z) => suma + z.tdur / 1000, 0),
    );
  };
  const malowanie = wKlatkach("Commit");
  return { kod: wKlatkach("RunTask").map((calosc, i) => calosc - malowanie[i]), malowanie };
}

function kwantyl(liczby: number[], czesc: number): number {
  return [...liczby].sort((a, b) => a - b)[Math.floor(czesc * (liczby.length - 1))];
}

// Klatka przy 60 na sekundę trwa 16,7 ms.
export function oczekujPlynnosci({ odstepy, kod }: Pomiar) {
  expect(odstepy.length).toBeGreaterThan(60);
  const sredni = odstepy.reduce((suma, ms) => suma + ms, 0) / odstepy.length;
  expect(sredni, "średni odstęp między klatkami").toBeLessThan(20);
  expect(kwantyl(kod, 0.95), "95. percentyl pracy kodu w klatce").toBeLessThan(16.7);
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
