import StatusForm from "@/components/StatusForm";
import { BACKUP_DIR, listBackups } from "@/lib/backup";
import { DB_PATH, getSetting } from "@/lib/db";
import { price } from "@/lib/format";
import { latestFx } from "@/lib/repo";
import { priceHistoryStart } from "@/lib/series";
import { autoSourcesStatus } from "@/lib/bondAutoSync";
import { gpwSyncStatus } from "@/lib/gpwEventsSync";
import { benchmarkStatus } from "@/lib/benchmarksSync";
import { backupAction, refreshNow, resetDatabase, loadDemoAction, restoreBackupAction, saveBenchmarkSymbolAction, syncGpwEventsAction } from "../actions";

export const dynamic = "force-dynamic";

export default function DataPage() {
  const last = getSetting("last_refresh");
  const info = last ? (JSON.parse(last) as { at: string; quotes: number; errors: string[] }) : null;
  const fx = latestFx();
  const historyStart = priceHistoryStart();
  const auto = autoSourcesStatus();
  const gpw = gpwSyncStatus();
  const backups = listBackups();
  const benches = benchmarkStatus();
  const hour = process.env.DAILY_JOB_HOUR || "18";
  return (
    <>
      <h1>Kursy i kopie</h1>
      <section className="panel">
        <h2>Notowania i kursy walut</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Odświeżane automatycznie codziennie po {hour}:00. Notowania z Yahoo Finance, kursy walut ze średnich NBP. Kurs wpisany ręcznie nie jest
          nadpisywany. Za pierwszym razem pobierana jest też historia notowań i kursów od najstarszej transakcji (do wykresów), co może
          potrwać kilkadziesiąt sekund; później dopisywane są tylko brakujące dni.
        </p>
        {info && (
          <p className="small">
            Ostatnio: {new Date(info.at).toLocaleString("pl-PL")}, notowań: {info.quotes}
            {historyStart && <>, historia notowań od {historyStart}</>}
            {info.errors.length > 0 && <span className="chip warn">problemy: {info.errors.length}</span>}
          </p>
        )}
        {info && info.errors.length > 0 && (
          <ul className="small muted">
            {info.errors.slice(0, 10).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
        {fx.size > 0 && (
          <p className="small">
            {[...fx].map(([c, v]) => `${c}: ${price(v.rate)} (${v.date})`).join(" · ")}
          </p>
        )}
        {(auto.cpi || auto.ref) && (
          <p className="small">
            Do oprocentowania obligacji:
            {auto.cpi && ` inflacja GUS za ${auto.cpi.month.slice(5)}.${auto.cpi.month.slice(0, 4)}: ${price(auto.cpi.yoy)}%`}
            {auto.cpi && auto.ref && " ·"}
            {auto.ref && ` stopa referencyjna NBP ${price(auto.ref.rate)}% (od ${auto.ref.date})`}
          </p>
        )}
        <StatusForm action={refreshNow} submit="Odśwież teraz" />
      </section>

      <section className="panel">
        <h2>Benchmarki</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Indeksy do porównań na wykresie „Zwrot %”, na pulpicie i w alertach. Pobierane z Yahoo razem z kursami. Inflacja PL liczona jest z
          odczytów inflacji r/r GUS (te same dane co dla obligacji). Gdy indeks nie pobiera się, popraw jego symbol Yahoo.
        </p>
        <table>
          <thead>
            <tr>
              <th>Benchmark</th>
              <th>Źródło</th>
              <th>Waluta</th>
              <th>Historia</th>
            </tr>
          </thead>
          <tbody>
            {benches.map((b) => (
              <tr key={b.id}>
                <td>{b.name}</td>
                <td>
                  {b.kind === "cpi" ? (
                    <span className="muted">GUS, inflacja r/r{auto.cpi ? ` (ostatni odczyt ${auto.cpi.month})` : " (brak danych)"}</span>
                  ) : (
                    <StatusForm action={saveBenchmarkSymbolAction} submit="Zapisz" primary={false} className="inline-form">
                      <input type="hidden" name="id" value={b.id} />
                      Yahoo <input name="symbol" defaultValue={b.symbol ?? ""} style={{ width: 110 }} />
                    </StatusForm>
                  )}
                </td>
                <td>{b.currency}</td>
                <td className="muted small">
                  {b.kind === "cpi" ? (
                    "–"
                  ) : b.count ? (
                    <>
                      {b.first} – {b.last} ({b.count} sesji)
                      {b.count < 20 && (
                        <span className="chip warn" title="Yahoo zwraca dla tego symbolu tylko bieżący kurs, bez historii">
                          za krótka historia, sprawdź symbol
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="chip warn">brak, kliknij Odśwież teraz</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>Terminy raportów i dywidend GPW</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Z <a href="https://strefainwestorow.pl/dane/raporty/lista-publikacji-raportow-okresowych/all" target="_blank" rel="noopener noreferrer">listy zapowiedzianych raportów</a>{" "}
          (wszystkie zapowiedziane terminy) i <a href="https://strefainwestorow.pl/dane/dywidendy/lista-dywidend" target="_blank" rel="noopener noreferrer">listy dywidend</a> na
          strefainwestorow.pl. Pobierane raz w miesiącu (pierwsza niedziela) razem z kursami. Zapisywane są terminy wszystkich spółek, więc nowy instrument ma je od razu. Spółki dopasowywane po tickerze GPW (np. PKN.WA, PKN.PL).
        </p>
        {gpw ? (
          <p className="small">
            Ostatnio: {new Date(gpw.at).toLocaleString("pl-PL")} · raporty: {gpw.reports} · dywidendy: {gpw.dividends}
            {gpw.errors.length > 0 && <span className="neg"> · {gpw.errors.join("; ")}</span>}
          </p>
        ) : (
          <p className="small muted">Jeszcze nie pobierano.</p>
        )}
        <StatusForm action={syncGpwEventsAction} submit="Pobierz terminy teraz" primary={false} />
      </section>

      <section className="panel">
        <h2>Kopie zapasowe bazy</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Baza: <code>{DB_PATH}</code>. Kopie: <code>{BACKUP_DIR}</code>, codziennie po {hour}:00, trzymane przez{" "}
          {process.env.BACKUP_KEEP || 30} dni.
        </p>
        <StatusForm action={backupAction} submit="Zrób kopię teraz" primary={false} />
        {backups.length > 0 && (
          <ul className="small">
            {backups.slice(0, 10).map((b) => (
              <li key={b.name}>
                {b.name} <span className="muted">({Math.round(b.size / 1024)} KB)</span>
              </li>
            ))}
          </ul>
        )}
        {backups.length > 0 && (
          <>
            <h3>Przywróć z kopii</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              Zastępuje całą bazę wybraną kopią. Tuż przed przywróceniem powstaje kopia bieżącego stanu („przed-przywroceniem”), więc przywrócenie
              też da się cofnąć.
            </p>
            <StatusForm action={restoreBackupAction} className="grid" submit="Przywróć" primary={false}>
              <label>
                Kopia
                <select name="name" defaultValue={backups[0].name}>
                  {backups.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Wpisz PRZYWRÓĆ, żeby potwierdzić
                <input id="restore-confirm" name="confirm" autoComplete="off" required />
              </label>
            </StatusForm>
          </>
        )}
      </section>

      {process.env.ALLOW_DB_RESET === "true" && (
        <section className="panel">
          <h2>Czyszczenie bazy (tryb testowy)</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Usuwa wszystkie konta, instrumenty, transakcje, notowania i kursy. Przed czyszczeniem powstaje kopia bazy. Opcja jest widoczna, bo
            kontener ma ustawione <code>ALLOW_DB_RESET=true</code>; na kontenerze z prawdziwym portfelem tej zmiennej nie ustawiaj.
          </p>
          <StatusForm action={resetDatabase} className="grid" submit="Wyczyść bazę" primary={false}>
            <label>
              Wpisz WYCZYŚĆ, żeby potwierdzić
              <input id="reset-confirm" name="confirm" autoComplete="off" required />
            </label>
          </StatusForm>
        </section>
      )}

      {process.env.ALLOW_DB_RESET === "true" && (
        <section className="panel">
          <h2>Dane demo (tryb testowy)</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Czyści bazę i wczytuje fikcyjny portfel z lat 2023–2026 na prawdziwych instrumentach: konta XTB w PLN, USD i EUR, IKE, obligacje skarbowe i
            konto oszczędnościowe; spółki z GPW i USA, ETF-y; kupna, sprzedaże, dywidendy, wpłaty i wypłaty; splity (Nvidia, Dino, scalenie Amcor) w różnych jednostkach; trzy portfele modelowe, obserwowane i
            przykładowe alerty. Ceny transakcji to kursy zamknięcia z Yahoo z danego dnia, ilości i kwoty są zmyślone. Przed wczytaniem powstaje kopia
            bazy. Pobieranie notowań trwa kilkanaście sekund.
          </p>
          <StatusForm action={loadDemoAction} className="grid" submit="Wczytaj dane demo" primary={false}>
            <label>
              Wpisz DEMO, żeby potwierdzić
              <input id="demo-confirm" name="confirm" autoComplete="off" required />
            </label>
          </StatusForm>
        </section>
      )}

      <section className="panel">
        <h2>Eksport</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Wszystkie transakcje w CSV (średnik, przecinek dziesiętny), do otwarcia w Excelu.
        </p>
        <a className="btn" href="/api/export">
          Pobierz transakcje.csv
        </a>
      </section>
    </>
  );
}
