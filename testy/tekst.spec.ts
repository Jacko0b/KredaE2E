/**
 * KRE-143: narzędzie „Tekst”. Klik otwiera pole, które rośnie z tekstem, a gotowy tekst rysuje się na płótnie
 * i działa jak inne elementy.
 *
 * Z projektu ekranu test zakłada: w pasku „Narzędzia” przycisk „Tekst” (aria-pressed) i pole o roli textbox i nazwie
 * „Tekst na tablicy”. Lewy brzeg pola jest w miejscu kliknięcia, a środek pierwszego wiersza na jego wysokości.
 * Nowych data-testid nie trzeba.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { bezKursorow, type Kolor, kreskiNaSerwerze, oczekujKoloru, oczekujPolaczenia, wlasciciel, zaproszona } from "./dwie-osoby";
import { dodaj, idElementow, Karta, zamykajKartyPoTestach } from "./karta";
import { tablicaZOsobami } from "./konta";
import { wyslaneZmiany } from "./ksztalty";
import { farba, policzPiksele, POLE, type Prostokat } from "./piksele";
import { ramkaZaznaczenia } from "./ramka-zaznaczenia";
import { obrazDoSchowka } from "./schowek";
import { sprzatajPoTestach, STRONA } from "./serwer";
import { dokrecDo, dwieKlatki, otworzTablice, pasekNarzedzi, przeciagnij, type Punkt, wybierz } from "./tablica";
import { ramka } from "./uklad";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const START: Punkt = { x: 400, y: 300 };
/** Puste miejsce, którego klik kończy pisanie. */
const OBOK: Punkt = { x: 1000, y: 540 };

const narzedzie = (page: Page) => pasekNarzedzi(page).getByRole("button", { name: "Tekst", exact: true });
const pole = (page: Page) => page.getByRole("textbox", { name: "Tekst na tablicy" });
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true });
/** Treść pola, niezależnie od tego, czy to textarea, czy element z contenteditable. */
const tresc = (page: Page) =>
  pole(page).evaluate((e) => (e instanceof HTMLTextAreaElement ? e.value : (e as HTMLElement).innerText));

async function tablica(page: Page) {
  await otworzTablice(page);
  await oczekujPolaczenia(page);
}

async function wybierzTekst(page: Page) {
  await narzedzie(page).click();
  await expect(narzedzie(page)).toHaveAttribute("aria-pressed", "true");
}

/** Klika w tablicę i pisze od razu, bez dotykania pola. Narzędzie „Tekst” musi być wybrane. */
async function napisz(page: Page, punkt: Punkt, tekst: string) {
  await page.mouse.click(punkt.x, punkt.y);
  await expect(pole(page)).toBeFocused();
  const [pierwszy, ...reszta] = tekst.split("\n");
  await page.keyboard.type(pierwszy);
  for (const wiersz of reszta) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(wiersz);
  }
}

async function zakoncz(page: Page) {
  await page.mouse.click(OBOK.x, OBOK.y);
  await expect(pole(page)).toBeHidden();
  await dwieKlatki(page);
}

/** Numery ciemnych pikseli, czyli liter: szara ramka pola i kropki tła są jaśniejsze. */
const litery = (page: Page) =>
  policzPiksele(page, POLE, ({ data }) => {
    const ciemne: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) < 100) ciemne.push(i / 4);
    }
    return ciemne.join(",");
  });

async function napis(page: Page): Promise<Prostokat> {
  await expect.poll(() => farba(page), "widać tekst").not.toBeNull();
  return (await farba(page))!;
}

/** Czeka, aż litery na tym ekranie będą dokładnie te same. */
const oczekujLiter = (page: Page, wzor: string, opis: string) => expect.poll(async () => (await litery(page)) === wzor, opis).toBe(true);

async function dwieOsoby(browser: Browser) {
  let wyslane!: ReturnType<typeof wyslaneZmiany>;
  const ola = await wlasciciel(browser, {}, async (page) => {
    wyslane = wyslaneZmiany(page);
    await bezKursorow(page);
  });
  const kuba = await zaproszona(browser, ola, {}, bezKursorow);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  return { id: ola.id, ola: ola.page, kuba: kuba.page, wyslane };
}

