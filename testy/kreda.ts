/**
 * Wspólne dla testów, które budują ./cmd/kreda i uruchamiają własne kopie serwera na wolnych portach.
 * Każdy plik testów, który je uruchamia, wywołuje raz sprzatajPoTestach().
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

export const KORZEN = process.env.KORZEN ?? resolve("..");
export const REPO_SERWERA = join(KORZEN, "KredaServer");
export const SERWER = `http://localhost:${process.env.PORT_SERWERA ?? 5100}`;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const procesy: ChildProcess[] = [];
const katalogi: string[] = [];
const programy = new Map<string, string>();

export function sprzatajPoTestach() {
  test.afterEach(async () => {
    await Promise.all(procesy.splice(0).map((p) => zakoncz(p, "SIGKILL")));
  });
  test.afterAll(() => {
    for (const k of katalogi.splice(0)) rmSync(k, { recursive: true, force: true });
    programy.clear();
  });
}

export function katalogTymczasowy(): string {
  const k = mkdtempSync(join(tmpdir(), "kreda-test-"));
  katalogi.push(k);
  return k;
}

// Folder strony dla KREDA_STRONA: ścieżki plików i ich treść.
export function folderStrony(
  pliki: Record<string, string> = { "index.html": "<!doctype html><title>test</title>" },
  folder = katalogTymczasowy(),
): string {
  for (const [nazwa, tresc] of Object.entries(pliki)) {
    mkdirSync(dirname(join(folder, nazwa)), { recursive: true });
    writeFileSync(join(folder, nazwa), tresc);
  }
  return folder;
}

export function zbuduj(...flagi: string[]): string {
  const klucz = flagi.join(" ");
  let program = programy.get(klucz);
  if (!program) {
    program = join(katalogTymczasowy(), "kreda");
    execFileSync("go", ["build", ...flagi, "-o", program, "./cmd/kreda"], {
      cwd: REPO_SERWERA,
      env: { ...process.env, CGO_ENABLED: "1" },
      stdio: "pipe",
    });
    programy.set(klucz, program);
  }
  return program;
}

export function zakonczony(p: ChildProcess): boolean {
  return p.exitCode !== null || p.signalCode !== null;
}

export function zakoncz(p: ChildProcess, sygnal: NodeJS.Signals): Promise<void> {
  if (zakonczony(p)) return Promise.resolve();
  return new Promise((koniec) => {
    p.once("exit", () => koniec());
    p.kill(sygnal);
  });
}

// Uruchamia proces, który test sam posprząta, i zbiera to, co wypisze.
export function wystartuj(program: string, argumenty: string[], env: NodeJS.ProcessEnv, cwd?: string) {
  const proces = spawn(program, argumenty, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  procesy.push(proces);
  let log = "";
  proces.stdout.on("data", (d) => (log += d));
  proces.stderr.on("data", (d) => (log += d));
  return { proces, log: () => log };
}

export async function czekajNa(adres: string, { proces, log }: ReturnType<typeof wystartuj>) {
  await expect
    .poll(async () => {
      if (zakonczony(proces)) return `proces się zakończył: ${log()}`;
      return fetch(adres).then((r) => r.status, () => `jeszcze nie słucha: ${log()}`);
    })
    .toBe(200);
}

export async function nasluchuj(serwer: Server): Promise<number> {
  await new Promise<void>((gotowe) => serwer.listen(0, "127.0.0.1", gotowe));
  return (serwer.address() as AddressInfo).port;
}

export async function wolnyPort(): Promise<number> {
  const s = createServer();
  const port = await nasluchuj(s);
  await new Promise((gotowe) => s.close(gotowe));
  return port;
}

// Puste "adresy" znaczą, że serwer przyjmuje zmiany tylko z http://localhost:PORT.
export async function uruchom({
  port = 0,
  adresy = "",
  strona = folderStrony(),
  dane = process.env.KREDA_DANE,
  program = zbuduj(),
} = {}) {
  port ||= await wolnyPort();
  const start = wystartuj(program, [], {
    ...process.env,
    PORT: String(port),
    KREDA_ADRESY: adresy,
    KREDA_STRONA: strona,
    KREDA_DANE: dane,
  });
  const adres = `http://localhost:${port}`;
  await czekajNa(`${adres}/zdrowie`, start);
  return { ...start, adres, port };
}

// Konta. Komendy wykonuje ten sam program, który bramka uruchomiła, a dostają tylko folder danych.
export const HASLO = "Zielona-tablica-7319";
export const CIASTECZKO = "__Host-kreda";

export const nowyNick = () => `os${randomUUID().slice(0, 8)}`;

export function komenda(polecenie: "konto" | "haslo", nick: string, haslo: string, dane = process.env.KREDA_DANE): string {
  const program = join(KORZEN, "KredaE2E/.wyniki/kreda/kreda");
  const wynik = spawnSync(program, [polecenie, nick], {
    input: `${haslo}\n`,
    env: { PATH: process.env.PATH, KREDA_DANE: dane },
    encoding: "utf8",
    timeout: 15_000,
  });
  const wypisane = `${wynik.stdout}${wynik.stderr}`;
  expect(wynik.status, `kreda ${polecenie}: ${wypisane}`).toBe(0);
  return wypisane;
}

export function logowanie(adres: string, nick: string, haslo: string, origin = adres): Promise<Response> {
  return fetch(`${adres}/api/logowanie`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ nick, haslo }),
  });
}

// Loguje i zwraca zawartość nagłówka Cookie dla kolejnych żądań.
export async function sesja(adres: string, nick: string, haslo = HASLO, origin = adres): Promise<string> {
  const odp = await logowanie(adres, nick, haslo, origin);
  expect(odp.ok, `logowanie: ${odp.status}`).toBe(true);
  const ciasteczko = odp.headers.getSetCookie().find((c) => c.startsWith(`${CIASTECZKO}=`));
  expect(ciasteczko, `ciasteczko ${CIASTECZKO}`).toBeDefined();
  return ciasteczko!.split(";")[0];
}

export async function nowaOsoba(adres: string, { dane = process.env.KREDA_DANE, origin = adres } = {}) {
  const nick = nowyNick();
  komenda("konto", nick, HASLO, dane);
  return { nick, cookie: await sesja(adres, nick, HASLO, origin) };
}

/**
 * Zakłada konto komendą i loguje przeglądarkę. Strona /zdrowie ma ten sam adres co aplikacja, ale jej nie
 * uruchamia, więc test sam decyduje, który ekran otworzy jako zalogowana osoba.
 */
