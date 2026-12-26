/**
 * KRE-088: kursory innych osób na tablicy: miejsce, kolor i nick, znikanie, wysyłanie tylko przy ruchu, płynność
 * i to, że kursor nie przeszkadza w pracy.
 *
 * Z projektu ekranu test zakłada data-testid="kursor" na strzałce kursora (SVG 20×24 px, ostrze w jej punkcie (2, 2)),
 * a nick w pastylce w kolorze osoby, 14 px w prawo i 18 px w dół od ostrza. Kursor znikający ma opuścić stronę.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  CZERWONY,
  oczekujKoloru,
  oczekujPolaczenia,
  obecnosc,
  przygotujRozlaczenie,
  stan,
  wlasciciel,
  zaproszona,
  zGosciem,
} from "./dwie-osoby";
import { Karta, zamykajKartyPoTestach } from "./karta";
import { CIASTECZKO } from "./konta";
import { mierzKlatki, narysuj2000Kresek, oczekujPlynnosci } from "./plynnosc";
import { SERWER, sprzatajPoTestach } from "./serwer";
import {
  dotyk,
  dwieKlatki,
  napisPrzyblizenia,
  otworzTablice,
  panelPrzyblizenia,
  przeciagnij,
  type Punkt,
  wybierz,
  wybierzWPanelu,
} from "./tablica";
import { liczZatwierdzenia } from "./zatwierdzenia";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła. Nagrywanie śladu samo gubi klatki i psułoby pomiar płynności.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000, trace: "off" });

const kursory = (page: Page) => page.getByTestId("kursor");

/** Punkty ekranu, na które wskazują ostrza widocznych kursorów. */
const ostrza = (page: Page) =>
  kursory(page).evaluateAll((strzalki) =>
    strzalki.map((strzalka) => {
      const { x, y } = strzalka.getBoundingClientRect();
      return { x: x + 2, y: y + 2 };
    }),
  );

/** Jest dokładnie jeden kursor i wskazuje ten punkt ekranu z dokładnością do piksela. */
async function oczekujKursora(page: Page, { x, y }: Punkt) {
  await expect
    .poll(
      async () => {
        const widoczne = await ostrza(page);
        if (widoczne.length !== 1) return `kursorów: ${widoczne.length}`;
        const [ostrze] = widoczne;
        return Math.abs(ostrze.x - x) <= 1 && Math.abs(ostrze.y - y) <= 1 ? "na miejscu" : `${ostrze.x},${ostrze.y}`;
      },
      { message: `kursor w ${x},${y}` },
    )
    .toBe("na miejscu");
}

/** Właściciel patrzy, a zaproszona osoba rusza kursorem. Oboje widzą już siebie w panelu. */
async function dwoje(browser: Browser, przygotuj?: (page: Page) => Promise<unknown>) {
  const ola = await wlasciciel(browser, {}, przygotuj);
  const kuba = await zaproszona(browser, ola);
  for (const { page } of [ola, kuba]) {
    await oczekujPolaczenia(page);
    await expect(obecnosc(page).getByRole("listitem")).toHaveCount(2);
  }
  return { ola, kuba };
}

