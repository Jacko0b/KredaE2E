/**
 * Klient rozmowy na żywo dla testów: Karta to jedno połączenie WebSocket, jak karta przeglądarki, a obok niej funkcje
 * budujące i czytające wiadomości z KredaServer/PROTOKOL.md. Plik testów, który otwiera karty, wywołuje raz
 * zamykajKartyPoTestach().
 */
import { randomUUID } from "node:crypto";
import { test } from "@playwright/test";
import WebSocket from "ws";

const karty: Karta[] = [];

export function zamykajKartyPoTestach() {
  test.afterEach(() => {
    for (const karta of karty.splice(0)) karta.ws.terminate();
  });
}

export type Kawalek = { x: number; y: number };
type Element = { id: string } & Record<string, unknown>;
type Wiadomosc = {
  typ: string;
  id?: string;
  x?: number;
  y?: number;
  karta?: number;
  za?: number;
  temu?: number;
  osoby?: { karta: number; konto: number; nick: string }[];
  wersja?: number;
  odNowa?: boolean;
  dalej?: boolean;
  powod?: string;
  zaDuza?: boolean;
  nazwa?: string;
  przesuniecia?: number[][];
  elementy?: Element[] | null;
  usuniete?: string[] | null;
  zmiany?: { operacja: string; id?: string; element?: Element }[];
};
export type Miejsce = { adres: string; tablica: string };

export const adresWs = ({ adres, tablica }: Miejsce) => `${adres.replace("http", "ws")}/api/tablice/${tablica}/ws`;

export class Karta {
  readonly odebrane: Wiadomosc[] = [];
  zamknieta = false;
  private powodZamkniecia = "";
  private sluchacze = new Set<() => void>();

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (dane) => {
      this.odebrane.push(JSON.parse(dane.toString()));
      this.powiadom();
    });
    ws.on("close", (kod, opis) => {
      this.zamknieta = true;
      this.powodZamkniecia = `${kod} ${opis}`;
      this.powiadom();
    });
    ws.on("error", () => {}); // zerwanie widać po zdarzeniu "close"
  }

  static otworz(miejsce: Miejsce, { cookie }: { cookie: string }): Promise<Karta> {
    const ws = new WebSocket(adresWs(miejsce), {
      headers: { Cookie: cookie, Origin: miejsce.adres },
      perMessageDeflate: false, // skompresowane wiadomości nie zapełniłyby buforów nieodbierającego
      handshakeTimeout: 10_000,
    });
    const karta = new Karta(ws);
    karty.push(karta);
    return new Promise((gotowe, blad) => {
      ws.once("open", () => gotowe(karta));
      ws.once("error", (e) => blad(new Error(`połączenie z ${adresWs(miejsce)}: ${e.message}`)));
    });
  }

  private powiadom() {
    for (const sluchacz of [...this.sluchacze]) sluchacz();
  }

  wyslij(wiadomosc: object | string) {
    this.ws.send(typeof wiadomosc === "string" ? wiadomosc : JSON.stringify(wiadomosc));
  }

  // Czeka, aż to, co karta odebrała, da wynik inny niż undefined.
  czekaj<T>(co: string, wynik: () => T | undefined, limit = 10_000): Promise<T> {
    return new Promise((gotowe, blad) => {
      const koniec = (zrob: () => void) => {
        clearTimeout(budzik);
        this.sluchacze.delete(sprawdz);
        zrob();
      };
      const porazka = (powod: string) => {
        const ostatnie = JSON.stringify(this.odebrane.slice(-3)).slice(0, 600);
        koniec(() => blad(new Error(`${co}: ${powod}. Ostatnie wiadomości: ${ostatnie}`)));
      };
      const sprawdz = () => {
        const w = wynik();
        if (w !== undefined) koniec(() => gotowe(w));
        else if (this.zamknieta) porazka(`połączenie zamknięte (${this.powodZamkniecia})`);
      };
      const budzik = setTimeout(() => porazka(`brak w ciągu ${limit} ms`), limit);
      this.sluchacze.add(sprawdz);
      sprawdz();
    });
  }

  wiadomosc(co: string, pasuje: (w: Wiadomosc) => boolean, limit?: number) {
    return this.czekaj(co, () => this.odebrane.find(pasuje), limit);
  }

  popros(kawalki: Kawalek[], wersja = 0) {
    this.wyslij({ typ: "kawalki", kawalki: kawalki.map(({ x, y }) => ({ x, y, wersja })) });
  }

  // Prosi o kawałki i czeka na odpowiedź o każdym z nich.
  async patrz(kawalki: Kawalek[], wersja = 0): Promise<Wiadomosc[]> {
    const od = this.odebrane.length;
    this.popros(kawalki, wersja);
    return this.czekaj("odpowiedzi o kawałkach", () => {
      const nowe = this.odebrane.slice(od).filter((w) => w.typ === "kawalek");
      const odpowiedzi = kawalki.map((k) => nowe.find((w) => w.x === k.x && w.y === k.y));
      return odpowiedzi.every((w) => w !== undefined) ? (odpowiedzi as Wiadomosc[]) : undefined;
    });
  }

  // Wczytuje kawałek ze wszystkich porcji i zwraca identyfikatory jego elementów.
  async wczytajCaly({ x, y }: Kawalek, limit?: number): Promise<string[]> {
    const od = this.odebrane.length;
    this.popros([{ x, y }]);
    const porcje = () => this.odebrane.slice(od).filter((w) => w.typ === "kawalek" && w.x === x && w.y === y);
    await this.czekaj("ostatnia porcja kawałka", () => porcje().find((w) => !w.dalej), limit);
    return idElementow(porcje());
  }

  potwierdzenie(lista: string, limit?: number) {
    return this.wiadomosc(`potwierdzenie listy ${lista}`, (w) => w.typ === "potwierdzenie" && w.id === lista, limit);
  }

  // Zapisuje listę i zwraca wersję tablicy po niej.
  async zapisz(zmiany: object[], id: string = randomUUID(), limit?: number): Promise<number> {
    this.wyslij({ typ: "zmiana", id, zmiany });
    return (await this.potwierdzenie(id, limit)).wersja!;
  }

  zmianaElementu(element: string, operacja = "dodaj") {
    return this.wiadomosc(`zmiana "${operacja}" elementu ${element}`, (w) => dotyczy(w, element, operacja));
  }
}

export const dotyczy = (w: Wiadomosc, element: string, operacja: string) =>
  w.typ === "zmiana" && !!w.zmiany?.some((z) => z.operacja === operacja && (z.element?.id ?? z.id) === element);

export const idElementow = (odpowiedzi: Wiadomosc[]) => odpowiedzi.flatMap((w) => (w.elementy ?? []).map((e) => e.id));

// Krótka kreska w środku kawałka (x, y). Kawałek ma bok 10240 dziesiątych części jednostki.
export function kreska({ x, y }: Kawalek, punkty = 3) {
  return {
    id: randomUUID(),
    rodzaj: "kreska",
    x: x * 10240 + 1000,
    y: y * 10240 + 1000,
    przesuniecia: Array.from({ length: punkty }, (_, i) => [i % 200 < 100 ? 10 : -10, i % 2, 500]),
    kolor: "#000000",
    grubosc: 40,
    krycie: 100,
  };
}

export const dodaj = (element: object) => ({ operacja: "dodaj", element });
