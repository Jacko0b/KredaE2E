/**
 * KRE-008: porządek w plikach czterech repo. Po osobnym serwerze bazy nie zostaje ślad,
 * a docker compose otwiera porty tylko dla tego komputera.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const KORZEN = process.env.KORZEN ?? resolve("..");
const REPO = ["KredaClient", "KredaServer", "KredaEnvironment", "KredaE2E"];
const SLAD = /postgres|jackc\/|\bpgx(pool)?\b|DATABASE_URL|\bpsql\b|\bPG(HOST|USER|PASSWORD)\b|\bpg_(hba|isready|advisory)/i;
// Ten plik musi nazwać to, czego szuka, a skróty w package-lock.json są losowymi ciągami znaków.
const POMIJANE = /(^|\/)(package-lock\.json|porzadek\.spec\.ts)$/;

test("w czterech repo nie ma śladu po poprzedniej bazie ani haśle do niej", () => {
  const znalezione = REPO.flatMap((repo) => {
    const katalog = join(KORZEN, repo);
    const pliki = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: katalog,
      encoding: "utf8",
    });
    return pliki
      .split("\n")
      .filter((plik) => plik && !POMIJANE.test(plik))
      .flatMap((plik) => {
        const sciezka = join(katalog, plik);
        // Usunięte, a jeszcze niezatwierdzone pliki i submoduły nie są plikami do czytania.
        if (!statSync(sciezka, { throwIfNoEntry: false })?.isFile()) return [];
        return readFileSync(sciezka, "utf8")
          .split("\n")
          .flatMap((linia, i) => (SLAD.test(linia) || SLAD.test(plik) ? [`${repo}/${plik}:${i + 1}`] : []));
      });
  });
  expect(znalezione).toEqual([]);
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
