"use client";

import { startTransition, useActionState, useState } from "react";
import { commitXtb, previewXtb, type ImportPreview } from "@/app/actions";

const TX: Record<string, string> = { BUY: "Kupno", SELL: "Sprzedaż", DIVIDEND: "Dywidenda" };
const f = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 4 });
const f2 = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 6 });

export default function ImportXtb({ accounts }: { accounts: string[] }) {
  const [preview, previewAction, loading] = useActionState<ImportPreview, FormData>(previewXtb, {});
  const [result, commitAction, saving] = useActionState<ImportPreview, FormData>(commitXtb, {});
  const fresh = preview.items?.filter((i) => !i.duplicate) ?? [];
  // wynik importu dotyczy konkretnego podglądu; nowy podgląd chowa stary komunikat
  const [resultFor, setResultFor] = useState<ImportPreview | null>(null);
  const shown = resultFor === preview ? result : {};

  const commit = () => {
    // dane do zapisu budujemy ze stanu podglądu, a nie z ukrytego pola formularza
    const fd = new FormData();
    fd.set("account", preview.account ?? "");
    fd.set("payload", JSON.stringify(fresh));
    setResultFor(preview);
    startTransition(() => commitAction(fd));
  };

  return (
    <>
      <form
        className="grid panel"
        onSubmit={(e) => {
          // bez automatycznego czyszczenia formularza przez React (wybrane pliki zostają)
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => previewAction(fd));
        }}
      >
        <label className="span-all">
          Pliki z xStation (.xlsx, po jednym na rachunek walutowy, można zaznaczyć kilka naraz)
          <input id="file" name="file" type="file" accept=".xlsx,.csv" multiple required />
        </label>
        <label>
          Konto w aplikacji
          <input id="account" name="account" list="accounts" defaultValue={accounts.find((a) => /xtb/i.test(a)) ?? "XTB"} required />
          <datalist id="accounts">
            {accounts.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label>
          Waluta rachunku XTB
          <select id="currency" name="currency" defaultValue="auto">
            <option value="auto">Wykryj z pliku</option>
            {["PLN", "USD", "EUR"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <div className="actions span-all">
          <button className="primary" disabled={loading}>
            {loading ? "Czytam plik…" : "Pokaż podgląd"}
          </button>
          {preview.error && <span className="note err">{preview.error}</span>}
        </div>
      </form>

      {shown.ok && <div className="note ok">{shown.ok}</div>}
      {shown.error && <div className="note err">{shown.error}</div>}

      {preview.files && !shown.ok && (
        <section className="panel">
          <h2>Pliki i zgodność z XTB</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {preview.files.map((f) => (
              <li key={f.name}>
                <strong>{f.name}</strong>: rachunek {f.currency}, {f.items} operacji.{" "}
                {f.mismatches === null ? (
                  <span className="muted">Brak arkusza otwartych pozycji, nie sprawdzono zgodności.</span>
                ) : f.mismatches.length === 0 ? (
                  <span className="pos">Stan po imporcie zgadza się z otwartymi pozycjami w XTB.</span>
                ) : (
                  <span className="neg">
                    Różnice w liczbie sztuk:{" "}
                    {f.mismatches.map((m) => `${m.symbol} (import ${f2(m.imported)}, XTB ${f2(m.xtb)})`).join(", ")}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {preview.manualOnAccount && preview.manualOnAccount.length > 0 && (
            <p className="note warn" style={{ marginBottom: 0 }}>
              Na koncie „{preview.account}” są już transakcje wpisane ręcznie:{" "}
              {preview.manualOnAccount.map((m) => `${m.symbol} (${m.count})`).join(", ")}. Jeśli dotyczą tych samych zakupów co import, usuń je w
              zakładce Transakcje, żeby się nie zdublowały. Import zapisuje spółki z GPW z końcówką .PL (np. XTB.PL).
            </p>
          )}
        </section>
      )}

      {preview.items && !shown.ok && (
        <section className="panel scroll">
          <div className="head">
            <h2 style={{ margin: 0 }}>
              Podgląd: {fresh.length} nowych transakcji
              {preview.items.length - fresh.length > 0 && <span className="muted"> ({preview.items.length - fresh.length} już w bazie)</span>}
            </h2>
            <button type="button" className="primary" onClick={commit} disabled={saving || fresh.length === 0}>
              {saving ? "Importuję…" : `Importuj ${fresh.length}`}
            </button>
          </div>
          <table style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Data</th>
                <th>Rodzaj</th>
                <th>Symbol</th>
                <th className="n">Ilość</th>
                <th className="n">Cena</th>
                <th className="n">Prowizja</th>
                <th className="n">Kwota / podatek</th>
                <th>Notowania</th>
              </tr>
            </thead>
            <tbody>
              {preview.items.map((i) => (
                <tr key={i.externalId} style={i.duplicate ? { opacity: 0.45 } : undefined}>
                  <td className="num">{i.date}</td>
                  <td>
                    {TX[i.type]}
                    {i.duplicate && <span className="chip">już jest</span>}
                  </td>
                  <td className="sym">
                    {i.symbol}
                    {i.newInstrument && <span className="chip">nowy</span>}
                  </td>
                  <td className="n">{i.quantity ? f(i.quantity) : ""}</td>
                  <td className="n">{i.price ? f(i.price) : ""}</td>
                  <td className="n">{i.fee ? f(i.fee) : ""}</td>
                  <td className="n">{i.amount !== null ? `${f(i.amount)} / ${f(i.tax)}` : ""}</td>
                  <td className="muted">{i.quoteSymbol}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.skipped && preview.skipped.length > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary className="muted">Pominięte wiersze ({preview.skipped.length})</summary>
              <table>
                <tbody>
                  {preview.skipped.map((s, k) => (
                    <tr key={k}>
                      <td className="num">{s.date}</td>
                      <td>{s.type}</td>
                      <td>{s.symbol}</td>
                      <td className="n">{f(s.amount)}</td>
                      <td className="muted">{s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </section>
      )}
    </>
  );
}
