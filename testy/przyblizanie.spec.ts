/**
 * Przybliżanie: Ctrl lub Cmd z kółkiem, dwa palce i przyciski z procentem. Widok test poznaje po pikselach: mierzy
 * prostokąt zajęty przez narysowany znak. Potrzebuje grupy (role="group") o nazwie „Przybliżenie” z przyciskami
 * „Oddal” i „Przybliż” oraz procentem zapisanym jako „100%”, bez nowych data-testid.
 */
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { dwieKlatki, otworzTablice, przeciagnij, type Punkt, wybierz, zrzutBezObecnosci } from "./tablica";

type Prostokat = { x0: number; y0: number; x1: number; y1: number };

// Okno 1280×720. Płótno zajmuje je całe, więc jego środek to środek okna.
const SRODEK = { x: 640, y: 360 };
// Fragment okna bez nagłówka, paska narzędzi z lewej i dolnych paneli.
const POLE = { x: 96, y: 80, width: 1184, height: 520 };

const panel = (page: Page) => page.getByRole("group", { name: "Przybliżenie" });
const napis = (page: Page) => panel(page).getByText(/^\d+%$/);
const pomniejsz = (page: Page) => panel(page).getByRole("button", { name: "Oddal" });
const powieksz = (page: Page) => panel(page).getByRole("button", { name: "Przybliż" });
const procent = async (page: Page) => parseInt(await napis(page).innerText(), 10);

/** Prostokąt wokół wszystkiego, co narysowane we fragmencie okna. Blade kropki tła są pomijane. */
async function farba(page: Page, clip = POLE): Promise<Prostokat | null> {
  const obraz = await zrzutBezObecnosci(page, clip);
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
        wynik ??= { x0: x, y0: y, x1: x + 1, y1: y + 1 };
        wynik = { x0: Math.min(wynik.x0, x), y0: wynik.y0, x1: Math.max(wynik.x1, x + 1), y1: y + 1 }; // wiersze idą z góry
      }
      return wynik;
    },
    { dane: obraz.toString("base64"), pole: clip },
  );
}

/** Gdzie ma być prostokąt po przybliżeniu `skala` razy, gdy punkt tablicy spod `z` ląduje pod `na`. */
function poPrzyblizeniu({ x0, y0, x1, y1 }: Prostokat, skala: number, z: Punkt, na: Punkt = z): Prostokat {
  const x = (w: number) => na.x + skala * (w - z.x);
  const y = (w: number) => na.y + skala * (w - z.y);
  return { x0: x(x0), y0: y(y0), x1: x(x1), y1: y(y1) };
}

/** Margines na wygładzone krawędzie i na to, że napis podaje procent zaokrąglony do całości. */
async function oczekujFarby(page: Page, oczekiwana: Prostokat, opis: string, clip = POLE) {
  const boki = (p: Prostokat) => [p.x0, p.y0, p.x1, p.y1];
  await expect
    .poll(async () => {
      const jest = await farba(page, clip);
      if (!jest) return "pusto";
      const zgodne = boki(jest).every((w, i) => Math.abs(w - boki(oczekiwana)[i]) <= 4);
      return zgodne ? "na miejscu" : boki(jest).join();
    }, `${opis}: ${boki(oczekiwana).map(Math.round).join()}`)
    .toBe("na miejscu");
}

/** Otwiera tablicę i rysuje na niej ukośny znak blisko środka, ale obok niego. */
async function tablicaZeZnakiem(page: Page): Promise<Prostokat> {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 560, y: 300 }, { x: 620, y: 340 });
  await dwieKlatki(page);
  await expect(napis(page)).toHaveText("100%");
  return (await farba(page))!;
}

/** Kręci kółkiem i czeka, aż strona dostanie zdarzenie i je narysuje. `klawisz` to trzymany Ctrl lub Cmd. */
async function kolko(page: Page, deltaY: number, klawisz: "Control" | "Meta" = "Control") {
  const licznik = () => page.evaluate(() => (window as unknown as { kolka: number }).kolka);
  await page.evaluate(() => {
    const okno = window as unknown as { kolka?: number };
    if (okno.kolka !== undefined) return;
    okno.kolka = 0;
    window.addEventListener("wheel", () => okno.kolka!++, { capture: true });
  });
  const przed = await licznik();
  await page.keyboard.down(klawisz);
  await page.mouse.wheel(0, deltaY);
  await expect.poll(licznik, "kółko dotarło do strony").toBeGreaterThan(przed);
  await page.keyboard.up(klawisz);
  await dwieKlatki(page);
}