/** Od tej chwili czas na stronie płynie tylko przez `page.clock.runFor`, więc kursor sam nie zniknie w połowie sprawdzania. */
async function zatrzymajZegar(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

test("druga osoba widzi mój kursor z nickiem w moim kolorze, we właściwym miejscu tablicy także po przesunięciu i przybliżeniu", async ({
  browser,
}) => {
  const { ola, kuba } = await dwoje(browser, (page) => page.clock.install());
  await zatrzymajZegar(ola.page);

  await kuba.page.mouse.move(500, 300);
  await oczekujKursora(ola.page, { x: 500, y: 300 });
  // Kółko przesuwa tablicę pod nieruchomą myszą, więc kursor wskazuje już inne miejsce tablicy.
  await kuba.page.mouse.wheel(100, 60);
  await oczekujKursora(ola.page, { x: 600, y: 360 });

  const kolor = await obecnosc(ola.page)
    .getByRole("listitem")
    .filter({ hasText: kuba.nick })
    .getByTestId("kolor-osoby")
    .evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g)!.map(Number) as [number, number, number]);
  // Środek strzałki i lewy odstęp pastylki, w którym nie ma liter.
  await oczekujKoloru(ola.page, kolor, [
    { x: 603, y: 368 },
    { x: 617, y: 388 },
  ]);
  const wPastylce = async () => {
    const napisy = await ola.page.getByText(kuba.nick, { exact: true }).all();
    const ramki = await Promise.all(napisy.map((napis) => napis.boundingBox()));
    return ramki.filter((r) => r && r.x >= 613 && r.x <= 625 && r.y >= 376 && r.y + r.height <= 400).length;
  };
  await expect.poll(wPastylce, { message: "nick pod strzałką z prawej" }).toBe(1);

  // Przyciski przybliżają wokół środka okna 1280×720. Strzałka zachowuje rozmiar na ekranie.
  const srodek = { x: 640, y: 360 };
  const naEkranie = (z: number) => ({ x: srodek.x + (600 - srodek.x) * z, y: srodek.y + (360 - srodek.y) * z });
  const przybliz = async (przycisk: "Przybliż" | "Oddal", procent: number) => {
    for (let i = 0; i < 6 && (await napisPrzyblizenia(ola.page).innerText()) !== `${procent}%`; i++) {
      await panelPrzyblizenia(ola.page).getByRole("button", { name: przycisk }).click();
    }
    await expect(napisPrzyblizenia(ola.page)).toHaveText(`${procent}%`);
    await ola.page.clock.runFor(50);
  };
  for (const [przycisk, procent] of [["Przybliż", 200], ["Oddal", 50]] as const) {
    await przybliz(przycisk, procent);
    await oczekujKursora(ola.page, naEkranie(procent / 100));
    const rozmiar = (await kursory(ola.page).boundingBox())!;
    expect(rozmiar.width, `szerokość strzałki przy ${procent}%`).toBeCloseTo(20, 0);
    expect(rozmiar.height, `wysokość strzałki przy ${procent}%`).toBeCloseTo(24, 0);
  }

  await ola.page.mouse.move(640, 360);
  await ola.page.mouse.wheel(-80, 50);
  await ola.page.clock.runFor(50);
  const po = naEkranie(0.5);
  await oczekujKursora(ola.page, { x: po.x + 80, y: po.y - 50 });
});

test("kursor znika po 10 sekundach bez ruchu, a następny ruch pokazuje go od razu", async ({ browser }) => {
  const { ola, kuba } = await dwoje(browser, (page) => page.clock.install());
  await zatrzymajZegar(ola.page);

  await kuba.page.mouse.move(500, 300);
  await oczekujKursora(ola.page, { x: 500, y: 300 });
  await ola.page.clock.runFor(9000);
  await expect(kursory(ola.page)).toHaveCount(1);

  // Czas liczy się od ostatniego ruchu, a nie od pojawienia się kursora.
  await kuba.page.mouse.move(520, 320);
  await oczekujKursora(ola.page, { x: 520, y: 320 });
  await ola.page.clock.runFor(9000);
  await expect(kursory(ola.page)).toHaveCount(1);
  await ola.page.clock.runFor(2000);
  await expect(kursory(ola.page)).toHaveCount(0);

  await kuba.page.mouse.move(700, 400);
  await oczekujKursora(ola.page, { x: 700, y: 400 });
});

test("kursor znika po wyjściu osoby", async ({ browser }) => {
  const { ola, kuba } = await dwoje(browser);
  await kuba.page.mouse.move(500, 300);
  await expect(kursory(ola.page)).toHaveCount(1);

  await kuba.page.close();

  await expect(kursory(ola.page)).toHaveCount(0);
});

test("kursor znika po utracie połączenia", async ({ browser }) => {
  let rozlacz = async () => {};
  const { ola, kuba } = await dwoje(browser, async (page) => {
    rozlacz = await przygotujRozlaczenie(page);
  });
  await kuba.page.mouse.move(500, 300);
  await expect(kursory(ola.page)).toHaveCount(1);

  await rozlacz();

  await expect(stan(ola.page)).toHaveText("Rozłączono");
  await expect(kursory(ola.page)).toHaveCount(0);
});

