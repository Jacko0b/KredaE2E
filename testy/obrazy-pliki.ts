/**
 * Małe pliki graficzne dla testów obrazów: poprawne w każdym przyjmowanym formacie oraz takie, które serwer ma odrzucić.
 * PNG i kawałki formatów są składane w kodzie, żeby było widać, co dokładnie jest w pliku.
 */
import { createHash, randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

export const skrot = (plik: Buffer) => createHash("sha256").update(plik).digest("hex");

// JPEG 3×2 i WebP 3×2 zapisane przez płótno Chromium, bez profilu kolorów. GIF 1×1.
export const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKgDZK//2Q==",
  "base64",
);
export const WEBP = Buffer.from("UklGRjgAAABXRUJQVlA4ICwAAADQAQCdASoDAAIAAsBMJaACdLoB+AADsAD+h9f/Ngaos30A/+cSx1O7mMAAAA==", "base64");
export const GIF = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

function kawalekPng(typ: string, dane: Buffer): Buffer {
  const tresc = Buffer.concat([Buffer.from(typ, "latin1"), dane]);
  return Buffer.concat([u32(dane.length), tresc, u32(crc32(tresc))]);
}

function zlozPng(szerokosc: number, wysokosc: number, wiersze: Buffer, dodatek: Buffer[] = []): Buffer {
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    kawalekPng("IHDR", Buffer.concat([u32(szerokosc), u32(wysokosc), Buffer.from([8, 2, 0, 0, 0])])),
    ...dodatek,
    kawalekPng("IDAT", deflateSync(wiersze)),
    kawalekPng("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * PNG o podanych wymiarach. `dodatek` to własne kawałki przed obrazem. Dane obrazu są zawsze jednym wierszem, bo serwer
 * czyta tylko wymiary, a 50 megapikseli nie ma po co składać.
 */
export const png = (szerokosc = 3, wysokosc = 2, ...dodatek: Buffer[]) =>
  zlozPng(szerokosc, wysokosc, Buffer.alloc(1 + Math.min(szerokosc, 100) * 3), dodatek);

/** PNG w jednym kolorze z wszystkimi wierszami, więc przeglądarka potrafi go pokazać. */
export function kolorowyPng(szerokosc: number, wysokosc: number, kolor: readonly [number, number, number]): Buffer {
  const wiersz = Buffer.concat([Buffer.from([0]), Buffer.alloc(szerokosc * 3, Buffer.from(kolor))]); // 0: bez filtra
  return zlozPng(szerokosc, wysokosc, Buffer.alloc(wiersz.length * wysokosc, wiersz));
}

/**
 * PNG do pokazania, którego dolne `wierszeSzumu` to losowe piksele, a reszta ma jeden kolor. Szum się nie kompresuje, więc
 * po liczbie wysłanych bajtów widać, czy szła treść pliku. Za każdym razem inny.
 */
export function pngZSzumem(
  szerokosc: number,
  wysokosc: number,
  kolor: readonly [number, number, number],
  wierszeSzumu: number,
): Buffer {
  const gladki = Buffer.concat([Buffer.from([0]), Buffer.alloc(szerokosc * 3, Buffer.from(kolor))]);
  const wiersze = Array.from({ length: wysokosc }, (_, y) =>
    y < wysokosc - wierszeSzumu ? gladki : Buffer.concat([Buffer.from([0]), randomBytes(szerokosc * 3)]),
  );
  return zlozPng(szerokosc, wysokosc, Buffer.concat(wiersze));
}

/** PNG o dokładnie takiej liczbie bajtów, za każdym razem inny. */
export function duzyPng(bajty: number): Buffer {
  const pusty = png(3, 2, kawalekPng("puNk", Buffer.alloc(0))).length;
  return png(3, 2, kawalekPng("puNk", randomBytes(bajty - pusty)));
}

export function jpegOWymiarach(szerokosc: number, wysokosc: number): Buffer {
  const plik = Buffer.from(JPEG);
  const sof = plik.indexOf(Buffer.from("ffc0", "hex")); // znacznik, długość, precyzja, wysokość, szerokość
  plik.writeUInt16BE(wysokosc, sof + 5);
  plik.writeUInt16BE(szerokosc, sof + 7);
  return plik;
}

export function gifOWymiarach(szerokosc: number, wysokosc: number): Buffer {
  const plik = Buffer.from(GIF);
  plik.writeUInt16LE(szerokosc, 6);
  plik.writeUInt16LE(wysokosc, 8);
  return plik;
}

/** Szerokość i długość geograficzna w bloku EXIF z miejscem: po tych bajtach widać, czy miejsce zostało w pliku. */
export const WSPOLRZEDNE = Buffer.from(
  new Uint32Array([52, 1, 13, 1, 48, 1, 21, 1, 0, 1, 36, 1]).buffer, // ułamki licznik/mianownik, najmłodszy bajt pierwszy
);

/**
 * Blok EXIF (nagłówek TIFF i katalogi). Z miejscem ma katalog GPS z szerokością i długością geograficzną. `obrot` to pole
 * obrotu zdjęcia: 6 znaczy, że do pokazania trzeba je obrócić o ćwierć obrotu w prawo.
 */
function exif(zMiejscem: boolean, duzyKoniec = false, obrot: number | null = zMiejscem ? null : 6): Buffer {
  const liczba = (bajty: 2 | 4, n: number) => {
    const b = Buffer.alloc(bajty);
    if (duzyKoniec) b.writeUIntBE(n, 0, bajty);
    else b.writeUIntLE(n, 0, bajty);
    return b;
  };
  const wpis = (znacznik: number, typ: number, ile: number, wartosc: Buffer) =>
    Buffer.concat([liczba(2, znacznik), liczba(2, typ), liczba(4, ile), wartosc, Buffer.alloc(4 - wartosc.length)]);
  const naglowek = Buffer.concat([Buffer.from(duzyKoniec ? "MM" : "II"), liczba(2, 42), liczba(4, 8)]);
  const koniec = liczba(4, 0);
  const pola = obrot === null ? [] : [wpis(0x0112, 3, 1, liczba(2, obrot))];
  if (!zMiejscem) return Buffer.concat([naglowek, liczba(2, pola.length), ...pola, koniec]);

  // Katalog główny zaczyna się w bajcie 8, a za nim leży katalog GPS (54 bajty) i ułamki.
  const gdzieGps = 8 + 2 + 12 * (pola.length + 1) + 4;
  const gdzieUlamki = gdzieGps + 54;
  const glowny = Buffer.concat([liczba(2, pola.length + 1), ...pola, wpis(0x8825, 4, 1, liczba(4, gdzieGps)), koniec]);
  const gps = Buffer.concat([
    liczba(2, 4),
    wpis(1, 2, 2, Buffer.from("N\0")),
    wpis(2, 5, 3, liczba(4, gdzieUlamki)),
    wpis(3, 2, 2, Buffer.from("E\0")),
    wpis(4, 5, 3, liczba(4, gdzieUlamki + 24)),
    koniec,
  ]);
  const stopnie = [52, 13, 48, 21, 0, 36].flatMap((n) => [liczba(4, n), liczba(4, 1)]);
  return Buffer.concat([naglowek, glowny, gps, ...stopnie]);
}

/** Wstawia blok EXIF na początek pliku JPEG. */
function zBlokiem(jpeg: Buffer, blok: Buffer): Buffer {
  const tresc = Buffer.concat([Buffer.from("Exif\0\0"), blok]);
  const dlugosc = Buffer.alloc(2);
  dlugosc.writeUInt16BE(tresc.length + 2);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from("ffe1", "hex"), dlugosc, tresc, jpeg.subarray(2)]);
}

