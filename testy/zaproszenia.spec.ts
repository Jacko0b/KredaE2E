/**
 * KRE-011: zaproszenia i członkowie tablicy, sprawdzane w przeglądarce. Teksty i nazwy przycisków są z projektu ekranów.
 *
 * Poza ekranami testy zakładają tylko tyle:
 * - POST /api/konta przyjmuje JSON {"nick", "haslo", "klucz"}, a klucz to część linku po "#",
 * - DELETE /api/tablice/{id}/czlonkowie/{konto} usuwa osobę, a {konto} to konta.id,
 * - tabela zaproszenia ma kolumny skrot (SHA-256 klucza, jak w sesje) i wygasa (sekundy od 1970 roku).
 *   Dzięki nim test postarza zaproszenie bez czekania doby.
 * Pozostałe żądania test podsłuchuje u właściciela i powtarza, więc ich kształt jest dowolny. Wyjątek: nowe zaproszenie
 * ma liczbę osób jako liczbę w treści JSON, a liczba spoza 1–10 daje 400.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, expect, type Locator, type Page, type Request, test } from "@playwright/test";
import { osobaWPrzegladarce } from "./dwie-osoby";
import { HASLO, komenda, nowaTablica, nowyNick, widacTablice, zalogujPrzegladarke, zapytajZeStrony } from "./konta";
import { bajtyBazy, nowaPrzegladarka, SERWER, sprzatajPoTestach } from "./serwer";
import { oczekujWSrodku, ramka } from "./uklad";

sprzatajPoTestach();

// Każde konto i logowanie liczy celowo powolny skrót hasła.
test.describe.configure({ timeout: 90_000 });
// Bez tego brakujący przycisk albo pole wstrzymuje test aż do końca jego czasu.
test.use({ actionTimeout: 15_000, navigationTimeout: 15_000 });

const DOBA = 24 * 60 * 60;
const NIEWAZNE = "To zaproszenie nie działa";

const nowyKlucz = () => randomBytes(32).toString("base64url");

function wBazie<T>(zrob: (baza: DatabaseSync) => T): T {
  const baza = new DatabaseSync(join(process.env.KREDA_DANE!, "kreda.db"));
  try {
    baza.exec("PRAGMA busy_timeout = 5000");
    return zrob(baza);
  } finally {
    baza.close();
  }
}

const skrot = (klucz: string) => createHash("sha256").update(klucz).digest();

const idKonta = (nick: string) =>
  wBazie((baza) => baza.prepare("SELECT id FROM konta WHERE nick = ?").get(nick)?.id as number | undefined);

// Loguje właściciela na tej stronie i otwiera jego nową tablicę.
async function wlascicielNaTablicy(page: Page) {
  const nick = await zalogujPrzegladarke(page);
  const adres = await nowaTablica(page);
  return { nick, adres, id: adres.split("/").pop()! };
}

async function otworzOkno(page: Page) {
  await page.getByRole("button", { name: "Zaproś", exact: true }).click();
  const okno = page.getByRole("dialog");
  await expect(okno.getByRole("heading", { name: /Osoby na tablicy/ })).toBeVisible();
  return okno;
}

async function utworzLink(page: Page, osoby = 1) {
  const okno = await otworzOkno(page);
  await okno.getByLabel("Ile osób może wejść").selectOption(String(osoby));
  await okno.getByRole("button", { name: "Utwórz link" }).click();
  const pole = okno.getByRole("textbox", { name: "Link z zaproszeniem" });
  await expect(pole).toHaveValue(new RegExp(`^${SERWER}/zaproszenie#[A-Za-z0-9_-]{43,}$`));
  const link = await pole.inputValue();
  await page.keyboard.press("Escape");
  await expect(okno).toBeHidden();
  return { link, klucz: link.split("#")[1] };
}

async function zalozZZaproszenia(page: Page, link: string, nick: string) {
  await page.goto(link);
  await page.getByLabel("Nick").fill(nick);
  await page.getByLabel("Hasło", { exact: true }).fill(HASLO);
  await page.getByRole("button", { name: "Załóż konto i dołącz" }).click();
}

async function dolacz(page: Page, link: string) {
  await page.goto(link);
  await page.getByRole("button", { name: "Dołącz do tablicy" }).click();
}

async function zalozKonto(dane: { nick: string; haslo: string; klucz?: string }) {
  const odp = await fetch(`${SERWER}/api/konta`, {
    method: "POST",
    headers: { Origin: SERWER, "Content-Type": "application/json" },
    body: JSON.stringify(dane),
  });
  return { ok: odp.ok, status: odp.status, tresc: await odp.text() };
}

test("osoba z zaproszeniem zakłada konto i trafia na tablicę, a bez zaproszenia konta założyć się nie da", async ({
  page,
  browser,
}) => {
  for (const klucz of [undefined, "", nowyKlucz()]) {
    const nick = nowyNick();
    const odp = await zalozKonto({ nick, haslo: HASLO, klucz });
    expect([400, 401, 403, 404, 410], `klucz ${klucz}: ${odp.status}`).toContain(odp.status);
    expect(idKonta(nick), "konto bez zaproszenia").toBeUndefined();
  }

  const { adres } = await wlascicielNaTablicy(page);
  const okno = await otworzOkno(page);
  await expect(okno.getByLabel("Ile osób może wejść")).toHaveValue("1");
  await expect(okno.getByLabel("Ile osób może wejść").locator("option")).toHaveCount(10);
  await page.keyboard.press("Escape");

  const { link, klucz } = await utworzLink(page);
  const teraz = Date.now() / 1000;
  const wpis = wBazie((baza) => baza.prepare("SELECT wygasa FROM zaproszenia WHERE skrot = ?").get(skrot(klucz)));
  expect(wpis, "w bazie jest skrót klucza").toBeDefined();
  expect(Math.abs((wpis!.wygasa as number) - teraz - DOBA), "ważne 24 godziny").toBeLessThan(120);
  const baza = bajtyBazy(process.env.KREDA_DANE!);
  expect(baza.includes(klucz), "klucz jawnie w bazie").toBe(false);

  // Samo otwarcie linku, także kilka razy, niczego nie zużywa.
  for (let i = 0; i < 2; i++) {
    const ogladajacy = await nowaPrzegladarka(browser);
    await ogladajacy.goto(link);
    await expect(ogladajacy.getByRole("button", { name: "Załóż konto i dołącz" })).toBeVisible();
  }

  const gosc = await nowaPrzegladarka(browser);
  const adresyZadan: string[] = [];
  gosc.on("request", (zadanie) => adresyZadan.push(zadanie.url().split("#")[0]));
  await zalozZZaproszenia(gosc, link, nowyNick());
  await widacTablice(gosc, adres);
  expect(adresyZadan.filter((a) => a.includes(klucz)), "klucz w adresie żądania").toEqual([]);
});

test("zużyte, wygasłe, cofnięte i zmyślone zaproszenie dają ten sam komunikat", async ({ page, browser }) => {
  await wlascicielNaTablicy(page);

  const cofniete = await utworzLink(page);
  const okno = await otworzOkno(page);
  await okno.getByRole("button", { name: /^Cofnij/ }).click();
  await expect(okno.getByText("Nie ma czynnych zaproszeń.")).toBeVisible();
  await page.keyboard.press("Escape");

  const wygasle = await utworzLink(page);
  const zmienione = wBazie((baza) =>
    baza.prepare("UPDATE zaproszenia SET wygasa = ? WHERE skrot = ?")
      .run(Math.floor(Date.now() / 1000) - 60, skrot(wygasle.klucz)).changes,
  );
  expect(zmienione, "postarzone zaproszenie").toBe(1);

  const zuzyte = await utworzLink(page);
  expect((await zalozKonto({ nick: nowyNick(), haslo: HASLO, klucz: zuzyte.klucz })).ok).toBe(true);

  const zmyslone = { klucz: nowyKlucz(), link: "" };
  zmyslone.link = `${SERWER}/zaproszenie#${zmyslone.klucz}`;

  const zalogowany = await osobaWPrzegladarce(browser);
  const ekrany: string[] = [];
  const odpowiedzi: string[] = [];
  const widacOdmowe = async (strona: Page) => {
    await expect(strona.getByRole("heading", { name: NIEWAZNE })).toBeVisible();
    await expect(strona.getByText("Poproś o nowy link.")).toBeVisible();
    ekrany.push(await strona.getByRole("main").innerText());
  };

  for (const { link, klucz } of [zuzyte, wygasle, cofniete, zmyslone]) {
    const nick = nowyNick();
    const gosc = await nowaPrzegladarka(browser);
    await zalozZZaproszenia(gosc, link, nick);
    await widacOdmowe(gosc);
    expect(idKonta(nick), "konto z nieważnego zaproszenia").toBeUndefined();

    // Ta sama karta otworzyłaby kolejny link bez przeładowania, więc każdy dostaje nową.
    const karta = await zalogowany.page.context().newPage();
    await dolacz(karta, link);
    await widacOdmowe(karta);

    const { status, tresc } = await zalozKonto({ nick: nowyNick(), haslo: HASLO, klucz });
    odpowiedzi.push(`${status} ${tresc}`);
  }
  const bezKlucza = await nowaPrzegladarka(browser);
  await bezKlucza.goto("/zaproszenie");
  await widacOdmowe(bezKlucza);

  expect(new Set(ekrany).size, ekrany.join("\n---\n")).toBe(1);
  expect(new Set(odpowiedzi).size, odpowiedzi.join("\n")).toBe(1);
});

test("z dwudziestu równoczesnych prób na zaproszenie dla jednej osoby wchodzi dokładnie jedna", async ({ page }) => {
  await wlascicielNaTablicy(page);
  const { klucz } = await utworzLink(page);
  const nicki = Array.from({ length: 20 }, nowyNick);

  const wyniki = await Promise.all(nicki.map((nick) => zalozKonto({ nick, haslo: HASLO, klucz })));

  expect(wyniki.filter((w) => w.ok), JSON.stringify(wyniki)).toHaveLength(1);
  const odmowa = await zalozKonto({ nick: nowyNick(), haslo: HASLO, klucz: nowyKlucz() });
  for (const wynik of wyniki.filter((w) => !w.ok)) expect(wynik).toEqual(odmowa);
  expect(nicki.filter((nick) => idKonta(nick) !== undefined), "założone konta").toHaveLength(1);
  const okno = await otworzOkno(page);
  await expect(okno.getByRole("heading", { name: "Osoby na tablicy (2)" })).toBeVisible();
});

test("zwykły członek nie może zapraszać, cofać zaproszeń ani usuwać osób", async ({ page, browser }) => {
  const { adres, id } = await wlascicielNaTablicy(page);
  const zadania: Request[] = [];
  page.on("request", (zadanie) => {
    if (new RegExp(`/api/tablice/${id}/(zaproszenia|czlonkowie)`).test(zadanie.url())) zadania.push(zadanie);
  });

  const { link } = await utworzLink(page, 3);
  const czlonek = await osobaWPrzegladarce(browser);
  await dolacz(czlonek.page, link);
  await widacTablice(czlonek.page, adres);
  await expect(czlonek.page.getByRole("button", { name: "Zaproś", exact: true })).toBeHidden();

  // Żądania cofnięcia i usunięcia nie docierają do serwera: test tylko poznaje ich kształt.
  await page.route("**/api/tablice/**", (trasa) =>
    trasa.request().method() === "DELETE" ? trasa.abort() : trasa.continue(),
  );
  const okno = await otworzOkno(page);
  await okno.getByRole("button", { name: /^Cofnij/ }).click();
  await expect(okno.getByText("Nie udało się cofnąć zaproszenia")).toBeVisible();
  const usun = okno.getByRole("button", { name: /^Usuń/ });
  await usun.click();
  await expect(okno.getByText("Usunąć tę osobę?")).toBeVisible();
  await usun.click();
  await expect(okno.getByText("Nie udało się usunąć osoby")).toBeVisible();

  const rodzaje = zadania.map((z) => `${z.method()} ${new URL(z.url()).pathname.split("/")[4]}`);
  expect(rodzaje).toEqual(
    expect.arrayContaining(["GET zaproszenia", "GET czlonkowie", "POST zaproszenia", "DELETE zaproszenia", "DELETE czlonkowie"]),
  );
  for (const zadanie of zadania) {
    const odp = await zapytajZeStrony(czlonek.page, zadanie.method(), zadanie.url(), zadanie.postData());
    expect([403, 404], `${zadanie.method()} ${zadanie.url()} jako członek: ${odp.status}`).toContain(odp.status);
  }

  // Właściciel też nie zrobi zaproszenia na więcej niż 10 osób ani na żadną.
  const nowe = zadania.find((z) => z.method() === "POST")!;
  for (const liczba of [11, 0]) {
    const tresc = JSON.stringify(JSON.parse(nowe.postData()!, (_, w) => (w === 3 ? liczba : w)));
    expect(tresc, "liczba osób w treści żądania").not.toBe(nowe.postData());
    expect((await zapytajZeStrony(page, "POST", nowe.url(), tresc)).status, `na ${liczba} osób`).toBe(400);
  }

  await page.reload();
  const po = await otworzOkno(page);
  await expect(po.getByText("Wolne miejsca: 2 z 3")).toBeVisible();
  await expect(po.getByRole("button", { name: /^Cofnij/ })).toHaveCount(1);
  await expect(po.getByRole("heading", { name: "Osoby na tablicy (2)" })).toBeVisible();
});

test("usunięta osoba od razu nie widzi tablicy, a właściciela nie da się usunąć", async ({ page, browser }) => {
  const wlasciciel = await wlascicielNaTablicy(page);
  const { adres, id } = wlasciciel;
  const { link } = await utworzLink(page);
  const czlonek = await osobaWPrzegladarce(browser);
  await dolacz(czlonek.page, link);
  await widacTablice(czlonek.page, adres);

  const okno = await otworzOkno(page);
  await expect(okno.getByRole("heading", { name: "Osoby na tablicy (2)" })).toBeVisible();
  // Jedyny przycisk usuwania należy do członka: przy właścicielu go nie ma.
  const usun = okno.getByRole("button", { name: /^Usuń/ });
  await expect(usun).toHaveCount(1);
  await expect(usun).toHaveAccessibleName(`Usuń: ${czlonek.nick}`);
  await usun.click();
  const usuniecie = page.waitForRequest((z) => z.method() === "DELETE");
  await usun.click();
  const adresUsuniecia = new URL((await usuniecie).url()).pathname;
  expect(adresUsuniecia).toBe(`/api/tablice/${id}/czlonkowie/${idKonta(czlonek.nick)}`);
  await expect(okno.getByRole("heading", { name: "Osoby na tablicy (1)" })).toBeVisible();

  const usunieta = await zapytajZeStrony(czlonek.page, "GET", `/api/tablice/${id}`);
  expect(usunieta.status).toBe(404);
  expect(usunieta).toEqual(await zapytajZeStrony(czlonek.page, "GET", `/api/tablice/${randomUUID()}`));
  expect((await zapytajZeStrony(czlonek.page, "GET", "/api/tablice")).tresc).not.toContain(id);
  await czlonek.page.reload();
  await expect(czlonek.page.getByRole("heading", { name: "Nie ma takiej tablicy" })).toBeVisible();

  const siebie = await zapytajZeStrony(page, "DELETE", `/api/tablice/${id}/czlonkowie/${idKonta(wlasciciel.nick)}`);
  expect([400, 403, 404, 409], `usunięcie właściciela: ${siebie.status}`).toContain(siebie.status);
  expect((await zapytajZeStrony(page, "GET", `/api/tablice/${id}`)).status, "właściciel nadal ma tablicę").toBe(200);
});

test("„Nie mam konta” na logowaniu z zaproszenia wraca do zakładania konta", async ({ page, browser }) => {
  await wlascicielNaTablicy(page);
  const { link } = await utworzLink(page);
  const gosc = await nowaPrzegladarka(browser);
  await gosc.setViewportSize({ width: 390, height: 844 });
  const zaloguj = gosc.getByRole("button", { name: /^(Zaloguj się|Logowanie…)$/ });
  const nieMamKonta = gosc.getByRole("button", { name: "Nie mam konta" });

  await gosc.goto(link);
  await gosc.getByRole("button", { name: "Mam już konto" }).click();
  await expect(nieMamKonta).toBeVisible();
  const gorny = (await zaloguj.boundingBox())!;
  const dolny = (await nieMamKonta.boundingBox())!;
  expect(dolny.y - (gorny.y + gorny.height), "odstęp pod „Zaloguj się”").toBeCloseTo(8, 0);
  expect(dolny.width, "szerokość jak „Zaloguj się”").toBeCloseTo(gorny.width, 0);
  expect([gorny.height, dolny.height], "wysokość obu przycisków").toEqual([48, 48]);

  // Odpowiedź na logowanie czeka, aż test obejrzy zablokowane przyciski.
  let pusc = () => {};
  const wstrzymane = new Promise<void>((gotowe) => (pusc = gotowe));
  await gosc.route("**/api/logowanie", async (trasa) => {
    await wstrzymane;
    await trasa.continue();
  });
  await gosc.getByLabel("Nick").fill(nowyNick());
  await gosc.getByLabel("Hasło").fill(HASLO);
  await zaloguj.click();
  await expect(zaloguj).toHaveText("Logowanie…");
  await expect(nieMamKonta).toBeDisabled();
  pusc();
  await expect(gosc.getByText("Nieprawidłowy nick lub hasło.")).toBeVisible();
  await expect(nieMamKonta).toBeEnabled();

  await nieMamKonta.click();
  await expect(gosc.getByRole("heading", { name: "Zaproszenie na tablicę" })).toBeVisible();
  await expect(gosc.getByText("Nieprawidłowy nick lub hasło.")).toBeHidden();
  await gosc.getByLabel("Nick").fill(nowyNick());
  await gosc.getByLabel("Hasło", { exact: true }).fill(HASLO);
  await gosc.getByRole("button", { name: "Załóż konto i dołącz" }).click();
  // Link prowadzi na tablicę właściciela, a jej adres zna tylko jego karta.
  await widacTablice(gosc, page.url());
});

