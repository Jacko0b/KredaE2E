/**
 * KRE-140: linia i strzałka w narzędziu „Kształty”, sprawdzane po pikselach i po wiadomościach do serwera.
 *
 * Z projektu ekranu test zakłada: w panelu „Rodzaj i wygląd kształtu” przyciski „Linia”, „Strzałka”, „Strzałka z grotem
 * na początku” i „Strzałka z dwoma grotami”, a w panelu „Zaznaczenie” grupę „Groty” z przyciskami „Bez grotu”, „Grot na
 * końcu”, „Grot na początku” i „Groty na obu końcach” (aria-pressed). Uchwyty końców są na płótnie, 8 px za końcem na
 * przedłużeniu linii. Grot ma długość i szerokość 3 × grubość + 6, a jego czubek leży w punkcie końcowym. Element na
 * serwerze to `rodzaj: "strzalka"` z polami x, y, dx, dy, groty ("brak" | "poczatek" | "koniec" | "oba"), kolor, grubosc
 * i krycie. Nowych data-testid nie trzeba.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { bezKursorow, type Kolor, oczekujKoloru, oczekujPolaczenia, oczekujPustki, wlasciciel, zaproszona } from "./dwie-osoby";
import { dodaj, idElementow, Karta, zamykajKartyPoTestach } from "./karta";
import { tablicaZOsobami } from "./konta";
import {
  oczekujObrysu,
  otworzPanelKsztaltow,
  panelKsztaltow,
  wybierzKsztalt,
  wyslaneZmiany,
  zamknijPanelKsztaltow,
} from "./ksztalty";
import { farba, type Prostokat, type Wycinek } from "./piksele";
import { oczekujBezRamki, ramkaZaznaczenia } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import { dwieKlatki, otworzTablice, przeciagnij, przytrzymaj, type Punkt, wybierz } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];

const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });
const zaznaczenie = (page: Page) => page.getByRole("group", { name: "Zaznaczenie", exact: true });
const groty = (page: Page) => zaznaczenie(page).getByRole("group", { name: "Groty" });
const grot = (page: Page, nazwa: string) => groty(page).getByRole("button", { name: nazwa, exact: true });
const NAZWY_GROTOW = ["Bez grotu", "Grot na końcu", "Grot na początku", "Groty na obu końcach"];

async function oczekujWcisnietego(page: Page, wcisniety: string | null) {
  for (const nazwa of NAZWY_GROTOW) await expect(grot(page, nazwa), nazwa).toHaveAttribute("aria-pressed", `${nazwa === wcisniety}`);
}

/** Otwiera tablicę i ustawia grubość 6, przy której grot ma 24 px długości i szerokości. */
async function tablica(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
  await ustawGrubosc(page, 6);
}

async function ustawGrubosc(page: Page, grubosc: number) {
  await otworzPanelKsztaltow(page);
  await panelKsztaltow(page).getByRole("slider", { name: "Grubość obrysu" }).fill(`${grubosc}`);
  await zamknijPanelKsztaltow(page);
}

async function odznacz(page: Page) {
  await page.keyboard.press("Escape");
  await expect(zaznaczenie(page)).toBeHidden();
  await oczekujBezRamki(page);
}

async function zaznacz(page: Page, { x, y }: Punkt) {
  await wybierz(page, "Zaznaczanie");
  await page.mouse.click(x, y);
  await expect(zaznaczenie(page)).toBeVisible();
}

const obrys = (x0: number, y0: number, x1: number, y1: number): Prostokat => ({ x0, y0, x1, y1 });
/** Dokładniej niż domyślnie, bo grot różni się od zwykłego końca linii o kilka pikseli. */
const oczekujDokladnie = (page: Page, o: Prostokat, opis: string, wycinek?: Wycinek) => oczekujObrysu(page, o, opis, wycinek, 2);

// Poziome elementy od x = 200 do x = 400: czubek grotu stoi w końcu, a zaokrąglony koniec bez grotu wystaje o pół grubości.
const WARIANTY = [
  { nazwa: "Linia", poczatek: false, koniec: false },
  { nazwa: "Strzałka", poczatek: false, koniec: true },
  { nazwa: "Strzałka z grotem na początku", poczatek: true, koniec: false },
  { nazwa: "Strzałka z dwoma grotami", poczatek: true, koniec: true },
];

/** Skrzydła grotów widać 8 px od linii, 20 px od czubka, tylko na tych końcach, które mają grot. */
async function oczekujGrotow(page: Page, y: number, poczatek: boolean, koniec: boolean) {
  for (const [x, jest] of [[220, poczatek], [380, koniec]] as const) {
    const skrzydla = [{ x, y: y - 8 }, { x, y: y + 8 }];
    if (jest) await oczekujKoloru(page, CZARNY, skrzydla);
    else await oczekujPustki(page, skrzydla);
  }
  await oczekujKoloru(page, CZARNY, [{ x: 220, y }, { x: 300, y }, { x: 370, y }]);
}

