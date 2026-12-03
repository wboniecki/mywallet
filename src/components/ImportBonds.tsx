"use client";

import { startTransition, useActionState, useState } from "react";
import { commitBonds, previewBonds, type BondPreview } from "@/app/actions";

export default function ImportBonds({ accounts }: { accounts: string[] }) {
  const [preview, previewAction, loading] = useActionState<BondPreview, FormData>(previewBonds, {});
  const [result, commitAction, saving] = useActionState<BondPreview, FormData>(commitBonds, {});
  const [resultFor, setResultFor] = useState<BondPreview | null>(null);
  const shown = resultFor === preview ? result : {};
  const fresh = preview.lots?.filter((l) => !l.duplicate) ?? [];
  const total = fresh.reduce((s, l) => s + l.quantity, 0);
  const [saveValues, setSaveValues] = useState(true);
  const hasValues = Boolean(preview.asOf) && (preview.lots ?? []).some((l) => l.value !== undefined);
  const sumValues = (preview.lots ?? []).reduce((s, l) => s + (l.value ?? 0), 0);

  const commit = () => {
    const fd = new FormData();
    fd.set("account", preview.account ?? "");
    fd.set("payload", JSON.stringify(fresh));
    fd.set("all", JSON.stringify(preview.lots ?? []));
    fd.set("as_of", preview.asOf ?? "");
    fd.set("save_values", saveValues ? "1" : "");
    setResultFor(preview);
    startTransition(() => commitAction(fd));
  };

  return (
    <>
      <form
        className="grid panel"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => previewAction(fd));
        }}
      >
        <label>
          Konto
          <input id="account" name="account" list="bond-accounts" defaultValue={accounts.find((a) => /oblig/i.test(a)) ?? "Obligacje Pekao"} required />
          <datalist id="bond-accounts">
            {accounts.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label>
          Wyciąg w PDF
          <input id="file" name="file" type="file" accept=".pdf,application/pdf" />
        </label>
        <label className="span-all">
          albo tekst wyciągu (otwórz PDF, zaznacz wszystko Ctrl+A, skopiuj i wklej tutaj)
          <textarea id="text" name="text" rows={6} placeholder={"EDO0335  50  5 000,00 zł  15.03.2035\nCOI1128  12  1 200,00 zł  02.11.2028"} />
        </label>
        <div className="actions span-all">
          <button className="primary" disabled={loading}>
            {loading ? "Czytam…" : "Pokaż podgląd"}
          </button>
          {preview.error && <span className="note err">{preview.error}</span>}
        </div>
      </form>

      {preview.lots && (
        <section className="panel scroll">
          <h2>Podgląd: {preview.account}</h2>
          {preview.errors && preview.errors.length > 0 && (
            <div className="note warn" style={{ marginBottom: 12 }}>
              Nie udało się odczytać {preview.errors.length} poz.:
              <ul style={{ margin: "6px 0 0" }}>
                {preview.errors.map((e, i) => (
                  <li key={i}>
                    <strong>{e.series}</strong>: {e.reason} <span className="small">({e.text})</span>
                  </li>
                ))}
              </ul>
              Możesz poprawić tekst powyżej (seria, liczba sztuk, data wykupu) i pokazać podgląd jeszcze raz.
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th>Seria</th>
                <th className="n">Liczba</th>
                <th className="n">Nominał</th>
                <th>Data wykupu</th>
                <th>Data zakupu (wyliczona)</th>
                <th className="n">Wartość z wyciągu</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {preview.lots.map((l, i) => (
                <tr key={i} className={l.duplicate ? "muted" : ""}>
                  <td className="sym">{l.series}</td>
                  <td className="n">{l.quantity.toLocaleString("pl-PL")}</td>
                  <td className="n">{(l.quantity * 100).toLocaleString("pl-PL", { style: "currency", currency: "PLN" })}</td>
                  <td className="num">{l.maturity}</td>
                  <td className="num">{l.purchaseDate}</td>
                  <td className="n">{l.value !== undefined ? l.value.toLocaleString("pl-PL", { style: "currency", currency: "PLN" }) : ""}</td>
                  <td>
                    {l.duplicate && <span className="chip">już jest</span>}
                    {l.warning && <span className="chip warn">{l.warning}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {hasValues && (
            <label className="check" style={{ marginTop: 12, color: "var(--fg)" }}>
              <input type="checkbox" checked={saveValues} onChange={(e) => setSaveValues(e.target.checked)} />
              <span>
                Zapisz wycenę z wyciągu na dzień {preview.asOf} (razem {sumValues.toLocaleString("pl-PL", { style: "currency", currency: "PLN" })}) jako
                kurs serii.{" "}
                <span className="muted small">
                  Zastępuje szacunek z oprocentowania; usuniesz ją na stronie serii, gdy wpiszesz oprocentowanie albo wgrasz nowszy wyciąg.
                </span>
              </span>
            </label>
          )}
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="primary" type="button" onClick={commit} disabled={saving || (fresh.length === 0 && !(hasValues && saveValues))}>
              {saving
                ? "Zapisuję…"
                : fresh.length
                  ? `Dodaj ${fresh.length} partii (${total.toLocaleString("pl-PL")} szt.)`
                  : "Zaktualizuj tylko wycenę"}
            </button>
            {shown.ok && <span className="note ok">{shown.ok}</span>}
            {shown.error && <span className="note err">{shown.error}</span>}
          </div>
        </section>
      )}
    </>
  );
}
