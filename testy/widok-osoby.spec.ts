/**
 * KRE-089: klik w osobę w panelu przenosi do tego, co ona widzi. KRE-090: „Wróć” oddaje widok sprzed skoku.
 * KRE-107: w małym oknie skok zwija listę osób. Tam, gdzie widok ma być z góry znany albo nieznany,
 * drugą osobę gra samo połączenie WebSocket, a gdzie ważne jest wysyłanie widoku przez klienta, druga przeglądarka.
 *
 * Z projektu ekranu testy zakładają przycisk „Przejdź do widoku: nick” w wierszu osoby, przycisk „Wróć” i grupę
 * „Przybliżenie”, która po powrocie przyjmuje fokus, bez nowych data-testid.
 */
import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  przygotujRozlaczenie,
  stan,
  wlasciciel,
  zapytaj,
  zaproszona,
} from "./dwie-osoby";
import { dodaj, Karta, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba } from "./konta";
import { farba, policzPiksele, POLE, type Wycinek } from "./piksele";
import { przejdzTabDo } from "./przyciski";
import { SERWER, sprzatajPoTestach } from "./serwer";
import {
  napisPrzyblizenia,
  otworzPanel,
  otworzTablice,
  panelPrzyblizenia,
  panelRysowania,
  pasekNarzedzi,
  poziomo,
  przeciagnij,
  przytrzymaj,
  wybierz,
  zamknijPanel,
} from "./tablica";
import { oczekujBrakuNachodzenia, oczekujWSrodku, ramka } from "./uklad";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const doWidoku = (page: Page, nick: string) =>
  obecnosc(page).getByRole("button", { name: `Przejdź do widoku: ${nick}`, exact: true });

const wroc = (page: Page) => page.getByRole("button", { name: "Wróć", exact: true });

const naglowekOsob = (page: Page) => obecnosc(page).getByRole("button", { name: /^Osoby/ });

/** W małym oknie lista startuje zwinięta i zwija się po każdym skoku. */
async function rozwinListe(page: Page) {
  if ((await naglowekOsob(page).getAttribute("aria-expanded")) === "false") await naglowekOsob(page).click();
}

/** Okno testu (1280×720) przy 100% w dziesiątych częściach jednostki, więc skok tam daje dokładnie 100% i ten róg. */
const widok = (x: number, y: number, temu = 0) => ({ typ: "widok", x, y, szerokosc: 12800, wysokosc: 7200, temu });

/** Otwiera nową tablicę i dołącza do niej drugą osobę, która nie jest przeglądarką i sama nie wysyła widoku. */
async function zGosciem(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  return dolaczGoscia(page);
}

async function dolaczGoscia(page: Page) {
  const tablica = page.url().split("/").pop()!;
  const { klucz } = await zapytaj(page, "POST", `/api/tablice/${tablica}/zaproszenia`, { osoby: 1 });
  const gosc = await nowaOsoba(SERWER);
  const dolaczenie = await fetch(`${SERWER}/api/dolaczenie`, {
    method: "POST",
    headers: { Origin: SERWER, Cookie: gosc.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ klucz }),
  });
  expect(dolaczenie.ok, `dołączenie: ${dolaczenie.status}`).toBe(true);
  const otworzKarte = () => Karta.otworz({ adres: SERWER, tablica }, gosc);
  return { nick: gosc.nick, karta: await otworzKarte(), otworzKarte };
}

/** Wysyła widok i czeka, aż dostanie go inna karta: bez tego serwer mógłby obsłużyć dwa połączenia w innej kolejności. */
async function popatrz(kto: Karta, inna: Karta, x: number, temu = 0) {
  const od = inna.odebrane.length;
  kto.wyslij(widok(x, 0, temu));
  await inna.czekaj("widok u innej karty", () => inna.odebrane.slice(od).find((w) => w.typ === "widok" && w.x === x));
}

/** Pionowa kreska, którą okno o rogu (x, y) widzi przy 100% na ekranie w x = `naEkranie`, od y = 250 do 450. */
const pionowa = (x: number, y: number, naEkranie: number) => ({
  id: randomUUID(),
  rodzaj: "kreska",
  x: x + naEkranie * 10,
  y: y + 2500,
  przesuniecia: Array.from({ length: 20 }, () => [0, 100, 500]),
  kolor: "#000000",
  grubosc: 40,
  krycie: 100,
});