export const jpegZExif = (zMiejscem: boolean) => zBlokiem(JPEG, exif(zMiejscem));

/** Jak z telefonu trzymanego pionowo: piksele leżą na boku, obrót jest w EXIF, a obok niego miejsce zrobienia. */
export const zdjecieZTelefonu = (jpeg: Buffer) => zBlokiem(jpeg, exif(true, false, 6));

/** GIF o dwóch klatkach: czerwony i niebieski piksel w lewym górnym rogu. */
export function animowanyGif(szerokosc: number, wysokosc: number): Buffer {
  const klatka = (kolor: 0 | 1) =>
    // Opóźnienie, opis obrazu 1×1 i dane LZW z jednym pikselem.
    Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, kolor ? 0x4c : 0x44, 1, 0]);
  const plik = Buffer.concat([
    Buffer.from("GIF89a"),
    Buffer.from([0, 0, 0, 0, 0x80, 0, 0, 255, 0, 0, 0, 0, 255]),
    klatka(0),
    klatka(1),
    Buffer.from(";"),
  ]);
  plik.writeUInt16LE(szerokosc, 6);
  plik.writeUInt16LE(wysokosc, 8);
  return plik;
}

export const pngZExif = (zMiejscem: boolean) => png(3, 2, kawalekPng("eXIf", exif(zMiejscem, true)));

function kawalekWebp(typ: string, dane: Buffer): Buffer {
  const naglowek = Buffer.alloc(8);
  naglowek.write(typ, "latin1");
  naglowek.writeUInt32LE(dane.length, 4);
  return Buffer.concat([naglowek, dane, Buffer.alloc(dane.length % 2)]);
}

export function webpZExif(zMiejscem: boolean): Buffer {
  // VP8X: flaga EXIF, trzy bajty zapasu, potem szerokość i wysokość pomniejszone o 1.
  const vp8x = Buffer.from([0x08, 0, 0, 0, 2, 0, 0, 1, 0, 0]);
  const kawalki = Buffer.concat([kawalekWebp("VP8X", vp8x), WEBP.subarray(12), kawalekWebp("EXIF", exif(zMiejscem))]);
  const riff = Buffer.from("RIFF\0\0\0\0WEBP");
  riff.writeUInt32LE(4 + kawalki.length, 4);
  return Buffer.concat([riff, kawalki]);
}
