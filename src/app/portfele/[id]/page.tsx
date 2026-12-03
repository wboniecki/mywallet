import Link from "next/link";
import { notFound } from "next/navigation";
import ConfirmDelete from "@/components/ConfirmDelete";
import PositionPicker, { PickItem } from "@/components/PositionPicker";
import StatusForm from "@/components/StatusForm";
import { qty } from "@/lib/format";
import { computePositions } from "@/lib/portfolio";
import { money } from "@/lib/format";
import { computeCash } from "@/lib/portfolio";
import { listAccounts, listInstruments, listPortfolios, loadPortfolioInput, portfolioCash, portfolioItems, positionKey } from "@/lib/repo";
import { deletePortfolio, savePortfolio, savePortfolioItems } from "../../actions";

export const dynamic = "force-dynamic";

export default async function PortfolioEditPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const p = listPortfolios().find((x) => x.id === id);
  if (!p) notFound();
  const selected = portfolioItems().get(id) ?? new Set<string>();
  const accounts = listAccounts();
  const acc = new Map(accounts.map((a) => [a.id, a.name]));
  const input = loadPortfolioInput();
  const cashSel = portfolioCash().get(id) ?? new Set<number>();
  const balances = new Map(computeCash(input.transactions, input.accounts ?? [], input.fxNow).map((c) => [c.accountId, c]));
  const cashAccounts = accounts.filter((a) => a.track_cash);
  const inst = new Map(listInstruments().map((i) => [i.id, i]));
  const positions = new Map(computePositions(input).map((x) => [positionKey(x.accountId, x.instrumentId), x]));
  // pozycje z transakcjami oraz przypisane wcześniej (np. po usunięciu importu, przed ponownym)
  const keys = new Set([...positions.keys(), ...selected]);
  const items: PickItem[] = [...keys]
    .map((k) => {
      const [a, i] = k.split(":").map(Number);
      const pos = positions.get(k);
      const ins = inst.get(i);
      return {
        key: k,
        symbol: ins?.symbol ?? "?",
        name: ins?.name ?? "",
        account: acc.get(a) ?? "?",
        qty: pos ? qty(pos.quantity) : "",
        open: (pos?.quantity ?? 0) > 0,
        checked: selected.has(k),
      };
    })
    .sort((x, y) => x.symbol.localeCompare(y.symbol, "pl") || x.account.localeCompare(y.account, "pl"));

  return (
    <>
      <div className="head">
        <h1>{p.name}</h1>
        <div className="actions">
          <Link className="btn primary" href={`/?portfel=${id}`}>
            Pokaż wyniki
          </Link>
          <ConfirmDelete action={deletePortfolio} id={id} label="Usuń portfel" />
        </div>
      </div>

      <section className="panel">
        <h2>Pozycje w portfelu</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Zaznacz instrumenty na kontach, które należą do tego portfela (ten sam instrument na różnych kontach to osobne pozycje), a pod
          listą konta, których gotówka też się do niego wlicza.
        </p>
        <StatusForm action={savePortfolioItems} className="grid" submit="Zapisz skład">
          <input type="hidden" name="id" value={id} />
          <PositionPicker items={items} />
          {cashAccounts.length > 0 && (
            <fieldset className="span-all" style={{ border: "1px dashed var(--line)", borderRadius: 8, padding: 12, margin: 0 }}>
              <legend className="small muted">Gotówka na kontach (całe saldo konta)</legend>
              <div style={{ display: "grid", gap: 6 }}>
                {cashAccounts.map((a) => {
                  const b = balances.get(a.id);
                  return (
                    <label key={a.id} className="check" style={{ color: "var(--fg)" }}>
                      <input type="checkbox" name="cash" value={a.id} defaultChecked={cashSel.has(a.id)} />
                      <span>
                        {a.name} <span className="muted small">{b ? money(b.balance, b.currency) : ""}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
        </StatusForm>
      </section>

      <section className="panel">
        <h2>Nazwa</h2>
        <StatusForm action={savePortfolio} className="grid" submit="Zmień nazwę" primary={false}>
          <input type="hidden" name="id" value={id} />
          <label>
            Nazwa
            <input id="name" name="name" defaultValue={p.name} required />
          </label>
        </StatusForm>
      </section>
    </>
  );
}