for (const { nazwa, poczatek, koniec } of WARIANTY) {
  test(`${nazwa}: przeciągnięcie rysuje od naciśnięcia do puszczenia z grotem na wybranym końcu`, async ({ page }) => {
    await tablica(page);
    await wybierzKsztalt(page, nazwa);
    await przeciagnij(page, { x: 200, y: 200 }, { x: 400, y: 200 });
    await oczekujGrotow(page, 200, poczatek, koniec);
    const pol = poczatek || koniec ? 12 : 3;
    await oczekujDokladnie(page, obrys(poczatek ? 200 : 197, 200 - pol, koniec ? 400 : 403, 200 + pol), nazwa);
  });
}

test("narysowana w lewo ma grot w miejscu puszczenia, a Shift prostuje co 45 stopni, także wciśnięty w trakcie", async ({
  page,
}) => {
  await tablica(page);
  await wybierzKsztalt(page, "Strzałka");
  await przeciagnij(page, { x: 400, y: 200 }, { x: 200, y: 200 });
  await oczekujGrotow(page, 200, true, false);

  // Ukośnie: prawie 41 stopni staje się 45, a koniec to rzut wskaźnika na ten kierunek, czyli (640, 440).
  await wybierzKsztalt(page, "Linia");
  const skos: Wycinek = { x: 460, y: 260, width: 300, height: 250 };
  await przytrzymaj(page, { x: 500, y: 300 }, { x: 650, y: 430 });
  await oczekujDokladnie(page, obrys(497, 297, 653, 433), "bez Shifta", skos);
  await page.keyboard.down("Shift");
  await oczekujDokladnie(page, obrys(497, 297, 643, 443), "z Shiftem", skos);
  await page.keyboard.up("Shift");
  await oczekujDokladnie(page, obrys(497, 297, 653, 433), "Shift puszczony", skos);
  await page.keyboard.down("Shift");
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await oczekujDokladnie(page, obrys(497, 297, 643, 443), "zapisana prosto", skos);
});

test("samo kliknięcie i powrót do początku nie dodają elementu", async ({ page }) => {
  const wyslane = wyslaneZmiany(page);
  await tablica(page);
  for (const { nazwa } of WARIANTY) {
    await wybierzKsztalt(page, nazwa);
    await page.mouse.click(300, 300);
    await przeciagnij(page, { x: 400, y: 300 }, { x: 402, y: 302 });
    await przeciagnij(page, { x: 500, y: 300 }, { x: 650, y: 400 }, { x: 501, y: 301 });
  }
  await dwieKlatki(page);
  expect(await farba(page)).toBeNull();
  await expect(cofnij(page)).toBeDisabled();
  expect(wyslane.zmiany).toEqual([]);

  await przeciagnij(page, { x: 200, y: 200 }, { x: 400, y: 200 });
  await expect(cofnij(page)).toBeEnabled();
  expect(wyslane.zmiany.map((w) => w.zmiany.map((z) => z.element?.rodzaj))).toEqual([["strzalka"]]);
});

test("zaznaczona strzałka ma dwa uchwyty, przeciągnięcie końca zostawia drugi w miejscu, a „Cofnij” oddaje położenie", async ({
  page,
}) => {
  await tablica(page);
  await wybierzKsztalt(page, "Strzałka");
  await przeciagnij(page, { x: 200, y: 200 }, { x: 400, y: 200 });
  const pierwotny = obrys(197, 188, 400, 212);
  await oczekujDokladnie(page, pierwotny, "narysowana");
  await zaznacz(page, { x: 300, y: 200 });

  // Pomarańczowe są tylko kółka za końcami. Ramka wokół grotu byłaby wyższa i szersza.
  await expect
    .poll(async () => {
      const r = await ramkaZaznaczenia(page);
      if (!r) return "nie ma uchwytów";
      const dobre = r.x0 >= 183 && r.x0 <= 189 && r.x1 >= 411 && r.x1 <= 417 && r.y0 >= 192 && r.y1 <= 208;
      return dobre ? "dwa uchwyty" : JSON.stringify(r);
    })
    .toBe("dwa uchwyty");

  // Koniec przesuwa się o drogę wskaźnika: z (400, 200) na (400, 350).
  await przeciagnij(page, { x: 408, y: 200 }, { x: 408, y: 350 });
  await odznacz(page);
  await oczekujDokladnie(page, obrys(197, 197, 400, 350), "przeciągnięty koniec, początek w miejscu");
  await oczekujKoloru(page, CZARNY, [{ x: 220, y: 215 }, { x: 300, y: 275 }, { x: 386, y: 346 }, { x: 392, y: 338 }]);
  await oczekujPustki(page, [{ x: 300, y: 200 }]);

  await cofnij(page).click();
  await oczekujDokladnie(page, pierwotny, "po „Cofnij”");

  // Teraz początek: z (200, 200) na (200, 300). Grot zostaje w (400, 200).
  await zaznacz(page, { x: 300, y: 200 });
  await przeciagnij(page, { x: 192, y: 200 }, { x: 192, y: 300 });
  await odznacz(page);
  await oczekujKoloru(page, CZARNY, [{ x: 220, y: 290 }, { x: 300, y: 250 }]);
  await oczekujPustki(page, [{ x: 220, y: 200 }]);
  await expect.poll(async () => Math.abs((await farba(page))!.x1 - 400), "czubek w miejscu").toBeLessThanOrEqual(2);
  await cofnij(page).click();
  await oczekujDokladnie(page, pierwotny, "po drugim „Cofnij”");

  // Z Shiftem kierunek od drugiego końca to 45 stopni, więc koniec trafia w (390, 390).
  await zaznacz(page, { x: 300, y: 200 });
  await page.keyboard.down("Shift");
  await przeciagnij(page, { x: 408, y: 200 }, { x: 408, y: 380 });
  await page.keyboard.up("Shift");
  await odznacz(page);
  await oczekujDokladnie(page, obrys(197, 197, 390, 390), "koniec wyprostowany Shiftem");
});

