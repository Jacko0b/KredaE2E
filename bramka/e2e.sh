#!/usr/bin/env bash
# Uruchamia aplikację i testy Playwright: wszystkie albo wskazane.
#   bash KredaE2E/bramka/e2e.sh testy/rysowanie.spec.ts
#   bash KredaE2E/bramka/e2e.sh -g "odświeżenie strony"
. "$(dirname "$0")/wspolne.sh"
(cd KredaE2E && krok "e2e: paczki" paczki) || exit 1
testuj() { cd "$KORZEN/KredaE2E" && npx playwright test "$@"; }
export -f testuj; export KORZEN
bash "$TU/aplikacja.sh" bash -c 'testuj "$@"' _ "$@"
