import StatusForm from "@/components/StatusForm";
import { BACKUP_DIR, listBackups } from "@/lib/backup";
import { DB_PATH, getSetting } from "@/lib/db";
import { price } from "@/lib/format";
import { latestFx } from "@/lib/repo";
import { backupAction, refreshNow } from "../actions";

export const dynamic = "force-dynamic";

export default function DataPage() {
  const last = getSetting("last_refresh");
  const info = last ? (JSON.parse(last) as { at: string; quotes: number; errors: string[] }) : null;
  const fx = latestFx();
  const backups = listBackups();
  const hour = process.env.DAILY_JOB_HOUR || "18";
  return (
    <>
      <h1>Kursy i kopie</h1>
      <section className="panel">
        <h2>Notowania i kursy walut</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Odświeżane automatycznie codziennie po {hour}:00. Notowania z Yahoo Finance, kursy walut ze średnich NBP. Kurs wpisany ręcznie nie jest
          nadpisywany.
        </p>
        {info && (
          <p className="small">
            Ostatnio: {new Date(info.at).toLocaleString("pl-PL")}, notowań: {info.quotes}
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