/** Czeka, aż w wierszu ekranu y = 300 lewy brzeg kreski będzie w x = `cel`. */
async function oczekujKreskiW(page: Page, cel: number) {
  const brzeg = async () => (await farba(page, { x: 100, y: 300, width: 900, height: 1 }))?.x0 ?? -100;
  // Kreska ma 4 px, więc jej lewy brzeg leży 2 px przed środkiem.
  await expect.poll(async () => Math.abs((await brzeg()) - cel), `kreska w x = ${cel}`).toBeLessThanOrEqual(4);
}

/**
 * Klika przycisk i w każdej klatce czyta z płócien, gdzie w wierszu y = 300 zaczyna się kreska. Zwraca kolejne położenia
 * i czas od kliknięcia do dojścia w okolice `cel` (null, gdy nie doszła). Mierzy w stronie, bez czasu samego testu.
 */
async function klikajIMierz(page: Page, przycisk: Locator, cel: number) {
  await expect(przycisk).toBeVisible();
  await page.evaluate((cel) => {
    const kreska = () => {
      const poczatki = [...document.querySelectorAll("canvas")].map((plotno) => {
        const { data } = plotno.getContext("2d")!.getImageData(0, 300, plotno.width, 1);
        for (let x = 0; x < plotno.width; x++) if (data[4 * x + 3] > 200 && data[4 * x] < 100) return x;
        return Infinity;
      });
      return Math.min(...poczatki);
    };
    const okno = window as unknown as { skok: Promise<{ czas: number | null; polozenia: number[] }> };
    okno.skok = new Promise((koniec) => {
      addEventListener(
        "click",
        () => {
          const start = performance.now();
          const polozenia: number[] = [];
          const klatka = () => {
            const x = kreska();
            const czas = performance.now() - start;
            polozenia.push(x);
            if (Math.abs(x - cel) <= 3) koniec({ czas, polozenia });
            else if (czas > 3000) koniec({ czas: null, polozenia });
            else requestAnimationFrame(klatka);
          };
          requestAnimationFrame(klatka);
        },
        { capture: true, once: true },
      );
    });
  }, cel);
  await przycisk.click();
  return page.evaluate(() => (window as unknown as { skok: Promise<{ czas: number | null; polozenia: number[] }> }).skok);
}

test("klik w osobę przenosi płynnie do jej widoku w mniej niż pół sekundy", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  await karta.zapisz([dodaj(pionowa(0, 0, 900))]);
  await oczekujKreskiW(page, 900);
  karta.wyslij(widok(4000, 0));

  const { czas, polozenia } = await klikajIMierz(page, doWidoku(page, nick), 500);

  expect(czas, `kreska nie doszła na miejsce: ${polozenia.slice(-5)}`).not.toBeNull();
  expect(czas!).toBeLessThan(500);
  const posrednie = new Set(polozenia.filter((x) => x > 520 && x < 880));
  expect(posrednie.size, `położenia po drodze: ${[...posrednie]}`).toBeGreaterThanOrEqual(3);
  await oczekujKreskiW(page, 500);
  await expect(napisPrzyblizenia(page)).toHaveText("100%");
});

test("także z bardzo daleka skok trwa mniej niż pół sekundy", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  const [x, y] = [30_000_000, 20_000_000];
  await karta.zapisz([dodaj(pionowa(x, y, 500))]);
  karta.wyslij(widok(x, y));

  const { czas } = await klikajIMierz(page, doWidoku(page, nick), 500);

  expect(czas, "kreska z celu nie pojawiła się na miejscu").not.toBeNull();
  expect(czas!).toBeLessThan(500);
  await oczekujKreskiW(page, 500);
});

