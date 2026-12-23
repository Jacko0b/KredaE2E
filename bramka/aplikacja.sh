#!/usr/bin/env bash
# Buduje i uruchamia Kredę na czystych danych, wykonuje podane polecenie i zatrzymuje ją.
#   bash KredaE2E/bramka/aplikacja.sh node skrypt.mjs
# Bez polecenia aplikacja działa do przerwania (Ctrl+C). Adres: http://localhost:$PORT_SERWERA.
. "$(dirname "$0")/wspolne.sh"
ADRES=http://localhost:$PORT_SERWERA
KREDA=$WYNIKI/kreda
LOG=$WYNIKI/kreda.log

usun_dane() { # folder założy serwer; realpath, bo ścieżka z ".." też może zaczynać się od /tmp/
  [[ $(realpath -m -- "$KREDA_DANE") == /tmp/* ]] || { echo "KREDA_DANE musi leżeć w /tmp/, a to $KREDA_DANE"; return 1; }
  rm -rf -- "$KREDA_DANE"
}

czekaj_na_start() {
  for _ in $(seq 100); do
    curl -fsS -m 2 -o /dev/null "$ADRES/zdrowie" 2>/dev/null && return 0
    kill -0 "$PID" 2>/dev/null || break
    sleep 0.2
  done
  echo "BŁĄD  Kreda nie wstaje pod $ADRES"; tail -40 "$LOG"; exit 1
}

(echo > "/dev/tcp/127.0.0.1/$PORT_SERWERA") 2>/dev/null \
  && { echo "BŁĄD  port $PORT_SERWERA jest zajęty przez inną kopię aplikacji"; exit 1; }

bash "$TU/buduj.sh" "$KREDA" || exit 1
krok "czyste dane" usun_dane

# Puste KREDA_ADRESY znaczy, że własnym adresem jest tylko http://localhost:PORT.
PORT=$PORT_SERWERA KREDA_STRONA=$KREDA/strona KREDA_ADRESY="" "$KREDA/kreda" > "$LOG" 2>&1 &
PID=$!
trap 'kill "$PID" 2>/dev/null' EXIT
trap 'exit 130' INT TERM
czekaj_na_start

if [ $# -gt 0 ]; then "$@"; else echo "Aplikacja działa: $ADRES"; wait; fi
