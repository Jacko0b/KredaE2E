/**
 * KRE-131: „Na wierzch” i „Pod spód” zmieniają, które elementy zasłaniają inne. Testy patrzą na kolor w miejscach, gdzie
 * kreski się krzyżują. Zakładają przyciski „Na wierzch” i „Pod spód” w grupie „Zaznaczenie”. Nie potrzebują data-testid.
 */
import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  bezKursorow,
  CZERWONY,
  dolaczGoscia,
  type Kolor,
  oczekujKoloru,
  oczekujPolaczenia,
  oczekujPustki,
  pikselW,
  wlasciciel,
  zaproszona,
} from "./dwie-osoby";
import { Karta, zamykajKartyPoTestach } from "./karta";
import { tablicaZOsobami } from "./konta";
import { oczekujRamkiKreski } from "./ramka-zaznaczenia";
import { sprzatajPoTestach } from "./serwer";
import { narysuj, przeciagnij, type Punkt, wybierz, wybierzWPanelu } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const CZARNY: Kolor = [0, 0, 0];
const ZIELONY: Kolor = [0, 255, 0];

const panel = (page: Page) => page.getByRole("group", { name: "Zaznaczenie", exact: true });
const przycisk = (page: Page, nazwa: "Na wierzch" | "Pod spód") =>
  panel(page).getByRole("button", { name: nazwa, exact: true });
const naWierzch = (page: Page) => przycisk(page, "Na wierzch").click();
const podSpod = (page: Page) => przycisk(page, "Pod spód").click();
const cofnij = (page: Page) => page.getByRole("button", { name: "Cofnij", exact: true }).click();
const ponow = (page: Page) => page.getByRole("button", { name: "Ponów", exact: true }).click();

type Zmiana = { operacja: string; id?: string; element?: { id: string } };
type Lista = { typ: string; id: string; zmiany: Zmiana[] };

/**
 * Pośrednik między stroną a serwerem. Zapamiętuje wysłane listy zmian i umie wstrzymać wiadomości strony, żeby było
 * widać, co przeglądarka pokazuje przed zapisem. Wywołaj przed otwarciem tablicy.
 */
function posrednik() {
  const listy: Lista[] = [];
  let czekajace: (string | Buffer)[] | null = null;
  let wyslij = (_: string | Buffer) => {};
  return {
    listy,
    podlacz: (page: Page) =>
      page.routeWebSocket(/\/api\/tablice\/[^/]+\/ws$/, (strona) => {
        const serwer = strona.connectToServer();
        wyslij = (wiadomosc) => serwer.send(wiadomosc);
        strona.onMessage((wiadomosc) => {
          const tresc = JSON.parse(wiadomosc.toString());
          if (tresc.typ === "zmiana") listy.push(tresc);
          if (czekajace) czekajace.push(wiadomosc);
          else serwer.send(wiadomosc);
        });
      }),
    wstrzymaj: () => {
      czekajace = [];
    },
    pusc: () => {
      for (const wiadomosc of czekajace ?? []) wyslij(wiadomosc);
      czekajace = null;
    },
  };
}

async function dwieOsoby(browser: Browser) {
  const siec = posrednik();
  const wlascicielka = await wlasciciel(browser, {}, async (page) => {
    await bezKursorow(page);
    await siec.podlacz(page);
  });
  const gosc = await zaproszona(browser, wlascicielka, {}, bezKursorow);
  const ola = wlascicielka.page;
  const kuba = gosc.page;
  await oczekujPolaczenia(ola);
  await oczekujPolaczenia(kuba);
  return { ola, kuba, siec };
}

async function oczekujKolorow(strony: Page[], kolory: [Punkt, Kolor][]) {
  for (const page of strony) for (const [punkt, kolor] of kolory) await oczekujKoloru(page, kolor, [punkt]);
}

async function odswiez(...strony: Page[]) {
  for (const page of strony) {
    await page.reload();
    await oczekujPolaczenia(page);
  }
}

async function kliknijZShiftem(page: Page, ...punkty: Punkt[]) {
  await page.keyboard.down("Shift");
  for (const { x, y } of punkty) await page.mouse.click(x, y);
  await page.keyboard.up("Shift");
}