test("logowanie bez zaproszenia i po wygaśnięciu sesji nie ma przycisku „Nie mam konta”", async ({ page, browser }) => {
  const { adres } = await wlascicielNaTablicy(page);
  const { link } = await utworzLink(page);
  const gosc = await nowaPrzegladarka(browser);
  const zaloguj = gosc.getByRole("button", { name: "Zaloguj się" });
  const nieMamKonta = gosc.getByRole("button", { name: "Nie mam konta" });

  for (const sciezka of ["/", adres]) {
    await gosc.goto(sciezka);
    await expect(zaloguj).toBeVisible();
    await expect(nieMamKonta).toBeHidden();
  }

  // Sesja ginie po przejściu przez „Mam już konto”, więc ekran z zaproszenia pamięta, że ta osoba ma konto.
  const nick = nowyNick();
  komenda("konto", nick, HASLO);
  await gosc.goto(link);
  await gosc.getByRole("button", { name: "Mam już konto" }).click();
  await gosc.getByLabel("Nick").fill(nick);
  await gosc.getByLabel("Hasło").fill(HASLO);
  await zaloguj.click();
  const dolaczDoTablicy = gosc.getByRole("button", { name: "Dołącz do tablicy" });
  await expect(dolaczDoTablicy).toBeVisible();
  await gosc.context().clearCookies();
  await dolaczDoTablicy.click();
  await expect(gosc.getByText("Sesja wygasła. Zaloguj się ponownie.")).toBeVisible();
  await expect(zaloguj).toBeVisible();
  await expect(nieMamKonta).toBeHidden();
});

