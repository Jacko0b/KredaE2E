/**
 * KRE-138: narzędzie „Kształty” rysuje prostokąt i koło, sprawdzane po pikselach i po wiadomościach do serwera.
 *
 * Z projektu ekranu test zakłada: w pasku „Narzędzia” przycisk „Kształty” (otwiera i zamyka panel), grupę „Rodzaj
 * i wygląd kształtu” z przyciskami „Prostokąt” i „Koło” (aria-pressed), suwakiem „Grubość obrysu” i grupą „Kolor obrysu”
 * („Czerwony”). Escape zamyka panel. Nowych data-testid nie trzeba.
 */
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { dodaj, idElementow, Karta, zamykajKartyPoTestach } from "./karta";
import { tablicaZOsobami } from "./konta";
import { farba, POLE, type Prostokat, type Wycinek } from "./piksele";
import { oczekujBezRamki, oczekujRamki } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import {
  dotyk,
  dwieKlatki,
  otworzTablice,
  panelRysowania,
  pasekNarzedzi,
  przeciagnij,
  przekroj,
  prowadzPen,
  przytrzymaj,
  type Punkt,
  rysowanie,
  wybierz,
} from "./tablica";
import { oczekujBrakuNachodzenia } from "./uklad";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
/** Od brzegu narysowanego elementu do środka uchwytu w rogu. */
const DO_UCHWYTU = 7;

type Figura = "Prostokąt" | "Koło";
const FIGURY: Figura[] = ["Prostokąt", "Koło"];

const przyciskKsztaltow = (page: Page) => pasekNarzedzi(page).getByRole("button", { name: "Kształty", exact: true });
const panelKsztaltow = (page: Page) => page.getByRole("group", { name: "Rodzaj i wygląd kształtu" });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });

async function otworzPanelKsztaltow(page: Page) {
  await przyciskKsztaltow(page).click();
  await expect(panelKsztaltow(page)).toBeVisible();
}

async function zamknijPanelKsztaltow(page: Page) {
  await page.keyboard.press("Escape");
  await expect(panelKsztaltow(page)).toBeHidden();
  await dwieKlatki(page);
}

async function wybierzKsztalt(page: Page, figura: Figura) {
  await otworzPanelKsztaltow(page);
  const przycisk = panelKsztaltow(page).getByRole("button", { name: figura, exact: true });
  await przycisk.click();
  await expect(przycisk).toHaveAttribute("aria-pressed", "true");
  await zamknijPanelKsztaltow(page);
}

async function tablica(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
}

/** Prostokąt, przez który biegnie środek obrysu kształtu pociągniętego od `a` do `b`. */
const miedzy = (a: Punkt, b: Punkt): Prostokat => ({
  x0: Math.min(a.x, b.x),
  y0: Math.min(a.y, b.y),
  x1: Math.max(a.x, b.x),
  y1: Math.max(a.y, b.y),
});

/**
 * Widać dokładnie tę figurę: linia przechodzi przez środki boków, a prostokąt ma też rogi. Koło rogów nie ma.
 * W środku i kilka pikseli na zewnątrz od linii o tej grubości jest pusto.
 */
async function oczekujFigury(page: Page, figura: Figura, { x0, y0, x1, y1 }: Prostokat, kolor = CZARNY, grubosc = 3) {
  const x = Math.round((x0 + x1) / 2);
  const y = Math.round((y0 + y1) / 2);
  const boki = [{ x, y: y0 }, { x, y: y1 }, { x: x0, y }, { x: x1, y }];
  const rogi = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }];
  await oczekujKoloru(page, kolor, figura === "Prostokąt" ? [...boki, ...rogi] : boki);
  if (figura === "Koło") await oczekujPustki(page, rogi);
  const obok = Math.ceil(grubosc / 2) + 6;
  await oczekujPustki(page, [{ x, y }, { x, y: y0 - obok }, { x, y: y1 + obok }, { x: x0 - obok, y }, { x: x1 + obok, y }]);
}

/** Wszystko narysowane we fragmencie okna zajmuje dokładnie obrys o takim środku linii. */
async function oczekujObrysu(page: Page, { x0, y0, x1, y1 }: Prostokat, opis: string, wycinek: Wycinek = POLE) {
  await expect
    .poll(async () => {
      const jest = await farba(page, wycinek);
      if (!jest) return "pusto";
      const bledy = [jest.x0 - x0, jest.y0 - y0, jest.x1 - x1, jest.y1 - y1];
      return bledy.every((b) => Math.abs(b) <= 4) ? "zgodny" : `różni się o: ${bledy.join(", ")}`;
    }, opis)
    .toBe("zgodny");
}

