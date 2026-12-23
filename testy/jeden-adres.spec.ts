/**
 * KRE-009: jeden program pod jednym adresem. Serwer podaje zbudowanego klienta i /api, ustawia nagłówki
 * bezpieczeństwa i przyjmuje zmiany tylko z własnych adresów. Główny serwer uruchamia bramka/aplikacja.sh.
 */
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { type IncomingHttpHeaders, request as zapytanie } from "node:http";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import {
  czekajNa, folderStrony, sprzatajPoTestach, katalogTymczasowy, KORZEN, SERWER, uruchom, utworzTablice, UUID, wolnyPort, wystartuj,
} from "./kreda";

sprzatajPoTestach();

// Pierwsza kompilacja SQLite przez C trwa dłużej niż zwykły test.
test.describe.configure({ timeout: 180_000 });

type Odpowiedz = { status: number; naglowki: IncomingHttpHeaders; tresc: Buffer };

// node:http zamiast fetch: nie rozpakowuje odpowiedzi i wysyła ścieżkę dokładnie taką, jak podana.
function pobierz(adres: string, sciezka: string, naglowki: Record<string, string> = {}, metoda = "GET") {
  return new Promise<Odpowiedz>((gotowe, blad) => {
    const { hostname, port } = new URL(adres);
    zapytanie({ host: hostname, port, path: sciezka, method: metoda, headers: naglowki }, (odp) => {
      const czesci: Buffer[] = [];
      odp.on("data", (c: Buffer) => czesci.push(c));
      odp.on("end", () => gotowe({ status: odp.statusCode!, naglowki: odp.headers, tresc: Buffer.concat(czesci) }));
      odp.on("error", blad);
    })
      .on("error", blad)
      .end();
  });
}

// Plik JavaScript, który Vite nazwał ze skrótem i na który wskazuje strona.
async function skryptStrony(): Promise<string> {
  const strona = await pobierz(SERWER, "/");
  expect(strona.status, "strona pod adresem serwera").toBe(200);
  const skrypt = /src="(\/assets\/[^"]+\.js)"/.exec(strona.tresc.toString())?.[1];
  expect(skrypt, "zbudowany klient w index.html").toBeDefined();
  return skrypt!;
}

// Czas w sekundach, przez który przeglądarka może używać pliku bez pytania serwera.
function czasPamietania(odp: Odpowiedz): number {
  return Number(/max-age=(\d+)/.exec(odp.naglowki["cache-control"] ?? "")?.[1] ?? 0);
}

function zbierzBledy(page: Page) {
  const bledy: string[] = [];
  const obce: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") bledy.push(`${m.text()} ${m.location().url}`);
  });
  page.on("pageerror", (e) => bledy.push(e.message));
  page.on("request", (r) => {
    if (new URL(r.url()).origin !== SERWER) obce.push(r.url());
  });
  return { bledy, obce };
}