// KRE-038. Ucięty tekst też jest „widoczny”, więc test mierzy, czy mieści się w swoim elemencie i w oknie.
test("pytanie o usunięcie osoby i nick z 30 znaków widać w całości, a przyciski stoją pod nimi", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await wlascicielNaTablicy(page);
  const { klucz } = await utworzLink(page);
  // Szeroki nick bez miejsc do złamania nie mieści się w jednym wierszu. Losowa końcówka: jest wolny w bazie.
  const nick = `${"W".repeat(22)}${randomUUID().slice(0, 8)}`;
  expect((await zalozKonto({ nick, haslo: HASLO, klucz })).ok).toBe(true);

  const okno = await otworzOkno(page);
  await okno.getByRole("button", { name: `Usuń: ${nick}` }).click();
  const pytanie = okno.getByText("Usunąć tę osobę?", { exact: true });
  const podNickiem = okno.getByText(nick, { exact: true });
  const przyciski = [`Anuluj: ${nick}`, `Usuń: ${nick}`].map((name) => okno.getByRole("button", { name }));

  for (const ekran of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(ekran);
    const gdzie = `na ekranie ${ekran.width} px`;
    // Bez przewijania w teście: po „Usuń” wszystko ma być na ekranie.
    for (const element of [pytanie, podNickiem, ...przyciski]) {
      await expect(element, gdzie).toBeInViewport({ ratio: 1 });
    }
    for (const tekst of [pytanie, podNickiem]) {
      const uciete = await tekst.evaluate((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight);
      expect(uciete, `ucięty tekst „${await tekst.innerText()}” ${gdzie}`).toBe(false);
    }

    const panel = (await okno.boundingBox())!;
    const nickProstokat = (await podNickiem.boundingBox())!;
    for (const element of [pytanie, podNickiem, ...przyciski]) {
      const p = (await element.boundingBox())!;
      expect(p.x, `lewa krawędź w panelu ${gdzie}`).toBeGreaterThanOrEqual(panel.x);
      expect(p.x + p.width, `prawa krawędź w panelu ${gdzie}`).toBeLessThanOrEqual(panel.x + panel.width);
    }
    for (const przycisk of przyciski) {
      const p = (await przycisk.boundingBox())!;
      expect(p.height, `wysokość przycisku ${gdzie}`).toBeGreaterThanOrEqual(44);
      expect(p.y, `przycisk pod tekstem ${gdzie}`).toBeGreaterThanOrEqual(nickProstokat.y + nickProstokat.height);
    }
    // Jeden wiersz nicku ma 20 px: na telefonie ten nick musi się złamać.
    if (ekran.width === 360) expect(nickProstokat.height, "nick w kilku wierszach").toBeGreaterThan(20);
  }
});

