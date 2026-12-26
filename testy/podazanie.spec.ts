/**
 * KRE-091: podążanie za widokiem osoby. Tam, gdzie widok drugiej osoby ma być z góry znany, gra ją samo połączenie
 * WebSocket, a dwie przeglądarki tam, gdzie obie mają podążać.
 *
 * Z projektu ekranu testy zakładają przełącznik „Podążaj za: nick” (aria-pressed) w wierszu osoby, przycisk
 * „Zakończ podążanie” przy zwiniętej liście i pole `za` (numer konta) w wiadomości `widok`, bez nowych data-testid.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page, test } from "@playwright/test";
import { obecnosc, oczekujPolaczenia, wlasciciel, zaproszona } from "./dwie-osoby";
import { oczekujKreskiW, pionowa, widok, zGosciem } from "./goscie";
import { dodaj, Karta, zamykajKartyPoTestach } from "./karta";
import { HASLO, komenda, nowyNick, sesja, status, utworzTablice } from "./konta";
import { farba, type Wycinek } from "./piksele";
import { SERWER, sprzatajPoTestach } from "./serwer";
import { napisPrzyblizenia, panelPrzyblizenia, przeciagnij, wybierz } from "./tablica";

sprzatajPoTestach();
zamykajKartyPoTestach();

// Każde konto liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const podazaj = (page: Page, nick: string) =>
  obecnosc(page).getByRole("button", { name: `Podążaj za: ${nick}`, exact: true });

const oczekujStanu = (page: Page, nick: string, wlaczone: boolean) =>
  expect(podazaj(page, nick)).toHaveAttribute("aria-pressed", String(wlaczone));

/**
 * Pilnuje przez 90 klatek, że w wierszu y = 300 kreska stoi w x = `cel`. Braku ruchu nie da się doczekać, można go tylko
 * obserwować: 1,5 sekundy to kilkanaście odstępów, w jakich przychodzą widoki.
 */
async function oczekujBezruchu(page: Page, cel: number) {
  for (let i = 0; i < 6; i++) {
    await page.evaluate(
      () =>
        new Promise<void>((dalej) => {
          let klatki = 15;
          const klatka = () => (--klatki ? requestAnimationFrame(klatka) : dalej());
          requestAnimationFrame(klatka);
        }),
    );
    const kreska = await farba(page, { x: 100, y: 300, width: 900, height: 1 });
    expect(Math.abs((kreska?.x0 ?? -100) - cel), `kreska nie stoi w x = ${cel}`).toBeLessThanOrEqual(4);
  }
}

/** Włącza podążanie za gościem, który patrzy na x = 4000, więc moja kreska z x = 900 przechodzi na x = 500. */
async function zacznijPodazac(page: Page) {
  const gosc = await zGosciem(page);
  await gosc.karta.zapisz([dodaj(pionowa(0, 0, 900))]);
  await oczekujKreskiW(page, 900);
  gosc.karta.wyslij(widok(4000, 0));
  await podazaj(page, gosc.nick).click();
  await oczekujStanu(page, gosc.nick, true);
  await oczekujKreskiW(page, 500);
  return gosc;
}

/** Zbiera z kolejnych klatek początek kreski w wierszu y = 300, aż dojdzie w okolice `cel` po wywołaniu `rusz`. */
async function drogaKreski(page: Page, cel: number, rusz: () => void) {
  await page.evaluate((cel) => {
    const okno = window as unknown as { droga: Promise<number[]> };
    okno.droga = new Promise((koniec) => {
      const polozenia: number[] = [];
      const klatka = () => {
        let poczatek = Infinity;
        for (const plotno of document.querySelectorAll("canvas")) {
          const { data } = plotno.getContext("2d")!.getImageData(0, 300, plotno.width, 1);
          for (let x = 0; x < Math.min(poczatek, plotno.width); x++) {
            if (data[4 * x + 3] > 200 && data[4 * x] < 100) poczatek = x;
          }
        }
        polozenia.push(poczatek);
        if (Math.abs(poczatek - cel) <= 3 || polozenia.length > 180) koniec(polozenia);
        else requestAnimationFrame(klatka);
      };
      requestAnimationFrame(klatka);
    });
  }, cel);
  rusz();
  return page.evaluate(() => (window as unknown as { droga: Promise<number[]> }).droga);
}

test("po włączeniu mój widok płynnie idzie za przesuwaniem i przybliżaniem osoby", async ({ page }) => {
  const { karta } = await zacznijPodazac(page);

  const polozenia = await drogaKreski(page, 700, () => karta.wyslij(widok(2000, 0)));
  expect(Math.abs(polozenia.at(-1)! - 700), `kreska nie doszła: ${polozenia.slice(-5)}`).toBeLessThanOrEqual(4);
  const posrednie = new Set(polozenia.filter((x) => x > 520 && x < 680));
  expect(posrednie.size, `położenia po drodze: ${[...posrednie]}`).toBeGreaterThanOrEqual(2);

  // Osoba oddala do 50%: świat (900, 250–450) ląduje w x = 770.
  karta.wyslij({ typ: "widok", x: -6400, y: -2600, szerokosc: 25600, wysokosc: 14400, temu: 0 });
  await expect(napisPrzyblizenia(page)).toHaveText("50%");
  await oczekujKreskiW(page, 770);

  karta.wyslij(widok(4000, 0));
  await expect(napisPrzyblizenia(page)).toHaveText("100%");
  await oczekujKreskiW(page, 500);
});