test("pod jednym adresem działa strona, utworzenie tablicy i odświeżenie jej adresu, bez błędów w konsoli", async ({
  page,
}) => {
  const { bledy, obce } = zbierzBledy(page);
  const start = await page.goto(`${SERWER}/`);
  expect(start?.headers()["content-security-policy"], "włączone Content-Security-Policy").toBeTruthy();

  await page.getByPlaceholder("Wprowadź login").fill("Ala");
  await page.getByRole("button", { name: "Potwierdź" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/whiteboards/"));
  expect(new URL(page.url()).pathname.split("/")[2]).toMatch(UUID);
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  const poOdswiezeniu = await page.reload();
  expect(poOdswiezeniu?.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Ołówek" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(bledy, "błędy w konsoli").toEqual([]);
  expect(obce, "żądania pod inny adres").toEqual([]);
});

test("nieznany adres bez kropki oddaje index.html, a brakujący plik i nieznane API dają 404", async () => {
  const korzen = katalogTymczasowy();
  folderStrony({ "tajne.txt": "poza-folderem-strony" }, korzen);
  const strona = folderStrony(
    { "index.html": "<!doctype html><title>Kreda test</title>", "assets/index-DiwrgTda.js": "export {};" },
    join(korzen, "strona"),
  );
  const { adres } = await uruchom({ strona });

  for (const sciezka of ["/", "/whiteboards/abc", "/nie/ma/takiego?x=a.b"]) {
    const odp = await pobierz(adres, sciezka);
    expect(odp.status, sciezka).toBe(200);
    expect(odp.tresc.toString(), sciezka).toContain("<title>Kreda test</title>");
    expect(odp.naglowki["content-type"], sciezka).toContain("text/html");
  }
  expect((await pobierz(adres, "/assets/index-DiwrgTda.js")).tresc.toString()).toBe("export {};");
  for (const sciezka of ["/nie-ma.js", "/assets/nie-ma.png", "/api/nie-ma"]) {
    expect((await pobierz(adres, sciezka)).status, sciezka).toBe(404);
  }
  expect((await pobierz(adres, "/assets/")).tresc.toString(), "lista plików").not.toContain("index-DiwrgTda");
  for (const sciezka of ["/../tajne.txt", "/%2e%2e/tajne.txt", "/..%2ftajne.txt", "/assets/..%2f..%2ftajne.txt"]) {
    expect((await pobierz(adres, sciezka)).tresc.toString(), sciezka).not.toContain("poza-folderem-strony");
  }
  expect((await pobierz(adres, "/zdrowie")).status).toBe(200);
});

test("plik ze skrótem w nazwie przeglądarka trzyma długo, a index.html i pliki bez skrótu nie", async () => {
  const skrypt = await pobierz(SERWER, await skryptStrony());
  expect(skrypt.status).toBe(200);
  expect(czasPamietania(skrypt), "plik ze skrótem").toBeGreaterThanOrEqual(30 * 24 * 3600);

  for (const sciezka of ["/", "/index.html", "/whiteboards/abc"]) {
    const odp = await pobierz(SERWER, sciezka);
    // index.html może też przekierowywać na "/", byle nie na długo.
    expect(czasPamietania(odp), sciezka).toBe(0);
    if (odp.status === 200) {
      expect(odp.naglowki["cache-control"], sciezka).toMatch(/no-cache|no-store|max-age=0/);
    }
  }
  const ikona = await pobierz(SERWER, "/pencil.svg");
  expect(ikona.status).toBe(200);
  expect(czasPamietania(ikona), "plik bez skrótu").toBeLessThanOrEqual(24 * 3600);
});

test("serwer kompresuje kod strony dla przeglądarki, która to przyjmuje", async () => {
  const sciezka = await skryptStrony();
  const zwykly = await pobierz(SERWER, sciezka, { "Accept-Encoding": "identity" });
  expect(zwykly.naglowki["content-encoding"]).toBeUndefined();

  const maly = await pobierz(SERWER, sciezka, { "Accept-Encoding": "gzip, deflate, br" });
  const kodowanie = maly.naglowki["content-encoding"];
  expect(["gzip", "br"]).toContain(kodowanie);
  expect(maly.naglowki["content-type"]).toContain("javascript");
  const rozpakuj = kodowanie === "br" ? brotliDecompressSync : gunzipSync;
  expect(rozpakuj(maly.tresc).equals(zwykly.tresc), "po rozpakowaniu ten sam plik").toBe(true);
  expect(maly.tresc.length).toBeLessThan(zwykly.tresc.length / 2);
});

test("każda odpowiedź ma nagłówki bezpieczeństwa, a polityka treści dopuszcza tylko własne źródło", async () => {
  for (const sciezka of ["/", "/whiteboards/abc", await skryptStrony(), "/zdrowie", "/api/nie-ma"]) {
    const { naglowki } = await pobierz(SERWER, sciezka);
    expect(naglowki["x-content-type-options"], sciezka).toBe("nosniff");
    expect(naglowki["referrer-policy"], sciezka).toBe("no-referrer");

    const polityka = new Map(
      String(naglowki["content-security-policy"] ?? "")
        .split(";")
        .map((d) => d.trim().split(/\s+/))
        .filter(([nazwa]) => nazwa)
        .map(([nazwa, ...zrodla]) => [nazwa, zrodla.join(" ")]),
    );
    expect(polityka.get("default-src"), sciezka).toMatch(/^'(self|none)'$/);
    expect(polityka.get("frame-ancestors"), sciezka).toBe("'none'");
    const obce = [...polityka.values()].flatMap((z) => z.split(" ")).filter((z) => z && !/^'(self|none)'$/.test(z));
    expect(obce, sciezka).toEqual([]);
  }
});

async function zmiana(adres: string, origin: string, metoda = "POST") {
  return pobierz(adres, "/api/tablice", { Origin: origin, "Content-Length": "0" }, metoda);
}

test("bez KREDA_ADRESY zmiany przechodzą tylko z http://localhost:PORT", async () => {
  const { adres, port } = await uruchom();
  await utworzTablice(adres);

  const obce = ["http://obcy.test", "null", `http://127.0.0.1:${port}`, `https://localhost:${port}`, `${adres}.obcy.test`];
  for (const origin of obce) {
    expect((await zmiana(adres, origin)).status, origin).toBe(403);
    for (const metoda of ["PUT", "PATCH", "DELETE"]) {
      expect((await zmiana(adres, origin, metoda)).status, `${metoda} ${origin}`).toBeGreaterThanOrEqual(400);
    }
  }

  // Jeden adres, więc CORS nie jest potrzebny: żadna obca strona nie dostaje zgody na odczyt.
  const preflight = await pobierz(
    adres,
    "/api/tablice",
    { Origin: "http://obcy.test", "Access-Control-Request-Method": "POST" },
    "OPTIONS",
  );
  for (const odp of [preflight, await zmiana(adres, adres), await zmiana(adres, "http://obcy.test")]) {
    expect(Object.keys(odp.naglowki).filter((n) => n.startsWith("access-control-"))).toEqual([]);
  }
});

test("lista w KREDA_ADRESY zastępuje adres domyślny", async () => {
  const { adres } = await uruchom({ adresy: "https://tablica.example.test,http://druga.example.test" });

  await utworzTablice(adres, "https://tablica.example.test");
  await utworzTablice(adres, "http://druga.example.test");
  for (const origin of [adres, "http://tablica.example.test", "http://obcy.test"]) {
    expect((await zmiana(adres, origin)).status, origin).toBe(403);
  }
});

test("bramka nie uruchamia osobnego serwera strony", () => {
  const osobne = readdirSync("/proc")
    .filter((pid) => /^\d+$/.test(pid))
    .filter((pid) => {
      try {
        const polecenie = readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
        return /\bvite(\.js)? preview\b/.test(polecenie) && readlinkSync(`/proc/${pid}/cwd`).startsWith(KORZEN);
      } catch {
        return false; // cudzy albo już zakończony proces
      }
    });
  expect(osobne).toEqual([]);
});

test("w trybie programisty Vite przekazuje /api do serwera na PORT_SERWERA", async () => {
  const port = await wolnyPort();
  const portVite = await wolnyPort();
  const vite = `http://localhost:${portVite}`;
  // Oba adresy na liście, więc proxy może przekazać Origin przeglądarki albo adres serwera.
  await uruchom({ port, adresy: `${vite},http://localhost:${port}` });
  const klient = join(KORZEN, "KredaClient");
  const dev = wystartuj(
    process.execPath,
    [join(klient, "node_modules/vite/bin/vite.js"), "--port", String(portVite), "--strictPort"],
    { ...process.env, PORT_SERWERA: String(port) },
    klient,
  );
  await czekajNa(vite, dev);

  const id = await utworzTablice(vite);
  expect((await fetch(`http://localhost:${port}/api/tablice/${id}`)).status).toBe(200);
});
