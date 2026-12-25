/**
 * KRE-001 i KRE-008: serwer w Go i jego baza w pliku. Główny serwer uruchamia bramka/aplikacja.sh
 * na czystych danych. Pozostałe testy uruchamiają własne kopie na wolnych portach.
 */
import { type ChildProcess, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { nowaOsoba, status, utworzTablice } from "./konta";
import {
  folderStrony, katalogTymczasowy, REPO_SERWERA, SERWER, sprzatajPoTestach, uruchom, wolnyPort, wystartuj, zakoncz,
  zakonczony, zbuduj,
} from "./serwer";

sprzatajPoTestach();

// Pierwsza kompilacja SQLite przez C, zwłaszcza z -race, trwa dłużej niż zwykły test.
test.describe.configure({ timeout: 180_000 });

test("serwer na pustej bazie odpowiada 200 na /zdrowie", async ({ request }) => {
  expect((await request.get(`${SERWER}/zdrowie`)).status()).toBe(200);
});

test("drugi start na tej samej bazie niczego nie psuje", async () => {
  const { cookie } = await nowaOsoba(SERWER);
  const id = await utworzTablice(SERWER, cookie);

  const drugi = await uruchom();
  expect(await status(drugi.adres, id, cookie)).toBe(200);
  await zakoncz(drugi.proces, "SIGTERM");

  const trzeci = await uruchom();
  expect(await status(trzeci.adres, id, cookie)).toBe(200);
  expect(await status(SERWER, await utworzTablice(trzeci.adres, cookie), cookie)).toBe(200);
});

test("tworzenie tablicy i odróżnianie istniejącej, nieistniejącej i błędnego identyfikatora", async () => {
  const { cookie } = await nowaOsoba(SERWER);
  const id = await utworzTablice(SERWER, cookie);
  expect(await utworzTablice(SERWER, cookie)).not.toBe(id);

  expect(await status(SERWER, id, cookie)).toBe(200);
  expect(await status(SERWER, randomUUID(), cookie)).toBe(404);
  for (const bledny of ["abc", "123", `${id}0`]) {
    expect(await status(SERWER, bledny, cookie), `identyfikator ${bledny}`).toBe(400);
  }
});

test("po SIGTERM serwer kończy się w ciągu 5 sekund, także z niedokończonym żądaniem", async () => {
  const { proces, adres, port } = await uruchom();
  await utworzTablice(adres, (await nowaOsoba(adres)).cookie);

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
  const { cookie } = await nowaOsoba(pierwszy.adres, { dane });
  const stara = await utworzTablice(pierwszy.adres, cookie);
  await zatrzymaj(pierwszy.proces);

  // Bajty 18 i 19 nagłówka pliku SQLite mają wartość 2, gdy baza działa w trybie WAL.
  const naglowek = readFileSync(join(dane, "kreda.db")).subarray(0, 20);
  expect(naglowek.subarray(0, 15).toString()).toBe("SQLite format 3");
  expect([naglowek[18], naglowek[19]], "tryb WAL").toEqual([2, 2]);

  const drugi = await uruchom({ dane });
  expect(await status(drugi.adres, stara, cookie)).toBe(200);
  const nowa = await utworzTablice(drugi.adres, cookie);
  await zatrzymaj(drugi.proces);

  const trzeci = await uruchom({ dane });
  expect(await status(trzeci.adres, stara, cookie)).toBe(200);
  expect(await status(trzeci.adres, nowa, cookie)).toBe(200);
});

test("bez KREDA_DANE serwer nie startuje i mówi, czego brakuje", async () => {
  const cwd = katalogTymczasowy();
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(await wolnyPort()), KREDA_STRONA: folderStrony() };
  delete env.KREDA_DANE;
  const { proces, log } = wystartuj(zbuduj(), [], env, cwd);

  await expect.poll(() => zakonczony(proces), { message: "serwer powinien odmówić startu" }).toBe(true);
  expect(proces.exitCode).not.toBe(0);
  expect(log()).toContain("KREDA_DANE");
  expect(readdirSync(cwd), "nic nie powstaje pod domyślną ścieżką").toEqual([]);
});

test("równoczesne zapisy i odczyty działają bez błędów i bez wyścigów", async () => {
  const dane = katalogTymczasowy();
  const { proces, adres, log } = await uruchom({ dane, program: zbuduj("-race") });
  const { cookie } = await nowaOsoba(adres, { dane });
  const tablice = [await utworzTablice(adres, cookie)];

  await Promise.all(
    Array.from({ length: 40 }, async () => {
      for (let i = 0; i < 25; i++) {
        const [id, dawnyStatus] = await Promise.all([
          utworzTablice(adres, cookie),
          status(adres, tablice[i % tablice.length], cookie),
        ]);
        expect(dawnyStatus, log()).toBe(200);
        expect(await status(adres, id, cookie), log()).toBe(200);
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
