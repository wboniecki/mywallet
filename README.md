# mywallet

Osobisty tracker portfela dla inwestora długoterminowego: akcje, ETF-y i detaliczne obligacje skarbowe.
Działa jako jeden kontener Dockera (np. na Unraid), dane trzyma w pliku SQLite.

## Co potrafi (wersja 1)

- **Transakcje**: kupno, sprzedaż, dywidenda / odsetki (kwota brutto i podatek pobrany u źródła), z kontem, prowizją, walutą i notatką. Edycja i usuwanie.
- **Pozycje**: ilość, średnia cena, koszt i wartość w PLN, wynik w zł i %, dywidendy, udział w portfelu; filtr po kontach; zamknięte pozycje z wynikiem zrealizowanym.
- **Waluty**: koszt w PLN po kursie średnim NBP z dnia roboczego poprzedzającego transakcję (jak przy PIT-38), wycena po najnowszym kursie NBP.
- **Notowania**: codziennie z Yahoo Finance (symbole jak na finance.yahoo.com: `PKN.WA`, `NVDA`, `VWCE.DE`, `VUSA.L`; styl XTB `NVDA.US`, `PKN.PL` jest przeliczany automatycznie), z możliwością ręcznego kursu. stooq.pl od 2026 r. blokuje automatyczne pobieranie.
- **Wykresy w czasie**: wartość portfela (całego, własnego portfela, konta) dzień po dniu z linią wkładu własnego i zakładką stopy zwrotu ważonej czasem (TWR); kurs instrumentu ze znacznikami kupna/sprzedaży i średnią ceną. Historia notowań (Yahoo) i kursów walut (NBP) jest pobierana od najstarszej transakcji, potem dopisywana codziennie. Wykresy: [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0, z logo TradingView).
- **Obligacje skarbowe** (OTS, ROR, DOR, TOS, COI, EDO, ROS, ROD): seria rozpoznawana z symbolu (np. `EDO0935`), wycena szacunkowa z oprocentowania w kolejnych okresach (kapitalizacja dla TOS/EDO/ROS/ROD, odsetki wypłacane dla COI/ROR/DOR/OTS). Wartość brutto, bez podatku i opłaty za przedterminowy wykup. Partie rozliczane FIFO.
- **Konta i gotówka**: konto ma walutę i może śledzić wolne środki (wpłaty, wypłaty, kupno, sprzedaż, dywidendy, odsetki, opłaty). Gotówka jest przeliczana na PLN po kursie NBP i wliczana do wartości portfela.
- **Import z XTB**: pliki z xStation (Historia konta → eksport do Excela), po jednym na rachunek walutowy; każdy trafia na konto z walutą w nazwie (np. `XTB_USD`). Podgląd przed zapisem, sprawdzenie liczby sztuk i salda gotówki z raportem XTB. Import przyrostowy: kolejny plik dodaje tylko nowe operacje, nie zmienia zapisanych instrumentów. Przy zmianie logiki importu: *Konta → Usuń operacje z importu XTB* (po kopii bazy) i import od nowa.
- **Kopie zapasowe**: codzienna kopia bazy do osobnego katalogu z rotacją (domyślnie 30 dni) + eksport transakcji do CSV.
- **Logowanie** jednym hasłem.

Wycena działa metodą średniej ceny zakupu (prowizje wliczone w koszt).

## Instalacja na Unraid

Obraz budowany jest automatycznie przez GitHub Actions przy każdym wypchnięciu na `main` i publikowany jako
`ghcr.io/wboniecki/mywallet:latest`. NAS niczego nie kompiluje.

1. **Dostęp do obrazu.** Repozytorium jest prywatne, więc obraz w GHCR też. Wybierz jedno:
   - w GitHubie: *Packages → mywallet → Package settings → Change visibility → Public* (obraz zawiera tylko kod aplikacji, bez Twoich danych), albo
   - na Unraid w terminalu: `docker login ghcr.io -u wboniecki` i jako hasło token GitHub z uprawnieniem `read:packages` (Unraid zapomina logowanie po restarcie, więc przy aktualizacji może być potrzebne ponownie).
