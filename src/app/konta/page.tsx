import Link from "next/link";
import AccountFields from "@/components/AccountFields";
import StatusForm from "@/components/StatusForm";
import { getDb } from "@/lib/db";
import { ACCOUNT_KIND_LABEL, money } from "@/lib/format";
import { computeCash } from "@/lib/portfolio";
import { latestFx, listAccounts, listTransactions, toAccount, toTx } from "@/lib/repo";
import { saveAccount } from "../actions";

export const dynamic = "force-dynamic";

export default function AccountsPage() {
  const accounts = listAccounts();
  const db = getDb();
  const counts = new Map(
    (db.prepare("SELECT account_id, COUNT(*) AS n FROM transactions GROUP BY account_id").all() as { account_id: number; n: number }[]).map((r) => [
      r.account_id,
      r.n,
    ]),
  );
  const fx = new Map([...latestFx()].map(([c, v]) => [c, v.rate]));
  const cash = new Map(computeCash(listTransactions().map(toTx), accounts.map(toAccount), fx).map((c) => [c.accountId, c]));
  return (
    <>
      <h1>Konta</h1>
      <p className="muted" style={{ margin: 0 }}>
        Konto to miejsce, gdzie trzymasz papiery i gotówkę: rachunek walutowy w XTB (np. XTB_PLN, XTB_USD), IKE, rejestr obligacji. Import z XTB
        zakłada konto dla każdej waluty sam. Kliknij konto, żeby zobaczyć jego transakcje i ustawienia.
      </p>
      {accounts.length > 0 && (
        <section className="panel scroll">
          <table>
            <thead>
              <tr>
                <th>Konto</th>
                <th>Broker / bank</th>
                <th>Typ</th>
                <th>Waluta</th>
                <th className="n">Gotówka</th>
                <th className="n">Transakcji</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const c = cash.get(a.id);
                return (
                  <tr key={a.id}>
                    <td>
                      <Link className="sym" href={`/konta/${a.id}`}>
                        {a.name}
                      </Link>
                    </td>
                    <td className="muted">{a.broker}</td>
                    <td>{ACCOUNT_KIND_LABEL[a.kind] ?? a.kind}</td>
                    <td>{a.currency}</td>
                    <td className={`n ${c && c.balance < 0 ? "neg" : ""}`}>
                      {c ? money(c.balance, c.currency) : <span className="muted">nie śledzona</span>}
                      {c?.approx && <span className="chip warn">przybliżona</span>}
                    </td>
                    <td className="n">{counts.get(a.id) ?? 0}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <section className="panel">
        <h2>Nowe konto</h2>
        <StatusForm action={saveAccount} className="grid" submit="Dodaj konto">
          <AccountFields sfx="new" />
        </StatusForm>
      </section>
    </>
  );
}
