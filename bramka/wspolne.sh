# Wspólne dla skryptów bramki. Katalog bieżący musi zawierać cztery repo: KredaClient, KredaServer,
# KredaEnvironment i KredaE2E. Skrypty nie zakładają, że same leżą w tym katalogu.
set -uo pipefail
KORZEN=$PWD
TU=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
MIEJSCE=${MIEJSCE:-0}
PORT_SERWERA=${PORT_SERWERA:-5100}
PORT_KLIENTA=${PORT_KLIENTA:-8100}
DATABASE_URL=${DATABASE_URL:-postgres://kreda:kreda@db:5432/kreda_m0?sslmode=disable}
BAZA=${DATABASE_URL##*/}; BAZA=${BAZA%%\?*}
WYNIKI=$KORZEN/KredaE2E/.wyniki
export MIEJSCE PORT_SERWERA PORT_KLIENTA DATABASE_URL CI=1
mkdir -p "$WYNIKI"
[ -d "$KORZEN/KredaClient" ] || { echo "Uruchom z katalogu, w którym leżą cztery repo Kredy."; exit 2; }

krok() { # krok "nazwa" polecenie... : wypisuje wynik tylko wtedy, gdy coś jest nie tak
  local nazwa=$1 log start=$SECONDS; shift
  log=$(mktemp)
  if "$@" >"$log" 2>&1; then echo "OK    $nazwa ($((SECONDS - start)) s)"; rm -f "$log"; return 0; fi
  echo "BŁĄD  $nazwa"; echo "----"; tail -c 5000 "$log"; echo "----"; rm -f "$log"
  exit 1
}

paczki() { # npm ci tylko wtedy, gdy zmienił się package-lock.json
  local suma; suma=$(sha256sum package-lock.json | cut -d' ' -f1)
  [ "$(cat node_modules/.kreda-suma 2>/dev/null)" = "$suma" ] && return 0
  npm ci --prefer-offline --no-audit --no-fund && echo "$suma" > node_modules/.kreda-suma
}

baza_istnieje() {
  psql -d postgres -Atc "select 1 from pg_database where datname='$BAZA'" | grep -q 1 ||
    psql -d postgres -c "create database \"$BAZA\""
}

# Serwer w Go dopiero powstaje. Gdy raz trafi na "rozwoj", nie da się go już pominąć.
jest_serwer() {
  [ -f "$KORZEN/KredaServer/go.mod" ] && return 0
  if git -C "$KORZEN/KredaServer" cat-file -e rozwoj:go.mod 2>/dev/null; then
    echo "BŁĄD  z KredaServer zniknął go.mod"; exit 1
  fi
  return 1
}
