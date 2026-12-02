import Link from "next/link";
import { TX_LABEL, money, price, qty } from "@/lib/format";
import { cashEffect } from "@/lib/portfolio";
import { listAccounts, listInstruments, listTransactions, toTx } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default function TransactionsPage() {
  const txs = listTransactions();
  const acc = new Map(listAccounts().map((a) => [a.id, a.name]));
  const inst = new Map(listInstruments().map((i) => [i.id, i]));
  return (
    <>
      <div className="head">
        <h1>Transakcje</h1>
        <div className="actions">
          <a className="btn" href="/api/export">
            Eksport CSV
          </a>
          <Link className="btn primary" href="/transakcje/nowa">
            Dodaj transakcję
          </Link>
        </div>
      </div>
      <section className="panel scroll">
        {txs.length === 0 ? (
          <div className="empty">Brak transakcji. Dodaj pierwszą albo zaimportuj historię z XTB.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Data</th>
                <th>Rodzaj</th>
                <th>Instrument</th>
                <th>Konto</th>
                <th className="n">Ilość</th>
                <th className="n">Cena</th>
                <th className="n">Prowizja / podatek</th>
                <th className="n">Kwota</th>
                <th className="n">Kurs NBP</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {txs.map((t) => {
                const trade = t.instrument_id !== null;
                const total = trade && t.type !== "DIVIDEND" ? t.quantity * t.price + (t.type === "BUY" ? t.fee : -t.fee) : cashEffect(toTx(t));
                return (
                  <tr key={t.id}>
                    <td className="num">{t.trade_date}</td>
                    <td>
                      {TX_LABEL[t.type]}
                      {t.source !== "manual" && <span className="chip">{t.source}</span>}
                    </td>
                    <td className="sym">{t.instrument_id !== null ? inst.get(t.instrument_id)?.symbol : <span className="muted">gotówka</span>}</td>
                    <td className="muted">{acc.get(t.account_id)}</td>
                    <td className="n">{t.quantity ? qty(t.quantity) : ""}</td>
                    <td className="n">{trade && t.type !== "DIVIDEND" ? price(t.price) : ""}</td>
                    <td className="n">{t.type === "DIVIDEND" ? (t.tax ? money(t.tax, t.currency) : "") : t.fee ? money(t.fee, t.currency) : ""}</td>
                    <td className="n">{money(total, t.currency)}</td>
                    <td className="n muted">
                      {t.currency === "PLN" || !trade ? "" : t.fx_rate ? price(t.fx_rate) : <span className="chip warn">brak</span>}
                    </td>
                    <td>
                      <Link href={`/transakcje/${t.id}`}>Edytuj</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
