#!/usr/bin/env bash
# Szybki zestaw: sekrety, opisy plików, statyczna kontrola i testy jednostkowe. Około minuty.
. "$(dirname "$0")/wspolne.sh"

sekrety() {
  local r zakres
  for r in KredaClient KredaServer KredaEnvironment KredaE2E; do
    zakres="HEAD --not rozwoj"
    git -C "$r" rev-parse -q --verify rozwoj >/dev/null || zakres="-1 HEAD"
    gitleaks git --redact --no-banner --log-level error --log-opts="$zakres" "$r" || { echo "sekret w $r"; return 1; }
  done
}
krok "skan sekretów" sekrety
krok "opisy: testy sprawdzania" node --test "$TU/opisy.test.mjs"
krok "opisy plików" node "$TU/opisy.mjs"

cd "$KORZEN/KredaServer"
formatowanie() { local z; z=$(gofmt -l .); [ -z "$z" ] || { echo "Uruchom gofmt -w na: $z"; return 1; }; }
krok "serwer: gofmt" formatowanie
krok "serwer: go vet" go vet ./...
krok "serwer: golangci-lint" golangci-lint run --timeout 5m --allow-parallel-runners
krok "serwer: go test -race" go test -race -count=1 -p 2 ./...
# Limity czasu dotyczą zwykłego programu, a -race spowalnia go kilka razy.
krok "serwer: czas odczytu i zamykania bez -race" go test -count=1 \
  -run "^(TestWidocznyFragmentDuzejTablicy|TestNajdrozszeListyZapisujaSieWCzasieZamykania)$" ./internal/magazyn

cd "$KORZEN/KredaClient"
krok "klient: paczki" paczki
krok "klient: typy" npx tsc -b
krok "klient: eslint" npm run lint
if jq -e .scripts.test package.json >/dev/null; then krok "klient: testy jednostkowe" npm test; fi

cd "$KORZEN/KredaE2E"
krok "e2e: paczki" paczki
krok "e2e: typy" npm run typy
