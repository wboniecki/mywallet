# mywallet

Osobisty tracker portfela dla inwestora długoterminowego: akcje, ETF-y i detaliczne obligacje skarbowe.
Działa jako jeden kontener Dockera (np. na Unraid), dane trzyma w pliku SQLite.

## Co potrafi

- **Pulpit** (strona główna):
  - wartość portfela ze zmianą od ostatniej sesji, wynik całkowity, wynik od początku roku (TWR), dywidendy w tym i poprzednim roku oraz wolna gotówka;
  - wykres wartości w czasie i struktura portfela według rodzaju, waluty i konta;
  - największe ruchy z ostatniej sesji i z miesiąca;
  - dywidendy po miesiącach z porównaniem rok do roku;
  - nadchodzące kapitalizacje i wykupy obligacji (90 dni);
  - lista „Do sprawdzenia”: brak oprocentowania obligacji, brak lub stary kurs, błędy odświeżania;
  - ostatnie transakcje.
  
  Widok przełącza się na całość, pojedyncze konto albo własny portfel.
- **Portfel** (`/portfel`): tabela pozycji i gotówki. Pokazuje ilość, średnią cenę, koszt i wartość w PLN, wynik w zł i %, dywidendy i udział. Kolumny można sortować i filtrować (przycisk *Filtry*). Zamknięte pozycje są pokazane z wynikiem zrealizowanym.
- **Transakcje**: kupno, sprzedaż, dywidenda / odsetki (kwota brutto i podatek pobrany u źródła), wpłaty, wypłaty, opłaty, podatki i odsetki od gotówki. Do każdej można podać konto, prowizję, walutę i notatkę. Transakcje można edytować i usuwać.
  - Lista domyślnie pokazuje tylko główne operacje. Przełącznik *Tylko główne operacje* pokazuje też opłaty, podatki i odsetki od gotówki.
  - Transakcje można wyeksportować do CSV.
- **Konta i gotówka**: konto ma walutę i może śledzić wolne środki. Gotówka jest przeliczana na PLN po kursie NBP i wliczana do wartości portfela.
  - Konto typu *Gotówka / oszczędności* ma przycisk *Ustaw saldo*.
  - Ręczne kupno nie pozwala zejść poniżej zera na koncie z gotówką. Przy zakupie można zaznaczyć *Dodaj wpłatę na ten zakup*. Importy nie są blokowane.
  - Każde konto ma własną stronę z wykresem i transakcjami.
