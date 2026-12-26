/**
 * Tablica z 50 000 kresek na ekranie 1920×1080 mieści się w limitach architektury: ile waży widoczny fragment, w jakiej
 * kolejności przychodzą kawałki i po jakim czasie od otwarcia linku widać rysunek.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  BOK_KAWALKA,
  type DuzaTablica,
  EKRAN,
  przegladarkaWlasciciela,
  przygotujDuzaTablice,
  widoczneKawalki,
} from "./duza-tablica";
import { Karta, type Kawalek } from "./karta";
import { SERWER, sprzatajPoTestach } from "./serwer";
import { dokrecDo, type Punkt } from "./tablica";

sprzatajPoTestach();
// Nagrywanie śladu zrzuca ekran w każdej klatce, więc wydłużałoby mierzony czas.
test.use({ trace: "off" });

let duza: DuzaTablica;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  duza = await przygotujDuzaTablice();
});

type Porcja = { kawalek: Kawalek; bajty: number; elementy: string[] };

/** Otwiera link do tablicy w przeglądarce z pustą pamięcią. `porcje` to kawałki w kolejności, w jakiej przychodzą. */
async function otworzLink(browser: Browser) {
  const page = await przegladarkaWlasciciela(browser, duza);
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
    .map(({ x, y }) => ({ x: Math.floor(x / 10), y: Math.floor(y / 10) })) // widok zaczyna się w punkcie 0,0 i ma 100%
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

  // Nowa tablica otwiera się przy 100%, więc wejście przy 50% zastępuje skok w miejsce, którego karta jeszcze nie zna.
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

/** Poprzedni test zostawił tablicę daleko od początku, a na niego liczy pomiar czasu, więc właściciel tam wraca. */
async function zostawNaPoczatku() {
  const karta = await Karta.otworz({ adres: SERWER, tablica: duza.tablica }, duza.osoba);
  const [szerokosc, wysokosc] = [EKRAN.width * 10, EKRAN.height * 10];
  karta.wyslij({ typ: "widok", x: 0, y: 0, szerokosc, wysokosc, przyblizenie: 1 });
  await expect
    .poll(async () => {
      const odpowiedz = await fetch(`${SERWER}/api/tablice/${duza.tablica}`, { headers: { Cookie: duza.osoba.cookie } });
      return (await odpowiedz.json()).ostatniWidok;
    })
    .toEqual({ x: szerokosc / 2, y: wysokosc / 2, przyblizenie: 1 });
  karta.ws.close();
}

test("na tablicy z 50 000 kresek rysunek widać najpóźniej sekundę po otwarciu linku", async ({ browser }) => {
  // Limit dotyczy niezajętego komputera. Cudza praca może czas tylko wydłużyć, więc liczy się najszybsze z otwarć.
  await zostawNaPoczatku();
  const czasy: number[] = [];
  for (let i = 0; i < 5; i++) {
    const { page } = await otworzLink(browser);
    czasy.push(Math.round(await czasDoRysunku(page)));
    await page.close();
  }
  expect(Math.min(...czasy), `najszybsze otwarcie z ${czasy.join(", ")} ms`).toBeLessThanOrEqual(1000);
});