/** Listy zmian, które strona wysłała do serwera. Wywołaj przed otwarciem tablicy. */
function wyslaneZmiany(page: Page) {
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

for (const figura of FIGURY) {
  test(`${figura}: przeciągnięcie w każdą z czterech stron rysuje dokładnie między naciśnięciem a puszczeniem`, async ({
    page,
  }) => {
    await tablica(page);
    await wybierzKsztalt(page, figura);
    const przeciagniecia: [Punkt, Punkt][] = [
      [{ x: 200, y: 150 }, { x: 360, y: 240 }], // w prawo i w dół
      [{ x: 620, y: 150 }, { x: 460, y: 240 }], // w lewo i w dół
      [{ x: 360, y: 440 }, { x: 200, y: 350 }], // w lewo i w górę
      [{ x: 460, y: 440 }, { x: 620, y: 350 }], // w prawo i w górę
    ];
    for (const [od, doPunktu] of przeciagniecia) {
      await przeciagnij(page, od, doPunktu);
      await oczekujFigury(page, figura, miedzy(od, doPunktu));
    }
  });
}

test("Shift daje kwadrat i równe koło, także wciśnięty w trakcie ciągnięcia", async ({ page }) => {
  await tablica(page);
  await wybierzKsztalt(page, "Prostokąt");

  await page.keyboard.down("Shift");
  await przeciagnij(page, { x: 200, y: 200 }, { x: 400, y: 280 });
  await page.keyboard.up("Shift");
  await oczekujFigury(page, "Prostokąt", { x0: 200, y0: 200, x1: 400, y1: 400 });

  // Klawisz wciśnięty i puszczony bez ruchu myszy zmienia kształt od razu.
  const zwykly = { x0: 650, y0: 200, x1: 850, y1: 280 };
  const rowny = { ...zwykly, y1: 400 };
  await przytrzymaj(page, { x: 650, y: 200 }, { x: 850, y: 280 });
  await oczekujFigury(page, "Prostokąt", zwykly);
  await page.keyboard.down("Shift");
  await oczekujFigury(page, "Prostokąt", rowny);
  await page.keyboard.up("Shift");
  await oczekujFigury(page, "Prostokąt", zwykly);
  await page.keyboard.down("Shift");
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await oczekujFigury(page, "Prostokąt", rowny);

  // Dłuższy bok wyznacza rozmiar, a kształt rośnie w stronę wskaźnika: w lewo i w górę.
  await wybierzKsztalt(page, "Koło");
  await page.keyboard.down("Shift");
  await przeciagnij(page, { x: 590, y: 560 }, { x: 430, y: 510 });
  await page.keyboard.up("Shift");
  await oczekujFigury(page, "Koło", { x0: 430, y0: 400, x1: 590, y1: 560 });
});

test("druga osoba widzi kształt po puszczeniu, po odświeżeniu jest taki sam, a obrys ma osobny kolor i grubość", async ({
  browser,
}) => {
  let wyslane!: ReturnType<typeof wyslaneZmiany>;
  const ola = await wlasciciel(browser, {}, async (page) => {
    wyslane = wyslaneZmiany(page);
    await bezKursorow(page);
  });
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);

  await otworzPanelKsztaltow(ola.page);
  await panelKsztaltow(ola.page).getByRole("group", { name: "Kolor obrysu" }).getByRole("button", { name: "Czerwony" }).click();
  await panelKsztaltow(ola.page).getByRole("slider", { name: "Grubość obrysu" }).fill("10");
  await zamknijPanelKsztaltow(ola.page);
  const grubosc = async (page: Page, y: number) => (await przekroj(page, { x: 350, y })).grubosc;

  const prostokat = { x0: 250, y0: 200, x1: 450, y1: 320 };
  await przytrzymaj(ola.page, { x: 250, y: 200 }, { x: 450, y: 320 });
  await oczekujFigury(ola.page, "Prostokąt", prostokat, CZERWONY); // autor widzi w trakcie
  await dwieKlatki(kuba.page);
  await oczekujPustki(kuba.page, [{ x: 350, y: 200 }, { x: 250, y: 260 }]);
  expect(wyslane.zmiany, "przed puszczeniem nie ma zmiany").toEqual([]);
  expect(wyslane.inne, "kształt nie idzie jako ruch na żywo").not.toContain("punkty");
  await ola.page.mouse.up();

  await oczekujFigury(kuba.page, "Prostokąt", prostokat, CZERWONY);
  expect(wyslane.zmiany.map((w) => w.zmiany.map((z) => z.element?.rodzaj))).toEqual([["ksztalt"]]);
  await expect.poll(async () => Math.abs((await grubosc(kuba.page, 200)) - 10)).toBeLessThan(1.5);

  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujPolaczenia(page);
    await oczekujFigury(page, "Prostokąt", prostokat, CZERWONY);
    await expect.poll(async () => Math.abs((await grubosc(page, 200)) - 10)).toBeLessThan(1.5);
  }

  // Ołówek został czarny i cienki, a kształty po odświeżeniu nadal pamiętają swój styl.
  await wybierz(ola.page, "Ołówek");
  await przeciagnij(ola.page, { x: 250, y: 500 }, { x: 450, y: 500 });
  await oczekujKoloru(kuba.page, CZARNY, [{ x: 350, y: 500 }]);
  expect(await grubosc(kuba.page, 500)).toBeLessThan(6);
  await wybierzKsztalt(ola.page, "Koło");
  await przeciagnij(ola.page, { x: 550, y: 200 }, { x: 750, y: 320 });
  await oczekujFigury(kuba.page, "Koło", { x0: 550, y0: 200, x1: 750, y1: 320 }, CZERWONY);
});

