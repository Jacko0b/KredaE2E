/**
 * Przesuwanie tablicy: Łapka, środkowy przycisk, spacja z myszą, dwa palce i gładzik. Położenie tablicy na ekranie
 * test poznaje po pikselach: mierzy prostokąt zajęty przez narysowany znak. Potrzebuje tylko przycisku „Łapka”
 * i kursorów CSS „grab” oraz „grabbing”, bez nowych data-testid.
 */
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import {
  dwieKlatki,
  mierzKlatki,
  narysujFale,
  oczekujPlynnosci,
  otworzTablice,
  przeciagnij,
  type Punkt,
  wybierz,
  zrzutBezObecnosci,
} from "./tablica";

type Prostokat = { x0: number; y0: number; x1: number; y1: number };
type Przycisk = "left" | "middle";

// Nagrywanie śladu zrzuca ekran w każdej klatce i samo gubi klatki, więc pomiar płynności mierzyłby ślad.
test.use({ trace: "off" });

// Fragment okna 1280×720 bez nagłówka i paska narzędzi.
const POLE = { x: 96, y: 80, width: 1184, height: 520 };

/** Prostokąt wokół wszystkiego, co narysowane w POLU, we współrzędnych okna. Blade kropki tła są pomijane. */
async function farba(page: Page): Promise<Prostokat | null> {
  const obraz = await zrzutBezObecnosci(page, POLE);
  return page.evaluate(
    async ({ dane, pole }) => {
      const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
      const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
      const plotno = new OffscreenCanvas(bitmapa.width, bitmapa.height).getContext("2d")!;
      plotno.drawImage(bitmapa, 0, 0);
      const piksele = plotno.getImageData(0, 0, bitmapa.width, bitmapa.height).data;
      let wynik: { x0: number; y0: number; x1: number; y1: number } | null = null;
      for (let i = 0; i < piksele.length; i += 4) {
        if (Math.min(piksele[i], piksele[i + 1], piksele[i + 2]) > 204) continue;
        const x = pole.x + ((i / 4) % bitmapa.width);
        const y = pole.y + Math.floor(i / 4 / bitmapa.width);
        wynik ??= { x0: x, y0: y, x1: x, y1: y };
        wynik = { x0: Math.min(wynik.x0, x), y0: wynik.y0, x1: Math.max(wynik.x1, x), y1: y }; // wiersze idą z góry
      }
      return wynik;
    },
    { dane: obraz.toString("base64"), pole: POLE },
  );
}

/** Czeka, aż narysowane będzie dokładnie `znak` przesunięty o (dx, dy), z dokładnością do piksela. */
async function oczekujZnaku(page: Page, znak: Prostokat, dx = 0, dy = 0, opis = "") {
  const oczekiwany = [znak.x0 + dx, znak.y0 + dy, znak.x1 + dx, znak.y1 + dy];
  await expect
    .poll(async () => {
      const jest = await farba(page);
      if (!jest) return "pusto";
      const bok = [jest.x0, jest.y0, jest.x1, jest.y1];
      return bok.every((w, i) => Math.abs(w - oczekiwany[i]) <= 1) ? "na miejscu" : bok.join();
    }, `${opis} znak przesunięty o ${dx},${dy}: ${oczekiwany.join()}`)
    .toBe("na miejscu");
}

async function oczekujPustegoPola(page: Page) {
  await expect.poll(() => farba(page), "w polu nic nie ma").toBeNull();
}

/** Rysuje ołówkiem ukośny odcinek od `od` i zwraca zajęty przez niego prostokąt. */
async function narysujZnak(page: Page, od: Punkt = { x: 600, y: 300 }): Promise<Prostokat> {
  await przeciagnij(page, od, { x: od.x + 60, y: od.y + 40 });
  await dwieKlatki(page);
  const znak = await farba(page);
  expect(znak, "znak narysowany ołówkiem").not.toBeNull();
  return znak!;
}