/** Osoba patrzy gdzie indziej, a mój widok zostaje. Kreska zapisana po widoku z tej samej karty dowodzi, że doszedł. */
async function oczekujZeNieIde(page: Page, karta: Karta, mojaKreska: number) {
  karta.wyslij(widok(1000, 0));
  await karta.zapisz([dodaj(pionowa(0, 1500, 700))]);
  await expect.poll(() => farba(page, { x: 100, y: 520, width: 900, height: 1 })).not.toBeNull();
  await oczekujBezruchu(page, mojaKreska);
}

test("moje przesunięcie od razu kończy podążanie, a panel to pokazuje", async ({ page }) => {
  const { nick, karta } = await zacznijPodazac(page);
  const naglowek = obecnosc(page).getByRole("button", { name: /^Osoby/ });
  const zakoncz = obecnosc(page).getByRole("button", { name: "Zakończ podążanie", exact: true });

  // Przy zwiniętej liście o podążaniu mówi osobna karta.
  await expect(zakoncz).toHaveCount(0);
  await naglowek.click();
  await expect(zakoncz).toBeVisible();

  await wybierz(page, "Łapka");
  await przeciagnij(page, { x: 600, y: 600 }, { x: 700, y: 600 });
  await expect(zakoncz).toHaveCount(0);
  await naglowek.click();
  await oczekujStanu(page, nick, false);
  await oczekujKreskiW(page, 600);
  await oczekujZeNieIde(page, karta, 600);
});

test("moje przybliżenie od razu kończy podążanie", async ({ page }) => {
  const { nick, karta } = await zacznijPodazac(page);

  await panelPrzyblizenia(page).getByRole("button", { name: "Przybliż" }).click();
  await oczekujStanu(page, nick, false);
  await expect(napisPrzyblizenia(page)).toHaveText("125%");
  // Przy 125% wokół środka ekranu kreska z x = 500 leży w x = 465.
  await oczekujKreskiW(page, 465);
  await oczekujZeNieIde(page, karta, 465);
  await expect(napisPrzyblizenia(page)).toHaveText("125%");
});

test("podążanie kończy się, gdy osoba wyjdzie z tablicy, i samo nie wraca", async ({ page }) => {
  const { nick, karta, otworzKarte } = await zacznijPodazac(page);

  karta.ws.close();
  await expect(obecnosc(page).getByRole("listitem")).toHaveCount(1);
  await oczekujKreskiW(page, 500);

  const nowa = await otworzKarte();
  nowa.wyslij(widok(1000, 0));
  await oczekujStanu(page, nick, false);
  await oczekujZeNieIde(page, nowa, 500);
});

test("dwie osoby podążające za sobą nawzajem nie wprawiają widoków w ruch", async ({ browser }) => {
  const ola = await wlasciciel(browser);
  await oczekujPolaczenia(ola.page);
  const kuba = await zaproszona(browser, ola);
  // Różne okna: gdyby każde dopasowywało się do drugiego, oba oddalałyby się coraz bardziej.
  await kuba.page.setViewportSize({ width: 1000, height: 600 });
  await kuba.page.reload();
  await oczekujPolaczenia(kuba.page);
  await wybierz(ola.page, "Ołówek");
  await przeciagnij(ola.page, { x: 500, y: 360 }, { x: 700, y: 360 });

  const pole: Wycinek = { x: 96, y: 80, width: 800, height: 420 };
  await expect.poll(() => farba(kuba.page, pole), "kreska u drugiej osoby").not.toBeNull();
  const uKuby = await farba(kuba.page, pole);

  await podazaj(ola.page, kuba.nick).click();
  // Całe okno 1000×600 mieści się w 1280×720 przy 120%.
  await expect(napisPrzyblizenia(ola.page)).toHaveText("120%");
  // Koniec przejścia: początek kreski (500 na tablicy) leży w x = 640.
  await expect.poll(async () => Math.abs(((await farba(ola.page, { ...pole, height: 520 }))?.x0 ?? 0) - 638)).toBeLessThanOrEqual(3);
  const uOli = await farba(ola.page, { ...pole, height: 520 });

  await podazaj(kuba.page, ola.nick).click();
  await oczekujStanu(kuba.page, ola.nick, true);
  // Czas na ewentualną pętlę: 90 klatek to kilkanaście odstępów, w jakich przychodzą widoki.
  await kuba.page.evaluate(
    () =>
      new Promise<void>((dalej) => {
        let klatki = 90;
        const klatka = () => (--klatki ? requestAnimationFrame(klatka) : dalej());
        requestAnimationFrame(klatka);
      }),
  );

  await expect(napisPrzyblizenia(kuba.page)).toHaveText("100%");
  await expect(napisPrzyblizenia(ola.page)).toHaveText("120%");
  expect(await farba(kuba.page, pole), "widok drugiej osoby stoi").toEqual(uKuby);
  expect(await farba(ola.page, { ...pole, height: 520 }), "mój widok stoi").toEqual(uOli);
  await oczekujStanu(ola.page, kuba.nick, true);
  await oczekujStanu(kuba.page, ola.nick, true);

  // Gdy jedna osoba sama ruszy tablicę, jej podążanie się kończy, a druga idzie za nią.
  await wybierz(kuba.page, "Łapka");
  await przeciagnij(kuba.page, { x: 300, y: 450 }, { x: 300, y: 350 });
  await oczekujStanu(kuba.page, ola.nick, false);
  await oczekujStanu(ola.page, kuba.nick, true);
  await expect
    .poll(async () => (await farba(ola.page, { ...pole, height: 520 }))?.y0 ?? 0, "idę za przesunięciem")
    .toBeLessThan(uOli!.y0 - 60);
});

