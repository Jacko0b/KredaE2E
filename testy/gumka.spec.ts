/**
 * KRE-022: gumka usuwa całe elementy u wszystkich, a jedno przeciągnięcie to jedna zmiana: inni widzą ją dopiero po
 * puszczeniu. Obie przeglądarki mają to samo okno, więc przed przesunięciem widoku ten sam punkt ekranu to ten sam
 * punkt tablicy. Kursor gumki to plik /gumka-kursor.svg, a jego
 * ciemne kółko ma promień, w którym gumka usuwa, co mówi też komentarz w tym pliku. Nowych data-testid nie trzeba.
 */
import { expect, type Page, test } from "@playwright/test";
import {
  type Kolor,
  obecnosc,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  stan,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { sprzatajPoTestach } from "./serwer";
import { dokrecDo, dwieKlatki, otworzTablice, przeciagnij, przekroj, type Punkt, wybierz, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
const CZERWONY: Kolor = [255, 0, 0];

const poziomo = (y: number): Punkt[] => [300, 500, 700].map((x) => ({ x, y }));
const narysuj = (page: Page, y: number) => przeciagnij(page, { x: 250, y }, { x: 750, y });

type Wiadomosc = { typ: string; zmiany?: { operacja: string }[] };

/** Zbiera to, co strona wysyła i odbiera przez WebSocket. Trzeba wywołać, zanim otworzy tablicę. */
function podsluch() {
  const wyslaneListy: Wiadomosc[] = [];
  const odebrane: Wiadomosc[] = [];
  let zamkniete = 0;
  return {
    wyslaneListy,
    odebrane,
    zamkniete: () => zamkniete,
    async podlacz(page: Page) {
      page.on("websocket", (ws) => {
        ws.on("framesent", ({ payload }) => {
          const wiadomosc: Wiadomosc = JSON.parse(payload.toString());
          if (wiadomosc.typ === "zmiana") wyslaneListy.push(wiadomosc);
        });
        ws.on("framereceived", ({ payload }) => odebrane.push(JSON.parse(payload.toString())));
        ws.on("close", () => zamkniete++);
      });
    },
  };
}

/** Naciska w pierwszym punkcie i prowadzi przez następne. Przycisk zostaje wciśnięty. */
async function przytrzymaj(page: Page, od: Punkt, ...przez: Punkt[]) {
  await page.mouse.move(od.x, od.y);
  await page.mouse.down();
  for (const punkt of przez) await page.mouse.move(punkt.x, punkt.y, { steps: 20 });
}

test("jedno przeciągnięcie gumką usuwa całe kreski jedną zmianą, u innych po puszczeniu i na stałe", async ({
  browser,
}) => {
  const ola = await wlasciciel(browser);
  const siec = podsluch();
  const kuba = await zaproszona(browser, ola, {}, siec.podlacz);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);

  await wybierz(ola.page, "Ołówek");
  for (const y of [260, 330, 450]) await narysuj(ola.page, y);
  // Pionowa kreska przecina dwie usuwane, ale gumka jej nie dotyka.
  await wybierzWPanelu(ola.page, "Ołówek", "Czerwony");
  await przeciagnij(ola.page, { x: 650, y: 230 }, { x: 650, y: 380 });
  const usuwane = [...poziomo(260), ...poziomo(330)];
  const pionowa = [230, 260, 330, 380].map((y) => ({ x: 650, y }));
  const czarnePozaPionowa = usuwane.filter(({ x }) => x !== 650);
  await oczekujKoloru(kuba.page, CZARNY, [...czarnePozaPionowa, ...poziomo(450)]);
  await oczekujKoloru(kuba.page, CZERWONY, pionowa);

  await wybierz(kuba.page, "Gumka");
  await przeciagnij(kuba.page, { x: 900, y: 230 }, { x: 900, y: 360 }); // po pustym miejscu
  await przytrzymaj(kuba.page, { x: 400, y: 230 }, { x: 400, y: 360 });
  await oczekujPustki(kuba.page, usuwane.filter(({ x }) => x !== 650));
  await oczekujKoloru(kuba.page, CZERWONY, pionowa);
  expect(siec.wyslaneListy, "listy zmian przed puszczeniem").toEqual([]);
  await oczekujKoloru(ola.page, CZARNY, czarnePozaPionowa);

  await kuba.page.mouse.up();
  for (const { page } of [ola, kuba]) {
    await oczekujPustki(page, czarnePozaPionowa);
    await oczekujKoloru(page, CZARNY, poziomo(450));
    await oczekujKoloru(page, CZERWONY, pionowa);
  }
  expect(siec.wyslaneListy.map(({ zmiany }) => zmiany!.map((z) => z.operacja))).toEqual([["usun", "usun"]]);

  await kuba.page.mouse.click(400, 450); // samo kliknięcie też usuwa
  for (const { page } of [ola, kuba]) await oczekujPustki(page, poziomo(450));
  await expect.poll(() => siec.odebrane.filter((w) => w.typ === "potwierdzenie").length).toBe(2);

  for (const { page } of [ola, kuba]) {
    await page.reload();
    await oczekujKoloru(page, CZERWONY, pionowa); // rysunek już się wczytał
    await oczekujPustki(page, [...czarnePozaPionowa, ...poziomo(450)]);
  }
});

test("gdy dwie osoby usuwają tę samą kreskę, znika u obu razem z resztą, bez błędu i rozłączenia", async ({
  browser,
}) => {
  const ola = await wlasciciel(browser);
  const siec = podsluch();
  const kuba = await zaproszona(browser, ola, {}, siec.podlacz);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await narysuj(ola.page, 260);
  await narysuj(ola.page, 330);
  const obie = [...poziomo(260), ...poziomo(330)];
  await oczekujKoloru(kuba.page, CZARNY, obie);

  await wybierz(ola.page, "Gumka");
  await wybierz(kuba.page, "Gumka");
  await przytrzymaj(ola.page, { x: 400, y: 230 }, { x: 400, y: 290 });
  await przytrzymaj(kuba.page, { x: 400, y: 230 }, { x: 400, y: 360 });
  await oczekujPustki(kuba.page, obie);
  await oczekujKoloru(ola.page, CZARNY, poziomo(330)); // Kuba jeszcze nie puścił

  await ola.page.mouse.up();
  await expect
    .poll(() => siec.odebrane.some((w) => w.zmiany?.some((z) => z.operacja === "usun")), {
      message: "usunięcie Oli dotarło do Kuby",
    })
    .toBe(true);
  await kuba.page.mouse.up(); // lista Kuby zawiera kreskę, której już nie ma

  await expect
    .poll(() => siec.odebrane.filter((w) => w.typ === "potwierdzenie" || w.typ === "blad").map((w) => w.typ))
    .toEqual(["potwierdzenie"]);
  for (const { page } of [ola, kuba]) {
    await oczekujPustki(page, obie);
    await expect(stan(page)).toContainText("Połączono");
    await expect(obecnosc(page).getByRole("alert")).toHaveCount(0);
  }
  expect(siec.zamkniete(), "zamknięte połączenia Kuby").toBe(0);
});

test("długa kreska znika także u osoby, która patrzy na jej odległy fragment", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  const kuba = await zaproszona(browser, ola);
  await oczekujPolaczenia(ola.page);
  await oczekujPolaczenia(kuba.page);

  // Przy 50% kreska ciągnie się od x=-340 do x=1560 na tablicy, przez trzy kawałki.
  await ola.page.mouse.move(640, 360); // przybliżanie trzyma punkt pod kursorem
  await dokrecDo(ola.page, 50);
  await wybierz(ola.page, "Ołówek");
  await przeciagnij(ola.page, { x: 150, y: 260 }, { x: 1100, y: 260 });
  // Kuba odjeżdża o 1100 w prawo: widzi tylko koniec kreski, a jej początku nawet nie ma w swoich kawałkach.
  await wybierz(kuba.page, "Łapka");
  for (let i = 0; i < 2; i++) await przeciagnij(kuba.page, { x: 1000, y: 400 }, { x: 450, y: 400 });
  const koniec = [200, 400].map((x) => ({ x, y: 160 }));
  await oczekujKoloru(kuba.page, CZARNY, koniec);

  await wybierz(ola.page, "Gumka");
  await przeciagnij(ola.page, { x: 200, y: 230 }, { x: 200, y: 290 });
  await oczekujPustki(kuba.page, koniec);
});