const SPOSOBY_MYSZA: { nazwa: string; przycisk: Przycisk; spacja?: boolean; lapka?: boolean }[] = [
  { nazwa: "Łapka", przycisk: "left", lapka: true },
  { nazwa: "środkowy przycisk", przycisk: "middle" },
  { nazwa: "spacja z myszą", przycisk: "left", spacja: true },
];
type Sposob = (typeof SPOSOBY_MYSZA)[number];

async function chwyc(page: Page, { przycisk, spacja }: Sposob, { x, y }: Punkt) {
  await page.mouse.move(x, y);
  if (spacja) await page.keyboard.down("Space");
  await page.mouse.down({ button: przycisk });
}

async function pusc(page: Page, { przycisk, spacja }: Sposob) {
  await page.mouse.up({ button: przycisk });
  if (spacja) await page.keyboard.up("Space");
}

// Położenie w trakcie ruchu sprawdza osobny test, więc pełnym przesunięciom wystarczy kilka kroków.
const KROKI = 3;

async function przesunMysza(page: Page, sposob: Sposob, od: Punkt, doPunktu: Punkt) {
  await chwyc(page, sposob, od);
  await page.mouse.move(doPunktu.x, doPunktu.y, { steps: KROKI });
  await pusc(page, sposob);
}

// Palce leżą po obu stronach środka. CDP przyjmuje w „touchStart” i „touchMove” wszystkie palce na ekranie,
// a w „touchEnd” te, które się podnoszą (pusta lista znaczy: wszystkie).
const palec = (id: number, { x, y }: Punkt) => ({ id, x: x + (id === 1 ? -40 : 40), y });

function dotyk(sesja: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: ReturnType<typeof palec>[]) {
  return sesja.send("Input.dispatchTouchEvent", { type, touchPoints });
}

async function przesunPalcami(sesja: CDPSession, od: Punkt, doPunktu: Punkt) {
  await dotyk(sesja, "touchStart", palec(1, od));
  await dotyk(sesja, "touchStart", palec(1, od), palec(2, od));
  for (let i = 1; i <= KROKI; i++) {
    const srodek = { x: od.x + ((doPunktu.x - od.x) * i) / KROKI, y: od.y + ((doPunktu.y - od.y) * i) / KROKI };
    await dotyk(sesja, "touchMove", palec(1, srodek), palec(2, srodek));
  }
  await dotyk(sesja, "touchEnd");
}

const LEWY_GORNY = { x: 140, y: 150 };
const PRAWY_DOLNY = { x: 1140, y: 550 };
const KIERUNKI = [
  { kierunek: "w prawo i w dół, na ujemne współrzędne", od: LEWY_GORNY, doPunktu: PRAWY_DOLNY },
  { kierunek: "w lewo i w górę", od: PRAWY_DOLNY, doPunktu: LEWY_GORNY },
];
type Kierunek = (typeof KIERUNKI)[number];

/**
 * Rysuje znak, pięcioma przesunięciami wyrzuca go daleko poza okno i rysuje tam drugi. Potem wraca do pierwszego,
 * idzie znów do drugiego i jeszcze raz wraca: każdy ma być dokładnie na swoim miejscu.
 * `przesun` przesuwa zawartość ekranu o tyle, ile dzieli podane punkty.
 */