for (const figura of FIGURY) {
  test(`${figura} łapie się za obrys, daje się przesunąć, powiększyć, powielić, zmazać i cofnąć`, async ({ page }) => {
    /** Punkt na linii w górnej części figury, z dala od uchwytów ramki. */
    const naLinii = ({ x0, y0, x1, y1 }: Prostokat): Punkt => {
      if (figura === "Prostokąt") return { x: x0 + 50, y: y0 };
      const skos = Math.SQRT1_2;
      return {
        x: Math.round((x0 + x1) / 2 - ((x1 - x0) / 2) * skos),
        y: Math.round((y0 + y1) / 2 - ((y1 - y0) / 2) * skos),
      };
    };
    const poczatek = { x0: 300, y0: 200, x1: 500, y1: 320 };
    const przesuniety = { x0: 500, y0: 300, x1: 700, y1: 420 };
    const powiekszony = { x0: 500, y0: 300, x1: 800, y1: 480 };
    const zKopia = { x0: 500, y0: 300, x1: 824, y1: 504 };
    // Bez kreski, która zostaje w pierwotnym miejscu kształtu.
    const PO_PRZESUNIECIU: Wycinek = { x: 450, y: 280, width: 500, height: 300 };
    const oczekujPo = (obrys: Prostokat, opis: string) => oczekujObrysu(page, obrys, opis, PO_PRZESUNIECIU);
    const zaznaczenie = page.getByRole("group", { name: "Zaznaczenie", exact: true });
    async function odznacz() {
      await page.keyboard.press("Escape");
      await oczekujBezRamki(page);
    }
    async function zaznacz(obrys: Prostokat) {
      const { x, y } = naLinii(obrys);
      await page.mouse.click(x, y);
      await expect(zaznaczenie).toBeVisible();
    }

    await tablica(page);
    await wybierz(page, "Ołówek");
    await przeciagnij(page, { x: 370, y: 260 }, { x: 430, y: 260 });
    await wybierzKsztalt(page, figura);
    await przeciagnij(page, { x: 300, y: 200 }, { x: 500, y: 320 });
    await oczekujObrysu(page, poczatek, "narysowany kształt");
    const { grubosc } = await przekroj(page, { x: 400, y: 200 });

    // Puste wnętrze niczego nie łapie, a to, co leży pod nim, da się zaznaczyć.
    await wybierz(page, "Zaznaczanie");
    await page.mouse.click(340, 260);
    await dwieKlatki(page);
    await expect(zaznaczenie).toBeHidden();
    await page.mouse.click(400, 260);
    await oczekujRamki(page, { x: 370, y: 260 }, { x: 430, y: 260 });
    await odznacz();

    await zaznacz(poczatek);
    await oczekujRamki(page, { x: 300, y: 200 }, { x: 500, y: 320 });
    const chwyt = naLinii(poczatek);
    await przeciagnij(page, chwyt, { x: chwyt.x + 200, y: chwyt.y + 100 });
    await odznacz();
    await oczekujPo(przesuniety, "przesunięty");

    await zaznacz(przesuniety);
    const rog = { x: przesuniety.x1 + 2 + DO_UCHWYTU, y: przesuniety.y1 + 2 + DO_UCHWYTU };
    await przeciagnij(page, rog, { x: rog.x + 100, y: rog.y + 60 });
    await odznacz();
    await oczekujPo(powiekszony, "powiększony");
    await expect
      .poll(async () => Math.abs((await przekroj(page, { x: 650, y: 300 })).grubosc - grubosc), "ta sama grubość")
      .toBeLessThan(1.5);

    await zaznacz(powiekszony);
    await zaznaczenie.getByRole("button", { name: "Powiel", exact: true }).click();
    await odznacz();
    await oczekujPo(zKopia, "z kopią");

    // Gumka przeciągnięta przez wnętrze nic nie usuwa, a przez dolną linię kopii usuwa tylko kopię.
    await wybierz(page, "Gumka");
    await przeciagnij(page, { x: 620, y: 390 }, { x: 680, y: 400 });
    await przeciagnij(page, { x: 674, y: 525 }, { x: 674, y: 504 });
    await page.mouse.move(100, 650);
    await oczekujPo(powiekszony, "po zmazaniu kopii");

    await cofnij(page).click();
    await oczekujPo(zKopia, "cofnięte zmazanie");
    await cofnij(page).click();
    await oczekujPo(powiekszony, "cofnięte powielenie");
    await cofnij(page).click();
    await oczekujPo(przesuniety, "cofnięte powiększenie");
    await cofnij(page).click();
    await oczekujObrysu(page, poczatek, "cofnięte przesunięcie");
    await cofnij(page).click();
    await oczekujObrysu(page, { x0: 370, y0: 260, x1: 430, y1: 260 }, "cofnięte rysowanie: została kreska");
  });
}