/** Kręci, aż napis pokaże granicę zakresu. */
async function dokrecDo(page: Page, granica: 50 | 400) {
  for (let i = 0; i < 20 && (await procent(page)) !== granica; i++) await kolko(page, granica === 400 ? -100 : 100);
  await expect(napis(page)).toHaveText(`${granica}%`);
}

const SPOSOBY = [
  { nazwa: "Ctrl z ząbkiem kółka", klawisz: "Control", delta: -100 },
  { nazwa: "Cmd z ząbkiem kółka", klawisz: "Meta", delta: -100 },
  { nazwa: "rozsuwanie na gładziku", klawisz: "Control", delta: -4 },
] as const;

for (const { nazwa, klawisz, delta } of SPOSOBY) {
  test(`${nazwa}: przybliża i oddala, a punkt pod kursorem zostaje na miejscu`, async ({ page }) => {
    const znak = await tablicaZeZnakiem(page);
    const kursor = { x: 500, y: 280 };
    await page.mouse.move(kursor.x, kursor.y);

    for (let i = 0; i < 3; i++) await kolko(page, delta, klawisz);
    const wieksze = await procent(page);
    expect(wieksze).toBeGreaterThan(100);
    await oczekujFarby(page, poPrzyblizeniu(znak, wieksze / 100, kursor), "po przybliżeniu");

    for (let i = 0; i < 6; i++) await kolko(page, -delta, klawisz);
    const mniejsze = await procent(page);
    expect(mniejsze).toBeLessThan(100);
    await oczekujFarby(page, poPrzyblizeniu(znak, mniejsze / 100, kursor), "po oddaleniu");
  });
}

for (const granica of [400, 50] as const) {
  test(`kółko zatrzymuje się na ${granica}% i dalsze kręcenie nie przesuwa widoku`, async ({ page }) => {
    await tablicaZeZnakiem(page);
    await page.mouse.move(590, 320);
    await dokrecDo(page, granica);
    const naGranicy = await page.screenshot({ clip: POLE });

    await page.mouse.move(900, 500);
    for (let i = 0; i < 3; i++) await kolko(page, granica === 400 ? -100 : 100);
    await expect(napis(page)).toHaveText(`${granica}%`);
    expect((await page.screenshot({ clip: POLE })).equals(naGranicy), "widok bez zmian").toBe(true);

    // Kręcenie z powrotem działa od razu.
    await kolko(page, granica === 400 ? 100 : -100);
    await expect(napis(page)).not.toHaveText(`${granica}%`);
  });
}

// Dwa palce leżą w poziomie, po obu stronach środka. CDP w „touchStart” i „touchMove” przyjmuje wszystkie palce.
function palce(sesja: CDPSession, type: "touchStart" | "touchMove", { x, y }: Punkt, rozstaw: number) {
  const touchPoints = [
    { id: 1, x: x - rozstaw / 2, y },
    { id: 2, x: x + rozstaw / 2, y },
  ];
  return sesja.send("Input.dispatchTouchEvent", { type, touchPoints });
}