async function sprawdzDalekiePrzesuwanie(
  page: Page,
  { od, doPunktu }: Kierunek,
  przesun: (od: Punkt, doPunktu: Punkt) => Promise<void>,
  lapka = false,
) {
  async function narysuj() {
    await wybierz(page, "Ołówek");
    const znak = await narysujZnak(page);
    if (lapka) await wybierz(page, "Łapka");
    // Kreska powstaje dokładnie pod kursorem, także na przesuniętej tablicy.
    expect(Math.abs(znak.x0 - 600)).toBeLessThan(5);
    expect(Math.abs(znak.y0 - 300)).toBeLessThan(5);
    expect(Math.abs(znak.x1 - 660)).toBeLessThan(5);
    expect(Math.abs(znak.y1 - 340)).toBeLessThan(5);
    return znak;
  }
  async function daleko() {
    for (let i = 0; i < 5; i++) await przesun(od, doPunktu);
  }
  async function zPowrotem() {
    for (let i = 0; i < 5; i++) await przesun(doPunktu, od);
  }

  const pierwszy = await narysuj();
  await daleko();
  await oczekujPustegoPola(page);
  const daleki = await narysuj();
  await zPowrotem();
  await oczekujZnaku(page, pierwszy, 0, 0, "po powrocie");
  await daleko();
  await oczekujZnaku(page, daleki, 0, 0, "daleko od startu");
  await zPowrotem();
  await oczekujZnaku(page, pierwszy, 0, 0, "po drugim powrocie");
}

for (const sposob of SPOSOBY_MYSZA) {
  for (const kierunek of KIERUNKI) {
    test(`${sposob.nazwa}: przesuwa daleko ${kierunek.kierunek}, a kreski zostają na miejscu`, async ({ page }) => {
      await otworzTablice(page);
      await sprawdzDalekiePrzesuwanie(
        page,
        kierunek,
        (od, doPunktu) => przesunMysza(page, sposob, od, doPunktu),
        sposob.lapka,
      );
    });
  }

  test(`${sposob.nazwa}: złapane miejsce tablicy jest pod kursorem przez cały ruch`, async ({ page }) => {
    await otworzTablice(page);
    await wybierz(page, "Ołówek");
    const znak = await narysujZnak(page);
    if (sposob.lapka) await wybierz(page, "Łapka");

    const od = { x: 500, y: 320 };
    await chwyc(page, sposob, od);
    for (const { x, y } of [{ x: 503, y: 321 }, { x: 800, y: 400 }, { x: 250, y: 200 }, { x: 640, y: 470 }]) {
      await page.mouse.move(x, y, { steps: 7 });
      await oczekujZnaku(page, znak, x - od.x, y - od.y);
    }
    await pusc(page, sposob);
    await page.mouse.move(900, 500, { steps: 5 });
    await dwieKlatki(page);
    await oczekujZnaku(page, znak, 140, 150, "po puszczeniu");
  });
}

for (const kierunek of KIERUNKI) {
  test(`dwa palce przesuwają daleko ${kierunek.kierunek}`, async ({ browser }) => {
    const kontekst = await browser.newContext({ hasTouch: true });
    const page = await kontekst.newPage();
    await otworzTablice(page);
    const sesja = await kontekst.newCDPSession(page);
    await sprawdzDalekiePrzesuwanie(page, kierunek, (od, doPunktu) => przesunPalcami(sesja, od, doPunktu));
    await kontekst.close();
  });
}

for (const kierunek of KIERUNKI) {
  test(`dwa palce na gładziku przesuwają daleko ${kierunek.kierunek} i nie przewijają strony`, async ({ page }) => {
    await otworzTablice(page);
    await page.evaluate(() => {
      const okno = window as unknown as { niezatrzymane: number; kolka: number };
      okno.niezatrzymane = 0;
      okno.kolka = 0;
      window.addEventListener("wheel", (zdarzenie) => {
        okno.kolka++;
        if (!zdarzenie.defaultPrevented) okno.niezatrzymane++;
      });
    });
    await sprawdzDalekiePrzesuwanie(page, kierunek, async (od, doPunktu) => {
      await page.mouse.move(640, 360);
      // Gładzik podaje, o ile przewinąć, więc zawartość jedzie w przeciwną stronę.
      await page.mouse.wheel(od.x - doPunktu.x, od.y - doPunktu.y);
    });
    const zdarzenia = await page.evaluate(() => {
      const { kolka, niezatrzymane } = window as unknown as { niezatrzymane: number; kolka: number };
      return { kolka, niezatrzymane };
    });
    expect(zdarzenia.kolka).toBeGreaterThan(0);
    expect(zdarzenia.niezatrzymane, "przewinięcia, które przeglądarka mogłaby obsłużyć sama").toBe(0);
  });
}

