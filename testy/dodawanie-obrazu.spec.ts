/**
 * KRE-134: dodawanie obrazu przyciskiem, przeciągnięciem i wklejeniem oraz to, co potem można z nim zrobić. Obraz test
 * rozpoznaje po pikselach w jego kolorze. Nie potrzebuje nowych data-testid, tylko nazw dostępności: przycisk „Obraz”,
 * <progress> „Wysyłanie obrazu”, przycisk „Anuluj” i komunikaty o roli „alert”.
 */
import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, type Route, test } from "@playwright/test";
import { bezKursorow, type Kolor, oczekujKoloru, oczekujPolaczenia, wlasciciel, zaproszona } from "./dwie-osoby";
import { dodaj, Karta, zamykajKartyPoTestach } from "./karta";
import { CIASTECZKO } from "./konta";
import { GIF, jpegZExif, kolorowyPng, skrot } from "./obrazy-pliki";
import { policzPiksele, POLE, type Prostokat, type Wycinek } from "./piksele";
import { mierzKlatki, oczekujPlynnosci } from "./plynnosc";
import { SERWER, sprzatajPoTestach } from "./serwer";
import { dwieKlatki, otworzTablice, przeciagnij, type Punkt, wybierz } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
// Nagrywanie śladu zrzuca ekran w każdej klatce i samo gubi klatki, więc pomiar płynności mierzyłby ślad.
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000, trace: "off" });

const ZIELONY: Kolor = [0, 160, 60];
const FIOLETOWY: Kolor = [130, 40, 200];
const NIEBIESKI: Kolor = [0, 90, 220];
const CZARNY: Kolor = [0, 0, 0];
/** Pole, które stoi w miejscu obrazu, zanim plik się pobierze. */
const SZARY: Kolor = [230, 230, 230];
const BIALY: Kolor = [255, 255, 255];
/** Obraz 200×100 na środku okna 1280×720. */
const NA_SRODKU: Prostokat = { x0: 540, y0: 310, x1: 740, y1: 410 };
const ADRES_OBRAZU = /\/api\/tablice\/[^/]+\/obrazy\//;

const plik = (buffer: Buffer, name = "obraz.png", mimeType = "image/png") => ({ name, mimeType, buffer });
const obraz = (kolor: Kolor, szerokosc = 200, wysokosc = 100) => plik(kolorowyPng(szerokosc, wysokosc, kolor));

const przyciskObraz = (page: Page) => page.getByRole("button", { name: "Obraz", exact: true });
const zaznaczenie = (page: Page) => page.getByRole("group", { name: "Zaznaczenie", exact: true });
const postep = (page: Page) => page.getByRole("progressbar", { name: "Wysyłanie obrazu" });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true }).click();

async function wybierzPlik(page: Page, wybrany: ReturnType<typeof plik>, nacisnij = () => przyciskObraz(page).click()) {
  await expect(przyciskObraz(page), "przycisk „Obraz” jest czynny").toBeEnabled();
  const [okno] = await Promise.all([page.waitForEvent("filechooser"), nacisnij()]);
  await okno.setFiles(wybrany);
}

/**
 * Prostokąt wokół pikseli w danym kolorze, we współrzędnych okna, i ich liczba, albo `null`, gdy takich nie ma. Domyślnie
 * bez pasków i paneli.
 */
async function obszarKoloru(page: Page, kolor: Kolor, wycinek: Wycinek = POLE) {
  const wWycinku = await policzPiksele(
    page,
    wycinek,
    ({ width, data }, kolor) => {
      const w = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9, ile: 0 };
      for (let i = 0; i < data.length; i += 4) {
        if (kolor.some((c, k) => Math.abs(data[i + k] - c) > 8)) continue;
        const x = (i / 4) % width;
        const y = Math.floor(i / 4 / width);
        w.x0 = Math.min(w.x0, x);
        w.y0 = Math.min(w.y0, y);
        w.x1 = Math.max(w.x1, x + 1);
        w.y1 = Math.max(w.y1, y + 1);
        w.ile++;
      }
      return w.ile ? w : null;
    },
    kolor,
  );
  if (!wWycinku) return null;
  const { x, y } = wycinek;
  const { x0, y0, x1, y1, ile } = wWycinku;
  return { x0: x + x0, y0: y + y0, x1: x + x1, y1: y + y1, ile };
}