export async function zalogujPrzegladarke(page: Page, adres = SERWER, dane = process.env.KREDA_DANE): Promise<string> {
  const nick = nowyNick();
  komenda("konto", nick, HASLO, dane);
  await page.goto(`${adres}/zdrowie`);
  const zalogowano = await page.evaluate(
    async (dane) =>
      (await fetch("/api/logowanie", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dane),
      })).ok,
    { nick, haslo: HASLO },
  );
  expect(zalogowano, "logowanie w przeglądarce").toBe(true);
  return nick;
}

export async function utworzTablice(adres: string, cookie: string, origin = adres): Promise<string> {
  const odp = await fetch(`${adres}/api/tablice`, { method: "POST", headers: { Origin: origin, Cookie: cookie } });
  expect(odp.status).toBe(200);
  const id: unknown = await odp.json();
  expect(id).toEqual(expect.stringMatching(UUID));
  return id as string;
}

export async function status(adres: string, id: string, cookie: string): Promise<number> {
  return (await fetch(`${adres}/api/tablice/${id}`, { headers: { Cookie: cookie } })).status;
}

// Przeglądarka stoi na nowej tablicy pod tym adresem i może na niej rysować.
export async function widacTablice(page: Page, adres: string) {
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeVisible();
  await expect(page.getByText("Tablica bez nazwy")).toBeVisible();
  await expect(page).toHaveURL(adres);
}
