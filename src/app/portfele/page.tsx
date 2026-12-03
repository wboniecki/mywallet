import Link from "next/link";
import StatusForm from "@/components/StatusForm";
import { listPortfolios, portfolioCash, portfolioItems } from "@/lib/repo";
import { savePortfolio } from "../actions";

export const dynamic = "force-dynamic";

export default function PortfoliosPage() {
  const portfolios = listPortfolios();
  const items = portfolioItems();
  const cash = portfolioCash();
  return (
    <>
      <h1>Portfele</h1>
      <p className="muted" style={{ margin: 0 }}>
        Własny portfel to nazwany zestaw pozycji (instrumentów na konkretnych kontach) i, jeśli chcesz, gotówki z wybranych kont, np. konta
        oszczędnościowego w portfelu „Poduszka finansowa”. Wybierzesz go na stronie głównej
        obok widoku „Cały portfel”.
      </p>
      {portfolios.length > 0 && (
        <section className="panel scroll">
          <table>
            <thead>
              <tr>
                <th>Portfel</th>
                <th className="n">Pozycji</th>
                <th className="n">Kont z gotówką</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {portfolios.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link className="sym" href={`/portfele/${p.id}`}>
                      {p.name}
                    </Link>
                  </td>
                  <td className="n">{items.get(p.id)?.size ?? 0}</td>
                  <td className="n">{cash.get(p.id)?.size ?? 0}</td>
                  <td className="n">
                    <Link href={`/?portfel=${p.id}`}>Pokaż wyniki</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section className="panel">
        <h2>Nowy portfel</h2>
        <StatusForm action={savePortfolio} className="grid" submit="Utwórz portfel">
          <label>
            Nazwa
            <input id="name-new" name="name" placeholder="np. Dywidendowe, Spekulacja, Emerytura" required />
          </label>
        </StatusForm>
      </section>
    </>
  );
}
