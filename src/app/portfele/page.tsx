import Link from "next/link";
import StatusForm from "@/components/StatusForm";
import { listPortfolios, portfolioItems } from "@/lib/repo";
import { savePortfolio } from "../actions";

export const dynamic = "force-dynamic";

export default function PortfoliosPage() {
  const portfolios = listPortfolios();
  const items = portfolioItems();
  return (
    <>
      <h1>Portfele</h1>
      <p className="muted" style={{ margin: 0 }}>
        Własny portfel to nazwany zestaw pozycji, czyli instrumentów na konkretnych kontach (bez gotówki). Wybierzesz go na stronie głównej
        obok widoku „Cały portfel”.
      </p>
      {portfolios.length > 0 && (
        <section className="panel scroll">
          <table>
            <thead>
              <tr>
                <th>Portfel</th>
                <th className="n">Pozycji</th>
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