for (const procent of [50, 400] as const) {
  test(`szybki ruch gumką w poprzek cienkiej kreski usuwa ją przy ${procent}%`, async ({ page }) => {
    await otworzTablice(page);
    await dokrecDo(page, procent);
    await wybierz(page, "Ołówek");
    await przeciagnij(page, { x: 300, y: 360 }, { x: 900, y: 360 });
    const punkty = [350, 600, 850].map((x) => ({ x, y: 360 }));
    const grubosc = async (punkt: Punkt) => (await przekroj(page, punkt)).grubosc;
    for (const punkt of punkty) await expect.poll(() => grubosc(punkt)).toBeGreaterThan(0.15);

    await wybierz(page, "Gumka");
    await page.mouse.move(600, 260);
    await page.mouse.down();
    await page.mouse.move(600, 460); // jeden ruch, bez punktów po drodze
    await page.mouse.up();

    for (const punkt of punkty) await expect.poll(() => grubosc(punkt)).toBe(0);
  });
}

test("nad tablicą z gumką kursor pokazuje jej wielkość", async ({ page }) => {
  await otworzTablice(page);
  await wybierz(page, "Gumka");
  const kursor = () => page.evaluate(() => getComputedStyle(document.elementFromPoint(640, 360)!).cursor);

  await expect.poll(kursor).toContain("gumka-kursor.svg");
  const gumki = await kursor();
  expect(gumki, "punkt działania w środku i kursor zapasowy").toMatch(/gumka-kursor\.svg"?\) 12 12, crosshair$/);

  await page.keyboard.down("Space");
  await expect.poll(kursor).toBe("grab");
  await page.keyboard.up("Space");
  await expect.poll(kursor).toBe(gumki);
  await page.mouse.down({ button: "middle" });
  await expect.poll(kursor).toBe("grabbing");
  await page.mouse.up({ button: "middle" });
  await expect.poll(kursor).toBe(gumki);

  // Sam obraz kursora: pusty środek, ciemny okrąg kończący się 10 px od środka i biała obwódka tuż za nim.
  const piksele = await page.evaluate(async () => {
    const obraz = new Image();
    obraz.src = "/gumka-kursor.svg";
    await obraz.decode();
    const plotno = new OffscreenCanvas(obraz.width, obraz.height).getContext("2d")!;
    plotno.drawImage(obraz, 0, 0);
    const piksel = (x: number, y: number) => {
      const [r, , , krycie] = plotno.getImageData(x, y, 1, 1).data;
      return krycie < 50 ? "pusty" : r < 64 ? "ciemny" : r > 200 ? "biały" : "pośredni";
    };
    return {
      bok: [obraz.width, obraz.height],
      srodek: piksel(12, 12),
      okrag: [piksel(21, 12), piksel(2, 12), piksel(12, 21), piksel(12, 2)],
      obwodka: [piksel(22, 12), piksel(1, 12), piksel(12, 22), piksel(12, 1)],
    };
  });
  expect(piksele).toEqual({
    bok: [24, 24],
    srodek: "pusty",
    okrag: Array(4).fill("ciemny"),
    obwodka: Array(4).fill("biały"),
  });
});

// Kreska domyślnej grubości ma 3 jednostki, więc jej brzeg leży 1,5 × przybliżenie pikseli od osi.
for (const procent of [50, 100, 400] as const) {
  test(`gumka usuwa tylko to, czego dotyka jej kółko, przy ${procent}%`, async ({ page }) => {
    await otworzTablice(page);
    if (procent !== 100) await dokrecDo(page, procent);
    await wybierz(page, "Ołówek");
    await przeciagnij(page, { x: 300, y: 360 }, { x: 900, y: 360 });
    const daleko = { x: 450, y: 360 };
    const grubosc = async () => (await przekroj(page, daleko)).grubosc;
    await expect.poll(grubosc).toBeGreaterThan(0.15);

    await wybierz(page, "Gumka");
    const styk = 360 + 10 + (1.5 * procent) / 100;
    await page.mouse.click(700, styk + 1);
    await dwieKlatki(page);
    expect(await grubosc(), "kreska 1 px za kółkiem zostaje").toBeGreaterThan(0.15);
    await page.mouse.click(700, styk - 1);
    await expect.poll(grubosc, "kreska 1 px w kółku znika").toBe(0);
  });
}

// Promień jest zapisany w dwóch miejscach (kod gumki i obraz kursora), więc kto otworzy obraz, musi się o tym dowiedzieć.
test("plik kursora gumki mówi w komentarzu, że jego kółko musi być równe promieniowi gumki", async ({ request }) => {
  const plik = await (await request.get("/gumka-kursor.svg")).text();
  const komentarze = (plik.match(/<!--[\s\S]*?-->/g) ?? []).join(" ");
  expect(komentarze, "nazwa stałej z promieniem").toContain("PROMIEN");
  expect(komentarze, "plik, w którym jest stała").toContain("gumka.ts");
  expect(komentarze, "że obie wielkości mają być równe").toMatch(/równ/);
});