// Trzy kreski rysowane od najniższej: czarna pozioma, czerwona pionowa i zielona w kształcie „L”, która przecina obie.
const NA_CZARNEJ = { x: 300, y: 300 };
const NA_CZERWONEJ = { x: 500, y: 240 };
const NA_ZIELONEJ = { x: 400, y: 380 };
const CZARNA_Z_CZERWONA = { x: 500, y: 300 };
const CZARNA_Z_ZIELONA = { x: 650, y: 300 };
const CZERWONA_Z_ZIELONA = { x: 500, y: 380 };

async function narysujCzarnaICzerwona(page: Page) {
  await wybierz(page, "Ołówek");
  await narysuj(page, 300);
  await wybierzWPanelu(page, "Czerwony");
  await przeciagnij(page, { x: 500, y: 220 }, { x: 500, y: 450 });
}

async function narysujZielona(page: Page) {
  await wybierz(page, "Ołówek");
  await wybierzWPanelu(page, "Zielony");
  await przeciagnij(page, { x: 650, y: 220 }, { x: 650, y: 380 }, { x: 350, y: 380 });
}

async function trzyKreski(ola: Page, kuba: Page) {
  await narysujCzarnaICzerwona(ola);
  await narysujZielona(ola);
  await oczekujKolorow([ola, kuba], PO_NARYSOWANIU);
  await wybierz(ola, "Zaznaczanie");
}

const PO_NARYSOWANIU: [Punkt, Kolor][] = [
  [CZARNA_Z_CZERWONA, CZERWONY],
  [CZARNA_Z_ZIELONA, ZIELONY],
  [CZERWONA_Z_ZIELONA, ZIELONY],
];
// Czarna i czerwona przeniesione razem na wierzch: czerwona nadal leży nad czarną.
const CZARNA_I_CZERWONA_NA_WIERZCHU: [Punkt, Kolor][] = [
  [CZARNA_Z_CZERWONA, CZERWONY],
  [CZARNA_Z_ZIELONA, CZARNY],
  [CZERWONA_Z_ZIELONA, CZERWONY],
];
// Czerwona i zielona przeniesione razem pod spód: zielona nadal leży nad czerwoną.
const CZERWONA_I_ZIELONA_POD_SPODEM: [Punkt, Kolor][] = [
  [CZARNA_Z_CZERWONA, CZARNY],
  [CZARNA_Z_ZIELONA, CZARNY],
  [CZERWONA_Z_ZIELONA, ZIELONY],
];

test("„Na wierzch” i „Pod spód” działają u mnie przed zapisem, a po zapisie u drugiej osoby i po odświeżeniu", async ({
  browser,
}) => {
  const { ola, kuba, siec } = await dwieOsoby(browser);
  await narysujCzarnaICzerwona(ola);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_CZERWONA, CZERWONY]]);

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(NA_CZARNEJ.x, NA_CZARNEJ.y);
  await expect(przycisk(ola, "Na wierzch")).toHaveAttribute("title", "Na wierzch (Ctrl+])");
  await expect(przycisk(ola, "Na wierzch")).toHaveAttribute("aria-keyshortcuts", "Control+] Meta+]");
  await expect(przycisk(ola, "Pod spód")).toHaveAttribute("title", "Pod spód (Ctrl+[)");
  await expect(przycisk(ola, "Pod spód")).toHaveAttribute("aria-keyshortcuts", "Control+[ Meta+[");

  siec.wstrzymaj();
  await naWierzch(ola);
  await oczekujKolorow([ola], [[CZARNA_Z_CZERWONA, CZARNY]]);
  await oczekujKolorow([kuba], [[CZARNA_Z_CZERWONA, CZERWONY]]);
  await oczekujRamkiKreski(ola, 300);
  siec.pusc();
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_CZERWONA, CZARNY]]);
  await odswiez(ola, kuba);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_CZERWONA, CZARNY]]);

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(NA_CZARNEJ.x, NA_CZARNEJ.y);
  await podSpod(ola);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_CZERWONA, CZERWONY]]);
  await odswiez(ola, kuba);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_CZERWONA, CZERWONY]]);
});