async function oczekujProstokata(page: Page, kolor: Kolor, { x0, y0, x1, y1 }: Prostokat, opis: string, wycinek?: Wycinek) {
  await expect
    .poll(async () => {
      const jest = await obszarKoloru(page, kolor, wycinek);
      if (!jest) return "nie ma";
      const bledy = [jest.x0 - x0, jest.y0 - y0, jest.x1 - x1, jest.y1 - y1];
      return bledy.every((b) => Math.abs(b) <= 4) ? "zgodny" : `różni się o: ${bledy.join(", ")}`;
    }, opis)
    .toBe("zgodny");
}

const oczekujBrakuKoloru = (page: Page, kolor: Kolor, opis: string) =>
  expect.poll(() => obszarKoloru(page, kolor), opis).toBeNull();

/** Wstrzymuje żądania o obrazy z tą metodą, aż do wywołania `pusc`. */
async function wstrzymaj(page: Page, metoda: "GET" | "PUT") {
  const czekajace: Route[] = [];
  let puszczone = false;
  await page.route(ADRES_OBRAZU, async (route) => {
    if (route.request().method() !== metoda || puszczone) await route.continue();
    else czekajace.push(route);
  });
  return {
    ile: () => czekajace.length,
    async pusc() {
      puszczone = true;
      await Promise.all(czekajace.splice(0).map((route) => route.continue()));
    },
  };
}

/** Listy zmian, które strona wysłała na serwer. Wywołaj przed otwarciem tablicy. */
function wysylaneZmiany(page: Page) {
  const zmiany: string[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => {
      if (JSON.parse(payload.toString()).typ === "zmiana") zmiany.push(payload.toString());
    });
  });
  return zmiany;
}

/** Wkłada obraz do schowka systemu, jak zrobiłby to inny program. */
async function doSchowka(page: Page, kolor: Kolor) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async (dane) => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bajty], { type: "image/png" }) })]);
  }, kolorowyPng(200, 100, kolor).toString("base64"));
}

/** Przeciąga plik nad stronę w punkt i go upuszcza. */
async function upusc(page: Page, punkt: Punkt, kolor: Kolor) {
  const przeciagane = await page.evaluateHandle((dane) => {
    const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
    const przenoszone = new DataTransfer();
    przenoszone.items.add(new File([bajty], "obraz.png", { type: "image/png" }));
    return przenoszone;
  }, kolorowyPng(200, 100, kolor).toString("base64"));
  const zdarzenie = (typ: string) =>
    page.evaluate(
      ({ typ, punkt, przeciagane }) => {
        const opcje = { dataTransfer: przeciagane, bubbles: true, cancelable: true, clientX: punkt.x, clientY: punkt.y };
        return !document.elementFromPoint(punkt.x, punkt.y)!.dispatchEvent(new DragEvent(typ, opcje));
      },
      { typ, punkt, przeciagane },
    );
  await zdarzenie("dragenter");
  // Bez zatrzymania „dragover” i „drop” prawdziwa przeglądarka otworzyłaby plik zamiast tablicy.
  expect(await zdarzenie("dragover"), "strona przyjmuje przeciągany plik").toBe(true);
  await expect(page.getByText("Upuść, aby dodać obraz")).toBeVisible();
  expect(await zdarzenie("drop"), "przeglądarka nie otwiera pliku").toBe(true);
  await expect(page.getByText("Upuść, aby dodać obraz")).toBeHidden();
}

async function mojaTablica(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
}