test("dwa palce przybliżają wokół środka gestu, który może się przy tym ruszać, także na granicy", async ({ browser }) => {
  const kontekst = await browser.newContext({ hasTouch: true });
  const page = await kontekst.newPage();
  const znak = await tablicaZeZnakiem(page);
  const sesja = await kontekst.newCDPSession(page);

  const start = { x: 500, y: 300 };
  const koniec = { x: 540, y: 330 };
  await palce(sesja, "touchStart", start, 100);
  await palce(sesja, "touchMove", { x: 520, y: 315 }, 150);
  await palce(sesja, "touchMove", koniec, 200);
  await expect(napis(page)).toHaveText("200%");
  await oczekujFarby(page, poPrzyblizeniu(znak, 2, start, koniec), "rozsunięcie z ruchem środka");

  // Daleko za granicę, a potem z powrotem: zsunięcie o połowę od razu daje połowę z 400%.
  await palce(sesja, "touchMove", koniec, 800);
  await expect(napis(page)).toHaveText("400%");
  await oczekujFarby(page, poPrzyblizeniu(znak, 4, start, koniec), "na granicy");
  const przesuniety = { x: 500, y: 320 };
  await palce(sesja, "touchMove", przesuniety, 1000);
  await expect(napis(page)).toHaveText("400%");
  await oczekujFarby(page, poPrzyblizeniu(znak, 4, start, przesuniety), "na granicy środek nadal przesuwa tablicę");
  await palce(sesja, "touchMove", przesuniety, 500);
  await expect(napis(page)).toHaveText("200%");
  await oczekujFarby(page, poPrzyblizeniu(znak, 2, start, przesuniety), "po zawróceniu");

  await sesja.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await kontekst.close();
});

test("przyciski przechodzą po progach względem środka ekranu, a na granicy są nieaktywne", async ({ page }) => {
  const znak = await tablicaZeZnakiem(page);

  async function klikaj(przycisk: ReturnType<typeof powieksz>, progi: number[]) {
    for (const prog of progi) {
      await przycisk.click();
      await expect(napis(page)).toHaveText(`${prog}%`);
      await oczekujFarby(page, poPrzyblizeniu(znak, prog / 100, SRODEK), `przy ${prog}%`);
    }
  }

  await klikaj(powieksz(page), [125, 150, 200, 300, 400]);
  await expect(powieksz(page)).toBeDisabled();
  await expect(pomniejsz(page)).toBeEnabled();

  await klikaj(pomniejsz(page), [300, 200, 150, 125, 100, 75, 50]);
  await expect(pomniejsz(page)).toBeDisabled();
  await expect(powieksz(page)).toBeEnabled();

  // Z przybliżenia spoza progów, ustawionego kółkiem, przycisk idzie do najbliższego progu.
  await klikaj(powieksz(page), [75, 100]);
  await page.mouse.move(SRODEK.x, SRODEK.y);
  await kolko(page, -100);
  const pomiedzy = await procent(page);
  expect(pomiedzy).toBeGreaterThan(100);
  expect(pomiedzy).toBeLessThan(150);
  await klikaj(powieksz(page), [pomiedzy < 125 ? 125 : 150]);
});

test("Ctrl z kółkiem nie powiększa strony ani nad tablicą, ani nad panelami i oknem „Zaproś”", async ({ page }) => {
  await otworzTablice(page);
  await page.evaluate(() => {
    const okno = window as unknown as { niezatrzymane: number };
    okno.niezatrzymane = 0;
    window.addEventListener("wheel", (zdarzenie) => {
      if (!zdarzenie.defaultPrevented) okno.niezatrzymane++;
    });
  });
  const niezatrzymane = () => page.evaluate(() => (window as unknown as { niezatrzymane: number }).niezatrzymane);
  async function zakrecNad(cel: ReturnType<typeof powieksz>, opis: string) {
    await cel.hover();
    for (const klawisz of ["Control", "Meta"] as const) await kolko(page, -100, klawisz);
    expect(await niezatrzymane(), `przeglądarka mogłaby powiększyć stronę: ${opis}`).toBe(0);
  }

  await zakrecNad(napis(page), "panel przybliżania");
  await zakrecNad(page.getByRole("button", { name: "Gumka" }), "pasek narzędzi");
  await zakrecNad(page.getByRole("heading", { name: "Tablica bez nazwy" }), "nazwa tablicy");
  await zakrecNad(page.getByRole("button", { name: "Zaproś" }), "przycisk „Zaproś”");
  await page.getByRole("button", { name: "Zaproś" }).click();
  await zakrecNad(page.getByRole("dialog"), "okno „Zaproś”");
  await expect(napis(page), "nad panelami tablica też się nie przybliża").toHaveText("100%");
  await page.keyboard.press("Escape");

  await page.mouse.move(SRODEK.x, SRODEK.y);
  await kolko(page, -100);
  await expect(napis(page)).not.toHaveText("100%");
  expect(await niezatrzymane(), "nad tablicą").toBe(0);
});

