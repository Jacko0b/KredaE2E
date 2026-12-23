#!/usr/bin/env bash
# Buduje całą Kredę: program FOLDER/kreda i stronę FOLDER/strona/. Potem wystarczy ustawić zmienne z UMOWA.md.
#   bash KredaE2E/bramka/buduj.sh FOLDER
[ $# -eq 1 ] || { echo "Podaj folder: bash KredaE2E/bramka/buduj.sh FOLDER"; exit 2; }
. "$(dirname "$0")/wspolne.sh"
CEL=$(realpath -m -- "$1")
mkdir -p "$CEL"

cd "$KORZEN/KredaServer"
krok "serwer: build" sh buduj.sh "$CEL/kreda"

cd "$KORZEN/KredaClient"
krok "klient: paczki" paczki
krok "klient: build" npm run build -- --outDir "$CEL/strona" --emptyOutDir
