/**
 * KRE-010: logowanie, sesje i moje tablice. Logowanie to POST /api/logowanie z JSON {"nick", "haslo"}.
 * Prawa do adresów HTTP sprawdza KredaServer/cmd/kreda/dostep_test.go.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  CIASTECZKO, HASLO, katalogTymczasowy, komenda, logowanie, nowaOsoba, nowyNick, SERWER, sesja, sprzatajPoTestach, status,
  uruchom, utworzTablice, zalogujPrzegladarke,
} from "./kreda";

sprzatajPoTestach();

// Pierwsza kompilacja SQLite przez C i celowo powolne logowanie trwają dłużej niż zwykły test.
test.describe.configure({ timeout: 180_000 });

async function proba(adres: string, nick: string, haslo: string) {
  const start = performance.now();
  const odp = await logowanie(adres, nick, haslo);
  const tresc = await odp.text();
  const czas = performance.now() - start;
  const naglowki = [...odp.headers].filter(([nazwa]) => nazwa !== "date");
  return { czas, odpowiedz: { status: odp.status, naglowki, tresc } };
}

// Każda próba trafia na świeży serwer, więc nie obejmuje jej spowolnienie po wcześniejszych.
async function pierwszaProba(zlyNick: boolean) {
  const dane = join(katalogTymczasowy(), "dane");
  const nick = nowyNick();
  komenda("konto", nick, HASLO, dane);
  const { adres } = await uruchom({ dane });
  return proba(adres, zlyNick ? nowyNick() : nick, "zupelnie-inne-haslo");
}

test("zły nick i złe hasło dają tę samą odpowiedź w podobnym czasie", async () => {
  const czasy = { nick: [] as number[], haslo: [] as number[] };
  for (let i = 0; i < 5; i++) {
    const zlyNick = await pierwszaProba(true);
    const zleHaslo = await pierwszaProba(false);
    expect(zlyNick.odpowiedz.status).toBe(401);
    expect(zlyNick.odpowiedz).toEqual(zleHaslo.odpowiedz);
    czasy.nick.push(zlyNick.czas);
    czasy.haslo.push(zleHaslo.czas);
  }
  const mediana = (lista: number[]) => lista.sort((a, b) => a - b)[2];
  const stosunek = mediana(czasy.nick) / mediana(czasy.haslo);
  expect(stosunek, JSON.stringify(czasy)).toBeGreaterThan(0.6);
  expect(stosunek, JSON.stringify(czasy)).toBeLessThan(1.7);
});

test("kolejne nieudane próby są coraz wolniejsze", async () => {
  const dane = join(katalogTymczasowy(), "dane");
  const nick = nowyNick();
  komenda("konto", nick, HASLO, dane);
  const { adres } = await uruchom({ dane });

  const czasy: number[] = [];
  for (let i = 0; i < 6; i++) {
    const { czas, odpowiedz } = await proba(adres, nick, "zupelnie-inne-haslo");
    expect(odpowiedz.status).toBe(401);
    czasy.push(czas);
  }
  expect(czasy[5], `czasy w ms: ${czasy.map(Math.round)}`).toBeGreaterThan(czasy[0] + 1000);
  expect(czasy[5], `czasy w ms: ${czasy.map(Math.round)}`).toBeGreaterThan(czasy[3]);
});

test("wylogowanie kończy bieżącą sesję, a zmiana hasła przy działającym serwerze wszystkie", async () => {
  const { nick, cookie: pierwsza } = await nowaOsoba(SERWER);
  const druga = await sesja(SERWER, nick);
  const trzecia = await sesja(SERWER, nick);
  const id = await utworzTablice(SERWER, pierwsza);

  const wylogowanie = await fetch(`${SERWER}/api/logowanie`, {
    method: "DELETE",
    headers: { Origin: SERWER, Cookie: pierwsza },
  });
  expect(wylogowanie.ok, `wylogowanie: ${wylogowanie.status}`).toBe(true);
  expect(await status(SERWER, id, pierwsza), "wylogowana sesja").toBe(401);
  expect(await status(SERWER, id, druga), "inna sesja tej osoby").toBe(200);

  const noweHaslo = "Czerwona-kreda-4826";
  komenda("haslo", nick, noweHaslo);
  for (const cookie of [druga, trzecia]) {
    expect(await status(SERWER, id, cookie), "sesja sprzed zmiany hasła").toBe(401);
  }
  expect((await logowanie(SERWER, nick, HASLO)).status, "stare hasło").toBe(401);
  expect(await status(SERWER, id, await sesja(SERWER, nick, noweHaslo))).toBe(200);
});

test("hasła, klucze sesji i ich skróty nie trafiają do dziennika, odpowiedzi ani wprost do bazy", async () => {
  const dane = join(katalogTymczasowy(), "dane");
  const nick = nowyNick();
  const noweHaslo = "Czerwona-kreda-4826";
  const wypisane = [komenda("konto", nick, HASLO, dane)];
  const { adres, log } = await uruchom({ dane });

  const zalogowanie = await logowanie(adres, nick, HASLO);
  const ciasteczka = zalogowanie.headers.getSetCookie();
  expect(ciasteczka).toHaveLength(1);
  const [para, ...atrybuty] = ciasteczka[0].split(";").map((c) => c.trim());
  expect(para.startsWith(`${CIASTECZKO}=`), para).toBe(true);
  expect(atrybuty.map((a) => a.toLowerCase())).toEqual(
    expect.arrayContaining(["secure", "httponly", "samesite=lax", "path=/"]),
  );
  expect(ciasteczka[0].toLowerCase()).not.toContain("domain=");
  const klucz = para.slice(CIASTECZKO.length + 1);
  expect(klucz.length, "256 bitów").toBeGreaterThanOrEqual(43);

  wypisane.push(await zalogowanie.text());
  const id = await utworzTablice(adres, para);
  for (const sciezka of ["/api/tablice", `/api/tablice/${id}`]) {
    const odp = await fetch(adres + sciezka, { headers: { Cookie: para } });
    expect(odp.status).toBe(200);
    wypisane.push(JSON.stringify([...odp.headers]), await odp.text());
  }
  wypisane.push((await proba(adres, nick, noweHaslo)).odpowiedz.tresc);
  wypisane.push(komenda("haslo", nick, noweHaslo, dane));
  await expect.poll(log, "zdarzenie z architektury").toContain('"zdarzenie":"logowanie_nieudane"');
  wypisane.push(log());

  const skrot = createHash("sha256").update(klucz).digest();
  const tajne = [HASLO, noweHaslo, klucz, "$2a$", "$2b$", ...(["hex", "base64", "base64url"] as const).map((k) => skrot.toString(k))];
  for (const sekret of tajne) {
    expect(wypisane.join("\n"), `ujawnione: ${sekret}`).not.toContain(sekret);
  }
  const baza = Buffer.concat(readdirSync(dane).filter((p) => p.startsWith("kreda.db")).map((p) => readFileSync(join(dane, p))));
  for (const sekret of [HASLO, noweHaslo, klucz]) {
    expect(baza.includes(sekret), `w bazie jawnie: ${sekret}`).toBe(false);
  }
});

async function wpiszDane(page: Page, nick: string) {
  await page.getByLabel("Nick").fill(nick);
  await page.getByLabel("Hasło").fill(HASLO);
  await page.getByRole("button", { name: "Zaloguj się" }).click();
}

async function widacTablice(page: Page, adres: string) {
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeVisible();
  await expect(page.getByText("Tablica bez nazwy")).toBeVisible();
  await expect(page).toHaveURL(adres);
}

test("logowanie, nowa tablica, odświeżenie, powrót z listy i wylogowanie w przeglądarce", async ({ page }) => {
  const nick = nowyNick();
  komenda("konto", nick, HASLO);
  await page.goto("/");
  await wpiszDane(page, nick);
  await expect(page.getByRole("heading", { name: "Moje tablice" })).toBeVisible();

  await page.getByRole("button", { name: "Nowa tablica" }).click();
  await page.waitForURL(/\/tablica\/[0-9a-f-]{36}$/);
  const adres = page.url();
  await widacTablice(page, adres);

  await page.reload();
  await widacTablice(page, adres);

  await page.getByRole("link", { name: "Moje tablice" }).click();
  await page.getByRole("link", { name: /Tablica bez nazwy/ }).click();
  await widacTablice(page, adres);

  await page.getByRole("link", { name: "Moje tablice" }).click();
  await page.getByRole("button", { name: "Wyloguj" }).click();
  await expect(page.getByRole("button", { name: "Zaloguj się" })).toBeVisible();
  await page.goto(adres);
  await expect(page.getByRole("button", { name: "Zaloguj się" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeHidden();
});

test("po wygaśnięciu sesji klient pokazuje logowanie, a potem wraca na tę samą tablicę", async ({ page }) => {
  const nick = await zalogujPrzegladarke(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Nowa tablica" }).click();
  await page.waitForURL(/\/tablica\//);
  const adres = page.url();
  await widacTablice(page, adres);

  await page.context().clearCookies();
  await page.reload();
  await expect(page.getByRole("button", { name: "Zaloguj się" })).toBeVisible();
  await expect(page).toHaveURL(adres);
  await wpiszDane(page, nick);
  await widacTablice(page, adres);

  // Sesja ginie w otwartej karcie: pierwsze odrzucone żądanie prowadzi do logowania.
  await page.getByRole("link", { name: "Moje tablice" }).click();
  await expect(page.getByRole("link", { name: /Tablica bez nazwy/ })).toBeVisible();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Nowa tablica" }).click();
  await expect(page.getByText("Sesja wygasła. Zaloguj się ponownie.")).toBeVisible();
});
