import StatusForm from "@/components/StatusForm";
import { BACKUP_DIR, listBackups } from "@/lib/backup";
import { DB_PATH, getSetting } from "@/lib/db";
import { price } from "@/lib/format";
import { latestFx } from "@/lib/repo";
import { priceHistoryStart } from "@/lib/series";
import { autoSourcesStatus } from "@/lib/bondAutoSync";
import { backupAction, refreshNow, resetDatabase } from "../actions";

export const dynamic = "force-dynamic";

export default function DataPage() {
  const last = getSetting("last_refresh");
  const info = last ? (JSON.parse(last) as { at: string; quotes: number; errors: string[] }) : null;
  const fx = latestFx();
  const historyStart = priceHistoryStart();
  const auto = autoSourcesStatus();
  const backups = listBackups();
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
        <h2>Kopie zapasowe bazy</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Baza: <code>{DB_PATH}</code>. Kopie: <code>{BACKUP_DIR}</code>, codziennie po {hour}:00, trzymane przez{" "}
          {process.env.BACKUP_KEEP || 30} dni. Aby przywrócić, zatrzymaj kontener i podmień plik bazy na wybraną kopię.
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