test("strzałkę da się przesunąć razem z innymi elementami, powielić, zmazać gumką i cofnąć", async ({ page }) => {
  await tablica(page);
  await wybierzKsztalt(page, "Strzałka");
  await przeciagnij(page, { x: 200, y: 200 }, { x: 400, y: 200 });
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 200, y: 260 }, { x: 400, y: 260 });
  await oczekujKoloru(page, CZARNY, [{ x: 300, y: 260 }]);

  await wybierz(page, "Zaznaczanie");
  await page.keyboard.press("Control+a");
  await expect(zaznaczenie(page)).toBeVisible();
  await expect(groty(page), "wśród zaznaczonych jest kreska").toBeHidden();
  await przeciagnij(page, { x: 300, y: 200 }, { x: 600, y: 300 });
  await odznacz(page);
  await oczekujKoloru(page, CZARNY, [{ x: 600, y: 300 }, { x: 600, y: 360 }, { x: 680, y: 292 }, { x: 680, y: 308 }]);
  await oczekujPustki(page, [{ x: 300, y: 200 }, { x: 380, y: 192 }, { x: 300, y: 260 }]);

  // Sama strzałka, powielona 24 px w prawo i w dół. Kreskę najpierw usuwamy.
  await zaznacz(page, { x: 600, y: 360 });
  await page.keyboard.press("Delete");
  const sama = obrys(497, 288, 700, 312);
  await oczekujDokladnie(page, sama, "strzałka po przesunięciu");
  await zaznacz(page, { x: 600, y: 300 });
  await zaznaczenie(page).getByRole("button", { name: "Powiel", exact: true }).click();
  await odznacz(page);
  const zKopia = obrys(497, 288, 724, 336);
  await oczekujDokladnie(page, zKopia, "z kopią");

  // Gumka przecina tylko kopię.
  await wybierz(page, "Gumka");
  await przeciagnij(page, { x: 560, y: 350 }, { x: 560, y: 324 });
  await page.mouse.move(100, 650);
  await oczekujDokladnie(page, sama, "po zmazaniu kopii");
  await cofnij(page).click();
  await oczekujDokladnie(page, zKopia, "cofnięte zmazanie");
});

test("grot zmienia się przy zaznaczonej strzałce, także kilku naraz, a druga osoba widzi to samo", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await ustawGrubosc(ola.page, 6);
  await wybierzKsztalt(ola.page, "Linia");
  await przeciagnij(ola.page, { x: 200, y: 200 }, { x: 400, y: 200 });
  await oczekujGrotow(kuba.page, 200, false, false);

  await zaznacz(ola.page, { x: 300, y: 200 });
  await oczekujWcisnietego(ola.page, "Bez grotu");
  const kroki: [string, boolean, boolean][] = [
    ["Groty na obu końcach", true, true],
    ["Grot na początku", true, false],
    ["Grot na końcu", false, true],
  ];
  for (const [nazwa, poczatek, koniec] of kroki) {
    await grot(ola.page, nazwa).click();
    await oczekujWcisnietego(ola.page, nazwa); // zaznaczenie zostaje
    await oczekujGrotow(kuba.page, 200, poczatek, koniec);
  }
  await cofnij(ola.page).click();
  await oczekujGrotow(kuba.page, 200, true, false);
  await odznacz(ola.page);

  // Dwie strzałki z różnymi grotami: jeden klik zmienia obie, a jedno „Cofnij” oddaje obie.
  await wybierzKsztalt(ola.page, "Strzałka");
  await przeciagnij(ola.page, { x: 200, y: 300 }, { x: 400, y: 300 });
  await oczekujGrotow(kuba.page, 300, false, true);
  await wybierz(ola.page, "Zaznaczanie");
  await ola.page.keyboard.press("Control+a");
  await oczekujWcisnietego(ola.page, null);
  await grot(ola.page, "Groty na obu końcach").click();
  for (const y of [200, 300]) await oczekujGrotow(kuba.page, y, true, true);
  await cofnij(ola.page).click();
  await oczekujGrotow(kuba.page, 200, true, false);
  await oczekujGrotow(kuba.page, 300, false, true);
});

