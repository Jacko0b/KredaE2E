/**
 * KRE-008 i KRE-009: porządek w plikach czterech repo. Po osobnym serwerze bazy i osobnym serwerze strony
 * nie zostaje ślad, a docker compose uruchamia jeden kontener i otwiera port tylko dla tego komputera.
 * Tu są też inne sprawdzenia bez przeglądarki: klient bez SignalR, rozmiar zbudowanej strony, jedno miejsce
 * stylów najechania i opis w przegladarka.md.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { KORZEN, STRONA } from "./serwer";

const REPO = ["KredaClient", "KredaServer", "KredaEnvironment", "KredaE2E"];
const SLAD = /postgres|jackc\/|\bpgx(pool)?\b|DATABASE_URL|\bpsql\b|\bPG(HOST|USER|PASSWORD)\b|\bpg_(hba|isready|advisory)/i;
// Ten plik musi nazwać to, czego szuka, a skróty w package-lock.json są losowymi ciągami znaków.
const POMIJANE = /(^|\/)(package-lock\.json|porzadek\.spec\.ts)$/;

// Miejsca w plikach czterech repo, w których linia albo nazwa pliku pasuje do wzoru.
function wystapienia(wzor: RegExp, wybrany: (sciezka: string) => boolean = () => true): string[] {
  return REPO.flatMap((repo) => {
    const katalog = join(KORZEN, repo);
    const pliki = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: katalog,
      encoding: "utf8",
    });
    return pliki
      .split("\n")
      .filter((plik) => plik && !POMIJANE.test(plik) && wybrany(`${repo}/${plik}`))
      .flatMap((plik) => {
        const sciezka = join(katalog, plik);
        // Usunięte, a jeszcze niezatwierdzone pliki i submoduły nie są plikami do czytania.
        if (!statSync(sciezka, { throwIfNoEntry: false })?.isFile()) return [];
        return readFileSync(sciezka, "utf8")
          .split("\n")
          .flatMap((linia, i) => (wzor.test(linia) || wzor.test(plik) ? [`${repo}/${plik}:${i + 1}`] : []));
      });
  });
}

test("w czterech repo nie ma śladu po poprzedniej bazie ani haśle do niej", () => {
  expect(wystapienia(SLAD)).toEqual([]);
});

test("nie ma ustawień drugiego adresu, CORS ani adresu serwera wpisanego w klienta", () => {
  expect(wystapienia(/PORT_KLIENTA|VITE_ADRES_SERWERA|DOZWOLONE_ZRODLA/), "usunięte zmienne").toEqual([]);
  const serwer = (plik: string) => plik.startsWith("KredaServer/") && plik.endsWith(".go") && !plik.endsWith("_test.go");
  expect(wystapienia(/Access-Control-/i, serwer), "CORS").toEqual([]);
  const klient = (plik: string) => plik.startsWith("KredaClient/src/") && !/\.test\.tsx?$/.test(plik);
  expect(wystapienia(/\b(https?|wss?):\/\/|localhost/, klient), "adres w kliencie").toEqual([]);
});

// Wpisy ze wszystkich list "ports" w pliku compose, zapisanych w liniach albo w nawiasach.
function porty(compose: string): string[] {
  const wynik: string[] = [];
  let wLiscie = false;
  for (const linia of compose.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "").trim())) {
    if (!linia) continue;
    const naglowek = /^ports:\s*(.*)$/.exec(linia);
    if (naglowek) {
      wLiscie = !naglowek[1];
      wynik.push(...naglowek[1].replace(/^\[|\]$/g, "").split(",").filter(Boolean));
    } else if (wLiscie && linia.startsWith("- ")) {
      wynik.push(linia.slice(2));
    } else {
      wLiscie = false;
    }
  }
  return wynik.map((wpis) => wpis.trim().replace(/^["']|["']$/g, ""));
}

test("docker compose otwiera porty tylko na 127.0.0.1", () => {
  const compose = readFileSync(join(KORZEN, "KredaEnvironment", "docker-compose.yaml"), "utf8");
  const wpisy = porty(compose);
  expect(wpisy.length, "lista portów").toBeGreaterThan(0);
  expect(wpisy.filter((wpis) => !wpis.startsWith("127.0.0.1:"))).toEqual([]);
  expect(compose, "sieć hosta omija listę portów").not.toMatch(/network_mode:\s*["']?host/);
});

test("docker compose uruchamia jeden kontener z danymi w woluminie pod portem 8080, a Actions sprawdza ten adres", () => {
  const compose = readFileSync(join(KORZEN, "KredaEnvironment", "docker-compose.yaml"), "utf8");
  const uslugi = /^services:\n((?:(?:[ \t#].*)?\n)*)/m.exec(compose)?.[1] ?? "";
  expect(uslugi.match(/^  [\w-]+:/gm), "usługi w compose").toHaveLength(1);
  expect(porty(compose)).toEqual([expect.stringMatching(/^127\.0\.0\.1:8080:\d+$/)]);
  expect(compose, "nazwany wolumin na dane").toMatch(/^volumes:\s*\n\s+[\w-]+:/m);

  const actions = readFileSync(join(KORZEN, "KredaE2E", ".github", "workflows", "pelna.yml"), "utf8");
  const zadanie = actions.slice(actions.indexOf("docker compose z KredaEnvironment"));
  expect(zadanie).toContain("localhost:8080/zdrowie");
  expect(zadanie, "dawny adres serwera").not.toContain("localhost:5000");
});

test("w kliencie nie ma SignalR", () => {
  const paczki = readFileSync(join(KORZEN, "KredaClient/package-lock.json"), "utf8");
  expect(paczki).not.toMatch(/signalr/i);
});

// Jedyny taki wiersz to wspólny mixin, z którego korzystają wszystkie reguły najechania.
test("w arkuszach klienta „:hover” stoi w jednym miejscu", () => {
  const arkusz = (plik: string) => plik.startsWith("KredaClient/src/") && plik.endsWith(".scss");
  expect(wystapienia(/^(?!\s*\/\/).*:hover/, arkusz)).toHaveLength(1);
});

test("kod strony po kompresji ma najwyżej 150 KB", () => {
  const pliki = readdirSync(STRONA, { recursive: true, encoding: "utf8" }).filter((p) => /\.(js|css|html)$/.test(p));
  expect(pliki.some((p) => p.endsWith(".js")), "zbudowana strona").toBe(true);
  const rozmiar = pliki.reduce((suma, plik) => suma + gzipSync(readFileSync(join(STRONA, plik))).length, 0);
  expect(rozmiar).toBeLessThanOrEqual(150 * 1024);
});

test("docs/przegladarka.md opisuje, jak dodać rodzaj elementu i narzędzie", () => {
  const opis = readFileSync(join(KORZEN, "KredaEnvironment/docs/przegladarka.md"), "utf8");
  for (const haslo of [/src\/tablica/, /rodzaj/i, /narysuj/i, /obrys/i, /trafi/i, /przesu/i, /naciśnię/i, /puszcz/i]) {
    expect(opis).toMatch(haslo);
  }
});