test("klik otwiera pole, w którym od razu można pisać, a pole rośnie z tekstem w prawo i w dół", async ({ page }) => {
  await tablica(page);
  await wybierzTekst(page);
  await napisz(page, START, "A");
  const male = await ramka(pole(page));
  expect(Math.abs(male.x - START.x), "lewy brzeg w miejscu kliknięcia").toBeLessThanOrEqual(2);
  expect(Math.abs(male.y + male.height / 2 - START.y), "środek wiersza na wysokości kliknięcia").toBeLessThanOrEqual(2);

  await page.keyboard.type("la ma kota, a kot ma bardzo długi ogon");
  await expect.poll(async () => (await ramka(pole(page))).width, "szerokość").toBeGreaterThan(male.width + 200);
  const szerokie = await ramka(pole(page));
  expect(szerokie.height, "jeden wiersz się nie łamie").toBeCloseTo(male.height, 0);

  await page.keyboard.press("Enter");
  await page.keyboard.type("drugi");
  await page.keyboard.press("Enter");
  await page.keyboard.type("trzeci");
  await expect.poll(async () => (await ramka(pole(page))).height, "wysokość").toBeGreaterThan(male.height * 2.5);
  const wysokie = await ramka(pole(page));
  expect([wysokie.x, wysokie.y], "lewy górny róg stoi").toEqual([male.x, male.y]);
});

test("po kliknięciu obok tekst wygląda i leży tak samo przy 100, 400 i 50%, druga osoba go widzi i zostaje po odświeżeniu", async ({
  browser,
}) => {
  const { ola, kuba, wyslane } = await dwieOsoby(browser);
  await wybierzTekst(ola);
  await napisz(ola, START, "Zażółć gęślą\njaźń");
  await expect.poll(() => litery(ola), "litery widać już w trakcie pisania").not.toBe("");
  await dwieKlatki(ola);
  const przed = await litery(ola);
  await zakoncz(ola);
  await expect(pole(ola), "klik obok tylko kończy").toBeHidden();
  await expect(narzedzie(ola)).toHaveAttribute("aria-pressed", "true");
  await oczekujLiter(ola, przed, "te same piksele po zakończeniu");
  await oczekujLiter(kuba, przed, "druga osoba widzi to samo");

  // Dane to lista fragmentów, jak w architekturze.
  expect(wyslane.zmiany).toHaveLength(1);
  expect(wyslane.zmiany[0].zmiany).toEqual([
    {
      operacja: "dodaj",
      element: expect.objectContaining({
        rodzaj: "tekst",
        fragmenty: [{ tekst: "Zażółć gęślą\njaźń", rozmiar: 240, kolor: "#000000" }],
      }),
    },
  ]);

  await ola.reload();
  await oczekujPolaczenia(ola);
  await dwieKlatki(ola);
  await oczekujLiter(ola, przed, "po odświeżeniu");

  for (const przyblizenie of [400, 50] as const) {
    await ola.mouse.move(640, 360);
    await dokrecDo(ola, przyblizenie);
    await wybierzTekst(ola);
    const bezNowego = await litery(ola);
    await napisz(ola, { x: 300, y: 250 }, "Łódź 123");
    await expect.poll(async () => (await litery(ola)) !== bezNowego, `litery przy ${przyblizenie}%`).toBe(true);
    await dwieKlatki(ola);
    const wPolu = await litery(ola);
    await ola.keyboard.press("Escape");
    await expect(pole(ola)).toBeHidden();
    await dwieKlatki(ola);
    await oczekujLiter(ola, wPolu, `te same piksele po zakończeniu przy ${przyblizenie}%`);
  }
});

