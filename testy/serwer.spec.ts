/**
 * KRE-001: serwer w Go. Główny serwer i klienta uruchamia bramka/aplikacja.sh na czystej bazie.
 * Testy restartu, CORS i SIGTERM budują ./cmd/kreda i uruchamiają własne kopie na wolnych portach.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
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
let katalog: string | undefined;
let program: string | undefined;

test.afterEach(async () => {
  await Promise.all(procesy.splice(0).map((p) => zakoncz(p, "SIGKILL")));
  for (const s of strony.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

test.afterAll(() => {
  if (katalog) rmSync(katalog, { recursive: true, force: true });
});

function zbuduj(): string {
  if (!program) {
    katalog = mkdtempSync(join(tmpdir(), "kreda-test-"));
    const cel = join(katalog, "kreda");
    execFileSync("go", ["build", "-o", cel, "./cmd/kreda"], { cwd: REPO_SERWERA, stdio: "pipe" });
    program = cel;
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

async function uruchom(zrodla = KLIENT) {
  const sciezka = zbuduj();
  const port = await wolnyPort();
  const proces = spawn(sciezka, [], {
    env: { ...process.env, PORT: String(port), DOZWOLONE_ZRODLA: zrodla },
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
  return { proces, adres, port };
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
  const { adres } = await uruchom(`${KLIENT},${dozwolona}`);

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

test("w repo serwera nie ma plików .NET", () => {
  const pliki = execFileSync("git", ["ls-files"], { cwd: REPO_SERWERA, encoding: "utf8" }).split("\n");
  const dotnet = /\.(cs|csproj|sln|slnx|props|targets)$|(^|\/)(appsettings[^/]*|global)\.json$/i;
  expect(pliki.filter((p) => dotnet.test(p))).toEqual([]);
});