/** Czeka na kreskę o podanej długości ze środkiem w podanym punkcie, klikając w osobę, aż jej widok dojdzie. */
async function skoczDoKreski(
  page: Page,
  nick: string,
  { procent, srodek, dlugosc }: { procent: string; srodek: { x: number; y: number }; dlugosc: number },
) {
  const wycinek: Wycinek = { x: srodek.x - 120, y: srodek.y - 60, width: 240, height: 120 };
  await expect(async () => {
    await rozwinListe(page);
    await doWidoku(page, nick).click({ timeout: 2000 });
    await expect(napisPrzyblizenia(page)).toHaveText(procent, { timeout: 2000 });
    const kreska = await farba(page, wycinek);
    expect(kreska, "kreska na środku ekranu").not.toBeNull();
    const { x0, y0, x1, y1 } = kreska!;
    expect(Math.abs((x0 + x1) / 2 - srodek.x), "środek w poziomie").toBeLessThanOrEqual(4);
    expect(Math.abs((y0 + y1) / 2 - srodek.y), "środek w pionie").toBeLessThanOrEqual(4);
    expect(Math.abs(x1 - x0 - dlugosc), `długość ${x1 - x0}`).toBeLessThanOrEqual(8);
  }).toPass({ timeout: 20_000 });
}

test("między oknami różnej wielkości widać cały fragment drugiej osoby albo jego środek przy 50%", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  await ola.page.setViewportSize({ width: 1440, height: 900 });
  await ola.page.reload();
  await oczekujPolaczenia(ola.page);
  await wybierz(ola.page, "Ołówek");
  await przeciagnij(ola.page, { x: 620, y: 450 }, { x: 820, y: 450 });

  const kuba = await zaproszona(browser, ola);
  await kuba.page.setViewportSize({ width: 390, height: 844 });
  await kuba.page.reload();
  await oczekujPolaczenia(kuba.page);

  // Cały fragment Oli wymagałby na telefonie 27%, więc zostaje 50% i ten sam środek.
  await skoczDoKreski(kuba.page, ola.nick, { procent: "50%", srodek: { x: 195, y: 422 }, dlugosc: 100 });

  // Kuba odchodzi w inne miejsce przy 100% i rysuje na środku swojego ekranu.
  for (const prog of ["75%", "100%"]) {
    await kuba.page.getByRole("button", { name: "Przybliż" }).click();
    await expect(napisPrzyblizenia(kuba.page)).toHaveText(prog);
  }
  await wybierz(kuba.page, "Łapka");
  await przeciagnij(kuba.page, { x: 100, y: 700 }, { x: 100, y: 400 });
  await wybierz(kuba.page, "Ołówek");
  await przeciagnij(kuba.page, { x: 145, y: 422 }, { x: 245, y: 422 });

  // Cały telefon mieści się w oknie Oli przy 900 / 844, czyli 107%.
  await skoczDoKreski(ola.page, kuba.nick, { procent: "107%", srodek: { x: 720, y: 450 }, dlugosc: 110 });
});

test("klawiaturą: Enter i Spacja przenoszą, a fokus zostaje na osobie", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  await karta.zapisz([dodaj(pionowa(0, 0, 900))]);
  await oczekujKreskiW(page, 900);

  karta.wyslij(widok(4000, 0));
  await przejdzTabDo(page, doWidoku(page, nick));
  await page.keyboard.press("Enter");
  await oczekujKreskiW(page, 500);
  await expect(doWidoku(page, nick)).toBeFocused();

  karta.wyslij(widok(2000, 0));
  await expect(async () => {
    await page.keyboard.press("Space");
    await oczekujKreskiW(page, 700);
  }).toPass({ timeout: 20_000 });
  await expect(doWidoku(page, nick)).toBeFocused();
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true });

  test("stuknięcie w osobę przenosi do jej widoku", async ({ page }) => {
    const { nick, karta } = await zGosciem(page);
    await karta.zapisz([dodaj(pionowa(0, 0, 900))]);
    await oczekujKreskiW(page, 900);
    karta.wyslij(widok(4000, 0));

    await doWidoku(page, nick).tap();
    await oczekujKreskiW(page, 500);
  });
});

