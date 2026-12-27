/**
 * KRE-138: narzędzie „Kształty” rysuje prostokąt i koło, sprawdzane po pikselach i po wiadomościach do serwera.
 *
 * Z projektu ekranu test zakłada: w pasku „Narzędzia” przycisk „Kształty” (otwiera i zamyka panel), grupę „Rodzaj
 * i wygląd kształtu” z przyciskami „Prostokąt” i „Koło” (aria-pressed), suwakiem „Grubość obrysu” i grupą „Kolor obrysu”
 * („Czerwony”). Escape zamyka panel. Nowych data-testid nie trzeba.
 */
import { randomUUID } from "node:crypto";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  wlasciciel,
  zaproszona,
  zGosciem,
} from "./dwie-osoby";
import { dodaj, idElementow, Karta, kreska, zamykajKartyPoTestach } from "./karta";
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

/**
 * KRE-139. Z projektu ekranu testy zakładają, w panelu kształtów i tak samo w panelu „Zaznaczenie”: przełączniki „Obrys”
 * i „Wypełnienie” (aria-pressed: true, false albo mixed; ostatni włączony ma aria-disabled), a pod nimi grupy „Kolor
 * obrysu” (paleta bez zmian) i „Kolor wypełnienia” („Jasnozielony”, „Jasnoniebieski”, domyślnie #ffd599). W danych
 * elementu dochodzi opcjonalne `wypelnienie`, a kształt bez `kolor` nie ma obrysu. Nowych data-testid nie trzeba.
 */
