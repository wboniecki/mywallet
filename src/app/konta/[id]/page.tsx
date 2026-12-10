import Link from "next/link";
import { notFound } from "next/navigation";
import AccountFields from "@/components/AccountFields";
import CashOpForm from "@/components/CashOpForm";
import ConfirmDelete from "@/components/ConfirmDelete";
import StatusForm from "@/components/StatusForm";
import TransactionsTable from "@/components/TransactionsTable";
import ValueChart from "@/components/ValueChart";
import { ACCOUNT_KIND_LABEL, money } from "@/lib/format";
import { computeCash } from "@/lib/portfolio";
import { valueSeries } from "@/lib/series";
import { benchSeries, chartBenches } from "@/lib/benchmarksSync";
import { latestFx, listAccounts, listInstruments, listTransactions, toAccount, toTx, today } from "@/lib/repo";
import { deleteAccount, deleteImported, saveAccount, setAccountBalance } from "../../actions";

export const dynamic = "force-dynamic";

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const accounts = listAccounts();
  const a = accounts.find((x) => x.id === id);
  if (!a) notFound();
  const all = listTransactions();
  const txs = all.filter((t) => t.account_id === id);
  const xtb = txs.filter((t) => t.source === "xtb").length;
  const fx = new Map([...latestFx()].map(([c, v]) => [c, v.rate]));
  const c = computeCash(all.map(toTx), [toAccount(a)], fx).find((x) => x.accountId === id);
  const series = valueSeries({ position: (acc) => acc === id, cash: (acc) => acc === id });

  return (
    <>
      <div className="head">
        <h1>
          {a.name}{" "}
          <span className="muted" style={{ fontWeight: 400 }}>
            {[a.broker, ACCOUNT_KIND_LABEL[a.kind] ?? a.kind, a.currency].filter(Boolean).join(" · ")}
          </span>
        </h1>
        <div className="actions">
          <Link className="btn" href={`/portfel?konto=${id}`}>
            Pozycje w portfelu
          </Link>
          {txs.length === 0 && <ConfirmDelete action={deleteAccount} id={id} label="Usuń konto" />}
        </div>
      </div>

      {c && (
        <section className="stats">
          <div className="stat">
            <div className="label">Gotówka</div>
            <div className={`value ${c.balance < 0 ? "neg" : ""}`}>{money(c.balance, c.currency)}</div>
            <div className="sub">
              {c.currency !== "PLN" && c.valuePln !== null ? `≈ ${money(c.valuePln)}` : "wolne środki"}
              {c.approx && <span className="chip warn">część operacji w innej walucie</span>}
            </div>
          </div>
        </section>
      )}

      {series.rows.length > 1 && <ValueChart rows={series.rows} note={series.note} benches={chartBenches(benchSeries())} />}

      <section className="panel scroll">
        <h2>Transakcje</h2>
        <TransactionsTable txs={txs} accounts={accounts} instruments={listInstruments()} hide={["konto"]} empty="Brak transakcji na tym koncie." />
      </section>

      {a.track_cash ? (
        <section className="panel">
          <h2>Ustaw saldo</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Wpisz aktualne saldo z banku. Aplikacja zapisze korektę o różnicę względem salda wyliczonego na ten dzień, więc historia zostaje.
          </p>
          <StatusForm action={setAccountBalance} className="grid" submit="Ustaw saldo">
            <input type="hidden" name="account_id" value={a.id} />
            <label>
              Saldo ({a.currency})
              <input id={`balance-${a.id}`} name="balance" inputMode="decimal" defaultValue={c ? String(c.balance).replace(".", ",") : ""} required />
            </label>
            <label>
              Na dzień
              <input id={`balance-date-${a.id}`} name="date" type="date" defaultValue={today()} required />
            </label>
          </StatusForm>
        </section>
      ) : null}

      {a.track_cash ? (
        <section className="panel">
          <h2>Wpłata, wypłata lub inna operacja gotówkowa</h2>
          <CashOpForm accounts={accounts} accountId={a.id} defaultDate={today()} />
        </section>
      ) : null}

      <section className="panel">
        <h2>Ustawienia konta</h2>
        <StatusForm action={saveAccount} className="grid" submit="Zapisz" primary={false}>
          <input type="hidden" name="id" value={a.id} />
          <AccountFields sfx={String(a.id)} a={a} />
        </StatusForm>
        {a.track_cash || xtb > 0 ? (
          <details style={{ marginTop: 12 }}>
            <summary className="muted">Usuń operacje z importu XTB ({xtb})</summary>
            <p className="small muted">
              Usuwa tylko operacje z importu na tym koncie, po wcześniejszej kopii bazy. Instrumenty (z poprawionymi symbolami), kursy i
              transakcje wpisane ręcznie zostają. Potem zaimportuj pliki z XTB ponownie.
            </p>
            <StatusForm action={deleteImported} className="grid" submit="Usuń operacje z importu" primary={false}>
              <input type="hidden" name="account_id" value={a.id} />
              <label>
                Wpisz nazwę konta, żeby potwierdzić
                <input id={`confirm-${a.id}`} name="confirm" autoComplete="off" placeholder={a.name} required />
              </label>
            </StatusForm>
          </details>
        ) : null}
      </section>
    </>
  );
}