// KRE-104. Niskie okna, w których okno „Zaproś” trzeba przewijać. Testy nie zakładają, który element się przewija.
const NISKIE_OKNA = [{ width: 844, height: 390 }, { width: 390, height: 844 }, { width: 320, height: 568 }];
const wOknie = (rozmiar: { width: number; height: number }) => `w oknie ${rozmiar.width}×${rozmiar.height}`;

async function dolaczOsoby(page: Page, ile: number) {
  const { klucz } = await utworzLink(page, ile);
  for (let i = 0; i < ile; i++) {
    expect((await zalozKonto({ nick: nowyNick(), haslo: HASLO, klucz })).ok).toBe(true);
  }
}

// Właściciel i dziewięć osób, czyli 10 na tablicy.
async function tablicaZDziesiecioma(page: Page) {
  await wlascicielNaTablicy(page);
  await dolaczOsoby(page, 9);
}

async function otworzOknoZLinkiem(page: Page) {
  const okno = await otworzOkno(page);
  await okno.getByRole("button", { name: "Utwórz link" }).click();
  await expect(okno.getByRole("textbox", { name: "Link z zaproszeniem" })).toBeVisible();
  return okno;
}

/** Przewija na sam dół wszystko, co w oknie da się przewinąć, i mówi, czy cokolwiek się ruszyło. */
function przewinDoKonca(okno: Locator) {
  return okno.evaluate((dialog) =>
    [dialog, ...dialog.querySelectorAll("*")].filter((e) => {
      e.scrollTop = e.scrollHeight;
      return e.scrollTop > 0;
    }).length > 0,
  );
}

