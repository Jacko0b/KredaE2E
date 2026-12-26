/**
 * KRE-095: powrót na tablicę w to samo miejsce i przybliżenie, na których dana osoba ją zostawiła. Widok test poznaje
 * po pikselach znaku narysowanego daleko od początku tablicy, a chwilę wyjścia wybiera po tym, że karta wysłała już
 * serwerowi `widok` z PROTOKOL.md. Bez nowych data-testid.
 */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { wlasciciel, zaproszona } from "./dwie-osoby";
import { HASLO, komenda, nowaTablica, nowyNick, zapytajZeStrony } from "./konta";
import { farba, type Wycinek } from "./piksele";
import { katalogTymczasowy, nowaPrzegladarka, SERWER, sprzatajPoTestach, STRONA, uruchom, zakoncz } from "./serwer";
import { napisPrzyblizenia, panelPrzyblizenia, przeciagnij, rysowanie, wybierz } from "./tablica";

sprzatajPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });

const OKNO = { width: 1280, height: 720 };

type Wiadomosc = {
  typ: string;
  x: number;
  y: number;
  szerokosc: number;
  kawalki: { x: number; y: number }[];
};

/** Zapisuje, co strona wysyła i dostaje przez WebSocket. Wywołaj przed otwarciem tablicy. */
function podsluchaj(page: Page) {
  const wyslane: Wiadomosc[] = [];
  const odebrane: Wiadomosc[] = [];
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => wyslane.push(JSON.parse(payload.toString())));
    ws.on("framereceived", ({ payload }) => odebrane.push(JSON.parse(payload.toString())));
  });
  return { wyslane, odebrane };
}
type Podsluch = ReturnType<typeof podsluchaj>;

/** Czeka, aż ostatni widok wysłany przez kartę ma te wartości (w dziesiątych częściach jednostki). */
async function oczekujWyslanegoWidoku({ wyslane }: Podsluch, cel: Partial<Pick<Wiadomosc, "x" | "y" | "szerokosc">>) {
  await expect
    .poll(() => {
      const widok = wyslane.filter(({ typ }) => typ === "widok").at(-1);
      const zgodny = widok && Object.entries(cel).every(([pole, w]) => Math.abs(widok[pole as keyof typeof cel] - w) <= 10);
      return zgodny ? "wysłany" : JSON.stringify(widok);
    }, `widok ${JSON.stringify(cel)}`)
    .toBe("wysłany");
}

/** Przesuwa tablicę gładzikiem o tyle pikseli ekranu od jej początku. */
async function przesun(page: Page, podsluch: Podsluch, dx: number, dy: number) {
  await page.mouse.move(600, 300);
  await page.mouse.wheel(dx, dy);
  await oczekujWyslanegoWidoku(podsluch, { x: dx * 10, y: dy * 10 });
}

/** Dwa progi przyciskiem: ze 100% na 150% przy „Przybliż” albo na 50% przy „Oddal”. */
async function ustawPrzyblizenie(page: Page, podsluch: Podsluch, przycisk: "Przybliż" | "Oddal") {
  const procent = przycisk === "Przybliż" ? 150 : 50;
  for (let i = 0; i < 2; i++) await panelPrzyblizenia(page).getByRole("button", { name: przycisk }).click();
  await expect(napisPrzyblizenia(page)).toHaveText(`${procent}%`);
  await oczekujWyslanegoWidoku(podsluch, { szerokosc: (page.viewportSize()!.width * 1000) / procent });
}

/** Prostokąt znaku liczony od środka okna, więc porównywalny między oknami różnej wielkości. */
async function znak(page: Page) {
  const { width, height } = page.viewportSize()!;
  const srodek = { x: width / 2, y: height / 2 };
  const wycinek: Wycinek = { x: srodek.x - 250, y: srodek.y - 180, width: 500, height: 360 };
  const p = await farba(page, wycinek);
  return p && [p.x0 - srodek.x, p.y0 - srodek.y, p.x1 - srodek.x, p.y1 - srodek.y];
}
type Znak = NonNullable<Awaited<ReturnType<typeof znak>>>;

/** Rysuje ukośny znak obok środka okna i czeka, aż serwer go zapisze. */
async function narysujZnak(page: Page, { odebrane }: Podsluch, szerokosc = 60): Promise<Znak> {
  const zapisane = () => odebrane.filter(({ typ }) => typ === "potwierdzenie").length;
  const przed = zapisane();
  await wybierz(page, "Ołówek");
  await przeciagnij(page, { x: 560, y: 300 }, { x: 560 + szerokosc, y: 340 });
  await expect.poll(zapisane, "znak zapisany").toBe(przed + 1);
  await expect.poll(() => znak(page), "znak na ekranie").not.toBeNull();
  return (await znak(page))!;
}

async function oczekujWidoku(page: Page, oczekiwany: Znak, procent: number, opis: string) {
  await expect(rysowanie(page)).toBeVisible();
  await expect(napisPrzyblizenia(page), opis).toHaveText(`${procent}%`);
  await expect
    .poll(async () => {
      const jest = await znak(page);
      return jest?.every((w, i) => Math.abs(w - oczekiwany[i]) <= 3) ? "na miejscu" : JSON.stringify(jest);
    }, `${opis}: znak ${oczekiwany.join()} od środka okna`)
    .toBe("na miejscu");
}

/** Właściciel na nowej tablicy przesuwa się daleko, rysuje tam znak i przybliża do 150%. */
async function zostawionyWidok(browser: Browser) {
  let podsluch!: Podsluch;
  const ola = await wlasciciel(browser, {}, async (page) => (podsluch = podsluchaj(page)));
  await przesun(ola.page, podsluch, 5000, 3000);
  await narysujZnak(ola.page, podsluch);
  await ustawPrzyblizenie(ola.page, podsluch, "Przybliż");
  return { ...ola, podsluch, zostawiony: (await znak(ola.page))! };
}