test("po skoku do widoku osoby jej kursor jest we właściwym miejscu ekranu", async ({ browser }) => {
  const widoki: number[] = [];
  const { ola, kuba } = await dwoje(browser, async (page) => {
    page.on("websocket", (ws) =>
      ws.on("framereceived", ({ payload }) => {
        const { typ, x } = JSON.parse(payload.toString());
        if (typ === "widok") widoki.push(x);
      }),
    );
    await page.clock.install();
  });
  await zatrzymajZegar(ola.page);
  await kuba.page.mouse.move(500, 300);
  await kuba.page.mouse.wheel(100, 60);
  await oczekujKursora(ola.page, { x: 600, y: 360 });
  await expect.poll(() => widoki.at(-1), { message: "widok po przesunięciu dotarł" }).toBe(1000);
  await ola.page.mouse.move(640, 360);
  await ola.page.mouse.wheel(-300, -200);
  await ola.page.clock.runFor(100);
  await oczekujKursora(ola.page, { x: 900, y: 560 });

  await obecnosc(ola.page).getByRole("button", { name: `Przejdź do widoku: ${kuba.nick}` }).click();
  await ola.page.clock.runFor(3000);

  // Okna mają ten sam rozmiar, więc po skoku widzę to samo miejsce pod tym samym punktem ekranu.
  await oczekujKursora(ola.page, { x: 500, y: 300 });
});

test("kursor osoby, która skoczyła na drugi koniec tablicy, jest tam we właściwym miejscu i dalej idzie za nią", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  karta.wyslij({ typ: "kursor", x: 5000, y: 3000 });
  await oczekujKursora(page, { x: 500, y: 300 });

  const [x, y] = [100_000_000, -100_000_000];
  karta.wyslij({ typ: "widok", x, y, szerokosc: 12800, wysokosc: 7200, temu: 0 }); // całe okno testu przy 100%
  karta.wyslij({ typ: "kursor", x: x + 5000, y: y + 3000 });
  await expect(kursory(page), "kursor odszedł z ekranu").not.toBeInViewport();
  await obecnosc(page).getByRole("button", { name: `Przejdź do widoku: ${nick}` }).click();
  await oczekujKursora(page, { x: 500, y: 300 });

  karta.wyslij({ typ: "kursor", x: x + 7000, y: y + 4000 });
  await oczekujKursora(page, { x: 700, y: 400 });
});

/** Lista miejsc, które strona wysyła jako swój kursor. Dopisuje się sama. */
function podsluchajKursor(page: Page): Punkt[] {
  const miejsca: Punkt[] = [];
  page.on("websocket", (ws) =>
    ws.on("framesent", ({ payload }) => {
      const { typ, x, y } = JSON.parse(payload.toString());
      if (typ === "kursor") miejsca.push({ x, y });
    }),
  );
  return miejsca;
}

test("karta wysyła kursor po ruchu myszy, a nieruszana go nie wysyła", async ({ page }) => {
  const wyslane = podsluchajKursor(page);
  await page.clock.install();
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await zatrzymajZegar(page);
  expect(wyslane, "przed pierwszym ruchem").toHaveLength(0);

  await page.mouse.move(500, 300);
  await expect.poll(() => wyslane.length, { message: "po ruchu myszy" }).toBe(1);

  await page.setViewportSize({ width: 1100, height: 700 });
  // Mniej niż 30 sekund ciszy, po których tablica uznałaby połączenie za zerwane.
  await page.clock.runFor(25_000);
  expect(wyslane, "bez dalszego ruchu").toHaveLength(1);
});