test("osoby o nieznanym widoku nie da się kliknąć, a ja nie jestem przyciskiem", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  const wiersze = obecnosc(page).getByRole("listitem");
  const przyciski = obecnosc(page).getByRole("button", { name: /^Przejdź do widoku/ });
  await expect(wiersze).toHaveCount(2);
  await expect(wiersze.filter({ hasText: nick })).toBeVisible();
  await expect(przyciski).toHaveCount(0);

  karta.wyslij(widok(4000, 0));
  await expect(doWidoku(page, nick)).toBeVisible();
  await expect(doWidoku(page, nick)).toHaveAttribute("title", `Przejdź do widoku: ${nick}`);
  await expect(przyciski, "tylko druga osoba").toHaveCount(1);
  // U właściciela w moim wierszu nie ma ani skoku, ani usuwania.
  await expect(wiersze.first()).toContainText("to Ty");
  await expect(wiersze.first().getByRole("button")).toHaveCount(0);
});

test("z kilku kart osoby wybierana jest ta, w której ostatnio coś zrobiła", async ({ page }) => {
  const { nick, karta, otworzKarte } = await zGosciem(page);
  await karta.zapisz([dodaj(pionowa(0, 0, 900))]);
  await oczekujKreskiW(page, 900);
  const druga = await otworzKarte();
  // Otwarte gniazdo to jeszcze nie wejście na tablicę: wcześniejszy widok przyszedłby w liście osób, a nie osobno.
  await druga.czekaj("wejście drugiej karty", () => druga.odebrane.find((w) => w.typ === "osoby"));

  const skoczI = (cel: number) =>
    expect(async () => {
      await doWidoku(page, nick).click({ timeout: 2000 });
      await oczekujKreskiW(page, cel);
    }).toPass({ timeout: 20_000 });

  await popatrz(karta, druga, 4000);
  await popatrz(druga, karta, 2000);
  await skoczI(700);

  await popatrz(karta, druga, 4000);
  await skoczI(500);

  // Widok przysłany później, ale po dawnym działaniu (na przykład po powrocie sieci), nie wygrywa.
  await popatrz(druga, karta, 1000, 600_000);
  // Zapis po widoku z tej samej karty: gdy kreska dojdzie do strony, doszedł też widok.
  await druga.zapisz([dodaj(pionowa(0, 0, 1200))]);
  await expect.poll(() => farba(page, { x: 780, y: 300, width: 40, height: 1 })).not.toBeNull();
  // Odchodzę w prawo, żeby droga do złego widoku (kreska w x = 800) nie prowadziła przez dobry (x = 500).
  await wybierz(page, "Łapka");
  await przeciagnij(page, { x: 300, y: 600 }, { x: 500, y: 600 });
  await oczekujKreskiW(page, 700);
  await doWidoku(page, nick).click();
  await oczekujKreskiW(page, 500);
});

test("skok w trakcie rysowania nie przerywa ani nie psuje mojej kreski", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  karta.wyslij(widok(40_000, 30_000));
  await expect(doWidoku(page, nick)).toBeVisible();
  await wybierz(page, "Ołówek");

  await przytrzymaj(page, { x: 300, y: 300 }, { x: 500, y: 300 });
  await doWidoku(page, nick).focus();
  await page.keyboard.press("Enter");
  await page.mouse.move(700, 300, { steps: 20 });
  await page.mouse.up();

  await oczekujKoloru(page, [0, 0, 0], poziomo(300, 320, 680, 60));
  await expect(napisPrzyblizenia(page)).toHaveText("100%");

  // Po puszczeniu ten sam przycisk już przenosi.
  await doWidoku(page, nick).click();
  await expect.poll(() => farba(page), "kreska została daleko od nowego widoku").toBeNull();
});

type ZeZdjeciem = { zdjecie: Uint8ClampedArray };

/** Zapamiętuje w stronie tablicę bez paneli. Kropki tła i kreska zdradzają przesunięcie i zmianę przybliżenia. */
const zapamietajZdjecie = (page: Page) =>
  policzPiksele(page, POLE, ({ data }) => void ((window as unknown as ZeZdjeciem).zdjecie = data));

/**
 * Liczba pikseli innych niż na zapamiętanym zdjęciu. Małe różnice jasności się nie liczą: obraz przesunięty z pamięci
 * i narysowany od nowa różnią się na brzegach kropek o kilka stopni.
 */
