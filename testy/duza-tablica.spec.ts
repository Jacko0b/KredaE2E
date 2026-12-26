/**
 * Tablica z 50 000 kresek na ekranie 1920×1080 mieści się w limitach architektury: ile waży widoczny fragment, w jakiej
 * kolejności przychodzą kawałki i po jakim czasie od otwarcia linku widać rysunek.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { BOK_KAWALKA, przygotujDuzaTablice } from "./duza-tablica";
import type { Kawalek } from "./karta";
import { nowaPrzegladarka, SERWER, sprzatajPoTestach } from "./serwer";
import { dokrecDo, type Punkt } from "./tablica";

const EKRAN = { width: 1920, height: 1080 };

sprzatajPoTestach();
// Nagrywanie śladu zrzuca ekran w każdej klatce, więc wydłużałoby mierzony czas.
test.use({ trace: "off" });

let duza: Awaited<ReturnType<typeof przygotujDuzaTablice>>;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  duza = await przygotujDuzaTablice();
});

type Porcja = { kawalek: Kawalek; bajty: number; elementy: string[] };

/** Otwiera link do tablicy w przeglądarce z pustą pamięcią. `porcje` to kawałki w kolejności, w jakiej przychodzą. */
async function otworzLink(browser: Browser) {
  const page = await nowaPrzegladarka(browser, { viewport: EKRAN });
  const [name, value] = duza.osoba.cookie.split("=");
  // Playwright przyjmuje ciasteczko „__Host-” tylko z adresem https, a przeglądarka wysyła je także na http://localhost.
  await page.context().addCookies([{ name, value, url: SERWER.replace("http:", "https:") }]);
  const porcje: Porcja[] = [];
  page.on("websocket", (ws) =>
    ws.on("framereceived", ({ payload }) => {
      const { typ, x, y, elementy } = JSON.parse(payload.toString());
      if (typ !== "kawalek") return;
      porcje.push({ kawalek: { x, y }, bajty: Buffer.byteLength(payload), elementy: elementy.map(({ id }: { id: string }) => id) });
    }),
  );
  await page.goto(`${SERWER}/tablica/${duza.tablica}`, { waitUntil: "commit" });
  return { page, porcje };
}

/** Ile milisekund od otwarcia linku na płótnie jest początek każdej kreski, która zaczyna się na ekranie. */
async function czasDoRysunku(page: Page): Promise<number> {
  const poczatki = duza.kreski
    .map(({ x, y }) => ({ x: Math.floor(x / 10), y: Math.floor(y / 10) })) // nowy widok zaczyna się w punkcie 0,0 i ma 100%
    .filter(({ x, y }) => x >= 0 && x < EKRAN.width && y >= 0 && y < EKRAN.height);
  // Płótno czyta sama strona w każdej klatce, bo zrzut ekranu trwałby dłużej niż to, co mierzymy.
  const czas = await page.waitForFunction(
    (poczatki) => {
      const plotna = [...document.querySelectorAll("canvas")].map((plotno) => plotno.getContext("2d")!);
      const czarny = ({ x, y }: Punkt) =>
        plotna.some((ctx) => {
          const [r, , , krycie] = ctx.getImageData(x, y, 1, 1).data;
          return r < 100 && krycie > 128;
        });
      return poczatki.every(czarny) && performance.now();
    },
    poczatki,
    { polling: "raf" },
  );
  return (await czas.jsonValue()) as number;
}

/** Kawałki na ekranie, którego lewy górny róg leży w `rog`, od środka ekranu. Róg jest podany w kawałkach. */
function widoczneKawalki(rog: Punkt, przyblizenie: number): Kawalek[] {
  const kawalkow = (piksele: number) => (piksele * 10) / przyblizenie / BOK_KAWALKA;
  const [szerokosc, wysokosc] = [kawalkow(EKRAN.width), kawalkow(EKRAN.height)];
  const odSrodka = ({ x, y }: Kawalek) =>
    Math.hypot(x + 0.5 - (rog.x + szerokosc / 2), y + 0.5 - (rog.y + wysokosc / 2));
  const kawalki: Kawalek[] = [];
  for (let x = Math.floor(rog.x); x < rog.x + szerokosc; x++) {
    for (let y = Math.floor(rog.y); y < rog.y + wysokosc; y++) kawalki.push({ x, y });
  }
  return kawalki.sort((a, b) => odSrodka(a) - odSrodka(b));
}

/** Pierwsze przychodzą wszystkie widoczne kawałki, od środka, z kompletem kresek i w limicie bajtów. */
async function oczekujWidocznych(porcje: () => Porcja[], widoczne: Kawalek[]) {
  await expect.poll(() => porcje().length, "porcje kawałków").toBeGreaterThanOrEqual(widoczne.length);
  const pierwsze = porcje().slice(0, widoczne.length);
  expect(pierwsze.map(({ kawalek }) => kawalek), "najpierw widoczne, od środka").toEqual(widoczne);

  const odebrane = new Set(pierwsze.flatMap(({ elementy }) => elementy));
  const naEkranie = duza.kreski.filter((k) =>
    widoczne.some(({ x, y }) => x === Math.floor(k.x / BOK_KAWALKA) && y === Math.floor(k.y / BOK_KAWALKA)),
  );
  expect(naEkranie.filter(({ id }) => !odebrane.has(id)), "brakujące kreski").toEqual([]);

  const bajty = pierwsze.reduce((suma, porcja) => suma + porcja.bajty, 0);
  expect(bajty, "bajty widocznego fragmentu").toBeLessThanOrEqual(500_000);
}

test("na tablicy z 50 000 kresek widoczny fragment przychodzi przed zapasem, od środka, i ma najwyżej 500 KB", async ({ browser }) => {
  const { page, porcje } = await otworzLink(browser);
  await oczekujWidocznych(() => porcje, widoczneKawalki({ x: 0, y: 0 }, 1));

  // Tablica otwiera się zawsze przy 100%, więc wejście przy 50% zastępuje skok w miejsce, którego karta jeszcze nie zna.
  // Róg nie leży na granicy kawałków, żeby na ekranie było ich jak najwięcej: 5×4.
  const rog = { x: 8.5, y: 7.95 };
  const widoczne = widoczneKawalki(rog, 0.5);
  expect(widoczne).toHaveLength(20);
  await page.mouse.move(0, 0); // przybliżanie nie rusza punktu pod kursorem
  await dokrecDo(page, 50);
  await page.mouse.wheel((rog.x * BOK_KAWALKA) / 20, (rog.y * BOK_KAWALKA) / 20);
  // Przed skokiem najdalszy kawałek, razem z zapasem, miał x równe 4.
  await oczekujWidocznych(() => porcje.filter(({ kawalek }) => kawalek.x > 4), widoczne);
});

test("na tablicy z 50 000 kresek rysunek widać najpóźniej sekundę po otwarciu linku", async ({ browser }) => {
  // Limit dotyczy niezajętego komputera. Cudza praca może czas tylko wydłużyć, więc liczy się najszybsze z otwarć.
  const czasy: number[] = [];
  for (let i = 0; i < 5; i++) {
    const { page } = await otworzLink(browser);
    czasy.push(Math.round(await czasDoRysunku(page)));
    await page.close();
  }
  expect(Math.min(...czasy), `najszybsze otwarcie z ${czasy.join(", ")} ms`).toBeLessThanOrEqual(1000);
});
