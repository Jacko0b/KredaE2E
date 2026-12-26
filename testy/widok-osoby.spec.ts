/**
 * KRE-089: klik w osobę w panelu przenosi do tego, co ona widzi. Tam, gdzie widok ma być z góry znany albo nieznany,
 * drugą osobę gra samo połączenie WebSocket, a gdzie ważne jest wysyłanie widoku przez klienta, druga przeglądarka.
 *
 * Z projektu ekranu testy zakładają przycisk „Przejdź do widoku: nick” w wierszu osoby, bez nowych data-testid.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { obecnosc, oczekujKoloru, oczekujPolaczenia, wlasciciel, zapytaj, zaproszona } from "./dwie-osoby";
import { dodaj, Karta, zamykajKartyPoTestach } from "./karta";
import { nowaOsoba } from "./konta";
import { farba, type Wycinek } from "./piksele";
import { przejdzTabDo } from "./przyciski";
import { SERWER, sprzatajPoTestach } from "./serwer";
import { napisPrzyblizenia, otworzTablice, poziomo, przeciagnij, przytrzymaj, wybierz } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const doWidoku = (page: Page, nick: string) =>
  obecnosc(page).getByRole("button", { name: `Przejdź do widoku: ${nick}`, exact: true });

/** Okno testu (1280×720) przy 100% w dziesiątych częściach jednostki, więc skok tam daje dokładnie 100% i ten róg. */
const widok = (x: number, y: number, temu = 0) => ({ typ: "widok", x, y, szerokosc: 12800, wysokosc: 7200, temu });

/** Otwiera nową tablicę i dołącza do niej drugą osobę, która nie jest przeglądarką i sama nie wysyła widoku. */
async function zGosciem(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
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
async function klikajIMierz(page: Page, nick: string, cel: number) {
  const przycisk = doWidoku(page, nick);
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

  const { czas, polozenia } = await klikajIMierz(page, nick, 500);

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

  const { czas } = await klikajIMierz(page, nick, 500);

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
  await obecnosc(kuba.page).getByRole("button", { name: /^Osoby/ }).click();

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