test("po przewinięciu okna „Zaproś” do końca tytuł i × są na miejscu, a × zamyka okno", async ({ page }) => {
  await tablicaZDziesiecioma(page);

  for (const rozmiar of NISKIE_OKNA) {
    await page.setViewportSize(rozmiar);
    const okno = await otworzOknoZLinkiem(page);
    expect(await przewinDoKonca(okno), `treść się przewija ${wOknie(rozmiar)}`).toBe(true);

    const tytul = okno.getByRole("heading", { name: "Zaproś na tablicę" });
    const zamknij = okno.getByRole("button", { name: "Zamknij" });
    for (const [element, nazwa] of [[tytul, "tytuł"], [zamknij, "×"]] as const) {
      await expect(element, `${nazwa} ${wOknie(rozmiar)}`).toBeInViewport({ ratio: 1 });
      oczekujWSrodku(await ramka(element), await ramka(okno), `${nazwa} ${wOknie(rozmiar)}`);
    }
    // Myszą po współrzędnych, bo click() sam przewinąłby do przycisku.
    const x = await ramka(zamknij);
    await page.mouse.click(x.x + x.width / 2, x.y + x.height / 2);
    await expect(okno).toBeHidden();
  }
});

test("pytanie o usunięcie ostatniej osoby ma pod przyciskami co najmniej 16 px", async ({ page }) => {
  await tablicaZDziesiecioma(page);

  for (const rozmiar of NISKIE_OKNA) {
    await page.setViewportSize(rozmiar);
    const okno = await otworzOknoZLinkiem(page);
    const usun = okno.getByRole("button", { name: /^Usuń: / }).last();
    const nick = (await usun.getAttribute("aria-label"))!.replace("Usuń: ", "");
    // Ostatnia osoba jest na samym dole, więc najpierw przewija się do końca.
    await przewinDoKonca(okno);
    await usun.click();
    await expect(okno.getByText("Usunąć tę osobę?")).toBeVisible();

    for (const element of [
      okno.getByText(nick, { exact: true }),
      okno.getByRole("button", { name: `Anuluj: ${nick}` }),
      okno.getByRole("button", { name: `Usuń: ${nick}` }),
    ]) {
      await expect(element, wOknie(rozmiar)).toBeInViewport({ ratio: 1 });
      const [e, panel] = [await ramka(element), await ramka(okno)];
      oczekujWSrodku(e, panel, `pytanie ${wOknie(rozmiar)}`);
      expect(panel.y + panel.height - (e.y + e.height), `odstęp od dołu ${wOknie(rozmiar)}`).toBeGreaterThanOrEqual(16);
    }
    await page.keyboard.press("Escape");
    await expect(okno).toBeHidden();
  }
});

