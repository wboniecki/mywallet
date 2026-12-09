import Link from "next/link";
import { KIND_LABEL, price } from "@/lib/format";
import { latestPrices, listInstruments } from "@/lib/repo";
import { quoteLinks, strefaLink } from "@/lib/symbols";

export const dynamic = "force-dynamic";

export default function InstrumentsPage() {
  const insts = listInstruments();
  const prices = latestPrices();
  return (
    <>
      <h1>Instrumenty</h1>
      <p className="muted" style={{ margin: 0 }}>
        Instrumenty powstają automatycznie przy dodawaniu transakcji albo przy dodaniu do <Link href="/obserwowane">obserwowanych</Link>. Tu ustawisz
        nazwę, symbol notowań, ręczny kurs i oprocentowanie obligacji.
      </p>
      <section className="panel scroll">
        {insts.length === 0 ? (
          <div className="empty">Brak instrumentów.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Nazwa</th>
                <th>Rodzaj</th>
                <th>Waluta</th>
                <th>Notowania</th>
                <th className="n">Ostatni kurs</th>
                <th>Data</th>
                <th>Linki</th>
              </tr>
            </thead>
            <tbody>
              {insts.map((i) => {
                const p = prices.get(i.id);
                return (
                  <tr key={i.id}>
                    <td>
                      <Link className="sym" href={`/instrumenty/${i.id}`}>
                        {i.symbol}
                      </Link>
                      {i.watched ? <span className="chip">obserwowany</span> : null}
                    </td>
                    <td>{i.name}</td>
                    <td>{i.bond_type ?? KIND_LABEL[i.kind]}</td>
                    <td>{i.currency}</td>
                    <td className="muted">{i.kind === "BOND" ? "wycena z oprocentowania" : i.quote_symbol || <span className="chip warn">brak symbolu</span>}</td>
                    <td className="n">{p ? price(p.close) : "–"}</td>
                    <td className="muted">{p?.date}</td>
                    <td className="small">
                      {(() => {
                        const l = i.kind === "BOND" ? null : quoteLinks(i.quote_symbol);
                        return l ? (
                          <>
                            <a href={l.tradingview} target="_blank" rel="noopener noreferrer">
                              TradingView
                            </a>
                            {" · "}
                            <a href={l.yahoo} target="_blank" rel="noopener noreferrer">
                              Yahoo
                            </a>
                            {strefaLink(i.isin) && (
                              <>
                                {" · "}
                                <a href={strefaLink(i.isin)!} target="_blank" rel="noopener noreferrer">
                                  Strefa
                                </a>
                              </>
                            )}
                          </>
                        ) : null;
                      })()}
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
