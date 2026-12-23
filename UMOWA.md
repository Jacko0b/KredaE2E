# Umowa między repozytoriami

Bramka uruchamia aplikację według tej umowy. Zmiana umowy wymaga zmiany `bramka/` w tym samym zadaniu.

## Serwer (`KredaServer`, Go)

- Program główny: `./cmd/kreda`. Ustawienia tylko ze zmiennych środowiska:

| Zmienna | Znaczenie |
|---|---|
| `PORT` | port HTTP i WebSocket |
| `DATABASE_URL` | adres Postgresa |
| `DOZWOLONE_ZRODLA` | adresy klienta dla CORS i WebSocket, rozdzielone przecinkami |

- Przy starcie sam wykonuje migracje. Pliki SQL są wbudowane w program.
- `GET /zdrowie` zwraca 200 dopiero wtedy, gdy serwer może przyjmować ruch i ma połączenie z bazą.
- Po SIGTERM kończy pracę w ciągu 5 sekund.
- Testy bazodanowe biorą adres z `DATABASE_URL` i sprzątają po sobie.
- Protokół klient–serwer opisuje `KredaServer/PROTOKOL.md`.

## Klient (`KredaClient`, React + TypeScript)

- Adres serwera: `VITE_ADRES_SERWERA`, domyślnie `http://localhost:5000`.
- `npm run build`, `npm run lint` i `npm test` (`vitest run`, bez trybu ciągłego).

## Porty

Kilka kopii aplikacji działa naraz. Port i baza zawsze pochodzą ze zmiennych `PORT_SERWERA`, `PORT_KLIENTA`
i `DATABASE_URL`. W teście nie wolno wpisywać ich na sztywno.
