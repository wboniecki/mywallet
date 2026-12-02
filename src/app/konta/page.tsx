import CashOpForm from "@/components/CashOpForm";
import ConfirmDelete from "@/components/ConfirmDelete";
import StatusForm from "@/components/StatusForm";
import { getDb } from "@/lib/db";
import { ACCOUNT_KIND_LABEL, CURRENCIES, money } from "@/lib/format";
import { computeCash } from "@/lib/portfolio";
import { latestFx, listAccounts, listTransactions, toAccount, toTx, today } from "@/lib/repo";
import { deleteAccount, deleteImported, saveAccount } from "../actions";

export const dynamic = "force-dynamic";

function KindSelect({ id, value }: { id: string; value?: string }) {
  return (
    <select id={id} name="kind" defaultValue={value ?? "ZWYKLE"}>
      {Object.entries(ACCOUNT_KIND_LABEL).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}

function AccountFields({ sfx, a }: { sfx: string; a?: { name: string; broker: string | null; kind: string; currency: string; track_cash: number } }) {
  return (
    <>
      <label>
        Nazwa
        <input id={`name-${sfx}`} name="name" defaultValue={a?.name} placeholder="np. XTB_PLN, IKE XTB, Obligacje PKO" required />
      </label>
      <label>
        Broker / bank
        <input id={`broker-${sfx}`} name="broker" defaultValue={a?.broker ?? ""} />
      </label>
      <label>
        Typ
        <KindSelect id={`kind-${sfx}`} value={a?.kind} />
      </label>
      <label>
        Waluta konta
        <select id={`currency-${sfx}`} name="currency" defaultValue={a?.currency ?? "PLN"}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="check span-all">
        <input id={`track-${sfx}`} type="checkbox" name="track_cash" defaultChecked={Boolean(a?.track_cash)} /> Śledź wolne środki (saldo gotówki
        z wpłat, wypłat, kupna, sprzedaży i dywidend wliczane do wartości portfela)
      </label>
    </>
  );
}

export default function AccountsPage() {
  const accounts = listAccounts();
  const db = getDb();
  const counts = new Map(
    (
      db.prepare("SELECT account_id, COUNT(*) AS n, SUM(source = 'xtb') AS xtb FROM transactions GROUP BY account_id").all() as {
        account_id: number;
        n: number;
        xtb: number;
      }[]
    ).map((r) => [r.account_id, r]),
  );
  const fx = new Map([...latestFx()].map(([c, v]) => [c, v.rate]));
  const cash = new Map(computeCash(listTransactions().map(toTx), accounts.map(toAccount), fx).map((c) => [c.accountId, c]));
  return (
    <>
      <h1>Konta</h1>
      <p className="muted" style={{ margin: 0 }}>
        Konto to miejsce, gdzie trzymasz papiery i gotówkę: rachunek walutowy w XTB (np. XTB_PLN, XTB_USD), IKE, rejestr obligacji. Import z XTB
        zakłada konto dla każdej waluty sam.
      </p>
      {accounts.map((a) => {
        const c = cash.get(a.id);
        const n = counts.get(a.id);
        return (
          <section className="panel" key={a.id}>
            <div className="head">
              <h2 style={{ margin: 0 }}>{a.name}</h2>
              {c && (
                <div className="n">
                  Gotówka: <strong className={c.balance < 0 ? "neg" : ""}>{money(c.balance, c.currency)}</strong>
                  {c.currency !== "PLN" && c.valuePln !== null && <span className="muted small"> ≈ {money(c.valuePln)}</span>}
                  {c.approx && <span className="chip warn">część operacji w innej walucie</span>}
                </div>
              )}
            </div>
            <StatusForm action={saveAccount} className="grid" submit="Zapisz" primary={false}>
              <input type="hidden" name="id" value={a.id} />
              <AccountFields sfx={String(a.id)} a={a} />
              <div className="muted small">
                Transakcji: {n?.n ?? 0}
                {!n?.n && (
                  <>
                    {" · "}
                    <ConfirmDelete action={deleteAccount} id={a.id} />
                  </>
                )}
              </div>
            </StatusForm>
            {a.track_cash ? (
              <details style={{ marginTop: 12 }}>
                <summary className="muted">Dodaj wpłatę, wypłatę lub inną operację gotówkową</summary>
                <CashOpForm accounts={accounts} accountId={a.id} defaultDate={today()} />
              </details>
            ) : null}
            {a.track_cash || (n?.xtb ?? 0) > 0 ? (
              <details style={{ marginTop: 12 }}>
                <summary className="muted">Usuń operacje z importu XTB ({n?.xtb ?? 0})</summary>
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
        );
      })}
      <section className="panel">
        <h2>Nowe konto</h2>
        <StatusForm action={saveAccount} className="grid" submit="Dodaj konto">
          <AccountFields sfx="new" />
        </StatusForm>
      </section>
    </>
  );
}