for (const narzedzie of ["Ołówek", "Gumka"] as const) {
  for (const sposob of SPOSOBY_MYSZA.filter((s) => !s.lapka)) {
    test(`${sposob.nazwa} przy narzędziu ${narzedzie}: przesuwa, niczego nie zmienia i oddaje narzędzie`, async ({ page }) => {
      await otworzTablice(page);
      await wybierz(page, "Ołówek");
      const znak = await narysujZnak(page);
      await wybierz(page, narzedzie);

      // Przeciągnięcie zaczyna się na znaku: gumka by go usunęła, a ołówek dodałby kreskę.
      await przesunMysza(page, sposob, { x: 630, y: 320 }, { x: 330, y: 420 });
      await oczekujZnaku(page, znak, -300, 100);
      await expect(page.getByRole("button", { name: narzedzie })).toHaveAttribute("aria-pressed", "true");

      if (narzedzie === "Gumka") {
        await przeciagnij(page, { x: 330, y: 390 }, { x: 330, y: 450 });
        await oczekujPustegoPola(page);
      } else {
        await przeciagnij(page, { x: 800, y: 250 }, { x: 900, y: 250 });
        await expect.poll(async () => (await farba(page))?.x1 ?? 0, "nowa kreska").toBeGreaterThan(895);
      }
    });
  }
}

test("spacja puszczona przed myszą nie zamienia przesuwania w rysowanie", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  const znak = await narysujZnak(page);

  await chwyc(page, SPOSOBY_MYSZA[2], { x: 300, y: 450 });
  await page.mouse.move(350, 460, { steps: 5 });
  await page.keyboard.up("Space");
  await page.mouse.move(450, 480, { steps: 5 });
  await page.mouse.up();
  await oczekujZnaku(page, znak, 150, 30);
});

for (const sposob of SPOSOBY_MYSZA) {
  test(`${sposob.nazwa}: przesuwanie kończy się po puszczeniu poza oknem i po utracie fokusu`, async ({ page }) => {
    await otworzTablice(page);
    await wybierz(page, "Ołówek");
    const znak = await narysujZnak(page);
    if (sposob.lapka) await wybierz(page, "Łapka");

    // Puszczenie poza oknem, które przeglądarka zgłasza.
    await przesunMysza(page, sposob, { x: 1200, y: 300 }, { x: 1320, y: 350 });
    await page.mouse.move(500, 500, { steps: 5 });
    await dwieKlatki(page);
    await oczekujZnaku(page, znak, 120, 50, "po puszczeniu poza oknem");

    // Puszczenie, które nie dotarło: następny ruch przychodzi już bez wciśniętego przycisku.
    await chwyc(page, sposob, { x: 500, y: 400 });
    await page.mouse.move(400, 400, { steps: 5 });
    await oczekujZnaku(page, znak, 20, 50);
    const sesja = await page.context().newCDPSession(page);
    for (const x of [300, 200]) {
      await sesja.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 500, button: "none", buttons: 0 });
    }
    await dwieKlatki(page);
    await oczekujZnaku(page, znak, 20, 50, "po zgubionym puszczeniu");
    await pusc(page, sposob);

    // Utrata fokusu przez okno.
    await chwyc(page, sposob, { x: 500, y: 400 });
    await page.mouse.move(600, 400, { steps: 5 });
    await oczekujZnaku(page, znak, 120, 50);
    await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
    await page.mouse.move(800, 500, { steps: 5 });
    await dwieKlatki(page);
    await oczekujZnaku(page, znak, 120, 50, "po utracie fokusu");
    await pusc(page, sposob);
  });
}