test("przy 400% kreska ma ostre krawędzie, a nowa powstaje dokładnie pod kursorem", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Ołówek");
  // Pozioma kreska przez środek ekranu, więc po przybliżeniu przyciskami zostaje na tej samej wysokości.
  await przeciagnij(page, { x: 600, y: SRODEK.y }, { x: 680, y: SRODEK.y });
  await dwieKlatki(page);
  for (let i = 0; i < 5; i++) await powieksz(page).click();
  await expect(napis(page)).toHaveText("400%");

  /** Ile pikseli w pionowym przekroju kreski jest pełnych, a ile to półcienie na krawędziach. */
  async function przekroj() {
    const obraz = await page.screenshot({ clip: { x: SRODEK.x + 20, y: SRODEK.y - 20, width: 1, height: 40 } });
    return page.evaluate(async (dane) => {
      const bajty = Uint8Array.from(atob(dane), (znak) => znak.charCodeAt(0));
      const bitmapa = await createImageBitmap(new Blob([bajty], { type: "image/png" }));
      const plotno = new OffscreenCanvas(1, bitmapa.height).getContext("2d")!;
      plotno.drawImage(bitmapa, 0, 0);
      const piksele = plotno.getImageData(0, 0, 1, bitmapa.height).data;
      const krycia = Array.from({ length: bitmapa.height }, (_, i) => 1 - piksele[4 * i] / 255);
      return { pelne: krycia.filter((k) => k > 0.9).length, polcienie: krycia.filter((k) => k > 0.2 && k <= 0.9).length };
    }, obraz.toString("base64"));
  }
  // Kreska 3 px przy 100% ma przy 400% 12 px. Rozciągnięty obraz miałby po kilka pikseli półcienia z każdej strony.
  await expect.poll(async () => (await przekroj()).pelne, "pełne piksele kreski").toBeGreaterThanOrEqual(10);
  const { pelne, polcienie } = await przekroj();
  expect(pelne).toBeLessThanOrEqual(13);
  expect(polcienie, "rozmyte piksele na obu krawędziach razem").toBeLessThanOrEqual(2);

  const od = { x: 201, y: 501 };
  const doPunktu = { x: 303, y: 501 };
  const okolica = { x: 150, y: 450, width: 220, height: 100 };
  await przeciagnij(page, od, doPunktu);
  const nowa = { x0: od.x - 6, y0: od.y - 6, x1: doPunktu.x + 6, y1: od.y + 6 };
  await oczekujFarby(page, nowa, "nowa kreska pod kursorem", okolica);

  // Po powrocie do 100% kreska leży w tym samym miejscu tablicy.
  for (let i = 0; i < 5; i++) await pomniejsz(page).click();
  await expect(napis(page)).toHaveText("100%");
  await oczekujFarby(page, poPrzyblizeniu(nowa, 1 / 4, SRODEK), "przy 100%", {
    x: 500,
    y: 370,
    width: 150,
    height: 60,
  });
});

for (const szerokosc of [1280, 320]) {
  test(`przy szerokości ${szerokosc} px panel jest po prawej na dole i nie zasłania narzędzi ani kolorów`, async ({ page }) => {
    await page.setViewportSize({ width: szerokosc, height: 720 });
    await otworzTablice(page);
    const ramka = (await panel(page).boundingBox())!;
    expect(szerokosc - (ramka.x + ramka.width), "odstęp od prawej").toBeCloseTo(16, 0);
    expect(ramka.y, "dolna połowa okna").toBeGreaterThan(360);
    expect(ramka.y + ramka.height).toBeLessThanOrEqual(720);

    // Kolory są otwarte, gdy mysz jest nad Ołówkiem.
    await page.getByRole("button", { name: "Ołówek" }).hover();
    for (const nazwa of ["Łapka", "Ołówek", "Gumka", "Czarny", "Fioletowy półprzezroczysty"]) {
      const inny = (await page.getByRole("button", { name: nazwa }).boundingBox())!;
      const nachodza =
        inny.x < ramka.x + ramka.width &&
        ramka.x < inny.x + inny.width &&
        inny.y < ramka.y + ramka.height &&
        ramka.y < inny.y + inny.height;
      expect(nachodza, `panel nachodzi na „${nazwa}”`).toBe(false);
    }
  });
}
