"use client";

import { useActionState } from "react";
import { commitXtb, previewXtb, type ImportPreview } from "@/app/actions";

const TX: Record<string, string> = { BUY: "Kupno", SELL: "Sprzedaż", DIVIDEND: "Dywidenda" };
const f = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 4 });

export default function ImportXtb({ accounts }: { accounts: string[] }) {
  const [preview, previewAction, loading] = useActionState<ImportPreview, FormData>(previewXtb, {});
  const [result, commitAction, saving] = useActionState<ImportPreview, FormData>(commitXtb, {});
  const fresh = preview.items?.filter((i) => !i.duplicate) ?? [];

  return (
    <>
      <form action={previewAction} className="grid panel">
        <label className="span-all">
          Plik z xStation (.xlsx lub .csv)
          <input id="file" name="file" type="file" accept=".xlsx,.csv" required />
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
          <select id="currency" name="currency" defaultValue="PLN">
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

      {result.ok && <div className="note ok">{result.ok}</div>}
      {result.error && <div className="note err">{result.error}</div>}

      {preview.items && !result.ok && (
        <section className="panel scroll">
          <div className="head">
            <h2 style={{ margin: 0 }}>
              Podgląd: {fresh.length} nowych transakcji
              {preview.items.length - fresh.length > 0 && <span className="muted"> ({preview.items.length - fresh.length} już w bazie)</span>}
            </h2>
            <form action={commitAction}>
              <input type="hidden" name="account" value={preview.account} />
              <input type="hidden" name="payload" value={JSON.stringify(fresh)} />
              <button className="primary" disabled={saving || fresh.length === 0}>
                {saving ? "Importuję…" : `Importuj ${fresh.length}`}
              </button>
            </form>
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