test("przycisk, przeciągnięcie i wklejenie dają obraz na środku widoku, a w trakcie widać postęp", async ({ page }) => {
  const zmiany = wysylaneZmiany(page);
  await mojaTablica(page);
  const sposoby = [
    { nazwa: "przycisk", kolor: ZIELONY, dodajObraz: () => wybierzPlik(page, obraz(ZIELONY)) },
    // Upuszczony daleko od środka, na pasku nagłówka.
    { nazwa: "przeciągnięcie", kolor: FIOLETOWY, dodajObraz: () => upusc(page, { x: 200, y: 30 }, FIOLETOWY) },
    {
      nazwa: "wklejenie",
      kolor: NIEBIESKI,
      async dodajObraz() {
        await doSchowka(page, NIEBIESKI);
        await page.keyboard.press("Control+v");
      },
    },
  ];

  for (const { nazwa, kolor, dodajObraz } of sposoby) {
    await wybierz(page, "Ołówek");
    const wysylanie = await wstrzymaj(page, "PUT");
    const przed = zmiany.length;
    await dodajObraz();

    await expect.poll(wysylanie.ile, `${nazwa}: plik idzie na serwer`).toBe(1);
    await expect(postep(page), `${nazwa}: postęp`).toBeVisible();
    await expect(page.getByRole("button", { name: "Anuluj", exact: true })).toBeVisible();
    expect(zmiany.length, `${nazwa}: element dopiero po przyjęciu pliku`).toBe(przed);
    await wysylanie.pusc();

    await oczekujProstokata(page, kolor, NA_SRODKU, `${nazwa}: obraz na środku`);
    await expect(postep(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Zaznaczanie" })).toHaveAttribute("aria-pressed", "true");
    await expect(zaznaczenie(page), `${nazwa}: nowy obraz jest zaznaczony`).toBeVisible();
    await page.keyboard.press("Delete");
    await oczekujBrakuKoloru(page, kolor, `${nazwa}: usunięty`);
    await page.unroute(ADRES_OBRAZU);
  }

  // Duży obraz zajmuje najwyżej 60% widoku (768×432) i zachowuje proporcje.
  await wybierzPlik(page, obraz(ZIELONY, 2000, 1000));
  await oczekujProstokata(page, ZIELONY, { x0: 256, y0: 168, x1: 1024, y1: 552 }, "duży obraz mieści się na ekranie");
});

async function dwieOsoby(browser: Browser) {
  const ola = await wlasciciel(browser, {}, bezKursorow);
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  return { ola: ola.page, kuba: kuba.page };
}

test("druga osoba pobiera obraz dopiero w widoku, do tego czasu widzi szare pole, a po wejściu obraz jest na miejscu", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  let dotarl = false;
  // Druga karta, żeby usłyszeć wiadomości: połączenie sprzed nasłuchu nie zgłasza ramek.
  kuba.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => (dotarl ||= payload.toString().includes('"obraz"'))));
  await kuba.reload();
  await oczekujPolaczenia(kuba);
  const pobieranie = await wstrzymaj(kuba, "GET");
  // Obraz będzie tuż za lewym brzegiem ekranu, ale w kawałku, który ta osoba nadal ogląda.
  await kuba.mouse.move(640, 360);
  await kuba.mouse.wheel(800, 0);
  await dwieKlatki(kuba);

  await wybierzPlik(ola, obraz(ZIELONY));
  await oczekujProstokata(ola, ZIELONY, NA_SRODKU, "obraz u autora");
  await expect.poll(() => dotarl, "element dotarł do drugiej osoby").toBe(true);
  await dwieKlatki(kuba);
  expect(pobieranie.ile(), "obrazu spoza widoku się nie pobiera").toBe(0);

  await kuba.mouse.wheel(-800, 0);
  await expect.poll(pobieranie.ile, "obraz w widoku się pobiera").toBeGreaterThan(0);
  // Punkty leżą między kropkami tła. Cztery w środku obrazu są szare, a cztery tuż obok nadal białe.
  const wSrodku = [{ x: 545, y: 315 }, { x: 735, y: 315 }, { x: 545, y: 405 }, { x: 735, y: 405 }];
  const obok = [{ x: 533, y: 345 }, { x: 747, y: 345 }, { x: 625, y: 303 }, { x: 625, y: 417 }];
  await oczekujKoloru(kuba, SZARY, wSrodku);
  await oczekujKoloru(kuba, BIALY, obok);
  await pobieranie.pusc();
  await oczekujProstokata(kuba, ZIELONY, NA_SRODKU, "obraz u drugiej osoby bez odświeżania");

  for (const page of [ola, kuba]) {
    await page.reload();
    await oczekujPolaczenia(page);
    await oczekujProstokata(page, ZIELONY, NA_SRODKU, "obraz po ponownym wejściu");
  }
});

