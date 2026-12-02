import ConfirmDelete from "@/components/ConfirmDelete";
import StatusForm from "@/components/StatusForm";
import { getDb } from "@/lib/db";
import { ACCOUNT_KIND_LABEL } from "@/lib/format";
import { listAccounts } from "@/lib/repo";
import { deleteAccount, saveAccount } from "../actions";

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

export default function AccountsPage() {
  const accounts = listAccounts();
  const counts = new Map(
    (getDb().prepare("SELECT account_id, COUNT(*) AS n FROM transactions GROUP BY account_id").all() as { account_id: number; n: number }[]).map(
      (r) => [r.account_id, r.n],
    ),
  );
  return (
    <>
      <h1>Konta</h1>
      <p className="muted" style={{ margin: 0 }}>
        Konto to miejsce, gdzie trzymasz papiery: rachunek w XTB, IKE, rejestr obligacji w PKO. Nowe konto powstaje też automatycznie przy
        transakcji.
      </p>
      {accounts.map((a) => (
        <section className="panel" key={a.id}>
          <StatusForm action={saveAccount} className="grid" submit="Zapisz" primary={false}>
            <input type="hidden" name="id" value={a.id} />
            <label>
              Nazwa
              <input id={`name-${a.id}`} name="name" defaultValue={a.name} required />
            </label>
            <label>
              Broker / bank
              <input id={`broker-${a.id}`} name="broker" defaultValue={a.broker ?? ""} />
            </label>
            <label>
              Typ
              <KindSelect id={`kind-${a.id}`} value={a.kind} />
            </label>
            <div className="muted small">
              Transakcji: {counts.get(a.id) ?? 0}
              {!counts.get(a.id) && (
                <>
                  {" · "}
                  <ConfirmDelete action={deleteAccount} id={a.id} />
                </>
              )}
            </div>
          </StatusForm>
        </section>
      ))}
      <section className="panel">
        <h2>Nowe konto</h2>
        <StatusForm action={saveAccount} className="grid" submit="Dodaj konto">
          <label>
            Nazwa
            <input id="name-new" name="name" placeholder="np. XTB, IKE XTB, Obligacje PKO" required />
          </label>
          <label>
            Broker / bank
            <input id="broker-new" name="broker" />
          </label>
          <label>
            Typ
            <KindSelect id="kind-new" />
          </label>
        </StatusForm>
      </section>
    </>
  );
}
