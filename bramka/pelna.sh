#!/usr/bin/env bash
# Pełny zestaw przed wejściem na gałąź "rozwoj": szybki + cała aplikacja w przeglądarce.
. "$(dirname "$0")/wspolne.sh"
bash "$TU/szybka.sh" || exit 1
bash "$TU/e2e.sh" || exit 1
echo "Wszystko przechodzi."
