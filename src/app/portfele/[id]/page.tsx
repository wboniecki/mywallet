import Link from "next/link";
import { notFound } from "next/navigation";
import ConfirmDelete from "@/components/ConfirmDelete";
import PositionPicker, { PickItem } from "@/components/PositionPicker";
import StatusForm from "@/components/StatusForm";
import { qty } from "@/lib/format";
import { computePositions } from "@/lib/portfolio";
import { listAccounts, listInstruments, listPortfolios, loadPortfolioInput, portfolioItems, positionKey } from "@/lib/repo";
import { deletePortfolio, savePortfolio, savePortfolioItems } from "../../actions";

export const dynamic = "force-dynamic";

export default async function PortfolioEditPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const p = listPortfolios().find((x) => x.id === id);
  if (!p) notFound();
  const selected = portfolioItems().get(id) ?? new Set<string>();
  const acc = new Map(listAccounts().map((a) => [a.id, a.name]));
  const inst = new Map(listInstruments().map((i) => [i.id, i]));
  const positions = new Map(computePositions(loadPortfolioInput()).map((x) => [positionKey(x.accountId, x.instrumentId), x]));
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
          Zaznacz instrumenty na kontach, które należą do tego portfela. Ten sam instrument na różnych kontach to osobne pozycje.
        </p>
        <StatusForm action={savePortfolioItems} className="grid" submit="Zapisz skład">
          <input type="hidden" name="id" value={id} />
          <PositionPicker items={items} />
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