test("drugi palec przerywa zaczętą kreskę, a palec, który został, przesuwa i nie rysuje", async ({ browser }) => {
  const kontekst = await browser.newContext({ hasTouch: true });
  const page = await kontekst.newPage();
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  const znak = await narysujZnak(page);
  const sesja = await kontekst.newCDPSession(page);
  const pierwszy = (x: number, y: number) => ({ id: 1, x, y });
  const drugi = (x: number, y: number) => ({ id: 2, x, y });

  await dotyk(sesja, "touchStart", pierwszy(200, 450));
  await dotyk(sesja, "touchMove", pierwszy(300, 450));
  await expect.poll(async () => (await farba(page))?.x0 ?? 0, "kreska pierwszym palcem").toBeLessThan(205);

  await dotyk(sesja, "touchStart", pierwszy(300, 450), drugi(500, 450));
  await oczekujZnaku(page, znak, 0, 0, "przerwana kreska znika");
  await dotyk(sesja, "touchMove", pierwszy(350, 480), drugi(550, 480));
  await oczekujZnaku(page, znak, 50, 30, "dwa palce");

  await dotyk(sesja, "touchEnd", drugi(550, 480)); // podniesiony tylko drugi palec
  await oczekujZnaku(page, znak, 50, 30, "po podniesieniu palca nie ma skoku");
  await dotyk(sesja, "touchMove", pierwszy(250, 500));
  await oczekujZnaku(page, znak, -50, 50, "jeden palec po dwóch");
  await dotyk(sesja, "touchEnd");
  await dwieKlatki(page);
  await oczekujZnaku(page, znak, -50, 50, "po podniesieniu palców");
  await kontekst.close();
});

test("kursor to otwarta dłoń, gdy można złapać tablicę, i zaciśnięta podczas przesuwania", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  const punkt = { x: 640, y: 360 };
  const kursor = () =>
    page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, punkt);
  const zwykly = await kursor();
  expect(zwykly).not.toMatch(/grab/);

  await page.keyboard.down("Space");
  await expect.poll(kursor, "trzymana spacja").toBe("grab");
  await page.mouse.down();
  await expect.poll(kursor, "spacja i przycisk").toBe("grabbing");
  await page.mouse.up();
  await expect.poll(kursor, "przycisk puszczony, spacja trzymana").toBe("grab");
  await page.keyboard.up("Space");
  await expect.poll(kursor, "spacja puszczona").toBe(zwykly);

  await page.mouse.down();
  await page.keyboard.down("Space");
  await dwieKlatki(page);
  expect(await kursor(), "spacja w trakcie kreski: tablicy nie można złapać").toBe(zwykly);
  await page.mouse.up();
  await expect.poll(kursor, "kreska skończona, spacja trzymana").toBe("grab");
  await page.keyboard.up("Space");

  await page.mouse.down({ button: "middle" });
  await expect.poll(kursor, "środkowy przycisk").toBe("grabbing");
  await page.mouse.up({ button: "middle" });
  await expect.poll(kursor, "środkowy puszczony").toBe(zwykly);

  await wybierz(page, "Łapka");
  await expect.poll(kursor, "wybrana Łapka").toBe("grab");
  await page.mouse.down();
  await expect.poll(kursor, "Łapka i przycisk").toBe("grabbing");
  await page.mouse.up();
  await expect.poll(kursor, "Łapka po puszczeniu").toBe("grab");
});

test("przy 2000 kresek na ekranie przesuwanie nie gubi klatek", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  const poczatki = Array.from({ length: 2000 }, (_, i) => ({ x: 200 + (i % 50) * 30, y: 150 + Math.floor(i / 50) * 20 }));
  await narysujFale(page, poczatki);
  await wybierz(page, "Łapka");
  const przed = await page.screenshot();

  await page.mouse.move(900, 500);
  await page.mouse.down();
  const przesuwanie = await mierzKlatki(page);
  for (let i = 1; i <= 120; i++) await page.mouse.move(900 + (i % 40) * 6, 500 + i);
  oczekujPlynnosci(await przesuwanie.zakoncz());
  await page.mouse.up();
  await dwieKlatki(page);
  expect((await page.screenshot()).equals(przed), "tablica się przesunęła").toBe(false);
});