test("kliknięcie bez przeciągnięcia nie dodaje elementu", async ({ page }) => {
  const wyslane = wyslaneZmiany(page);
  await tablica(page);
  await wybierzKsztalt(page, "Prostokąt");

  await page.mouse.click(300, 300);
  await przeciagnij(page, { x: 400, y: 300 }, { x: 402, y: 302 });
  // Powrót w pobliże początku to rezygnacja.
  await przeciagnij(page, { x: 500, y: 300 }, { x: 650, y: 400 }, { x: 501, y: 301 });
  await dwieKlatki(page);
  expect(await farba(page)).toBeNull();
  await expect(cofnij(page)).toBeDisabled();
  expect(wyslane.zmiany).toEqual([]);

  await przeciagnij(page, { x: 300, y: 200 }, { x: 500, y: 320 });
  await oczekujFigury(page, "Prostokąt", { x0: 300, y0: 200, x1: 500, y1: 320 });
  await expect(cofnij(page)).toBeEnabled();
  expect(wyslane.zmiany).toHaveLength(1);
});

test("serwer przyjmuje kształt i odrzuca wartości spoza zakresu", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(1);
  const karta = await Karta.otworz(miejsce, osoby[0]);
  const TU = { x: 0, y: 0 };
  const ksztalt = (zmienione: object = {}) => ({
    id: randomUUID(),
    rodzaj: "ksztalt",
    figura: "prostokat",
    x: 1000,
    y: 1000,
    szerokosc: 640,
    wysokosc: 480,
    kolor: "#000000",
    grubosc: 30,
    krycie: 100,
    ...zmienione,
  });

  const dobre = [ksztalt(), ksztalt({ figura: "kolo" }), ksztalt({ wysokosc: 0 }), ksztalt({ szerokosc: 0 })];
  await karta.zapisz(dobre.map(dodaj));

  const zle: [string, object][] = [
    ["nieznana figura", { figura: "trojkat" }],
    ["brak figury", { figura: undefined }],
    ["brak x", { x: undefined }],
    ["brak szerokości", { szerokosc: undefined }],
    ["brak wysokości", { wysokosc: undefined }],
    ["ujemna szerokość", { szerokosc: -1 }],
    ["ujemna wysokość", { wysokosc: -1 }],
    ["za duża szerokość", { x: -1_000_000_000, szerokosc: 2_000_000_001 }],
    ["prawy róg poza tablicą", { x: 999_999_000, szerokosc: 2000 }],
    ["dolny róg poza tablicą", { y: 999_999_000, wysokosc: 2000 }],
    ["lewy róg poza tablicą", { x: -1_000_000_001 }],
    ["grubość 0", { grubosc: 0 }],
    ["grubość 1001", { grubosc: 1001 }],
    ["krycie 0", { krycie: 0 }],
    ["zły kolor", { kolor: "red" }],
  ];
  for (const [opis, zmienione] of zle) {
    const id = randomUUID();
    karta.wyslij({ typ: "zmiana", id, zmiany: [dodaj(ksztalt(zmienione))] });
    const odpowiedz = await karta.wiadomosc(opis, (w) => (w.typ === "blad" || w.typ === "potwierdzenie") && w.id === id);
    expect(odpowiedz.typ, opis).toBe("blad");
  }

  const [kawalek] = await karta.patrz([TU]);
  expect(idElementow([kawalek]).sort()).toEqual(dobre.map((e) => e.id).sort());
  expect(kawalek.elementy).toEqual(expect.arrayContaining(dobre.map((e) => expect.objectContaining(e))));
});