test("kilka elementów przenosi się razem w tej samej kolejności, a „Cofnij” i „Ponów” dotyczą wszystkich naraz", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await trzyKreski(ola, kuba);

  await ola.mouse.click(NA_CZERWONEJ.x, NA_CZERWONEJ.y);
  await kliknijZShiftem(ola, NA_ZIELONEJ);
  await ola.keyboard.press("Control+[");
  await oczekujKolorow([ola, kuba], CZERWONA_I_ZIELONA_POD_SPODEM);
  await cofnij(ola);
  await oczekujKolorow([ola, kuba], PO_NARYSOWANIU);
  await ponow(ola);
  await oczekujKolorow([ola, kuba], CZERWONA_I_ZIELONA_POD_SPODEM);
  await cofnij(ola);
  await oczekujKolorow([ola, kuba], PO_NARYSOWANIU);

  await ola.keyboard.press("Escape");
  await ola.mouse.click(NA_CZARNEJ.x, NA_CZARNEJ.y);
  await kliknijZShiftem(ola, NA_CZERWONEJ);
  await ola.keyboard.press("Control+]");
  await oczekujKolorow([ola, kuba], CZARNA_I_CZERWONA_NA_WIERZCHU);
  await cofnij(ola);
  await oczekujKolorow([ola, kuba], PO_NARYSOWANIU);
  await ponow(ola);
  await oczekujKolorow([ola, kuba], CZARNA_I_CZERWONA_NA_WIERZCHU);
  await odswiez(ola, kuba);
  await oczekujKolorow([ola, kuba], CZARNA_I_CZERWONA_NA_WIERZCHU);
});

test("element usunięty w międzyczasie przez drugą osobę nie wraca i nie psuje przenoszenia reszty", async ({
  browser,
}) => {
  const { ola, kuba, siec } = await dwieOsoby(browser);
  await trzyKreski(ola, kuba);
  await ola.mouse.click(NA_CZARNEJ.x, NA_CZARNEJ.y);
  await kliknijZShiftem(ola, NA_CZERWONEJ);

  // Czerwona znika, zanim serwer dostanie przeniesienie obu kresek.
  siec.wstrzymaj();
  await naWierzch(ola);
  await wybierz(kuba, "Gumka");
  await przeciagnij(kuba, { x: 480, y: 240 }, { x: 520, y: 240 });
  for (const page of [ola, kuba]) await oczekujPustki(page, [NA_CZERWONEJ]);
  siec.pusc();
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_ZIELONA, CZARNY]]);

  await cofnij(ola);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_ZIELONA, ZIELONY]]);
  await ponow(ola);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_ZIELONA, CZARNY]]);
  await odswiez(ola, kuba);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_ZIELONA, CZARNY]]);
  for (const page of [ola, kuba]) await oczekujPustki(page, [NA_CZERWONEJ]);
});

test("po „Pod spód”, nowej kresce i „Cofnij” obie osoby widzą tę samą kolejność, także po odświeżeniu", async ({
  browser,
}) => {
  const { ola, kuba } = await dwieOsoby(browser);
  await narysujCzarnaICzerwona(ola);
  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(NA_CZERWONEJ.x, NA_CZERWONEJ.y);
  await podSpod(ola);
  await oczekujKolorow([ola, kuba], [[CZARNA_Z_CZERWONA, CZARNY]]);

  await narysujZielona(kuba);
  await oczekujKolorow([ola], [[CZARNA_Z_ZIELONA, ZIELONY]]);

  await cofnij(ola);
  const przywrocone: [Punkt, Kolor][] = [
    [CZARNA_Z_CZERWONA, CZERWONY],
    [CZARNA_Z_ZIELONA, ZIELONY],
  ];
  await oczekujKolorow([ola, kuba], przywrocone);
  // Czerwona i zielona mogły dostać to samo miejsce w kolejności. Która leży wyżej, jest dowolne, ale wszędzie tak samo.
  const rozne = async () => String(await pikselW(ola, CZERWONA_Z_ZIELONA)) !== String(await pikselW(kuba, CZERWONA_Z_ZIELONA));
  await expect.poll(rozne, "obie osoby widzą to samo skrzyżowanie").toBe(false);
  const wyzej = (await pikselW(kuba, CZERWONA_Z_ZIELONA)) as Kolor;
  await odswiez(ola, kuba);
  await oczekujKolorow([ola, kuba], [...przywrocone, [CZERWONA_Z_ZIELONA, wyzej]]);

  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(NA_CZERWONEJ.x, NA_CZERWONEJ.y);
  await podSpod(ola);
  await oczekujKolorow(
    [ola, kuba],
    [
      [CZARNA_Z_CZERWONA, CZARNY],
      [CZARNA_Z_ZIELONA, ZIELONY],
      [CZERWONA_Z_ZIELONA, ZIELONY],
    ],
  );
});

