#!/usr/bin/env bash
# Uruchamia całą aplikację na czystych danych, wykonuje podane polecenie i wszystko zatrzymuje.
#   bash KredaE2E/bramka/aplikacja.sh node skrypt.mjs
# Bez polecenia aplikacja działa do przerwania (Ctrl+C). Adresy: http://localhost:$PORT_KLIENTA i :$PORT_SERWERA.
. "$(dirname "$0")/wspolne.sh"
pidy=()
sprzataj() { for p in "${pidy[@]}"; do kill -- "-$p" 2>/dev/null; done; }
trap sprzataj EXIT
trap 'exit 130' INT TERM

czekaj_na() { # adres, nazwa, pid, log
  for _ in $(seq 100); do
    curl -fsS -m 2 -o /dev/null "$1" 2>/dev/null && return 0
    kill -0 "$3" 2>/dev/null || break
    sleep 0.2
  done
  echo "BŁĄD  $2 nie wstaje pod $1"; tail -40 "$4"; exit 1
}

usun_dane() { # folder założy serwer; realpath, bo ścieżka z ".." też może zaczynać się od /tmp/
  [[ $(realpath -m -- "$KREDA_DANE") == /tmp/* ]] || { echo "KREDA_DANE musi leżeć w /tmp/, a to $KREDA_DANE"; return 1; }
  rm -rf -- "$KREDA_DANE"
}

for port in $PORT_SERWERA $PORT_KLIENTA; do
  (echo > "/dev/tcp/127.0.0.1/$port") 2>/dev/null && { echo "BŁĄD  port $port jest zajęty przez inną kopię aplikacji"; exit 1; }
done

if jest_serwer; then
  krok "czyste dane" usun_dane
  (cd KredaServer && krok "serwer: build" sh buduj.sh "$WYNIKI/kreda-serwer") || exit 1
  PORT=$PORT_SERWERA DOZWOLONE_ZRODLA=http://localhost:$PORT_KLIENTA \
    setsid "$WYNIKI/kreda-serwer" > "$WYNIKI/serwer.log" 2>&1 &
  pidy+=($!); czekaj_na "http://localhost:$PORT_SERWERA/zdrowie" "serwer" $! "$WYNIKI/serwer.log"
fi

cd "$KORZEN/KredaClient"
krok "klient: paczki" paczki
export VITE_ADRES_SERWERA=http://localhost:$PORT_SERWERA
krok "klient: build" npm run build -- --outDir "$WYNIKI/klient" --emptyOutDir
setsid npx vite preview --outDir "$WYNIKI/klient" --port "$PORT_KLIENTA" --strictPort > "$WYNIKI/klient.log" 2>&1 &
pidy+=($!); czekaj_na "http://localhost:$PORT_KLIENTA/" "klient" $! "$WYNIKI/klient.log"
cd "$KORZEN"

if [ $# -gt 0 ]; then "$@"; else echo "Aplikacja działa: http://localhost:$PORT_KLIENTA"; wait; fi