test.describe("dotykiem", () => {
  test.use({ hasTouch: true });

  test("kształt rysuje się penem i palcem, nacisk nie zmienia grubości, a drugi palec przerywa", async ({ page }) => {
    const wyslane = wyslaneZmiany(page);
    await tablica(page);
    await otworzPanelKsztaltow(page);
    await panelKsztaltow(page).getByRole("slider", { name: "Grubość obrysu" }).fill("20");
    await zamknijPanelKsztaltow(page);

    const podnies = await prowadzPen(page, [{ x: 200, y: 200 }, { x: 300, y: 260 }, { x: 400, y: 320 }], () => 0.1);
    await podnies();
    await oczekujFigury(page, "Prostokąt", { x0: 200, y0: 200, x1: 400, y1: 320 }, CZARNY, 20);
    await expect.poll(async () => Math.abs((await przekroj(page, { x: 300, y: 200 }, 20)).grubosc - 20)).toBeLessThan(2);

    const sesja = await page.context().newCDPSession(page);
    await dotyk(sesja, "touchStart", { x: 800, y: 320, id: 1 });
    await dotyk(sesja, "touchMove", { x: 700, y: 260, id: 1 });
    await dotyk(sesja, "touchMove", { x: 600, y: 200, id: 1 });
    await dotyk(sesja, "touchEnd");
    await oczekujFigury(page, "Prostokąt", { x0: 600, y0: 200, x1: 800, y1: 320 }, CZARNY, 20);

    await dotyk(sesja, "touchStart", { x: 300, y: 420, id: 1 });
    await dotyk(sesja, "touchMove", { x: 500, y: 540, id: 1 });
    await oczekujKoloru(page, CZARNY, [{ x: 400, y: 420 }]);
    await dotyk(sesja, "touchStart", { x: 500, y: 540, id: 1 }, { x: 700, y: 500, id: 2 });
    await dotyk(sesja, "touchEnd");
    await oczekujPustki(page, [{ x: 400, y: 420 }, { x: 300, y: 480 }, { x: 500, y: 480 }]);
    expect(wyslane.zmiany, "tylko kształt penem i kształt palcem").toHaveLength(2);
  });
});

test("na telefonie panel kształtów mieści się nad paskiem, a „Rysowanie” zamienia go na swój", async ({ page }) => {
  await tablica(page);
  for (const [width, height] of [[360, 740], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const okno = `w oknie ${width}×${height}`;
    await otworzPanelKsztaltow(page);
    await expect(panelKsztaltow(page), okno).toBeInViewport({ ratio: 1 });
    await expect(pasekNarzedzi(page), okno).toBeInViewport({ ratio: 1 });
    await oczekujBrakuNachodzenia(panelKsztaltow(page), { pasek: pasekNarzedzi(page) }, `panel ${okno}`);

    await rysowanie(page).click();
    await expect(panelRysowania(page), okno).toBeVisible();
    await expect(panelKsztaltow(page), okno).toBeHidden();
    await przyciskKsztaltow(page).click();
    await expect(panelKsztaltow(page), okno).toBeVisible();
    await expect(panelRysowania(page), okno).toBeHidden();
    await zamknijPanelKsztaltow(page);
    await expect(przyciskKsztaltow(page), "fokus wraca po Escape").toBeFocused();
  }
});