/**
 * Element z fokusem w oknie dialogowym: jego nazwa i to, co go zasłania. Obrys ma się mieścić w każdym przodku,
 * który przycina zawartość, a element poza nagłówkiem ma leżeć pod nagłówkiem. Poza oknem daje null.
 */
function fokusWOknie(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    const dialog = element?.closest("dialog");
    if (!element || !dialog) return null;
    const nazwa = element.getAttribute("aria-label") ?? (element.textContent?.trim() || element.tagName);
    const e = element.getBoundingClientRect();
    const styl = getComputedStyle(element);
    const obrys = parseFloat(styl.outlineWidth) + parseFloat(styl.outlineOffset);
    const zasloniete: string[] = [];
    if (styl.outlineStyle === "none") zasloniete.push("brak obrysu");
    for (let p: HTMLElement | null = element.parentElement; p && dialog.contains(p); p = p.parentElement) {
      if (getComputedStyle(p).overflowY === "visible") continue;
      const r = p.getBoundingClientRect();
      const gora = r.top + p.clientTop;
      const lewa = r.left + p.clientLeft;
      if (
        e.top - obrys < gora - 0.5 || e.bottom + obrys > gora + p.clientHeight + 0.5 ||
        e.left - obrys < lewa - 0.5 || e.right + obrys > lewa + p.clientWidth + 0.5
      ) {
        zasloniete.push(`obrys ucięty przez ${p.tagName}.${p.className}`);
      }
    }
    const naglowek = dialog.querySelector("h2")!.parentElement!;
    if (!naglowek.contains(element) && e.top - obrys < naglowek.getBoundingClientRect().bottom - 0.5) {
      zasloniete.push("nachodzi na nagłówek");
    }
    return { nazwa, zasloniete };
  });
}

