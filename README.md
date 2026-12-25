# KredaE2E

Testy całej aplikacji Kreda i bramka, przez którą przechodzi każda zmiana.

Cztery repozytoria leżą obok siebie, a skrypty uruchamia się z katalogu nad nimi:

```bash
bash KredaE2E/bramka/szybka.sh                          # kontrola statyczna i testy jednostkowe
bash KredaE2E/bramka/e2e.sh testy/start.spec.ts         # cała aplikacja i wybrany test
bash KredaE2E/bramka/pelna.sh                           # wszystko, wymagane przed wejściem na „rozwoj”
bash KredaE2E/bramka/aplikacja.sh                       # sama aplikacja, do klikania
bash KredaE2E/bramka/buduj.sh FOLDER                    # gotowa Kreda: program i strona
```

Dane są za każdym razem czyste, więc do klikania trzeba założyć konto, gdy aplikacja działa (folder to `KREDA_DANE`,
domyślnie `/tmp/kreda-m0`):

```bash
echo "Zielona-tablica-7319" | KREDA_DANE=/tmp/kreda-m0 KredaE2E/.wyniki/kreda/kreda konto ola
```

Test, który potrzebuje zalogowanej przeglądarki, woła `zalogujPrzegladarke` z `testy/konta.ts`.

Potrzebne są Go, kompilator C, Node, golangci-lint i gitleaks. Zasady uruchamiania opisuje [UMOWA.md](UMOWA.md),
a to, czego bramka pilnuje poza testami, [uruchamianie.md](https://github.com/Jacko0b/KredaEnvironment/blob/rozwoj/docs/uruchamianie.md#bramka).