test("podwójne kliknięcie otwiera tekst do poprawy, a „Cofnij” oddaje poprzednią treść", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await wybierzTekst(ola);
  await napisz(ola, START, "stara treść");
  await zakoncz(ola);
  const stary = await litery(ola);
  await oczekujLiter(kuba, stary, "druga osoba widzi tekst");

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.dblclick(START.x + 30, START.y);
  await expect(pole(ola)).toBeFocused();
  await expect.poll(() => tresc(ola)).toBe("stara treść");
  // Ctrl+A należy do pola, a nie do tablicy.
  await ola.keyboard.press("Control+a");
  await ola.keyboard.type("zupełnie nowa i dłuższa treść");
  await zakoncz(ola);
  await expect.poll(async () => (await napis(kuba)).x1, "nowa treść u drugiej osoby").toBeGreaterThan(START.x + 250);

  await cofnij(ola).click();
  await ola.mouse.click(OBOK.x, OBOK.y); // zdejmuje zaznaczenie, gdyby zostało
  await oczekujLiter(kuba, stary, "poprzednia treść po „Cofnij”");
  await ola.mouse.dblclick(START.x + 30, START.y);
  await expect.poll(() => tresc(ola)).toBe("stara treść");
});

/** Poprawia tekst w START i odjeżdża kółkiem tak daleko, że przeglądarka zapomina kawałki z tym tekstem. */
async function poprawIOdjedz(page: Page, wyslane: ReturnType<typeof wyslaneZmiany>) {
  const prosby = () => wyslane.inne.filter((typ) => typ === "kawalki").length;
  await wybierz(page, "Zaznaczanie");
  await page.mouse.dblclick(START.x + 30, START.y);
  await expect(pole(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" i dopisek");
  for (let ruch = 0; ruch < 30; ruch++) {
    const przedtem = prosby();
    await page.mouse.wheel(0, 3000);
    await expect.poll(prosby, "prośba o następne kawałki").toBeGreaterThan(przedtem);
  }
}

test("tekst poprawiany po odjechaniu daleko zmienia się, zamiast zostać podwójnie, i da się to cofnąć", async ({ browser }) => {
  const { ola, kuba, wyslane } = await dwieOsoby(browser);
  await wybierzTekst(ola);
  await napisz(ola, START, "stara treść");
  await zakoncz(ola);
  const stary = await litery(ola);
  await oczekujLiter(kuba, stary, "druga osoba widzi tekst");

  await poprawIOdjedz(ola, wyslane);
  await zakoncz(ola);
  await expect.poll(() => wyslane.zmiany.length).toBe(2);
  const [[dodanie], [poprawka]] = wyslane.zmiany.map(({ zmiany }) => zmiany);
  expect(poprawka).toMatchObject({
    operacja: "zmien",
    element: { ...dodanie.element, szerokosc: expect.any(Number), fragmenty: [{ tekst: "stara treść i dopisek" }] },
  });
  await expect.poll(async () => (await litery(kuba)) === stary, "poprawka u drugiej osoby").toBe(false);

  await cofnij(ola).click();
  await oczekujLiter(kuba, stary, "poprzednia treść po „Cofnij”");
});

test("gdy ktoś usunie tekst poprawiany daleko od niego, napisana treść zostaje jako nowy tekst", async ({ browser }) => {
  const { id, ola, kuba, wyslane } = await dwieOsoby(browser);
  await wybierzTekst(ola);
  await napisz(ola, START, "stara treść");
  await zakoncz(ola);
  const stary = await napis(kuba);

  await poprawIOdjedz(ola, wyslane);
  await wybierz(kuba, "Gumka");
  await przeciagnij(kuba, { x: START.x + 30, y: START.y - 60 }, { x: START.x + 30, y: START.y + 60 });
  await expect.poll(() => farba(kuba), "tekst zmazany").toBeNull();
  await expect.poll(() => kreskiNaSerwerze(kuba, id), "usunięcie zapisane").toEqual([]);

  await zakoncz(ola);
  await expect.poll(async () => (await farba(kuba))?.x1 ?? 0, "cała treść wraca").toBeGreaterThan(stary.x1 + 20);
  expect(wyslane.zmiany.map(({ zmiany }) => zmiany[0].operacja)).toEqual(["dodaj", "zmien", "dodaj"]);
});

test("puste pole nie zostawia elementu, a kod HTML widać jako zwykły tekst", async ({ browser }) => {
  const { ola, kuba, wyslane } = await dwieOsoby(browser);
  await wybierzTekst(ola);
  await napisz(ola, START, "");
  await zakoncz(ola);
  await napisz(ola, START, "   \n  ");
  await ola.keyboard.press("Escape");
  await expect(pole(ola)).toBeHidden();
  await dwieKlatki(ola);
  expect(await farba(ola), "nic na tablicy").toBeNull();
  expect(wyslane.zmiany, "puste pole nic nie wysyła").toHaveLength(0);

  await napisz(ola, START, "nie");
  await zakoncz(ola);
  const nie = await napis(kuba);
  const html = "<b>nie</b>";
  await napisz(ola, { x: 400, y: 420 }, html);
  await zakoncz(ola);
  // Sam wyraz między znacznikami byłby tak szeroki jak „nie” wyżej.
  await expect
    .poll(async () => (await farba(kuba, { x: 96, y: 390, width: 900, height: 60 }))?.x1 ?? 0, "znaczniki widać dosłownie")
    .toBeGreaterThan(nie.x0 + 2.5 * (nie.x1 - nie.x0));
  await expect(kuba.locator("b", { hasText: "nie" })).toHaveCount(0);
  expect(wyslane.zmiany).toHaveLength(2);
  expect(wyslane.zmiany[1].zmiany[0].element).toMatchObject({ fragmenty: [{ tekst: html }] });

  // Poprawiany tekst, z którego nic nie zostało, znika.
  await ola.mouse.click(START.x + 10, START.y);
  await expect.poll(() => tresc(ola)).toBe("nie");
  await ola.keyboard.press("Control+a");
  await ola.keyboard.press("Delete");
  await zakoncz(ola);
  await expect.poll(async () => (await farba(kuba))?.y0 ?? 0, "został tylko drugi tekst").toBeGreaterThan(390);
  expect(wyslane.zmiany[2].zmiany).toEqual([expect.objectContaining({ operacja: "usun" })]);
});

test("tekst z polskimi znakami i emoji da się zaznaczyć, przesunąć, powielić i zmazać gumką", async ({ browser }) => {
  const { ola, kuba } = await dwieOsoby(browser);
  const tekst = "Zażółć gęślą jaźń 😀";
  await wybierzTekst(ola);
  await napisz(ola, START, tekst);
  await zakoncz(ola);
  const przed = await napis(ola);

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(START.x + 60, START.y);
  await expect.poll(() => ramkaZaznaczenia(ola), "ramka zaznaczenia").not.toBeNull();
  await przeciagnij(ola, { x: START.x + 60, y: START.y }, { x: START.x + 160, y: START.y + 100 });
  const przesuniety = (r: Prostokat | null) =>
    !!r && [r.x0 - przed.x0, r.y0 - przed.y0, r.x1 - przed.x1, r.y1 - przed.y1].every((d) => Math.abs(d - 100) <= 2);
  await expect.poll(async () => przesuniety(await farba(kuba)), "przesunięty u drugiej osoby").toBe(true);

  await ola.keyboard.press("Control+d");
  await expect.poll(async () => (await napis(kuba)).x1, "kopia obok").toBeGreaterThan(przed.x1 + 100 + 20);
  await expect.poll(async () => (await napis(kuba)).y1, "kopia niżej").toBeGreaterThan(przed.y1 + 100 + 20);

  await ola.reload();
  await oczekujPolaczenia(ola);
  await wybierzTekst(ola);
  await ola.mouse.click(START.x + 110, START.y + 100);
  await expect.poll(() => tresc(ola), "znaki bez zmian").toBe(tekst);
  await ola.keyboard.press("Escape");
  await expect(pole(ola)).toBeHidden();

  await wybierz(ola, "Gumka");
  await przeciagnij(ola, { x: START.x + 130, y: START.y + 50 }, { x: START.x + 130, y: START.y + 180 });
  await expect.poll(() => farba(kuba), "oba teksty zmazane").toBeNull();
});

test("wklejenie w trakcie pisania wstawia do pola sam tekst, a poza polem to samo wklejenie dodaje obraz", async ({ page }) => {
  const ZIELONY: Kolor = [0, 160, 60];
  const wyslane = wyslaneZmiany(page);
  await tablica(page);
  await obrazDoSchowka(page, ZIELONY, " ma kota");
  await wybierzTekst(page);
  await napisz(page, START, "Ala");
  await page.keyboard.press("Control+v");
  await expect.poll(() => tresc(page)).toBe("Ala ma kota");

  await zakoncz(page);
  await page.keyboard.press("Control+v");
  await oczekujKoloru(page, ZIELONY, [{ x: 640, y: 360 }]);
  // Obrazy dodają się po kolei, więc ten z pola byłby tu pierwszy.
  await expect.poll(() => wyslane.zmiany.flatMap(({ zmiany }) => zmiany.map((z) => z.element?.rodzaj))).toEqual(["tekst", "obraz"]);
});

test("serwer przyjmuje tekst w podanych zakresach i odrzuca pozostałe", async () => {
  const { miejsce, osoby } = await tablicaZOsobami(1);
  const karta = await Karta.otworz(miejsce, osoby[0]);
  const fragment = (tekst: string, rozmiar = 240) => ({ tekst, rozmiar, kolor: "#000000" });
  const element = (zmiany: object = {}) => ({
    id: randomUUID(),
    rodzaj: "tekst",
    x: 1000,
    y: 1000,
    szerokosc: 2000,
    wysokosc: 324,
    fragmenty: [fragment("Zażółć 😀\nabc")],
    ...zmiany,
  });
  // Limit liczy znaki Unicode, a nie bajty ani jednostki UTF-16.
  const dobre = [element(), element({ fragmenty: [fragment("😀".repeat(10_000))] })];
  for (const dobry of dobre) await karta.zapisz([dodaj(dobry)]);

  const zle: [string, object][] = [
    ["brak fragmentów", { fragmenty: [] }],
    ["pusty fragment", { fragmenty: [fragment("")] }],
    ["same spacje i wiersze", { fragmenty: [fragment("  \n ")] }],
    ["za długi", { fragmenty: [fragment("a".repeat(5000)), fragment("a".repeat(5001))] }],
    ["za dużo fragmentów", { fragmenty: Array.from({ length: 501 }, () => fragment("a")) }],
    ["znak sterujący", { fragmenty: [fragment("a\u0007b")] }],
    ["rozmiar zero", { fragmenty: [fragment("a", 0)] }],
    ["za duży rozmiar", { fragmenty: [fragment("a", 100_001)] }],
    ["zły kolor", { fragmenty: [{ ...fragment("a"), kolor: "red" }] }],
    ["szerokość zero", { szerokosc: 0 }],
    ["za wysoki", { wysokosc: 2_000_000_001 }],
    ["bez szerokości", { szerokosc: undefined }],
  ];
  for (const [opis, zmiany] of zle) {
    const id = randomUUID();
    karta.wyslij({ typ: "zmiana", id, zmiany: [dodaj(element(zmiany))] });
    const odpowiedz = await karta.wiadomosc(opis, (w) => (w.typ === "blad" || w.typ === "potwierdzenie") && w.id === id);
    expect(odpowiedz.typ, opis).toBe("blad");
  }

  const [kawalek] = await karta.patrz([{ x: 0, y: 0 }]);
  expect(idElementow([kawalek]).sort()).toEqual(dobre.map((e) => e.id).sort());
  expect(kawalek.elementy).toEqual(expect.arrayContaining(dobre.map((e) => expect.objectContaining(e))));
});

test("edytor i czcionka wczytują się dopiero po wybraniu „Tekst”, a kod pobrany wcześniej ma po gzip najwyżej 150 KB", async ({
  page,
}) => {
  const pobrane: string[] = [];
  page.on("request", (zadanie) => pobrane.push(new URL(zadanie.url()).pathname));
  await tablica(page);
  const kod = () => new Set(pobrane.filter((p) => /\.(js|css)$/.test(p)));
  const naStart = [...kod()];
  expect(naStart.some((p) => p.endsWith(".js")), "kod strony").toBe(true);
  const rozmiar = ["/index.html", ...naStart].reduce((suma, plik) => suma + gzipSync(readFileSync(join(STRONA, plik))).length, 0);
  expect(rozmiar).toBeLessThanOrEqual(150 * 1024);
  expect(pobrane.filter((p) => /\.woff2?$/.test(p)), "czcionka przy pustej tablicy").toEqual([]);

  await wybierzTekst(page);
  await expect.poll(() => kod().size, "edytor w osobnym pliku").toBeGreaterThan(naStart.length);
  await expect.poll(() => pobrane.some((p) => /\.woff2$/.test(p)), "czcionka z własnego adresu").toBe(true);
});

test.describe("kliknięcie przed końcem wczytywania edytora", () => {
  /** Klika w tablicę, zanim przyjdzie kod edytora. Oddaje funkcję, która go wpuszcza i czeka, aż zadziała. */
  async function kliknijZaWczesnie(page: Page) {
    await tablica(page);
    let wpusc!: () => void;
    const wolno = new Promise<void>((gotowe) => { wpusc = gotowe; });
    await page.route("**/*.js", async (trasa) => {
      await wolno;
      await trasa.continue();
    });
    const prosba = page.waitForRequest("**/*.js");
    await wybierzTekst(page);
    const edytor = (await prosba).url();
    await page.mouse.click(START.x, START.y);
    await expect(pole(page)).toBeHidden();
    return async () => {
      wpusc();
      await page.evaluate(async (adres) => void (await import(adres)), edytor);
      await page.waitForFunction(() => document.fonts.size > 0); // pole czeka też na czcionkę
      await dwieKlatki(page);
    };
  }

  test("otwiera pole, gdy edytor się wczyta", async ({ page }) => {
    const wczytaj = await kliknijZaWczesnie(page);
    await wczytaj();
    await expect(pole(page)).toBeFocused();
  });

  test("nie zabiera fokusu nazwie, którą osoba zaczęła w tym czasie zmieniać", async ({ page }) => {
    const wczytaj = await kliknijZaWczesnie(page);
    const nazwa = page.getByRole("textbox", { name: "Nazwa tablicy" });
    await page.getByTitle("Zmień nazwę").click();
    await page.keyboard.type("Now");
    await wczytaj();
    await expect(nazwa).toBeFocused();
    await page.keyboard.type("a");
    await expect(nazwa).toHaveValue("Nowa");
    await expect(pole(page)).toHaveCount(0);
  });

  test("nie otwiera pola pod oknem „Zaproś”, a następne kliknięcie otwiera jedno", async ({ page }) => {
    const wczytaj = await kliknijZaWczesnie(page);
    await page.getByRole("button", { name: "Zaproś", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await wczytaj();
    await expect(pole(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.mouse.click(START.x, START.y);
    await expect(pole(page)).toBeFocused();
    await expect(pole(page)).toHaveCount(1);
  });
});

test.describe("na telefonie", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("klawiatura nie zasłania pisanego tekstu", async ({ page }) => {
    await tablica(page);
    await narzedzie(page).tap();
    await expect(narzedzie(page)).toHaveAttribute("aria-pressed", "true");
    await page.touchscreen.tap(100, 700);
    await expect(pole(page)).toBeFocused();
    await page.keyboard.type("nisko");

    // Klawiatura zabiera dół ekranu. Playwright jej nie pokaże, więc okno się zmniejsza.
    await page.setViewportSize({ width: 390, height: 508 });
    const widacKoniec = (opis: string) =>
      expect
        .poll(async () => {
          const { y, height } = await ramka(pole(page));
          const pasek = await ramka(pasekNarzedzi(page));
          const dol = Math.min(508, pasek.y > 254 ? pasek.y : 508);
          // Ostatni wiersz, w którym stoi karetka, kończy pole.
          return y + height <= dol && y + height >= 80 + 30 ? "widać" : `pole od ${y} do ${y + height}, wolne do ${dol}`;
        }, opis)
        .toBe("widać");
    await widacKoniec("pierwszy wiersz nad klawiaturą");
    for (let i = 2; i <= 15; i++) {
      await page.keyboard.press("Enter");
      await page.keyboard.type(`wiersz ${i}`);
    }
    await widacKoniec("piętnasty wiersz nad klawiaturą");
  });
});