test("podążająca karta mówi, za kim idzie, a ruch cudzego widoku nie jest jej działaniem", async ({ page }) => {
  const { nick, karta } = await zacznijPodazac(page);
  const wejscie = await karta.wiadomosc("lista osób", (w) => w.typ === "osoby");
  const konto = wejscie.osoby!.find((o) => o.nick === nick)!.konto;

  const echa: { temu: number; kiedy: number }[] = [];
  for (const x of [8000, 12_000, 16_000]) {
    karta.wyslij(widok(x, 0));
    const echo = await karta.wiadomosc(
      `widok podążającej karty przy x = ${x}`,
      (w) => w.typ === "widok" && Math.abs(w.x! - x) <= 10 && w.za === konto,
    );
    echa.push({ temu: echo.temu!, kiedy: Date.now() });
  }

  // Czas od działania tylko rośnie, choć widok tej karty ciągle się zmienia.
  expect(echa[1].temu, JSON.stringify(echa)).toBeGreaterThan(echa[0].temu);
  expect(echa[2].temu, JSON.stringify(echa)).toBeGreaterThan(echa[1].temu);
});

const DWA_TYGODNIE = 14 * 24 * 3600;

/** Cofa czas ostatniego użycia sesji tak, żeby wygasła za `zaIle` sekund, jeśli nic jej nie przedłuży. */
function postarzSesje(ciasteczko: string, zaIle: number) {
  const baza = new DatabaseSync(join(process.env.KREDA_DANE!, "kreda.db"), { timeout: 5000 });
  const skrot = createHash("sha256").update(ciasteczko.slice(ciasteczko.indexOf("=") + 1)).digest();
  const uzyto = Math.floor(Date.now() / 1000) - DWA_TYGODNIE + zaIle;
  const { changes } = baza.prepare("UPDATE sesje SET uzyto = ? WHERE skrot = ?").run(uzyto, skrot);
  baza.close();
  expect(changes, "sesja w bazie").toBe(1);
}

test("karta, która tylko podąża, nie przedłuża sesji, a osoba, która coś robi, ją zachowuje", async () => {
  // Serwer sprawdza sesje otwartych tablic co 20 sekund, więc test trwa około dwóch takich okresów.
  test.setTimeout(120_000);
  const nick = nowyNick();
  komenda("konto", nick, HASLO);
  const [bezczynna, czynna] = [await sesja(SERWER, nick), await sesja(SERWER, nick)];
  const tablica = await utworzTablice(SERWER, czynna);
  const miejsce = { adres: SERWER, tablica };
  const podazajaca = await Karta.otworz(miejsce, { cookie: bezczynna });
  const dzialajaca = await Karta.otworz(miejsce, { cookie: czynna });
  const wejscie = await podazajaca.wiadomosc("lista osób", (w) => w.typ === "osoby");
  const za = wejscie.osoby![0].konto;
  // Dopiero po wejściu, bo samo otwarcie rozmowy jest użyciem sesji.
  postarzSesje(bezczynna, 30);
  postarzSesje(czynna, 30);

  let x = 0;
  await expect
    .poll(
      () => {
        x += 100;
        // To wysyła karta, która idzie za kimś i której nikt nie rusza: swój widok i prośbę o kawałki.
        podazajaca.wyslij({ ...widok(x, 0, 120_000 + x), za });
        podazajaca.popros([{ x: Math.floor(x / 10_240), y: 0 }]);
        dzialajaca.wyslij(widok(x, 0));
        return podazajaca.zamknieta;
      },
      { message: "sesja podążającej karty wygasa", timeout: 75_000, intervals: [1000] },
    )
    .toBe(true);

  expect(await status(SERWER, tablica, bezczynna), "sesja karty, która tylko podąża").toBe(401);
  expect(dzialajaca.zamknieta, "karta osoby, która działa").toBe(false);
  expect(await status(SERWER, tablica, czynna), "sesja osoby, która działa").toBe(200);
});
