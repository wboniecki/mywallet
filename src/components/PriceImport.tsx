"use client";

import { useState, useTransition } from "react";
import type { PriceImportState } from "@/app/actions";
import { IMPORT_SOURCES, ImportSource } from "@/lib/priceImport";

const num = (n: number) => n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const KIND = { add: "nowy", replace: "zmiana", delete: "usunięcie (brak sesji)" } as const;

/** Ponowne pobranie kursów z wybranego okresu: najpierw podgląd zmian, zapis dopiero po zatwierdzeniu. */
export default function PriceImport({
  id,
  sources,
  suspect,
  today,
  preview,
  commit,
}: {
  id: number;
  /** dostępne źródła, pierwsze jest domyślne */
  sources: ImportSource[];
  suspect: { from: string; to: string } | null;
  today: string;
  preview: (s: PriceImportState, fd: FormData) => Promise<PriceImportState>;
  commit: (id: number, p: NonNullable<PriceImportState["preview"]>) => Promise<PriceImportState>;
}) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<ImportSource>(sources[0]);
  const [from, setFrom] = useState(suspect?.from ?? "");
  const [to, setTo] = useState(suspect?.to ?? "");
  const [overwrite, setOverwrite] = useState(false);
  const [state, setState] = useState<PriceImportState>({});
  const [pending, start] = useTransition();
  const p = state.preview;
  // zmiana ustawień unieważnia podgląd
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setState({});
  };
  const run = (job: () => Promise<PriceImportState>) =>
    start(async () => {
      try {
        setState(await job());
      } catch {
        setState({ error: "Coś poszło nie tak. Spróbuj ponownie." });
      }
    });

  return (
    <section className="panel" id="import-kursow">
      <div className="chart-head">
        <h2 style={{ margin: 0 }}>Pobierz kursy ponownie</h2>
        <button type="button" className="small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Zwiń" : "Rozwiń"}
        </button>
      </div>
      {open && (
        <>
          <p className="muted small">
            Gdy dostawca podawał błędne kursy albo miał przerwę. Domyślnie uzupełniane są tylko dni bez kursu i z kursem powtarzanym ponad 7 dni.
            Kurs wpisany ręcznie nigdy się nie zmienia. Przed zapisem zobaczysz podgląd.
            {suspect && ` Podpowiedziany okres wygląda na przerwę w danych (${suspect.from} – ${suspect.to}).`}
          </p>
          <form
            className="alert-rule-form"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              run(() => preview({}, fd));
            }}
          >
            <input type="hidden" name="id" value={id} />
            <label>
              Źródło
              <select name="source" value={source} onChange={(e) => change(setSource)(e.target.value as ImportSource)} disabled={pending}>
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {IMPORT_SOURCES[s]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Od
              <input type="date" name="from" required max={today} value={from} onChange={(e) => change(setFrom)(e.target.value)} disabled={pending} />
            </label>
            <label>
              Do
              <input type="date" name="to" required max={today} value={to} onChange={(e) => change(setTo)(e.target.value)} disabled={pending} />
            </label>
            <label className="check">
              <input type="checkbox" name="overwrite" checked={overwrite} onChange={(e) => change(setOverwrite)(e.target.checked)} disabled={pending} />{" "}
              nadpisz też pozostałe dni w okresie
            </label>
            <div className="actions">
              <button disabled={pending}>{pending && !p ? "Pobieram…" : "Pokaż podgląd"}</button>
            </div>
          </form>
          {p && (
            <div style={{ marginTop: 12 }}>
              <p className="small">
                Źródło: <b>{p.found}</b>. Do zmiany: <b>{p.plan.changes.length}</b>.
                {p.plan.keptDifferent > 0 && ` Inny kurs niż w źródle, bez zmian: ${p.plan.keptDifferent}.`}
                {p.plan.keptManual > 0 && ` Wpisane ręcznie, bez zmian: ${p.plan.keptManual}.`}
              </p>
              {p.warning && <p className="note warn">{p.warning}</p>}
              {p.plan.changes.length === 0 ? (
                <p className="muted small">Nie ma nic do uzupełnienia w tym okresie.</p>
              ) : (
                <>
                  <div className="scroll" style={{ maxHeight: 360, overflowY: "auto" }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Data</th>
                          <th>Zmiana</th>
                          <th className="n">Zapisany ({p.currency})</th>
                          <th className="n">Ze źródła ({p.currency})</th>
                          <th className="n">Różnica</th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.plan.changes.map((c) => (
                          <tr key={c.date}>
                            <td>{c.date}</td>
                            <td className="muted">{KIND[c.kind]}</td>
                            <td className="n">{c.old === null ? "–" : num(c.old)}</td>
                            <td className="n">{c.next === null ? "–" : num(c.next)}</td>
                            <td className="n">
                              {c.old !== null && c.next !== null
                                ? `${((c.next / c.old - 1) * 100).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" })}%`
                                : "–"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="actions" style={{ marginTop: 12 }}>
                    <button type="button" className="primary" disabled={pending} onClick={() => run(() => commit(id, p))}>
                      {pending ? "Chwileczkę…" : `Zapisz zmiany (${p.plan.changes.length})`}
                    </button>
                    <button type="button" disabled={pending} onClick={() => setState({})}>
                      Anuluj
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {state.ok && <p className="note ok">{state.ok}</p>}
          {state.error && <p className="note err">{state.error}</p>}
        </>
      )}
    </section>
  );
}