test.describe("obrys i wypełnienie", () => {
  const ZIELONY: Kolor = [0, 255, 0];
  const NIEBIESKI: Kolor = [0, 0, 255];
  const DOMYSLNE_WYPELNIENIE: Kolor = [255, 213, 153]; // #ffd599
  const JASNONIEBIESKI: Kolor = [153, 179, 255]; // #99b3ff

  const panelZaznaczenia = (page: Page) => page.getByRole("group", { name: "Zaznaczenie", exact: true });
  const przelacznik = (panel: Locator, name: "Obrys" | "Wypełnienie") => panel.getByRole("button", { name, exact: true });
  const probka = (panel: Locator, czego: "obrysu" | "wypełnienia", name: string) =>
    panel.getByRole("group", { name: `Kolor ${czego}` }).getByRole("button", { name, exact: true });
  const wybraneProbki = (panel: Locator, czego: "obrysu" | "wypełnienia") =>
    panel.getByRole("group", { name: `Kolor ${czego}` }).getByRole("button", { pressed: true });

  const srodek = ({ x0, y0, x1, y1 }: Prostokat): Punkt => ({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
  /** Środki górnego, dolnego i bocznych boków. */
  const boki = (r: Prostokat): Punkt[] => {
    const { x, y } = srodek(r);
    return [{ x, y: r.y0 }, { x, y: r.y1 }, { x: r.x0, y }, { x: r.x1, y }];
  };

  /** Prostokąt o takim obrysie i wnętrzu; `null` znaczy, że tej części nie ma. */
  async function oczekujWygladu(page: Page, r: Prostokat, obrys: Kolor | null, wypelnienie: Kolor | null) {
    // Bez obrysu brzeg ma kolor wypełnienia i jedną jednostkę, więc zewnętrzny piksel przy prawym i dolnym boku jest
    // zamalowany tylko w połowie.
    await oczekujKoloru(page, (obrys ?? wypelnienie)!, boki(obrys ? r : { ...r, x1: r.x1 - 1, y1: r.y1 - 1 }));
    if (wypelnienie) await oczekujKoloru(page, wypelnienie, [srodek(r), { x: r.x0 + 8, y: r.y0 + 8 }]);
    else await oczekujPustki(page, [srodek(r), { x: r.x0 + 8, y: r.y0 + 8 }]);
    // Dalej niż sięga ramka zaznaczenia z uchwytami.
    await oczekujPustki(page, [{ x: r.x0 - 22, y: srodek(r).y }, { x: srodek(r).x, y: r.y1 + 22 }]);
  }

  async function narysujKsztalt(page: Page, { x0, y0, x1, y1 }: Prostokat) {
    await przeciagnij(page, { x: x0, y: y0 }, { x: x1, y: y1 });
  }

  async function dwieOsoby(browser: Browser) {
    const ola = await wlasciciel(browser, {}, bezKursorow);
    const kuba = await zaproszona(browser, ola, {}, bezKursorow);
    await oczekujPolaczenia(ola.page);
    await oczekujPolaczenia(kuba.page);
    return { ola: ola.page, kuba: kuba.page };
  }

  test("rysuje się sam obrys, samo wypełnienie i oba w różnych kolorach, a obu naraz nie da się wyłączyć", async ({
    browser,
  }) => {
    const { ola, kuba } = await dwieOsoby(browser);
    const panel = panelKsztaltow(ola);
    const obrys = przelacznik(panel, "Obrys");
    const wypelnienie = przelacznik(panel, "Wypełnienie");
    const samObrys = { x0: 150, y0: 180, x1: 300, y1: 300 };
    const samoWypelnienie = { x0: 380, y0: 180, x1: 530, y1: 300 };
    const oba = { x0: 610, y0: 180, x1: 760, y1: 300 };

    await otworzPanelKsztaltow(ola);
    await expect(obrys).toHaveAttribute("aria-pressed", "true");
    await expect(wypelnienie).toHaveAttribute("aria-pressed", "false");
    await expect(obrys, "jedyna włączona część").toHaveAttribute("aria-disabled", "true");
    await obrys.focus();
    await ola.keyboard.press("Enter");
    await expect(obrys).toHaveAttribute("aria-pressed", "true");
    await zamknijPanelKsztaltow(ola);
    await narysujKsztalt(ola, samObrys);

    await otworzPanelKsztaltow(ola);
    await wypelnienie.click();
    await probka(panel, "wypełnienia", "Jasnoniebieski").click();
    await obrys.click();
    await expect(obrys).toHaveAttribute("aria-pressed", "false");
    await expect(wypelnienie, "jedyna włączona część").toHaveAttribute("aria-disabled", "true");
    await wypelnienie.focus();
    await ola.keyboard.press("Enter");
    await expect(wypelnienie).toHaveAttribute("aria-pressed", "true");
    await zamknijPanelKsztaltow(ola);
    await narysujKsztalt(ola, samoWypelnienie);

    await otworzPanelKsztaltow(ola);
    await probka(panel, "obrysu", "Czerwony").click(); // wybór koloru włącza tę część
    await expect(obrys).toHaveAttribute("aria-pressed", "true");
    await zamknijPanelKsztaltow(ola);
    await narysujKsztalt(ola, oba);

    async function oczekujTrzech(page: Page) {
      await oczekujWygladu(page, samObrys, CZARNY, null);
      await oczekujWygladu(page, samoWypelnienie, null, JASNONIEBIESKI);
      await oczekujWygladu(page, oba, CZERWONY, JASNONIEBIESKI);
    }
    await oczekujTrzech(ola);
    await oczekujTrzech(kuba);
    await kuba.reload();
    await oczekujPolaczenia(kuba);
    await oczekujTrzech(kuba);
  });

  test("zmiana przełącznika i koloru przy zaznaczonym kształcie widać u obu osób i da się ją cofnąć", async ({
    browser,
  }) => {
    const { ola, kuba } = await dwieOsoby(browser);
    const panel = panelZaznaczenia(ola);
    const r = { x0: 300, y0: 200, x1: 500, y1: 320 };
    async function oczekujUObu(obrys: Kolor | null, wypelnienie: Kolor | null) {
      await oczekujWygladu(ola, r, obrys, wypelnienie);
      await oczekujWygladu(kuba, r, obrys, wypelnienie);
    }

    await wybierzKsztalt(ola, "Prostokąt");
    await narysujKsztalt(ola, r);
    await wybierz(ola, "Zaznaczanie");
    await ola.mouse.click(400, 200);
    await expect(przelacznik(panel, "Obrys")).toHaveAttribute("aria-pressed", "true");
    await expect(przelacznik(panel, "Wypełnienie")).toHaveAttribute("aria-pressed", "false");

    await przelacznik(panel, "Wypełnienie").click();
    await expect(przelacznik(panel, "Wypełnienie")).toHaveAttribute("aria-pressed", "true");
    await oczekujUObu(CZARNY, DOMYSLNE_WYPELNIENIE);
    await probka(panel, "wypełnienia", "Jasnoniebieski").click();
    await oczekujUObu(CZARNY, JASNONIEBIESKI);
    await probka(panel, "obrysu", "Czerwony").click();
    await oczekujUObu(CZERWONY, JASNONIEBIESKI);
    await przelacznik(panel, "Obrys").click();
    await expect(przelacznik(panel, "Obrys")).toHaveAttribute("aria-pressed", "false");
    await oczekujUObu(null, JASNONIEBIESKI);

    await cofnij(ola).click();
    await oczekujUObu(CZERWONY, JASNONIEBIESKI);
    await expect(przelacznik(panel, "Obrys"), "panel nadąża za cofnięciem").toHaveAttribute("aria-pressed", "true");
  });

  test("zmiana kilku zaznaczonych kształtów omija kreskę, cofa się jednym „Cofnij” i nie udaje jednego koloru", async ({
    browser,
  }) => {
    const { ola, kuba } = await dwieOsoby(browser);
    const panel = panelZaznaczenia(ola);
    const lewy = { x0: 200, y0: 180, x1: 350, y1: 300 };
    const prawy = { x0: 450, y0: 180, x1: 600, y1: 300 };
    const naKreseczce = [{ x: 300, y: 400 }, { x: 500, y: 400 }];
    async function oczekujUObu(obrysLewego: Kolor, obrysPrawego: Kolor, wypelnienie: Kolor | null) {
      for (const page of [ola, kuba]) {
        await oczekujWygladu(page, lewy, obrysLewego, wypelnienie);
        await oczekujWygladu(page, prawy, obrysPrawego, wypelnienie);
        await oczekujKoloru(page, CZARNY, naKreseczce);
      }
    }

    await wybierz(ola, "Ołówek");
    await przeciagnij(ola, { x: 250, y: 400 }, { x: 550, y: 400 });
    await wybierzKsztalt(ola, "Prostokąt");
    await narysujKsztalt(ola, lewy);
    await otworzPanelKsztaltow(ola);
    await probka(panelKsztaltow(ola), "obrysu", "Czerwony").click();
    await zamknijPanelKsztaltow(ola);
    await narysujKsztalt(ola, prawy);
    await oczekujUObu(CZARNY, CZERWONY, null);

    await wybierz(ola, "Zaznaczanie");
    await ola.keyboard.press("Control+a");
    await expect(probka(panel, "obrysu", "Czarny")).toBeVisible();
    await expect(wybraneProbki(panel, "obrysu"), "kształty mają różne kolory").toHaveCount(0);

    await probka(panel, "obrysu", "Zielony").click();
    await oczekujUObu(ZIELONY, ZIELONY, null);
    await expect(probka(panel, "obrysu", "Zielony")).toHaveAttribute("aria-pressed", "true");
    // To samo jeszcze raz niczego nie zmienia, więc nie dokłada działania do cofnięcia.
    await probka(panel, "obrysu", "Zielony").click();
    await przelacznik(panel, "Wypełnienie").click();
    await oczekujUObu(ZIELONY, ZIELONY, DOMYSLNE_WYPELNIENIE);

    await cofnij(ola).click();
    await oczekujUObu(ZIELONY, ZIELONY, null);
    await cofnij(ola).click();
    await oczekujUObu(CZARNY, CZERWONY, null);

    // Tylko jeden kształt ma wypełnienie: stan mieszany, a naciśnięcie włącza je wszystkim.
    await ola.keyboard.press("Escape");
    await ola.mouse.click(275, 180);
    await przelacznik(panel, "Wypełnienie").click();
    await oczekujWygladu(ola, lewy, CZARNY, DOMYSLNE_WYPELNIENIE);
    await ola.keyboard.press("Control+a");
    await expect(przelacznik(panel, "Wypełnienie")).toHaveAttribute("aria-pressed", "mixed");
    await przelacznik(panel, "Wypełnienie").click();
    await expect(przelacznik(panel, "Wypełnienie")).toHaveAttribute("aria-pressed", "true");
    await probka(panel, "obrysu", "Niebieski").click();
    await oczekujUObu(NIEBIESKI, NIEBIESKI, DOMYSLNE_WYPELNIENIE);
  });

  test("„Własny kolor” zmienia zaznaczony kształt raz, po zatwierdzeniu w oknie wyboru", async ({ page }) => {
    const wyslane = wyslaneZmiany(page);
    const r = { x0: 300, y0: 200, x1: 500, y1: 320 };
    await tablica(page);
    await wybierzKsztalt(page, "Prostokąt");
    await narysujKsztalt(page, r);
    await wybierz(page, "Zaznaczanie");
    await page.mouse.click(400, 200);
    const okno = panelZaznaczenia(page).getByRole("group", { name: "Kolor obrysu" }).getByLabel("Własny kolor", { exact: true });
    // Okno wyboru należy do systemu, więc test wysyła te same zdarzenia co ono.
    const wOknie = (zdarzenie: "input" | "change", kolor: string) =>
      okno.evaluate(
        (pole: HTMLInputElement, [zdarzenie, kolor]) => {
          pole.value = kolor;
          pole.dispatchEvent(new Event(zdarzenie, { bubbles: true }));
        },
        [zdarzenie, kolor],
      );

    for (const kolor of ["#00ff00", "#00ffff", "#0000ff"]) await wOknie("input", kolor);
    await dwieKlatki(page);
    await oczekujWygladu(page, r, CZARNY, null);
    expect(wyslane.zmiany, "przed zatwierdzeniem jest tylko narysowanie").toHaveLength(1);

    await wOknie("change", "#0000ff");
    await oczekujWygladu(page, r, NIEBIESKI, null);
    expect(wyslane.zmiany, "zatwierdzenie to jedna zmiana").toHaveLength(2);
    await cofnij(page).click();
    await oczekujWygladu(page, r, CZARNY, null);
  });

  for (const figura of FIGURY) {
    test(`${figura} z wypełnieniem łapie się za środek i tam też działa gumka`, async ({ page }) => {
      const r = { x0: 300, y0: 200, x1: 500, y1: 340 };
      await tablica(page);
      await otworzPanelKsztaltow(page);
      await panelKsztaltow(page).getByRole("button", { name: figura, exact: true }).click();
      await przelacznik(panelKsztaltow(page), "Wypełnienie").click();
      await przelacznik(panelKsztaltow(page), "Obrys").click();
      await zamknijPanelKsztaltow(page);
      await narysujKsztalt(page, r);
      await oczekujKoloru(page, DOMYSLNE_WYPELNIENIE, [srodek(r)]);

      await wybierz(page, "Zaznaczanie");
      // Róg prostokąta wokół koła leży poza kołem.
      if (figura === "Koło") {
        await page.mouse.click(r.x0 + 10, r.y0 + 10);
        await dwieKlatki(page);
        await expect(panelZaznaczenia(page)).toBeHidden();
      }
      await przeciagnij(page, srodek(r), { x: srodek(r).x + 300, y: srodek(r).y });
      await expect(panelZaznaczenia(page)).toBeVisible();
      await oczekujKoloru(page, DOMYSLNE_WYPELNIENIE, [{ x: srodek(r).x + 300, y: srodek(r).y }]);
      await oczekujPustki(page, [srodek(r)]);

      await wybierz(page, "Gumka");
      await przeciagnij(page, { x: 680, y: 270 }, { x: 720, y: 270 });
      await page.mouse.move(100, 650);
      await expect.poll(() => farba(page), "wypełniony kształt zmazany od środka").toBeNull();
    });
  }

  test("kształt w dawnym zapisie wygląda jak wcześniej, a serwer pilnuje, by miał obrys albo wypełnienie", async ({
    page,
  }) => {
    await bezKursorow(page);
    const { karta } = await zGosciem(page);
    const ksztalt = (zmienione: object = {}) => ({
      id: randomUUID(),
      rodzaj: "ksztalt",
      figura: "prostokat",
      x: 3000,
      y: 2000,
      szerokosc: 2000,
      wysokosc: 1200,
      kolor: "#000000",
      grubosc: 30,
      krycie: 100,
      ...zmienione,
    });

    const dawny = ksztalt();
    await karta.zapisz([dodaj(dawny)]);
    await oczekujWygladu(page, { x0: 300, y0: 200, x1: 500, y1: 320 }, CZARNY, null);

    const oba = ksztalt({ wypelnienie: "#99b3ff", x: 5500 });
    const samoWypelnienie = ksztalt({ kolor: undefined, wypelnienie: "#99b3ff", y: 4000 });
    await karta.zapisz([dodaj(oba), dodaj(samoWypelnienie)]);
    await oczekujWygladu(page, { x0: 550, y0: 200, x1: 750, y1: 320 }, CZARNY, JASNONIEBIESKI);
    await oczekujWygladu(page, { x0: 300, y0: 400, x1: 500, y1: 520 }, null, JASNONIEBIESKI);

    const zle: [string, object][] = [
      ["kształt bez obrysu i wypełnienia", ksztalt({ kolor: undefined })],
      ["zły kolor wypełnienia", ksztalt({ wypelnienie: "red" })],
      ["kreska bez koloru", { ...kreska({ x: 0, y: 0 }), kolor: undefined }],
    ];
    for (const [opis, element] of zle) {
      const id = randomUUID();
      karta.wyslij({ typ: "zmiana", id, zmiany: [dodaj(element)] });
      const odpowiedz = await karta.wiadomosc(opis, (w) => (w.typ === "blad" || w.typ === "potwierdzenie") && w.id === id);
      expect(odpowiedz.typ, opis).toBe("blad");
    }

    const [kawalek] = await karta.patrz([{ x: 0, y: 0 }]);
    const zapisane = new Map(kawalek.elementy!.map((e) => [e.id, e]));
    expect(zapisane.size).toBe(3);
    expect(zapisane.get(dawny.id)).not.toHaveProperty("wypelnienie");
    expect(zapisane.get(oba.id)).toMatchObject({ kolor: "#000000", wypelnienie: "#99b3ff" });
    expect(zapisane.get(samoWypelnienie.id)).toMatchObject({ wypelnienie: "#99b3ff", grubosc: 30 });
    expect(zapisane.get(samoWypelnienie.id)).not.toHaveProperty("kolor");
  });
});
