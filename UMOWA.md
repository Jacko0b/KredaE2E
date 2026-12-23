# Umowa między repozytoriami

Bramka uruchamia aplikację według tej umowy. Zmiana umowy wymaga zmiany `bramka/` w tym samym zadaniu.

## Serwer (`KredaServer`, Go)

- Program główny: `./cmd/kreda`. `sh buduj.sh PLIK` w katalogu repo buduje go jako jeden statyczny plik.
  Potrzebny jest kompilator C.
- Ustawienia tylko ze zmiennych środowiska:

| Zmienna | Znaczenie |
|---|---|
| `PORT` | port HTTP i WebSocket |
| `KREDA_DANE` | folder danych z bazą `kreda.db`. Brakujący folder serwer tworzy z prawami tylko dla siebie. Gdy istniejący jest dostępny dla innych użytkowników, serwer nie startuje. |
| `DOZWOLONE_ZRODLA` | adresy klienta dla CORS i WebSocket, rozdzielone przecinkami |

- Wszystkie są wymagane. Bez którejś serwer nie startuje i pisze, której brakuje.
- Przy starcie sam wykonuje migracje. Pliki SQL są wbudowane w program.
- `GET /zdrowie` zwraca 200 dopiero wtedy, gdy serwer może przyjmować ruch i ma połączenie z bazą.
- Po SIGTERM kończy pracę w ciągu 5 sekund.
- Testy Go nie używają `KREDA_DANE`. Każdy test bazy ma własny folder tymczasowy.
- Protokół klient–serwer opisuje `KredaServer/PROTOKOL.md`.

## Klient (`KredaClient`, React + TypeScript)

- Adres serwera: `VITE_ADRES_SERWERA`, domyślnie `http://localhost:5000`.
- `npm run build`, `npm run lint` i `npm test` (`vitest run`, bez trybu ciągłego).

## Porty i dane

Kilka kopii aplikacji działa naraz. Port i folder danych zawsze pochodzą ze zmiennych `PORT_SERWERA`, `PORT_KLIENTA`
i `KREDA_DANE`. W teście nie wolno wpisywać ich na sztywno.

Przed startem aplikacji bramka usuwa folder `KREDA_DANE`, żeby zacząć od czystych danych. Robi to tylko wtedy, gdy leży
on w `/tmp/`, a w innym razie kończy się błędem.
