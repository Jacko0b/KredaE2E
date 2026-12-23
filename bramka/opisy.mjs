/**
 * Pilnuje, żeby każdy plik źródłowy w czterech repo zaczynał się opisem, po co jest.
 * Uruchamia je szybka.sh z katalogu, w którym leżą repo. Wypisuje pliki bez opisu i kończy się błędem.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const REPO = ["KredaClient", "KredaServer", "KredaEnvironment", "KredaE2E"];

const KOMENTARZ_C = /^\/\*(?<blok>[\s\S]*?)\*\/|^\/\/(?<linia>.*)/;
const KOMENTARZ_SQL = /^\/\*(?<blok>[\s\S]*?)\*\/|^--(?<linia>.*)/;
const KOMENTARZ_KRZYZYK = /^#(?<linia>.*)/;
const KOMENTARZE = {
  ".go": KOMENTARZ_C,
  ".ts": KOMENTARZ_C,
  ".tsx": KOMENTARZ_C,
  ".scss": KOMENTARZ_C,
  ".sql": KOMENTARZ_SQL,
  ".sh": KOMENTARZ_KRZYZYK,
  ".yml": KOMENTARZ_KRZYZYK,
  ".yaml": KOMENTARZ_KRZYZYK,
};

// Linie, które narzędzia każą trzymać na samej górze. Opis stoi zaraz pod nimi.
const MUSI_STAC_WCZESNIEJ = /^(#!.*|\/\/go:build .*|---|@charset .*|\s*)\n/;
// Komentarz z poleceniem dla narzędzia nie mówi, po co jest plik.
const POLECENIE = /^\/?\s*(<reference|@ts-|eslint-|stylelint-|shellcheck |yaml-language-server|go:)/;
const GENEROWANY = /^(\/\/|--|#|\/\*) Code generated .* DO NOT EDIT\./;

export function maOpis(nazwa, tresc) {
  let reszta = tresc.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  while (MUSI_STAC_WCZESNIEJ.test(reszta)) reszta = reszta.replace(MUSI_STAC_WCZESNIEJ, "");
  const { blok, linia } = reszta.match(KOMENTARZE[extname(nazwa)])?.groups ?? {};
  const tekst = blok ?? linia ?? "";
  return /\p{L}+\s+\p{L}+/u.test(tekst) && !POLECENIE.test(tekst.trim());
}

// Nagłówek generatora liczy się tylko nad kodem, tak jak w Go.
export function jestGenerowany(nazwa, tresc) {
  let reszta = tresc.trimStart();
  let komentarz;
  while ((komentarz = reszta.match(KOMENTARZE[extname(nazwa)])?.[0])) {
    if (GENEROWANY.test(komentarz)) return true;
    reszta = reszta.slice(komentarz.length).trimStart();
  }
  return false;
}

// Git pomija paczki i wyniki budowania z .gitignore, a pokazuje też pliki jeszcze niezapisane w commicie.
function plikiZrodlowe(repo) {
  const wynik = execFileSync("git", ["-C", repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  });
  const pliki = wynik.split("\0").filter((plik) => extname(plik) in KOMENTARZE);
  return pliki.map((plik) => join(repo, plik)).filter(existsSync); // usunięty plik git pokazuje aż do commita
}

function sprawdz() {
  const bezOpisu = REPO.flatMap(plikiZrodlowe).filter((plik) => {
    const tresc = readFileSync(plik, "utf8");
    return !jestGenerowany(plik, tresc) && !maOpis(plik, tresc);
  });
  if (bezOpisu.length === 0) return;
  console.error("Te pliki nie zaczynają się opisem, po co są:");
  for (const plik of bezOpisu) console.error(`  ${plik}`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) sprawdz();