test("obraz z kreską da się zaznaczyć, przesunąć, przeskalować, powielić i usunąć, a „Cofnij” oddaje każdy krok", async ({
  page,
}) => {
  await mojaTablica(page);
  await wybierzPlik(page, obraz(ZIELONY));
  await oczekujProstokata(page, ZIELONY, NA_SRODKU, "dodany obraz");
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 540, y: 470 }, { x: 740, y: 470 });
  await expect.poll(() => obszarKoloru(page, CZARNY, { x: 500, y: 440, width: 300, height: 60 })).not.toBeNull();
  const kreska = (await obszarKoloru(page, CZARNY, { x: 500, y: 440, width: 300, height: 60 }))!;
  const poczatek = async (opis: string) => {
    await oczekujProstokata(page, ZIELONY, NA_SRODKU, `${opis}: obraz`);
    await oczekujProstokata(page, CZARNY, kreska, `${opis}: kreska`);
  };
  const zaznaczOba = async () => {
    await wybierz(page, "Zaznaczanie");
    await page.keyboard.press("Control+a");
    await expect(zaznaczenie(page)).toBeVisible();
  };
  const przesuniete = ({ x0, y0, x1, y1 }: Prostokat, dx: number, dy: number) => ({
    x0: x0 + dx, y0: y0 + dy, x1: x1 + dx, y1: y1 + dy,
  });

  await zaznaczOba();
  await przeciagnij(page, { x: 640, y: 360 }, { x: 790, y: 410 });
  await oczekujProstokata(page, ZIELONY, przesuniete(NA_SRODKU, 150, 50), "przesunięty obraz");
  await oczekujProstokata(page, CZARNY, przesuniete(kreska, 150, 50), "przesunięta kreska");
  await cofnij(page);
  await poczatek("po cofnięciu przesunięcia");

  await zaznaczOba();
  // Uchwyt w rogu leży 7 px na zewnątrz. Ruch tylko w poziomie, a mimo to musi rosnąć też wysokość.
  const rog = { x: Math.max(NA_SRODKU.x1, kreska.x1) + 7, y: kreska.y1 + 7 };
  await przeciagnij(page, rog, { x: rog.x + 200, y: rog.y });
  await expect
    .poll(async () => {
      const o = await obszarKoloru(page, ZIELONY);
      return o ? o.x1 - o.x0 : 0;
    }, "obraz urósł")
    .toBeGreaterThan(300);
  const duzy = (await obszarKoloru(page, ZIELONY))!;
  expect((duzy.x1 - duzy.x0) / (duzy.y1 - duzy.y0), "proporcje 2 : 1").toBeCloseTo(2, 1);
  await cofnij(page);
  await poczatek("po cofnięciu zmiany rozmiaru");

  await zaznaczOba();
  await page.keyboard.press("Control+d");
  await oczekujProstokata(page, ZIELONY, { ...NA_SRODKU, x1: NA_SRODKU.x1 + 24, y1: NA_SRODKU.y1 + 24 }, "kopia obrazu obok");
  await cofnij(page);
  await poczatek("po cofnięciu powielenia");

  await zaznaczOba();
  await page.keyboard.press("Delete");
  await oczekujBrakuKoloru(page, ZIELONY, "usunięty obraz");
  await oczekujBrakuKoloru(page, CZARNY, "usunięta kreska");
  await cofnij(page);
  await poczatek("po cofnięciu usunięcia");

  await wybierz(page, "Gumka");
  await przeciagnij(page, { x: 600, y: 360 }, { x: 610, y: 360 });
  await oczekujBrakuKoloru(page, ZIELONY, "starty gumką obraz");
  await cofnij(page);
  await poczatek("po cofnięciu gumki");
});

test("zły typ, za duży plik i zerwane połączenie dają komunikat po polsku i nic nie zostawiają", async ({ page }) => {
  const zmiany = wysylaneZmiany(page);
  await mojaTablica(page);
  const odmowa = async (wybrany: ReturnType<typeof plik>, komunikat: RegExp) => {
    await wybierzPlik(page, wybrany);
    await expect(page.getByRole("alert").filter({ hasText: komunikat })).toBeVisible();
    await expect(postep(page)).toBeHidden();
    await expect(zaznaczenie(page)).toBeHidden();
    expect(zmiany, "żadnego elementu na tablicy").toEqual([]);
  };

  // Nazwa i typ kłamią: liczy się zawartość.
  await odmowa(plik(Buffer.from("to nie jest obraz")), /Wybierz PNG, JPEG, WebP albo GIF/);
  // GIF idzie bez zmian, bo zmniejszony straciłby animację, więc jego limit dotyczy pliku takiego, jaki jest.
  const zaDuzy = Buffer.concat([GIF, Buffer.alloc(10 * 1024 * 1024)]);
  await odmowa(plik(zaDuzy, "obraz.gif", "image/gif"), /za duży.*10 MB/);
  await page.route(ADRES_OBRAZU, (route) =>
    route.request().method() === "PUT" ? route.abort("connectionreset") : route.continue(),
  );
  await odmowa(obraz(ZIELONY), /nie dotarł na serwer/);

  // Po usunięciu przeszkody ten sam plik przechodzi, a komunikat znika.
  await page.unroute(ADRES_OBRAZU);
  await wybierzPlik(page, obraz(ZIELONY));
  await oczekujProstokata(page, ZIELONY, NA_SRODKU, "udane dodanie po błędzie");
  await expect(page.getByRole("alert")).toBeHidden();
});