const inneNizNaZdjeciu = (page: Page) =>
  policzPiksele(page, POLE, ({ data }) => {
    const { zdjecie } = window as unknown as ZeZdjeciem;
    let ile = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ([0, 1, 2].some((k) => Math.abs(data[i + k] - zdjecie[i + k]) > 16)) ile++;
    }
    return ile;
  });

const oczekujZdjecia = (page: Page, opis: string) => expect.poll(() => inneNizNaZdjeciu(page), opis).toBe(0);

/** Odchodzi od początku tablicy na 125% i inne miejsce, z kreską w widoku, i robi zdjęcie tego, co widać. */
async function odejdzNaBok(page: Page, karta: Karta) {
  await karta.zapisz([dodaj(pionowa(0, 0, 600))]);
  await oczekujKreskiW(page, 600);
  await panelPrzyblizenia(page).getByRole("button", { name: "Przybliż" }).click();
  await expect(napisPrzyblizenia(page)).toHaveText("125%");
  await wybierz(page, "Łapka");
  await przeciagnij(page, { x: 300, y: 600 }, { x: 437, y: 563 });
  // Kursor i fokus poza tablicą i panelami, żeby nie zmieniały zdjęcia.
  await page.mouse.move(640, 700);
  await expect.poll(() => farba(page), "kreska w widoku przed skokiem").not.toBeNull();
  await zapamietajZdjecie(page);
}

test("„Wróć” widać dopiero po skoku, a oddaje dokładnie poprzednie miejsce i przybliżenie", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  await odejdzNaBok(page, karta);
  karta.wyslij(widok(40_000, 30_000));
  await expect(doWidoku(page, nick)).toBeVisible();
  await expect(wroc(page), "przed skokiem").toHaveCount(0);
  const przyblizanie = await ramka(panelPrzyblizenia(page));

  await doWidoku(page, nick).click();

  await expect(wroc(page)).toBeVisible();
  await expect(wroc(page)).toHaveAttribute("title", "Wróć do miejsca sprzed skoku");
  await expect(napisPrzyblizenia(page)).toHaveText("100%");
  await expect.poll(() => farba(page), "u celu jest pusto").toBeNull();
  expect(await ramka(panelPrzyblizenia(page)), "panel przybliżania nie przesuwa się").toEqual(przyblizanie);

  // Po skoku można się rozejrzeć, a powrót nadal prowadzi w to samo miejsce.
  await przeciagnij(page, { x: 600, y: 500 }, { x: 400, y: 300 });
  await expect(wroc(page)).toBeVisible();
  await wroc(page).click();

  await expect(wroc(page)).toHaveCount(0);
  await expect(napisPrzyblizenia(page)).toHaveText("125%");
  await oczekujZdjecia(page, "widok jak przed skokiem");
});

test("po skokach do dwóch osób „Wróć” prowadzi do miejsca sprzed pierwszego", async ({ page }) => {
  const pierwsza = await zGosciem(page);
  const druga = await dolaczGoscia(page);
  await odejdzNaBok(page, pierwsza.karta);
  const [x1, x2] = [40_000, 80_000];
  await pierwsza.karta.zapisz([dodaj(pionowa(x1, 0, 300)), dodaj(pionowa(x2, 0, 900))]);
  pierwsza.karta.wyslij(widok(x1, 0));
  druga.karta.wyslij(widok(x2, 0));

  await doWidoku(page, pierwsza.nick).click();
  await oczekujKreskiW(page, 300);
  await doWidoku(page, druga.nick).click();
  await oczekujKreskiW(page, 900);
  await wroc(page).click();

  await expect(wroc(page)).toHaveCount(0);
  await expect(napisPrzyblizenia(page)).toHaveText("125%");
  await oczekujZdjecia(page, "widok jak przed pierwszym skokiem");

  // Po powrocie następny skok zapamiętuje już nowe miejsce.
  await przeciagnij(page, { x: 600, y: 500 }, { x: 500, y: 450 });
  await page.mouse.move(640, 700);
  await expect.poll(() => inneNizNaZdjeciu(page), "widok przesunięty").toBeGreaterThan(0);
  await zapamietajZdjecie(page);
  await doWidoku(page, pierwsza.nick).click();
  await oczekujKreskiW(page, 300);
  await wroc(page).click();
  await oczekujZdjecia(page, "widok jak przed skokiem po powrocie");
});