test.describe("na ekranie dotykowym", () => {
  test.use({ hasTouch: true });

  test("palce, które ciągną tablicę, wskazują cały czas to samo jej miejsce", async ({ page }) => {
    const wyslane = podsluchajKursor(page);
    await page.clock.install();
    await otworzTablice(page);
    await oczekujPolaczenia(page);
    await wybierz(page, "Łapka");
    await zatrzymajZegar(page);
    const ekran = await page.context().newCDPSession(page);
    const palec = (id: number, x: number, y = 300) => ({ id, x, y });
    // Po każdym kroku mija odstęp wysyłania, więc żadne miejsce nie ginie w ograniczeniu tempa.
    const krok = async (typ: "touchStart" | "touchMove" | "touchEnd", ...palce: ReturnType<typeof palec>[]) => {
      await dotyk(ekran, typ, ...palce);
      await page.clock.runFor(150);
    };
    const poMyszy = { x: 6400, y: 3600 }; // `wybierz` odstawia mysz na środek okna
    const oczekujMiejsc = (miejsca: Punkt[], opis: string) =>
      expect.poll(() => wyslane, { message: opis }).toEqual([poMyszy, ...miejsca]);

    // Przy 100% piksel to dziesięć jednostek zapisu, a lewy górny róg okna to początek tablicy.
    await krok("touchStart", palec(1, 400));
    for (const przesuniecie of [40, 60, 120, 130, 200, 260]) await krok("touchMove", palec(1, 400 + przesuniecie));
    await krok("touchEnd");
    // Następny gest zaczyna się gdzie indziej. Gdy jego miejsce dojdzie, wszystkie wcześniejsze już są na liście.
    await krok("touchStart", palec(1, 560, 400));
    await oczekujMiejsc([{ x: 4000, y: 3000 }, { x: 3000, y: 4000 }], "jeden palec");

    // Rozsuwanie nierównymi krokami przybliża do 200% i przesuwa tablicę. Palce zostają na jednej poziomej linii, bo zajęta
    // przeglądarka dostarcza czasem ich ruch osobno, a przechylona linia zmieniłaby na chwilę miejsce pod palcem.
    await krok("touchStart", palec(1, 560, 400), palec(2, 660, 400));
    await krok("touchMove", palec(1, 530, 400), palec(2, 650, 400));
    await krok("touchMove", palec(1, 500, 400), palec(2, 700, 400));
    await expect(napisPrzyblizenia(page)).toHaveText("200%");
    // Po podniesieniu pierwszego palca tablicę ciągnie drugi i to on wskazuje miejsce.
    await krok("touchEnd", palec(1, 500, 400));
    await krok("touchMove", palec(2, 770, 400));
    await krok("touchMove", palec(2, 780, 430));
    await krok("touchEnd");
    await krok("touchStart", palec(1, 780, 530));
    await oczekujMiejsc(
      [{ x: 4000, y: 3000 }, { x: 3000, y: 4000 }, { x: 4000, y: 4000 }, { x: 4000, y: 4500 }],
      "dwa palce",
    );
    await krok("touchEnd");
  });
});

test("cudzy kursor nie przeszkadza w rysowaniu ani klikaniu i leży pod panelami", async ({ browser }) => {
  const { ola, kuba } = await dwoje(browser, (page) => page.clock.install());
  await zatrzymajZegar(ola.page);
  await kuba.page.mouse.move(500, 300);
  await oczekujKursora(ola.page, { x: 500, y: 300 });

  // Zegar stoi, więc po każdym działaniu popychamy go o kilka klatek.
  await wybierzWPaneluPrzyStojacymZegarze(ola.page);
  // Kreska zaczyna się na pastylce cudzego kursora i przechodzi przez ostrze drugiej.
  await przeciagnij(ola.page, { x: 517, y: 328 }, { x: 500, y: 300 }, { x: 400, y: 300 });
  await ola.page.clock.runFor(100);
  await oczekujKoloru(ola.page, CZERWONY, [{ x: 450, y: 300 }]);
  await oczekujKoloru(kuba.page, CZERWONY, [{ x: 450, y: 300 }]);

  // Po przesunięciu widoku kursor wypada na przycisk „Przybliż”.
  const przycisk = panelPrzyblizenia(ola.page).getByRole("button", { name: "Przybliż" });
  const r = (await przycisk.boundingBox())!;
  const cel = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  await ola.page.mouse.move(640, 360);
  await ola.page.mouse.wheel(500 - cel.x, 300 - cel.y);
  await ola.page.clock.runFor(100);
  await oczekujKursora(ola.page, cel);
  expect(
    await przycisk.evaluate((p, { x, y }) => p.contains(document.elementFromPoint(x, y)), cel),
    "przycisk leży nad kursorem",
  ).toBe(true);
  await przycisk.click();
  await expect(napisPrzyblizenia(ola.page)).toHaveText("125%");
});