test("Tab i Shift+Tab przez okno „Zaproś” pokazują cały obrys fokusu pod nagłówkiem", async ({ page }) => {
  await tablicaZDziesiecioma(page);

  for (const rozmiar of NISKIE_OKNA) {
    await page.setViewportSize(rozmiar);
    const okno = await otworzOknoZLinkiem(page);
    const ostatnia = (await okno.getByRole("button", { name: /^Usuń: / }).last().getAttribute("aria-label"))!;
    // Dwa razy więcej naciśnięć, niż jest przycisków i pól, więc każde obejście jest pełne.
    const ile = 2 * (await okno.locator("button, input, select").count());

    for (const klawisz of ["Tab", "Shift+Tab"]) {
      const odwiedzone = new Set<string>();
      for (let i = 0; i < ile; i++) {
        await page.keyboard.press(klawisz);
        const fokus = await fokusWOknie(page);
        if (!fokus) continue; // fokus na chwilę wychodzi poza stronę
        odwiedzone.add(fokus.nazwa);
        expect(fokus.zasloniete, `${klawisz}: „${fokus.nazwa}” ${wOknie(rozmiar)}`).toEqual([]);
      }
      expect([...odwiedzone], `${klawisz} ${wOknie(rozmiar)}`).toEqual(expect.arrayContaining(["Zamknij", ostatnia]));
    }
    await page.keyboard.press("Escape");
    await expect(okno).toBeHidden();
  }
});