2. **Szablon.** Skopiuj `unraid/mywallet.xml` do `/boot/config/plugins/dockerMan/templates-user/my-mywallet.xml`, potem *Docker → Add Container → Template: mywallet*.
3. **Ustaw** hasło (`APP_PASSWORD`), sekret sesji (`SESSION_SECRET`, np. wynik `openssl rand -hex 32`) i ścieżki:
   - `/data` → np. `/mnt/user/appdata/mywallet` (baza `mywallet.db`),
   - `/backups` → najlepiej inny udział, np. `/mnt/user/backups/mywallet`.
4. Otwórz `http://IP-NAS:3000`.

**Dostęp spoza domu**: przez WireGuard wbudowany w Unraid (*Settings → VPN Manager*) albo Tailscale. Nie wystawiaj aplikacji bezpośrednio do internetu.

**Aktualizacja**: w Unraid *Check for updates → Apply update* (lub automatycznie przez Watchtower).

**Kontener testowy**: dodaj drugi kontener z tego samego szablonu z innym portem (np. 3001), innymi katalogami `/data` i `/backups` oraz `ALLOW_DB_RESET=true`. Taki kontener ma pomarańczowy pasek „KONTENER TESTOWY” i „TEST” w tytule karty. Na nim możesz czyścić bazę i sprawdzać import, a kontener z prawdziwym portfelem zostaje nietknięty.

**Przywracanie kopii**: zatrzymaj kontener, podmień `mywallet.db` w katalogu `/data` na wybrany plik z `/backups` (usuń też ewentualne `mywallet.db-wal` i `mywallet.db-shm`), uruchom kontener.

### Zmienne środowiskowe

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `APP_PASSWORD` | – | Hasło logowania. Bez niego aplikacja działa bez logowania (tylko do testów). |
| `SESSION_SECRET` | pochodna hasła | Podpis ciasteczka sesji. |
| `DATA_DIR` | `/data` | Katalog bazy. |
| `BACKUP_DIR` | `/backups` | Katalog kopii. |
| `BACKUP_KEEP` | `30` | Liczba dziennych kopii. |
| `DAILY_JOB_HOUR` | `18` | Po tej godzinie rusza dzienne odświeżenie kursów i kopia. |
| `ALLOW_DB_RESET` | `false` | `true` pokazuje przycisk czyszczący całą bazę (tylko dla kontenera testowego). |
| `TZ` | `Europe/Warsaw` | Strefa czasowa. |
| `COOKIE_SECURE` | `false` | Ustaw `true`, jeśli aplikacja stoi za HTTPS. |

## Rozwój lokalny

```bash
npm install
cp .env.example .env.local   # ustaw APP_PASSWORD
npm run dev                  # http://localhost:3000
npm test                     # testy obliczeń (pozycje, obligacje, import XTB)
npm run lint                 # sprawdzenie typów
```

Struktura:

- `src/lib/portfolio.ts` – obliczenia pozycji i podsumowania (czyste funkcje, testowane),
- `src/lib/bonds.ts` – wycena obligacji skarbowych,
- `src/lib/xtb.ts` – parser eksportu XTB,
- `src/lib/nbp.ts`, `src/lib/quotes.ts` – kursy NBP i notowania Yahoo,
- `src/lib/marketHistory.ts`, `src/lib/history.ts`, `src/lib/series.ts` – historia notowań i kursów, wartość portfela w czasie,
- `src/lib/db.ts` – SQLite i migracje schematu (dopisuj nowe na końcu listy),
- `src/app` – ekrany (Next.js App Router, akcje serwera w `actions.ts`).

## Plany (v2)

Wykres wartości portfela w czasie, struktura portfela (rodzaje, waluty, konta), raport do PIT-38, porównanie z WIG / S&P 500,
wyliczanie oprocentowania obligacji z inflacji i marży.
