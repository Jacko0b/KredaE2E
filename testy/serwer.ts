/**
 * Wspólne dla testów o serwerze: ścieżki repo, budowanie ./cmd/kreda, własne kopie serwera na wolnych portach
 * i to, co testy po sobie zostawiają. Plik testów, który uruchamia procesy, zakłada foldery tymczasowe albo otwiera
 * dodatkowe przeglądarki, wywołuje raz sprzatajPoTestach().
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Browser, type BrowserContext, type BrowserContextOptions, expect, test } from "@playwright/test";

export const KORZEN = process.env.KORZEN ?? resolve("..");
export const REPO_SERWERA = join(KORZEN, "KredaServer");
/** Strona zbudowana przez bramkę razem z programem. */
export const STRONA = join(KORZEN, "KredaE2E/.wyniki/kreda/strona");
export const SERWER = `http://localhost:${process.env.PORT_SERWERA ?? 5100}`;

const procesy: ChildProcess[] = [];
const katalogi: string[] = [];
const przegladarki: BrowserContext[] = [];
const programy = new Map<string, string>();

export function sprzatajPoTestach() {
  test.afterEach(async () => {
    // Karta, która straciła serwer, ciągle łączy się od nowa i spowalniałaby wszystkie następne testy.
    await Promise.all(przegladarki.splice(0).map((p) => p.close()));
    await Promise.all(procesy.splice(0).map((p) => zakoncz(p, "SIGKILL")));
  });
  test.afterAll(() => {
    for (const k of katalogi.splice(0)) rmSync(k, { recursive: true, force: true });
    programy.clear();
  });
}

/** Strona w osobnej przeglądarce, z własnymi ciasteczkami. Test sam jej nie zamyka. */
export async function nowaPrzegladarka(browser: Browser, opcje?: BrowserContextOptions) {
  const przegladarka = await browser.newContext(opcje);
  przegladarki.push(przegladarka);
  return przegladarka.newPage();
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

// Surowe bajty bazy razem z dziennikiem WAL, żeby szukać w nich tego, co nie może być zapisane jawnie.
export function bajtyBazy(dane: string): Buffer {
  const pliki = readdirSync(dane).filter((p) => p.startsWith("kreda.db"));
  return Buffer.concat(pliki.map((p) => readFileSync(join(dane, p))));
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

/** Najwięcej pamięci, ile proces zajmował od startu. */
export function szczytPamieciKB(pid: number): number {
  return Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]);
}

async function nasluchuj(serwer: Server): Promise<number> {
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