// Wymiary zmierzone przed KRE-104: stały nagłówek nie może niczego przesunąć w oknie, które się nie przewija.
test("w dużym oknie okno „Zaproś” ma te same wymiary i odstępy", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await wlascicielNaTablicy(page);
  await dolaczOsoby(page, 2);
  const okno = await otworzOkno(page);

  const elementy = {
    okno,
    tytul: okno.getByRole("heading", { name: "Zaproś na tablicę" }),
    zamknij: okno.getByRole("button", { name: "Zamknij" }),
    liczbaOsob: okno.getByLabel("Ile osób może wejść"),
    utworz: okno.getByRole("button", { name: "Utwórz link" }),
    naglowekOsob: okno.getByRole("heading", { name: "Osoby na tablicy (3)" }),
    ostatniPrzycisk: okno.getByRole("button", { name: /^Usuń: / }).last(),
  };
  const ramki: Record<string, number[]> = {};
  for (const [nazwa, element] of Object.entries(elementy)) {
    const r = await ramka(element);
    ramki[nazwa] = [r.x, r.y, r.width, r.height].map(Math.round);
  }
  expect(ramki).toEqual({
    okno: [1064, 72, 360, 468],
    tytul: [1082, 100, 148, 24],
    zamknij: [1362, 90, 44, 44],
    liczbaOsob: [1082, 166, 88, 48],
    utworz: [1178, 166, 228, 48],
    naglowekOsob: [1082, 330, 324, 20],
    ostatniPrzycisk: [1338, 472, 68, 44],
  });
});

// Chromium bez okna domyślnie chowa paski przewijania, więc ten test uruchamia przeglądarkę, która je rysuje.
test("naciśnięcie paska przewijania zostawia okno „Zaproś”, a naciśnięcie tła je zamyka", async ({ baseURL }) => {
  const przegladarka = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await przegladarka.newPage({ baseURL, viewport: { width: 844, height: 390 } });
    await wlascicielNaTablicy(page);
    const okno = await otworzOknoZLinkiem(page);
    await przewinDoKonca(okno);
    const przewijany = await okno.evaluateHandle((dialog) => {
      const e = [...dialog.querySelectorAll<HTMLElement>("*")].find((e) => e.scrollTop > 0)!;
      e.scrollTop = 0;
      return e;
    });
    // Dwie klatki: po nich uchwyt paska jest już narysowany na górze i nie leży w miejscu naciśnięcia.
    await page.evaluate(() => new Promise((gotowe) => requestAnimationFrame(() => requestAnimationFrame(gotowe))));
    const pasek = await przewijany.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const szerokosc = e.offsetWidth - e.clientWidth;
      return { szerokosc, x: r.right - szerokosc / 2, y: r.bottom - 30 };
    });
    expect(pasek.szerokosc, "pasek przewijania jest narysowany").toBeGreaterThan(0);

    await page.mouse.click(pasek.x, pasek.y);
    await expect.poll(() => przewijany.evaluate((e) => e.scrollTop), "pasek przewinął treść").toBeGreaterThan(0);
    await expect(okno).toBeVisible();

    await page.mouse.click(20, 200);
    await expect(okno).toBeHidden();
  } finally {
    await przegladarka.close();
  }
});