/** Wersja i miejsce w kolejności każdego elementu wokół początku tablicy, prosto z serwera. */
async function kolejnoscNaSerwerze(karta: Karta) {
  const numery = [-2, -1, 0, 1];
  const odpowiedzi = await karta.patrz(numery.flatMap((x) => numery.map((y) => ({ x, y }))));
  return Object.fromEntries(
    odpowiedzi.flatMap((o) => (o.elementy ?? []).map((e) => [e.id, { kolejnosc: e.kolejnosc as number, wersja: e.wersja }])),
  );
}

async function odpowiedzNaListe(karta: Karta, zmiany: Zmiana[]) {
  const id = randomUUID();
  karta.wyslij({ typ: "zmiana", id, zmiany });
  return karta.wiadomosc("odpowiedź na listę", (w) => (w.typ === "potwierdzenie" || w.typ === "blad") && w.id === id);
}

test("przeniesienie to krótka operacja, która z innej tablicy niczego nie zmienia", async ({ browser }) => {
  const { ola, siec } = await dwieOsoby(browser);
  await narysujCzarnaICzerwona(ola);
  await wybierz(ola, "Zaznaczanie");
  await ola.mouse.click(NA_CZARNEJ.x, NA_CZARNEJ.y);
  await expect.poll(() => siec.listy.length, "dwie dodane kreski").toBe(2);
  const [czarna, czerwona] = siec.listy.map((lista) => lista.zmiany[0].element!.id);

  await naWierzch(ola);
  await expect.poll(() => siec.listy.length, "lista z przeniesieniem").toBe(3);
  const { zmiany } = siec.listy[2];
  expect(zmiany.map((z) => z.id), "operacja podaje sam identyfikator").toEqual([czarna]);
  expect(zmiany[0].element, "bez wysyłania elementu").toBeUndefined();
  await oczekujKolorow([ola], [[CZARNA_Z_CZERWONA, CZARNY]]);
  await cofnij(ola);
  await oczekujKolorow([ola], [[CZARNA_Z_CZERWONA, CZERWONY]]);
  await expect.poll(() => siec.listy.length, "lista z cofnięciem").toBe(4);
  await odswiez(ola);

  const { karta: czlonek } = await dolaczGoscia(ola);
  const przed = await kolejnoscNaSerwerze(czlonek);
  expect(przed[czarna].kolejnosc).toBeLessThan(przed[czerwona].kolejnosc);

  const inna = await tablicaZOsobami(1);
  const obcy = await Karta.otworz(inna.miejsce, inna.osoby[0]);
  await odpowiedzNaListe(obcy, zmiany);
  expect(await kolejnoscNaSerwerze(czlonek), "po liście z innej tablicy").toEqual(przed);

  // Ta sama operacja od członka tej tablicy działa, więc powyższe nie przeszło przypadkiem.
  expect((await odpowiedzNaListe(czlonek, zmiany)).typ).toBe("potwierdzenie");
  const po = await kolejnoscNaSerwerze(czlonek);
  expect(po[czarna].kolejnosc).toBeGreaterThan(po[czerwona].kolejnosc);
  expect(po[czerwona], "drugi element zostaje bez zmian").toEqual(przed[czerwona]);
  await oczekujKolorow([ola], [[CZARNA_Z_CZERWONA, CZARNY]]);
});