test("„Wróć” przenosi tak samo płynnie jak skok", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  await karta.zapisz([dodaj(pionowa(0, 0, 900))]);
  await oczekujKreskiW(page, 900);
  karta.wyslij(widok(4000, 0));
  await doWidoku(page, nick).click();
  await oczekujKreskiW(page, 500);

  const { czas, polozenia } = await klikajIMierz(page, wroc(page), 900);

  expect(czas, `kreska nie wróciła na miejsce: ${polozenia.slice(-5)}`).not.toBeNull();
  expect(czas!).toBeLessThan(500);
  const posrednie = new Set(polozenia.filter((x) => x > 520 && x < 880));
  expect(posrednie.size, `położenia po drodze: ${[...posrednie]}`).toBeGreaterThanOrEqual(3);
});

test("„Wróć” działa klawiaturą, a fokus przechodzi na panel przybliżania", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  await karta.zapisz([dodaj(pionowa(0, 0, 900))]);
  await oczekujKreskiW(page, 900);
  karta.wyslij(widok(4000, 0));
  await expect(doWidoku(page, nick)).toBeVisible();
  const oddal = panelPrzyblizenia(page).getByRole("button", { name: "Oddal" });

  for (const klawisz of ["Enter", "Space"]) {
    await doWidoku(page, nick).focus();
    await page.keyboard.press("Enter");
    await oczekujKreskiW(page, 500);

    await przejdzTabDo(page, wroc(page));
    await page.keyboard.press("Tab");
    await expect(oddal, "„Wróć” stoi tuż przed „Oddal”").toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(wroc(page)).toBeFocused();
    await page.keyboard.press(klawisz);

    await oczekujKreskiW(page, 900);
    await expect(wroc(page)).toHaveCount(0);
    await expect(panelPrzyblizenia(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(oddal).toBeFocused();
  }
});

// Telefon pionowo i poziomo, niskie okna wokół progu 640 px oraz komputer.
const OKNA_Z_POWROTEM = [[320, 568], [390, 844], [600, 480], [640, 360], [667, 375], [1440, 900]];

test("„Wróć” mieści się w oknie i nie nachodzi na panele, także na telefonie", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  karta.wyslij(widok(4000, 0));
  await doWidoku(page, nick).click();

  for (const [width, height] of OKNA_Z_POWROTEM) {
    await page.setViewportSize({ width, height });
    await rozwinListe(page);
    await expect(doWidoku(page, nick)).toBeVisible();
    await otworzPanel(page);

    const okno = `okno ${width}×${height}`;
    oczekujWSrodku(await ramka(wroc(page)), { x: 0, y: 0, width, height }, `${okno}: „Wróć” w oknie`);
    const inne = {
      "pasek narzędzi": pasekNarzedzi(page),
      "panel rysowania": panelRysowania(page),
      "Osoby": obecnosc(page),
      "panel przybliżania": panelPrzyblizenia(page),
      "nagłówek": page.getByRole("heading", { name: "Tablica bez nazwy" }).locator(".."),
      "przycisk „Zaproś”": page.getByRole("button", { name: "Zaproś", exact: true }),
    };
    await oczekujBrakuNachodzenia(wroc(page), inne, `${okno}: „Wróć”`);
    await zamknijPanel(page);
  }
});

/** Gość patrzy w inne miejsce i ma kreskę na środku tego, co widzi. */
async function pokazKreske(page: Page, karta: Karta) {
  await karta.zapisz([dodaj(pionowa(4000, 0, 640))]);
  karta.wyslij(widok(4000, 0));
}

/** Kreska z `pokazKreske` leży na środku okna dopiero wtedy, gdy widzę to, co gość. */
async function oczekujWidokuGoscia(page: Page) {
  const { width, height } = page.viewportSize()!;
  const wycinek: Wycinek = { x: width / 2 - 60, y: height / 2 - 100, width: 120, height: 200 };
  await expect
    .poll(async () => {
      const kreska = await farba(page, wycinek);
      return kreska ? Math.abs((kreska.x0 + kreska.x1) / 2 - width / 2) : Infinity;
    }, "kreska gościa na środku ekranu")
    .toBeLessThanOrEqual(4);
}

