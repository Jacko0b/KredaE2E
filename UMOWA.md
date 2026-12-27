# Umowa między repozytoriami

Bramka uruchamia aplikację według tej umowy. Zmiana umowy wymaga zmiany `bramka/` w tym samym zadaniu.

Kreda to jeden program pod jednym adresem: podaje stronę i API.

## Budowanie

`bash KredaE2E/bramka/buduj.sh FOLDER` tworzy `FOLDER/kreda`, czyli jeden statyczny program, i `FOLDER/strona/`, czyli
zbudowanego klienta. Potrzebne są Go, kompilator C i Node. Skrypt składa całość z dwóch poleceń, z których korzysta też
Dockerfile w KredaEnvironment:

- `sh buduj.sh PLIK` w `KredaServer`,
- `npm run build` w `KredaClient`.

## Serwer (`KredaServer`, Go)

- Ustawienia tylko ze zmiennych środowiska:

| Zmienna | Znaczenie |
|---|---|
| `PORT` | port HTTP i WebSocket |
| `KREDA_DANE` | folder danych z bazą `kreda.db` i folderem `obrazy/`. Brakujący folder serwer tworzy z prawami tylko dla siebie. Gdy istniejący jest dostępny dla innych użytkowników, serwer nie startuje. |
| `KREDA_STRONA` | folder zbudowanego klienta. Serwer wczytuje go przy starcie, a bez `index.html` nie startuje. |
| `KREDA_ADRESY` | własne adresy strony, rozdzielone przecinkami, np. `https://kreda.example`. Tylko z nich serwer przyjmuje zmiany. Pusta znaczy `http://localhost:PORT`. |

- Wszystkie poza `KREDA_ADRESY` są wymagane, a komendom wystarcza `KREDA_DANE`. Bez którejś serwer nie startuje i pisze, której brakuje.
- Przy starcie sam wykonuje migracje. Pliki SQL są wbudowane w program.
- `kreda konto NICK` zakłada konto, a `kreda haslo NICK` zmienia hasło i kończy sesje tej osoby. Hasło czytają z pierwszej linii
  standardowego wejścia. Działają także przy uruchomionym serwerze, a po odmowie kończą się kodem innym niż 0.
- `GET /zdrowie` zwraca 200 dopiero wtedy, gdy serwer może przyjmować ruch i ma połączenie z bazą.
- Po SIGTERM kończy pracę w ciągu 5 sekund.
- Testy Go nie używają `KREDA_DANE`. Każdy test bazy ma własny folder tymczasowy.
- Protokół klient–serwer opisuje `KredaServer/PROTOKOL.md`.

## Klient (`KredaClient`, React + TypeScript)

- Woła API pod adresem, z którego został otwarty. Nie ma ustawienia z adresem serwera.
- `npm run dev` podaje stronę z Vite i przekazuje `/api`, razem z WebSocketem, do serwera na porcie `PORT_SERWERA`, domyślnie 5000.
- `npm run lint` i `npm test` (`vitest run`, bez trybu ciągłego).

## Porty i dane

Kilka kopii aplikacji działa naraz. Port i folder danych zawsze pochodzą ze zmiennych `PORT_SERWERA`
i `KREDA_DANE`. W teście nie wolno wpisywać ich na sztywno.

Przed startem aplikacji bramka usuwa folder `KREDA_DANE`, żeby zacząć od czystych danych. Robi to tylko wtedy, gdy leży
on w `/tmp/`, a w innym razie kończy się błędem.