test("po skopiowaniu kresek Ctrl+V wkleja kreski, a obraz skopiowany później wygrywa", async ({ page }) => {
  const zmiany = wysylaneZmiany(page);
  await mojaTablica(page);
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 250, y: 150 }, { x: 450, y: 150 });
  // W schowku systemu leży obraz sprzed kopiowania kresek.
  await doSchowka(page, ZIELONY);
  await wybierz(page, "Zaznaczanie");
  await page.mouse.click(350, 150);
  await expect(zaznaczenie(page)).toBeVisible();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  const KOPIA: Wycinek = { x: 440, y: 165, width: 60, height: 20 };
  await expect.poll(() => obszarKoloru(page, CZARNY, KOPIA), "wklejona kreska").not.toBeNull();
  await oczekujBrakuKoloru(page, ZIELONY, "starszy obraz nie jest wklejany");

  await doSchowka(page, ZIELONY);
  const przed = zmiany.length;
  await page.keyboard.press("Control+v");
  await oczekujProstokata(page, ZIELONY, NA_SRODKU, "wklejony obraz");
  expect(zmiany.length - przed, "sam obraz, bez kresek").toBe(1);
});

test.describe("na telefonie", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("przycisk „Obraz” dodaje zdjęcie, także takie z zapisanym miejscem", async ({ page }) => {
    await mojaTablica(page);
    const dotknij = () => przyciskObraz(page).tap();

    const ekran = { x: 0, y: 0, width: 390, height: 844 };
    await wybierzPlik(page, obraz(ZIELONY, 800, 600), dotknij);
    // 60% szerokości ekranu to 234 px.
    await oczekujProstokata(page, ZIELONY, { x0: 78, y0: 334, x1: 312, y1: 510 }, "zdjęcie na środku telefonu", ekran);

    // Serwer odrzuca pliki z miejscem, więc przyjęcie znaczy, że przeglądarka je usunęła.
    const odpowiedz = page.waitForResponse((r) => ADRES_OBRAZU.test(r.url()) && r.request().method() === "PUT");
    await wybierzPlik(page, plik(jpegZExif(true), "zdjecie.jpg", "image/jpeg"), dotknij);
    expect((await odpowiedz).status()).toBe(204);
    await expect(page.getByRole("alert")).toBeHidden();
  });
});

test.describe("płynność", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("przesuwanie tablicy z szesnastoma obrazami jest płynne", async ({ page }) => {
    await mojaTablica(page);
    const tablica = page.url().split("/").pop()!;
    const ciasteczko = (await page.context().cookies()).find((c) => c.name === CIASTECZKO)!;
    const cookie = `${CIASTECZKO}=${ciasteczko.value}`;
    const karta = await Karta.otworz({ adres: SERWER, tablica }, { cookie });
    // Zdjęcia dużo większe niż to, jak je widać, i każde w osobnym pliku.
    const obrazy = Array.from({ length: 16 }, (_, i) => kolorowyPng(1600 + i, 1200, ZIELONY));
    for (const tresc of obrazy) {
      const odp = await fetch(`${SERWER}/api/tablice/${tablica}/obrazy/${skrot(tresc)}`, {
        method: "PUT",
        headers: { Cookie: cookie, Origin: SERWER },
        body: new Uint8Array(tresc),
      });
      expect(odp.status).toBe(204);
    }
    await karta.zapisz(
      obrazy.map((tresc, i) =>
        dodaj({
          id: randomUUID(), rodzaj: "obraz", skrot: skrot(tresc),
          x: (200 + (i % 4) * 400) * 10, y: (120 + Math.floor(i / 4) * 230) * 10, szerokosc: 3200, wysokosc: 2000,
        }),
      ),
    );
    // 16 obrazów po 320×200 px to około miliona pikseli.
    const caly = { x: 0, y: 0, width: 1920, height: 1080 };
    await expect
      .poll(async () => (await obszarKoloru(page, ZIELONY, caly))?.ile ?? 0, "widać wszystkie obrazy")
      .toBeGreaterThan(900_000);

    await page.mouse.move(960, 540);
    const pomiar = await mierzKlatki(page);
    for (let i = 0; i < 60; i++) {
      const krok = i % 20 < 10 ? 15 : -15;
      await page.mouse.wheel(krok, krok);
      await dwieKlatki(page);
    }
    oczekujPlynnosci(await pomiar.zakoncz());
  });
});