/** Czy w tym miejscu okna palec trafiłby w panel osób, czy w płótno. */
const naSrodku = (page: Page) =>
  obecnosc(page).evaluate((panel) => {
    const element = document.elementFromPoint(innerWidth / 2, innerHeight / 2)!;
    if (panel.contains(element)) return "panel osób";
    // Płótna nie łapią wskaźnika, więc palec trafia w ich kontener.
    return element.querySelector(":scope > canvas") ? "płótno" : element.outerHTML.slice(0, 100);
  });

test.describe("mała i duża lista po skoku", () => {
  test.use({ hasTouch: true });

  test("390×844: stuknięcie w osobę zwija listę i odsłania środek tablicy", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { nick, karta } = await zGosciem(page);
    // Dopiero przy tylu osobach rozwinięta lista sięga środka ekranu.
    for (let i = 0; i < 7; i++) await dolaczGoscia(page);
    await pokazKreske(page, karta);
    await rozwinListe(page);
    await expect(obecnosc(page).getByRole("listitem")).toHaveCount(9);
    await expect(doWidoku(page, nick)).toBeVisible();
    expect(await naSrodku(page), "przed stuknięciem").toBe("panel osób");

    await doWidoku(page, nick).tap();

    await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "false");
    await oczekujWidokuGoscia(page);
    await expect.poll(() => naSrodku(page), "po przejściu").toBe("płótno");
  });

  test("844×390: stuknięcie w osobę zwija listę", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const { nick, karta } = await zGosciem(page);
    await pokazKreske(page, karta);
    await rozwinListe(page);

    await doWidoku(page, nick).tap();

    await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "false");
    await oczekujWidokuGoscia(page);
  });

  for (const [width, height] of [[820, 1180], [1440, 900]]) {
    test(`${width}×${height}: po kliknięciu osoby lista zostaje, a fokus jest na niej`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { nick, karta } = await zGosciem(page);
      await pokazKreske(page, karta);

      await doWidoku(page, nick).click();

      await oczekujWidokuGoscia(page);
      await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "true");
      await expect(doWidoku(page, nick)).toBeFocused();
    });
  }
});

test("klawiaturą w małym oknie: po przejściu fokus jest na „Osoby”, a Enter znowu rozwija", async ({ page }) => {
  const { nick, karta } = await zGosciem(page);
  await pokazKreske(page, karta);
  await expect(doWidoku(page, nick)).toBeVisible();
  // Okno maleje po otwarciu (jak przy obróceniu telefonu), więc lista jest jeszcze rozwinięta.
  await page.setViewportSize({ width: 390, height: 844 });
  await przejdzTabDo(page, doWidoku(page, nick));

  await page.keyboard.press("Enter");

  await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "false");
  await expect(naglowekOsob(page)).toBeFocused();
  await oczekujWidokuGoscia(page);
  await page.keyboard.press("Enter");
  await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "true");
  await expect(doWidoku(page, nick)).toBeVisible();
});

test("po zwinięciu przez skok nadal widać błąd usuwania i kartę rozłączenia", async ({ page }) => {
  const rozlacz = await przygotujRozlaczenie(page);
  await page.route(/\/czlonkowie\//, (zadanie) => zadanie.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  const { nick, karta } = await zGosciem(page);
  const usuwana = await dolaczGoscia(page);
  await pokazKreske(page, karta);
  await rozwinListe(page);
  const usun = obecnosc(page).getByRole("button", { name: `Usuń: ${usuwana.nick}`, exact: true });
  await usun.click();
  await usun.click();
  const blad = obecnosc(page).getByRole("alert").filter({ hasText: "Nie udało się usunąć osoby." });
  await expect(blad).toBeVisible();

  await doWidoku(page, nick).click();

  await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "false");
  await expect(blad).toBeInViewport({ ratio: 1 });
  await rozlacz();
  await expect(stan(page)).toHaveText("Rozłączono");
  await expect(obecnosc(page).getByRole("button", { name: "Połącz ponownie" })).toBeInViewport({ ratio: 1 });
  await expect(naglowekOsob(page)).toHaveAttribute("aria-expanded", "false");
});