- **Własne portfele** (`/portfele`): nazwany zestaw pozycji (instrument na konkretnym koncie), do którego można dodać gotówkę dowolnych kont.
- **Waluty**: koszt w PLN liczony jest po kursie średnim NBP z dnia roboczego poprzedzającego transakcję (jak przy PIT-38). Wycena jest po najnowszym kursie NBP.
- **Notowania**: pobierane codziennie z Yahoo Finance. Symbole są jak na finance.yahoo.com, np. `PKN.WA`, `NVDA`, `VWCE.DE`, `VUSA.L`. Styl XTB (`NVDA.US`, `PKN.PL`) jest przeliczany automatycznie. Kurs można też wpisać ręcznie. Przy instrumentach są linki do TradingView i Yahoo.
- **Ponowne pobranie kursów** (strona instrumentu → *Pobierz kursy ponownie*): gdy dostawca podawał błędne kursy albo miał przerwę. Wybierasz źródło ([archiwum notowań GPW](https://www.gpw.pl/archiwum-notowan) dla akcji i ETF-ów z GPW, [Tiingo](https://www.tiingo.com) dla instrumentów z USA albo Yahoo) i okres od–do, widzisz podgląd zmian i dopiero wtedy zapisujesz.
  - Domyślnie zmieniają się tylko dni bez kursu i z kursem powtarzanym ponad 7 dni. Pozostałe dni w okresie wymagają zaznaczenia *nadpisz też pozostałe dni*. Kurs wpisany ręcznie nigdy się nie zmienia.
  - Tiingo pojawia się na liście po ustawieniu darmowego klucza API w `TIINGO_API_KEY`.
  - Kursy z archiwum GPW i z Tiingo są przeliczane o znane splity i nie są nadpisywane przez codzienne pobieranie z Yahoo. Na GPW spółka jest wyszukiwana po ISIN.
  - Gdy kursy ze źródła mają inną skalę niż sąsiednie dni (np. nieznany split), podgląd pokazuje ostrzeżenie.
- **Wykresy w czasie**:
  - Wartość portfela (całości, konta albo własnego portfela) dzień po dniu, z linią wkładu własnego i zakładką stopy zwrotu ważonej czasem (TWR).
  - Kurs instrumentu ze znacznikami kupna i sprzedaży oraz średnią ceną.
  - Historia notowań (Yahoo) i kursów walut (NBP) jest pobierana od najstarszej transakcji, potem dopisywana codziennie.
  - Wykresy korzystają z [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0, z logo TradingView).
- **Obligacje skarbowe** (OTS, ROR, DOR, TOS, COI, EDO, ROS, ROD):
  - Seria jest rozpoznawana z symbolu (np. `EDO0935`).
  - Wycena jest szacunkowa, z oprocentowania w kolejnych okresach. TOS, EDO, ROS i ROD mają kapitalizację, a COI, ROR, DOR i OTS wypłacane odsetki. Wartość jest brutto, bez podatku i opłaty za przedterminowy wykup. Partie są rozliczane FIFO.
  - **Oprocentowanie automatyczne**: dla serii wpisujesz oprocentowanie 1. okresu i marżę (z listu emisyjnego). Kolejne okresy aplikacja wylicza sama:
    - EDO, COI, ROS, ROD: inflacja r/r z GUS + marża;
    - ROR, DOR: stopa referencyjna NBP + marża.
    
    Ręcznie wpisane stawki mają pierwszeństwo.
  - Ostrzeżenia na pulpicie pojawiają się, gdy brakuje oprocentowania na bieżący lub wcześniejszy okres (wtedy liczone jest po ostatniej znanej stawce) albo gdy wycena różni się od wyciągu banku o więcej niż 0,5%.
- **Import z XTB**: pliki z xStation (*Historia konta → eksport do Excela*), po jednym na rachunek walutowy. Każdy plik trafia na konto z walutą w nazwie (np. `XTB_USD`).
  - Przed zapisem jest podgląd. Liczba sztuk i saldo gotówki są sprawdzane z raportem XTB.
  - Import jest przyrostowy: kolejny plik dodaje tylko nowe operacje i nie zmienia zapisanych instrumentów.
  - Przy zmianie logiki importu: *Konta → Usuń operacje z importu XTB* (po kopii bazy) i import od nowa.
- **Import obligacji z Pekao**: wyciąg ze stanu rachunku w PDF.
  - Data zakupu jest liczona z daty wykupu, a cena to 100 zł za obligację.
  - Do każdej partii dodawana jest wpłata, więc saldo konta obligacji wynosi zero.
  - Wartość z wyciągu można zapisać jako kurs serii.
- **Obserwowane**: instrumenty śledzone bez pozycji w portfelu. Dodaje się je na stronie *Obserwowane* tickerem w stylu XTB (`PKN.PL`, `AAPL.US`), TradingView (`GPW:PKN`, `NASDAQ:AAPL`) albo Yahoo (`PKN.WA`), z opcjonalnym symbolem Yahoo dla wyjątków. *Sprawdź* pokazuje nazwę i ostatni kurs z Yahoo przed zapisaniem. Istniejący instrument dodaje się przyciskiem *Obserwuj* na jego stronie. Kursy obserwowanych pobierają się codziennie (historia od roku wstecz), a tabela pokazuje kurs, zmianę 1D / 1M / 3M, odległość od szczytu z 52 tygodni, alerty i najbliższy termin GPW. Usunięcie z listy instrumentu bez transakcji kasuje go razem z kursami i alertami.
- **Alerty** (akcje i ETF-y w portfelu i obserwowane, sprawdzane po każdym odświeżeniu kursów):
  - *Długi dołek*: kurs co najmniej 20% poniżej szczytu z 52 tygodni przez co najmniej 20 sesji z rzędu (także dla obserwowanych).
  - *Pod średnią ceną*: kurs poniżej średniej ceny zakupu dłużej niż 60 dni.
  - *Kurs bez zmian*: kurs nie zmienił się od ponad 7 dni kalendarzowych, bo źródło powtarza tę samą wartość albo nie podaje nowych notowań (także dla obserwowanych). Wycena może być wtedy nieaktualna. Dni są liczone do ostatniego odświeżenia kursów.
  
  - *Własne alerty* na stronie instrumentu (dodawanie, wyłączanie, usuwanie): kurs ≥ / ≤ X, zmiana dzienna, zmiana w ostatnich N dniach, spadek od szczytu z 52 tygodni, kurs względem średniej ceny zakupu, kurs powyżej / poniżej średniej z N sesji, zwrot względem benchmarku w N miesięcy. Alert może być jednorazowy (wyłącza się po odpaleniu) albo stały. Tam też można wyłączyć alerty wbudowane dla pojedynczego instrumentu.
  
  Progi i włączenie zmienia się na stronie *Alerty*. Zdarzenie powstaje, gdy warunek zaczyna być spełniony. Warunki spełnione teraz są na pulpicie, a zdarzenia z ostatnich 30 dni na stronie *Alerty*. Liczba nieprzeczytanych jest przy pozycji *Alerty* w menu.
- **Splity**: historia notowań z Yahoo jest skorygowana o splity. Transakcje sprzed splitu, które są w jednostkach sprzed splitu (wpisane ręcznie, zaimportowane z XTB przed splitem, pozycje zamknięte przed splitem), aplikacja rozpoznaje po cenie (porównanie ze skorygowanym kursem z tego dnia) i przy wycenie przelicza na jednostki po splicie. Nie trzeba poprawiać ilości ani importować ponownie; lista transakcji pokazuje je tak, jak zostały wpisane.
- **Benchmarki**: WIG20 (jako ETF Beta WIG20TR, `ETFBW20TR.WA`, bo Yahoo nie ma historii samego indeksu), S&P 500 (z Yahoo) i inflacja PL (z odczytów inflacji r/r GUS: wartość rośnie każdego dnia w rocznym tempie inflacji z danego miesiąca). Na wykresie *Zwrot %* (pulpit, portfele, konta) można włączyć ich linie, przeskalowane do 0% na początku zakresu; S&P 500 domyślnie w PLN (kurs NBP), z przełącznikiem na walutę indeksu. Na pulpicie kafelek *Portfel vs benchmarki* (1M, 3M, od 1.01, 12M, różnica w punktach procentowych), na wykresie instrumentu opcjonalna linia indeksu (GPW → WIG20, pozostałe → S&P 500). Własny alert *Zwrot względem benchmarku*: instrument gorszy lub lepszy od wybranego benchmarku o X pp w N miesięcy (oba zwroty w PLN). Symbole Yahoo indeksów i stan historii są w *Kursy i kopie*.
- **Terminy raportów i dywidend GPW**: ze stron [strefainwestorow.pl](https://strefainwestorow.pl) (wszystkie zapowiedziane terminy raportów okresowych i lista dywidend), pobierane raz w miesiącu (pierwsza niedziela) razem z kursami albo przyciskiem *Pobierz terminy teraz* w *Kursy i kopie*. Spółki są dopasowywane po tickerze GPW (`PKN.WA`, `PKN.PL`), a ich ISIN jest przy tym zapisywany w instrumencie (można go też wpisać ręcznie). Przy akcjach GPW z ISIN-em jest link do strony spółki na Strefie Inwestorów, obok TradingView i Yahoo. Terminy pokazują się w „Nadchodzące” na pulpicie i w sekcji *Terminy* na stronie instrumentu. Strony nie mają API, więc zmiana ich układu może przerwać pobieranie (widać to w *Kursy i kopie*).
- **Kopie zapasowe**: codzienna kopia bazy do osobnego katalogu z rotacją (domyślnie 30 dni) oraz przycisk *Zrób kopię teraz* w *Kursy i kopie*.
- **Logowanie** jednym hasłem.

Wycena pozycji jest liczona metodą średniej ceny zakupu (prowizje są wliczone w koszt).

## Instalacja na Unraid

Obraz budowany jest automatycznie przez GitHub Actions przy każdym wypchnięciu na `main` i publikowany jako
`ghcr.io/wboniecki/mywallet:latest`. NAS niczego nie kompiluje.

1. **Szablon.** Skopiuj `unraid/mywallet.xml` do `/boot/config/plugins/dockerMan/templates-user/my-mywallet.xml`, potem *Docker → Add Container → Template: mywallet*.
2. **Ustaw** hasło (`APP_PASSWORD`), sekret sesji (`SESSION_SECRET`, np. wynik `openssl rand -hex 32`) i ścieżki:
   - `/data` → np. `/mnt/user/appdata/mywallet` (baza `mywallet.db`),
   - `/backups` → najlepiej inny udział, np. `/mnt/user/backups/mywallet`.
3. Otwórz `http://IP-NAS:3000`. Po pierwszym uruchomieniu kliknij *Odśwież teraz* w *Kursy i kopie*, żeby pobrać notowania i historię.

**Dostęp spoza domu**: przez WireGuard wbudowany w Unraid (*Settings → VPN Manager*) albo Tailscale. Nie wystawiaj aplikacji bezpośrednio do internetu.

**Aktualizacja**: w Unraid *Check for updates → Apply update* (lub automatycznie przez Watchtower). Zmiany schematu bazy wykonują się same przy starcie.

**Kontener testowy**: dodaj drugi kontener z tego samego szablonu z innym portem (np. 3001), innymi katalogami `/data` i `/backups` oraz `ALLOW_DB_RESET=true`. Taki kontener ma pomarańczowy pasek „KONTENER TESTOWY” i „TEST” w tytule karty. Na nim możesz czyścić bazę, sprawdzać import i wczytać fikcyjny portfel demo („Dane” → „Wczytaj dane demo”: konta XTB w PLN, USD i EUR, IKE, obligacje, konto oszczędnościowe, spółki z GPW i USA, ETF-y, trzy portfele modelowe; ceny transakcji z Yahoo, ilości i kwoty zmyślone), a kontener z prawdziwym portfelem zostaje nietknięty.

**Kopiowanie bazy z LIVE na kontener testowy**: na LIVE kliknij *Zrób kopię teraz*, zatrzymaj kontener testowy, usuń w jego katalogu `/data` pliki `mywallet.db-wal` i `mywallet.db-shm`, skopiuj najnowszy plik z kopii LIVE jako `mywallet.db` i uruchom kontener. Przykład z terminala Unraid:

```bash
TEST=/mnt/user/appdata/mywallet-test
rm -f $TEST/mywallet.db-wal $TEST/mywallet.db-shm
cp "$(ls -t /mnt/user/backups/mywallet/*.db | head -1)" $TEST/mywallet.db
```

**Przywracanie kopii**: w „Dane” → „Kopie zapasowe bazy” wybierz kopię, wpisz PRZYWRÓĆ i kliknij „Przywróć”. Przed przywróceniem aplikacja zapisuje bieżący stan w kopii „przed-przywroceniem”, więc przywrócenie da się cofnąć. Ręcznie: zatrzymaj kontener, podmień `mywallet.db` w katalogu `/data` na wybrany plik z `/backups` (usuń też ewentualne `mywallet.db-wal` i `mywallet.db-shm`), uruchom kontener.

### Zmienne środowiskowe

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `APP_PASSWORD` | – | Hasło logowania. Bez niego aplikacja działa bez logowania (tylko do testów). |
| `SESSION_SECRET` | pochodna hasła | Podpis ciasteczka sesji. |
| `DATA_DIR` | `/data` | Katalog bazy. |
| `BACKUP_DIR` | `/backups` | Katalog kopii. |
| `BACKUP_KEEP` | `30` | Liczba dziennych kopii. |
| `DAILY_JOB_HOUR` | `18` | Po tej godzinie rusza dzienne odświeżenie kursów, historii, inflacji i stóp NBP oraz kopia. |
| `ALLOW_DB_RESET` | `false` | `true` oznacza kontener testowy: pasek „KONTENER TESTOWY”, przycisk czyszczący całą bazę i wczytywanie danych demo. |
| `TIINGO_API_KEY` | – | Opcjonalny klucz API z [tiingo.com](https://www.tiingo.com). Włącza Tiingo jako źródło ponownego pobierania kursów z USA. |
| `TZ` | `Europe/Warsaw` | Strefa czasowa. |
| `COOKIE_SECURE` | `false` | Ustaw `true`, jeśli aplikacja stoi za HTTPS. |

## Rozwój lokalny

```bash
npm install
cp .env.example .env.local   # ustaw APP_PASSWORD
npm run dev                  # http://localhost:3000
npm test                     # testy obliczeń (pozycje, obligacje, importy, pulpit, alerty)
npm run lint                 # sprawdzenie typów
```

Struktura:

- `src/lib/portfolio.ts` – obliczenia pozycji i podsumowania (czyste funkcje, testowane),
- `src/lib/bonds.ts` – wycena obligacji skarbowych, `bondAuto.ts` / `bondAutoSync.ts` – oprocentowanie z inflacji GUS i stopy NBP, `bondChecks.ts` – ostrzeżenia,
- `src/lib/bondStatement.ts` – odczyt wyciągu Pekao,
- `src/lib/benchmarks.ts`, `src/lib/benchmarksSync.ts` – benchmarki (indeksy, inflacja) i porównania,
- `src/lib/alerts.ts`, `src/lib/alertsSync.ts` – warunki alertów i zdarzenia, `src/lib/watchlist.ts` – lista obserwowanych,
- `src/lib/dashboard.ts` – obliczenia pulpitu, `src/lib/scope.ts` – wybór konta lub portfela,
- `src/lib/xtb.ts` – parser eksportu XTB,
- `src/lib/nbp.ts`, `src/lib/quotes.ts` – kursy NBP i notowania Yahoo,
- `src/lib/priceImport.ts`, `src/lib/gpwArchive.ts`, `src/lib/tiingo.ts` – ponowny import kursów z wybranego okresu,
- `src/lib/marketHistory.ts`, `src/lib/history.ts`, `src/lib/series.ts` – historia notowań i kursów, wartość portfela w czasie,
- `src/lib/db.ts` – SQLite i migracje schematu (dopisuj nowe na końcu listy),
- `src/app` – ekrany (Next.js App Router, akcje serwera w `actions.ts`).
