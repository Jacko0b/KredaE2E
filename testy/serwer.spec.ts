/**
 * KRE-001 i KRE-008: serwer w Go i jego baza w pliku. Główny serwer i klienta uruchamia bramka/aplikacja.sh
 * na czystych danych. Pozostałe testy budują ./cmd/kreda i uruchamiają własne kopie na wolnych portach.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const KORZEN = process.env.KORZEN ?? resolve("..");
const REPO_SERWERA = join(KORZEN, "KredaServer");
const SERWER = `http://localhost:${process.env.PORT_SERWERA ?? 5100}`;
const KLIENT = `http://localhost:${process.env.PORT_KLIENTA ?? 8100}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const procesy: ChildProcess[] = [];
const strony: Server[] = [];
const katalogi: string[] = [];
const programy = new Map<string, string>();

// Pierwsza kompilacja SQLite przez C, zwłaszcza z -race, trwa dłużej niż zwykły test.
test.describe.configure({ timeout: 180_000 });

test.afterEach(async () => {
  await Promise.all(procesy.splice(0).map((p) => zakoncz(p, "SIGKILL")));
  for (const s of strony.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

test.afterAll(() => {
  for (const k of katalogi.splice(0)) rmSync(k, { recursive: true, force: true });
  programy.clear();
});

function katalogTymczasowy(): string {
  const k = mkdtempSync(join(tmpdir(), "kreda-test-"));
  katalogi.push(k);
  return k;
}

function zbuduj(...flagi: string[]): string {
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

function zakonczony(p: ChildProcess): boolean {
  return p.exitCode !== null || p.signalCode !== null;
}

function zakoncz(p: ChildProcess, sygnal: NodeJS.Signals): Promise<void> {
  if (zakonczony(p)) return Promise.resolve();
  return new Promise((koniec) => {
    p.once("exit", () => koniec());
    p.kill(sygnal);
  });
}

async function nasluchuj(serwer: Server): Promise<number> {
  await new Promise<void>((gotowe) => serwer.listen(0, "127.0.0.1", gotowe));
  return (serwer.address() as AddressInfo).port;
}

async function wolnyPort(): Promise<number> {
  const s = createServer();
  const port = await nasluchuj(s);
  await new Promise((gotowe) => s.close(gotowe));
  return port;
}

async function uruchom({ zrodla = KLIENT, dane = process.env.KREDA_DANE, program = zbuduj() } = {}) {
  const port = await wolnyPort();
  const proces = spawn(program, [], {
    env: { ...process.env, PORT: String(port), DOZWOLONE_ZRODLA: zrodla, KREDA_DANE: dane },
    stdio: ["ignore", "pipe", "pipe"],
  });
  procesy.push(proces);
  let log = "";
  proces.stdout.on("data", (d) => (log += d));
  proces.stderr.on("data", (d) => (log += d));
  const adres = `http://localhost:${port}`;
  await expect
    .poll(async () => {
      if (zakonczony(proces)) return `serwer się zakończył: ${log}`;
      return fetch(`${adres}/zdrowie`).then((r) => r.status, () => "jeszcze nie słucha");
    })
    .toBe(200);
  return { proces, adres, port, log: () => log };
}

async function utworzTablice(adres: string): Promise<string> {
  const odp = await fetch(`${adres}/whiteboards`, { method: "POST" });
  expect(odp.status).toBe(200);
  const id: unknown = await odp.json();
  expect(id).toEqual(expect.stringMatching(UUID));
  return id as string;
}

async function status(adres: string, id: string): Promise<number> {
  return (await fetch(`${adres}/whiteboards/${id}`)).status;
}

test("serwer na pustej bazie odpowiada 200 na /zdrowie", async ({ request }) => {
  expect((await request.get(`${SERWER}/zdrowie`)).status()).toBe(200);
});

test("drugi start na tej samej bazie niczego nie psuje", async () => {
  const id = await utworzTablice(SERWER);

  const drugi = await uruchom();
  expect(await status(drugi.adres, id)).toBe(200);
  await zakoncz(drugi.proces, "SIGTERM");

  const trzeci = await uruchom();
  expect(await status(trzeci.adres, id)).toBe(200);
  expect(await status(SERWER, await utworzTablice(trzeci.adres))).toBe(200);
});

test("tworzenie tablicy i odróżnianie istniejącej, nieistniejącej i błędnego identyfikatora", async () => {
  const id = await utworzTablice(SERWER);
  expect(await utworzTablice(SERWER)).not.toBe(id);

  expect(await status(SERWER, id)).toBe(200);
  expect(await status(SERWER, randomUUID())).toBe(404);
  for (const bledny of ["abc", "123", `${id}0`]) {
    expect(await status(SERWER, bledny), `identyfikator ${bledny}`).toBe(400);
  }
});

// Wywołania takie jak w kliencie: POST z JSON-em (z preflightem) i odczyt odpowiedzi.
function wywolajApi(page: Page, adres: string): Promise<string> {
  return page.evaluate(async (adres) => {
    try {
      const post = await fetch(`${adres}/whiteboards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const id: string = await post.json();
      const get = await fetch(`${adres}/whiteboards/${id}`);
      return `${post.status} ${get.status}`;
    } catch {
      return "zablokowane";
    }
  }, adres);
}

async function pustaStrona(): Promise<string> {
  const s = createServer((_, odp) => odp.end("<!doctype html><title>test</title>"));
  strony.push(s);
  return `http://127.0.0.1:${await nasluchuj(s)}`;
}

test("API można wywołać z adresów z DOZWOLONE_ZRODLA, a z innego nie", async ({ page }) => {
  await page.goto("/");
  expect(await wywolajApi(page, SERWER), "klient aplikacji").toBe("200 200");

  const dozwolona = await pustaStrona();
  const obca = await pustaStrona();
  const { adres } = await uruchom({ zrodla: `${KLIENT},${dozwolona}` });

  await page.goto("/");
  expect(await wywolajApi(page, adres), "pierwszy adres z listy").toBe("200 200");
  await page.goto(dozwolona);
  expect(await wywolajApi(page, adres), "drugi adres z listy").toBe("200 200");
  await page.goto(obca);
  expect(await wywolajApi(page, adres), "adres spoza listy").toBe("zablokowane");
  // Proste żądanie GET, bez preflightu, też nie może dać się odczytać.
  const odczyt = await page.evaluate(
    (url) => fetch(url).then(() => "odczytane", () => "zablokowane"),
    `${adres}/zdrowie`,
  );
  expect(odczyt).toBe("zablokowane");
});

test("po SIGTERM serwer kończy się w ciągu 5 sekund, także z niedokończonym żądaniem", async () => {
  const { proces, adres, port } = await uruchom();
  await utworzTablice(adres);

  // Klient, który zaczął wysyłać żądanie i zamilkł, nie może wstrzymać zamknięcia.
  const gniazdo = connect(port, "localhost");
  gniazdo.on("error", () => {});
  try {
    await new Promise<void>((wyslane) => gniazdo.write("GET /zdrowie HTTP/1.1\r\nHost: localhost\r\n", () => wyslane()));
    proces.kill("SIGTERM");
    await expect.poll(() => zakonczony(proces), { timeout: 5_000, intervals: [100] }).toBe(true);
  } finally {
    gniazdo.destroy();
  }
});

async function zatrzymaj(proces: ChildProcess) {
  await zakoncz(proces, "SIGTERM");
  expect(proces.exitCode, "kod wyjścia po SIGTERM").toBe(0);
}

test("na pustym folderze serwer zakłada prywatne dane, a tablice przeżywają restarty", async () => {
  const dane = join(katalogTymczasowy(), "dane"); // jeszcze nie istnieje
  const pierwszy = await uruchom({ dane });
  expect(statSync(dane).mode & 0o777, "prawa folderu danych").toBe(0o700);
  const stara = await utworzTablice(pierwszy.adres);
  await zatrzymaj(pierwszy.proces);

  // Bajty 18 i 19 nagłówka pliku SQLite mają wartość 2, gdy baza działa w trybie WAL.
  const naglowek = readFileSync(join(dane, "kreda.db")).subarray(0, 20);
  expect(naglowek.subarray(0, 15).toString()).toBe("SQLite format 3");
  expect([naglowek[18], naglowek[19]], "tryb WAL").toEqual([2, 2]);

  const drugi = await uruchom({ dane });
  expect(await status(drugi.adres, stara)).toBe(200);
  const nowa = await utworzTablice(drugi.adres);
  await zatrzymaj(drugi.proces);

  const trzeci = await uruchom({ dane });
  expect(await status(trzeci.adres, stara)).toBe(200);
  expect(await status(trzeci.adres, nowa)).toBe(200);
});

test("bez KREDA_DANE serwer nie startuje i mówi, czego brakuje", async () => {
  const cwd = katalogTymczasowy();
  const program = zbuduj();
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(await wolnyPort()), DOZWOLONE_ZRODLA: KLIENT };
  delete env.KREDA_DANE;
  const proces = spawn(program, [], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  procesy.push(proces);
  let log = "";
  proces.stdout.on("data", (d) => (log += d));
  proces.stderr.on("data", (d) => (log += d));

  await expect.poll(() => zakonczony(proces), { message: "serwer powinien odmówić startu" }).toBe(true);
  expect(proces.exitCode).not.toBe(0);
  expect(log).toContain("KREDA_DANE");
  expect(readdirSync(cwd), "nic nie powstaje pod domyślną ścieżką").toEqual([]);
});

test("równoczesne zapisy i odczyty działają bez błędów i bez wyścigów", async () => {
  const dane = katalogTymczasowy();
  const { proces, adres, log } = await uruchom({ dane, program: zbuduj("-race") });
  const tablice = [await utworzTablice(adres)];

  await Promise.all(
    Array.from({ length: 40 }, async () => {
      for (let i = 0; i < 25; i++) {
        const [id, dawnyStatus] = await Promise.all([
          utworzTablice(adres),
          status(adres, tablice[i % tablice.length]),
        ]);
        expect(dawnyStatus, log()).toBe(200);
        expect(await status(adres, id), log()).toBe(200);
        tablice.push(id);
      }
    }),
  );

  expect(existsSync(join(dane, "kreda.db"))).toBe(true);
  await zatrzymaj(proces); // po wykrytym wyścigu program z -race kończy się kodem 66
  expect(log()).not.toMatch(/DATA RACE|database is locked|SQLITE_BUSY/);
});

// Numer procesu, który nasłuchuje na porcie, odczytany z /proc.
function pidNasluchujacego(port: number): string | undefined {
  const szukany = port.toString(16).toUpperCase().padStart(4, "0");
  const gniazda = ["/proc/net/tcp", "/proc/net/tcp6"]
    .flatMap((plik) => readFileSync(plik, "utf8").trim().split("\n").slice(1))
    .map((linia) => linia.trim().split(/\s+/))
    .filter((pola) => pola[1].endsWith(`:${szukany}`) && pola[3] === "0A") // 0A to LISTEN
    .map((pola) => `socket:[${pola[9]}]`);
  return readdirSync("/proc").find((pid) => {
    try {
      return readdirSync(`/proc/${pid}/fd`).some((fd) => gniazda.includes(readlinkSync(`/proc/${pid}/fd/${fd}`)));
    } catch {
      return false; // cudzy albo już zakończony proces
    }
  });
}

test("program uruchamiany przez bramkę jest statyczny, więc nie potrzebuje niczego z obrazu", () => {
  const pid = pidNasluchujacego(Number(new URL(SERWER).port));
  expect(pid, "proces serwera").toBeDefined();
  const elf = readFileSync(`/proc/${pid}/exe`);
  expect(elf.subarray(0, 4).toString("latin1")).toBe("\x7fELF");
  // Nagłówki programu 64-bitowego ELF (x86-64 i ARM64). Typ 3 (PT_INTERP) oznacza program ładujący biblioteki.
  const poczatek = Number(elf.readBigUInt64LE(32));
  const rozmiar = elf.readUInt16LE(54);
  const typy = Array.from({ length: elf.readUInt16LE(56) }, (_, i) => elf.readUInt32LE(poczatek + i * rozmiar));
  expect(typy, "program jest dynamiczny").not.toContain(3);
});

test("w repo serwera nie ma plików .NET", () => {
  const pliki = execFileSync("git", ["ls-files"], { cwd: REPO_SERWERA, encoding: "utf8" }).split("\n");
  const dotnet = /\.(cs|csproj|sln|slnx|props|targets)$|(^|\/)(appsettings[^/]*|global)\.json$/i;
  expect(pliki.filter((p) => dotnet.test(p))).toEqual([]);
});