test("po odświeżeniu i po ponownym wejściu z listy widzę to samo miejsce i przybliżenie", async ({ browser }) => {
  const { page, zostawiony } = await zostawionyWidok(browser);

  await page.reload();
  await oczekujWidoku(page, zostawiony, 150, "po odświeżeniu");

  await page.getByRole("link", { name: "Moje tablice" }).click();
  await page.getByRole("main").getByRole("link").click();
  await oczekujWidoku(page, zostawiony, 150, "po ponownym wejściu");
});

test("ostatnie miejsce działa w innej przeglądarce na tym samym koncie i po restarcie serwera", async ({ browser }) => {
  const dane = katalogTymczasowy();
  const serwer = await uruchom({ dane, strona: STRONA });
  const nick = nowyNick();
  komenda("konto", nick, HASLO, dane);
  const zalogowana = async () => {
    const page = await nowaPrzegladarka(browser, { baseURL: serwer.adres });
    const podsluch = podsluchaj(page);
    await page.goto("/zdrowie");
    const { ok } = await zapytajZeStrony(page, "POST", "/api/logowanie", JSON.stringify({ nick, haslo: HASLO }));
    expect(ok, "logowanie").toBe(true);
    return { page, podsluch };
  };

  const pierwsza = await zalogowana();
  const adres = await nowaTablica(pierwsza.page);
  await przesun(pierwsza.page, pierwsza.podsluch, 5000, 3000);
  await narysujZnak(pierwsza.page, pierwsza.podsluch);
  await ustawPrzyblizenie(pierwsza.page, pierwsza.podsluch, "Przybliż");
  const zostawiony = (await znak(pierwsza.page))!;
  await pierwsza.page.close();

  const druga = await zalogowana();
  await druga.page.goto(adres);
  await oczekujWidoku(druga.page, zostawiony, 150, "w drugiej przeglądarce");
  await druga.page.goto("/zdrowie");

  await zakoncz(serwer.proces, "SIGTERM");
  await uruchom({ dane, strona: STRONA, port: serwer.port });
  await druga.page.goto(adres);
  await oczekujWidoku(druga.page, zostawiony, 150, "po restarcie serwera");
});

test("każda osoba wraca do własnego miejsca, a nowa nie dostaje cudzego", async ({ browser }) => {
  let podsluchOli!: Podsluch;
  const ola = await wlasciciel(browser, {}, async (page) => (podsluchOli = podsluchaj(page)));
  // Znak na początku tablicy jest szerszy, więc nie da się go pomylić ze znakami z dalszych miejsc.
  const naPoczatku = await narysujZnak(ola.page, podsluchOli, 140);
  await przesun(ola.page, podsluchOli, 5000, 3000);
  await narysujZnak(ola.page, podsluchOli);
  await ustawPrzyblizenie(ola.page, podsluchOli, "Przybliż");
  const miejsceOli = (await znak(ola.page))!;

  let podsluchKuby!: Podsluch;
  const kuba = await zaproszona(browser, ola, {}, async (page) => (podsluchKuby = podsluchaj(page)));
  await oczekujWidoku(kuba.page, naPoczatku, 100, "pierwsze wejście drugiej osoby");
  await przesun(kuba.page, podsluchKuby, -4000, 2500);
  await narysujZnak(kuba.page, podsluchKuby, 100);
  await ustawPrzyblizenie(kuba.page, podsluchKuby, "Oddal");
  const miejsceKuby = (await znak(kuba.page))!;

  await ola.page.reload();
  await oczekujWidoku(ola.page, miejsceOli, 150, "pierwsza osoba po odświeżeniu");
  await kuba.page.reload();
  await oczekujWidoku(kuba.page, miejsceKuby, 50, "druga osoba po odświeżeniu");
});

test("pierwsze prośby o kawałki dotyczą już zapamiętanego miejsca", async ({ browser }) => {
  let podsluch!: Podsluch;
  const { page } = await wlasciciel(browser, {}, async (page) => (podsluch = podsluchaj(page)));
  await przesun(page, podsluch, 5000, 3000);

  const od = podsluch.wyslane.length;
  const prosby = () => podsluch.wyslane.slice(od).filter(({ typ }) => typ === "kawalki");
  await page.reload();
  await expect.poll(() => prosby().length, "prośba o kawałki po odświeżeniu").toBeGreaterThan(0);

  // Okno 1280×720 od punktu (5000, 3000) widzi kawałki x 4–6 i y 2–3, a zapas dokłada po jednym rzędzie.
  const obce = prosby()
    .flatMap(({ kawalki }) => kawalki)
    .filter(({ x, y }) => x < 3 || x > 7 || y < 1 || y > 4);
  expect(obce, "kawałki spoza zapamiętanego miejsca").toEqual([]);
  expect(prosby()[0].kawalki.map(({ x, y }) => `${x},${y}`)).toContain("5,3");
});

test("w oknie innej wielkości zostaje ten sam środek widoku i przybliżenie", async ({ browser }) => {
  const { page, zostawiony, id } = await zostawionyWidok(browser);
  expect(page.viewportSize()).toEqual(OKNO);
  const ciasteczka = await page.context().storageState();
  await page.close();

  for (const okno of [
    { width: 900, height: 600 },
    { width: 1600, height: 1000 },
  ]) {
    const inne = await nowaPrzegladarka(browser, { baseURL: SERWER, viewport: okno, storageState: ciasteczka });
    await inne.goto(`/tablica/${id}`);
    await oczekujWidoku(inne, zostawiony, 150, `w oknie ${okno.width}×${okno.height}`);
    await inne.close();
  }
});
