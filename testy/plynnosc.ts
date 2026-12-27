/** Pomiar płynności strony w przeglądarce. */
import { expect, type Page } from "@playwright/test";
import type { Punkt } from "./tablica";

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

export function kwantyl(liczby: number[], czesc: number): number {
  return [...liczby].sort((a, b) => a - b)[Math.floor(czesc * (liczby.length - 1))];
}

/** Dwie liczby, które oceniamy w jednym pomiarze. */
function ocenianeLiczby({ odstepy, kod }: Pomiar) {
  expect(odstepy.length).toBeGreaterThan(60);
  const sredniOdstep = odstepy.reduce((suma, ms) => suma + ms, 0) / odstepy.length;
  return { sredniOdstep, praca: kwantyl(kod, 0.95) };
}

// Klatka przy 60 na sekundę trwa 16,7 ms.
function oczekujWProgach(sredniOdstep: number, praca: number, zPomiarow = "") {
  expect(sredniOdstep, `średni odstęp między klatkami${zPomiarow}`).toBeLessThan(20);
  expect(praca, `95. percentyl pracy kodu w klatce${zPomiarow}`).toBeLessThan(16.7);
}

export function oczekujPlynnosci(pomiar: Pomiar) {
  const { sredniOdstep, praca } = ocenianeLiczby(pomiar);
  oczekujWProgach(sredniOdstep, praca);
}

/**
 * Mierzy to samo działanie pięć razy i ocenia medianę każdej z liczb: chwilowe obciążenie komputera psuje pojedyncze
 * powtórzenia, a za wolny kod wszystkie. `przed` i `po` nie są mierzone i przywracają stan dla następnego powtórzenia.
 */
export async function oczekujPlynnosciPowtorzen(
  page: Page,
  { przed, mierzone, po }: Record<"przed" | "mierzone" | "po", () => Promise<void>>,
) {
  const wyniki: ReturnType<typeof ocenianeLiczby>[] = [];
  for (let i = 0; i < 5; i++) {
    await przed();
    const pomiar = await mierzKlatki(page);
    await mierzone();
    wyniki.push(ocenianeLiczby(await pomiar.zakoncz()));
    await po();
  }
  const odstepy = wyniki.map((wynik) => wynik.sredniOdstep);
  const prace = wyniki.map((wynik) => wynik.praca);
  oczekujWProgach(kwantyl(odstepy, 0.5), kwantyl(prace, 0.5), `, mediana z ${JSON.stringify(wyniki)}`);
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

/** Pokrywa kreskami ekran 1920×1080. Ołówek musi być już wybrany. Zwraca początki kresek. */
export async function narysuj2000Kresek(page: Page): Promise<Punkt[]> {
  const poczatki = Array.from({ length: 2000 }, (_, i) => ({ x: 200 + (i % 50) * 30, y: 150 + Math.floor(i / 50) * 20 }));
  await narysujFale(page, poczatki);
  return poczatki;
}