/** Wybiera czerwony ołówek na stronie, której zegar stoi. */
async function wybierzWPaneluPrzyStojacymZegarze(page: Page) {
  await page.clock.resume();
  await wybierzWPanelu(page, "Ołówek", "Czerwony");
  await zatrzymajZegar(page);
}

test("dziesięć ruszających się kursorów nie psuje płynności i nie odświeża paneli", async ({ browser }) => {
  let zatwierdzenia = async () => 0;
  const { ola, kuba } = await dwoje(browser, async (page) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    zatwierdzenia = await liczZatwierdzenia(page);
  });
  const { page } = ola;
  expect(await zatwierdzenia(), "licznik renderowań nie działa").toBeGreaterThan(0);

  await wybierz(page, "Ołówek");
  await narysuj2000Kresek(page);
  await expect(page.getByRole("button", { name: "Cofnij", exact: true })).toBeEnabled();

  // Dziesięć kart jednej osoby: każda ma swój kursor.
  const ciasteczko = (await kuba.page.context().cookies()).find((c) => c.name === CIASTECZKO)!;
  await kuba.page.close();
  const karty = await Promise.all(
    Array.from({ length: 10 }, () =>
      Karta.otworz({ adres: SERWER, tablica: ola.id }, { cookie: `${CIASTECZKO}=${ciasteczko.value}` }),
    ),
  );
  await expect(obecnosc(page).getByRole("listitem")).toHaveCount(2);
  // Współrzędne tablicy są w dziesiątych częściach jednostki, a przy 100% jednostka to piksel.
  const ruch = (krok: number) =>
    karty.forEach((karta, i) =>
      karta.wyslij({ typ: "kursor", x: (300 + i * 130 + krok * 5) * 10, y: (250 + i * 60 + (krok % 7) * 10) * 10 }),
    );
  ruch(0);
  await expect(kursory(page)).toHaveCount(10);
  await dwieKlatki(page);

  const przed = await zatwierdzenia();
  const pomiar = await mierzKlatki(page);
  for (let krok = 1; krok <= 20; krok++) {
    ruch(krok);
    // Następne miejsca po ośmiu klatkach. Częściej nie można: wszystkie karty należą do jednej osoby, a serwer liczy
    // limit wiadomości dla osoby.
    for (let i = 0; i < 4; i++) await dwieKlatki(page);
  }

  await expect(kursory(page)).toHaveCount(10);
  await expect
    .poll(async () => (await ostrza(page)).some(({ x, y }) => Math.abs(x - 400) <= 1 && Math.abs(y - 310) <= 1), {
      message: "pierwszy kursor na ostatnim miejscu",
    })
    .toBe(true);
  expect(await zatwierdzenia(), "renderowania Reacta od ruchu kursorów").toBe(przed);
  // Na końcu, bo długi odczyt śladu wstrzymuje też test, a serwer rozłącza wtedy jego karty.
  oczekujPlynnosci(await pomiar.zakoncz());
});

test("własna mysz wysyłająca kursor nie odświeża paneli, a druga osoba go widzi", async ({ browser }) => {
  let zatwierdzenia = async () => 0;
  const { ola, kuba } = await dwoje(browser, async (page) => {
    zatwierdzenia = await liczZatwierdzenia(page);
  });
  // Widok drugiej osoby dochodzi osobno od listy osób i raz odświeża panel: jej wiersz staje się przyciskiem.
  await expect(obecnosc(ola.page).getByRole("button", { name: `Przejdź do widoku: ${kuba.nick}` })).toBeVisible();
  await dwieKlatki(ola.page);
  const przed = await zatwierdzenia();
  expect(przed, "licznik renderowań nie działa").toBeGreaterThan(0);

  await ola.page.mouse.move(300, 300);
  await ola.page.mouse.move(700, 450, { steps: 40 });

  await oczekujKursora(kuba.page, { x: 700, y: 450 });
  expect(await zatwierdzenia(), "renderowania Reacta od ruchu myszy").toBe(przed);
});