test("druga osoba widzi przesuniętą strzałkę, a po grocie w starym miejscu nic nie zostaje", async ({ browser }) => {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  // Grubość 20: grot ma 66 px, więc wystaje daleko poza linię.
  await ustawGrubosc(ola.page, 20);
  await wybierzKsztalt(ola.page, "Strzałka z dwoma grotami");
  await przeciagnij(ola.page, { x: 200, y: 200 }, { x: 500, y: 200 });
  await oczekujDokladnie(kuba.page, obrys(200, 167, 500, 233), "u drugiej osoby");

  await zaznacz(ola.page, { x: 350, y: 200 });
  await przeciagnij(ola.page, { x: 350, y: 200 }, { x: 650, y: 400 });
  await odznacz(ola.page);
  const po = obrys(500, 367, 800, 433);
  for (const { page } of [ola, kuba]) await oczekujDokladnie(page, po, "po przesunięciu tylko nowe miejsce");
  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujPolaczenia(page);
    await oczekujDokladnie(page, po, "po odświeżeniu");
  }
});

test("serwer przyjmuje strzałkę, liczy grot do kawałków i odrzuca wartości spoza zakresu", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(1);
  const karta = await Karta.otworz(miejsce, osoby[0]);
  const strzalka = (zmienione: object = {}) => ({
    id: randomUUID(),
    rodzaj: "strzalka",
    x: 1000,
    y: 1000,
    dx: 4000,
    dy: 0,
    groty: "koniec",
    kolor: "#000000",
    grubosc: 200,
    krycie: 100,
    ...zmienione,
  });

  const dobre = [
    ...["brak", "poczatek", "koniec", "oba"].map((g) => strzalka({ groty: g })),
    strzalka({ dx: -500, dy: -500 }),
    strzalka({ dx: 0, dy: 0 }),
  ];
  // Obie leżą 15 jednostek pod granicą kawałków: sama linia sięga 10 jednostek w bok, a grot 33.
  const zGrotem = strzalka({ y: 10_390 });
  const bezGrotu = strzalka({ y: 10_390, groty: "brak" });
  await karta.zapisz([...dobre, zGrotem, bezGrotu].map(dodaj));

  const zle: [string, object][] = [
    ["nieznane groty", { groty: "srodek" }],
    ["brak grotów", { groty: undefined }],
    ["brak x", { x: undefined }],
    ["brak dx", { dx: undefined }],
    ["brak dy", { dy: undefined }],
    ["początek poza tablicą", { x: -1_000_000_001 }],
    ["koniec poza tablicą w prawo", { x: 999_999_000, dx: 2000 }],
    ["koniec poza tablicą w górę", { y: -999_999_000, dy: -2000 }],
    ["za duża liczba", { dx: 9_000_000_000_000_000 }],
    ["grubość 0", { grubosc: 0 }],
    ["grubość 1001", { grubosc: 1001 }],
    ["krycie 0", { krycie: 0 }],
    ["zły kolor", { kolor: "red" }],
  ];
  for (const [opis, zmienione] of zle) {
    const id = randomUUID();
    karta.wyslij({ typ: "zmiana", id, zmiany: [dodaj(strzalka(zmienione))] });
    const odpowiedz = await karta.wiadomosc(opis, (w) => (w.typ === "blad" || w.typ === "potwierdzenie") && w.id === id);
    expect(odpowiedz.typ, opis).toBe("blad");
  }

  const [gorny] = await karta.patrz([{ x: 0, y: 0 }]);
  expect(idElementow([gorny])).toContain(zGrotem.id);
  expect(idElementow([gorny])).not.toContain(bezGrotu.id);
  expect(gorny.elementy).toEqual(expect.arrayContaining(dobre.map((e) => expect.objectContaining(e))));
  const [dolny] = await karta.patrz([{ x: 0, y: 1 }]);
  expect(idElementow([dolny])).toEqual(expect.arrayContaining([zGrotem.id, bezGrotu.id]));
});
