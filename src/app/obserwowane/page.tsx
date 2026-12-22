import Link from "next/link";
import ConfirmDelete from "@/components/ConfirmDelete";
import WatchAddForm from "@/components/WatchAddForm";
import { activeAlerts, listAlertRules } from "@/lib/alertsSync";
import { pct, price, tone } from "@/lib/format";
import { eventText } from "@/lib/gpwEvents";
import { instrumentEvents } from "@/lib/gpwEventsSync";
import { addDays } from "@/lib/history";
import { today } from "@/lib/repo";
import { listWatched, priceHistory, watchStats } from "@/lib/watchlist";
import { removeWatchedAction, watchAction } from "../actions";

export const dynamic = "force-dynamic";

const fmtDate = (d: string) => d.split("-").reverse().join(".");

export default function WatchlistPage() {
  const rows = listWatched();
  const ids = new Set(rows.map((r) => r.id));
  const rules = listAlertRules().filter((r) => ids.has(r.instrumentId));
  const active = activeAlerts().filter((a) => ids.has(a.instrumentId));
  const now = today();
  const nextEvent = new Map<number, ReturnType<typeof instrumentEvents>[number]>();
  for (const e of ids.size ? instrumentEvents(now, addDays(now, 365), ids) : []) if (!nextEvent.has(e.instrumentId)) nextEvent.set(e.instrumentId, e);
  return (
    <>
      <h1>Obserwowane</h1>
      <p className="muted" style={{ margin: 0 }}>
        Instrumenty, których kursy śledzisz także bez pozycji w portfelu. Kursy pobierają się codziennie razem z resztą (historia od roku wstecz), a
        na stronie instrumentu ustawisz własne alerty. Działają też wbudowane alerty „długi dołek” i „kurs bez zmian”.
      </p>

      <section className="panel">
        <h2>Dodaj</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Ticker w stylu XTB (<code>PKN.PL</code>, <code>AAPL.US</code>, <code>VWCE.DE</code>), TradingView (<code>GPW:PKN</code>,{" "}
          <code>NASDAQ:AAPL</code>) albo Yahoo (<code>PKN.WA</code>). Sam ticker bez końcówki to GPW. Gdy Yahoo używa innego symbolu (np. Dadelo ={" "}
          <code>DAD.WA</code>), wpisz go w drugim polu.
        </p>
        <WatchAddForm action={watchAction} />
      </section>

      <section className="panel scroll">
        {rows.length === 0 ? (
          <div className="empty">Nic jeszcze nie obserwujesz.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Nazwa</th>
                <th className="n">Kurs</th>
                <th>Data</th>
                <th className="n">1D</th>
                <th className="n">1M</th>
                <th className="n">3M</th>
                <th className="n" title="Odległość od najwyższego zamknięcia z 52 tygodni">Od szczytu 52 tyg.</th>
                <th>Alerty</th>
                <th>Najbliższy termin</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const s = watchStats(priceHistory(r.id));
                const nRules = rules.filter((x) => x.instrumentId === r.id && x.enabled).length;
                const nActive = active.filter((a) => a.instrumentId === r.id).length;
                const ev = nextEvent.get(r.id);
                return (
                  <tr key={r.id}>
                    <td>
                      <Link className="sym" href={`/instrumenty/${r.id}`}>
                        {r.symbol}
                      </Link>
                      {r.qty > 1e-6 && <span className="chip">w portfelu</span>}
                    </td>
                    <td>{r.name}</td>
                    <td className="n">
                      {s.last ? (
                        <>
                          {price(s.last.close)} <span className="muted small">{r.currency}</span>
                        </>
                      ) : (
                        <span className="chip warn">brak kursu</span>
                      )}
                    </td>
                    <td className="muted">{s.last ? fmtDate(s.last.date) : ""}</td>
                    <td className={`n ${tone(s.d1)}`}>{pct(s.d1)}</td>
                    <td className={`n ${tone(s.m1)}`}>{pct(s.m1)}</td>
                    <td className={`n ${tone(s.m3)}`}>{pct(s.m3)}</td>
                    <td className={`n ${tone(s.fromHigh)}`}>{pct(s.fromHigh)}</td>
                    <td>
                      <Link href={`/instrumenty/${r.id}`} className="small">
                        {nRules ? `${nRules} ${nRules === 1 ? "reguła" : nRules < 5 ? "reguły" : "reguł"}` : "ustaw"}
                      </Link>
                      {nActive > 0 && <span className="chip warn">spełniony</span>}
                    </td>
                    <td className="small">{ev ? `${fmtDate(ev.date)} · ${eventText(ev)}` : <span className="muted">–</span>}</td>
                    <td>
                      {r.txCount === 0 ? (
                        <ConfirmDelete action={removeWatchedAction} id={r.id} label="Usuń" />
                      ) : (
                        <form action={removeWatchedAction}>
                          <input type="hidden" name="id" value={r.id} />
                          <button className="link" title="Instrument ma transakcje, więc zostaje w bazie">
                            Przestań obserwować
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {rows.some((r) => r.txCount === 0) && (
          <p className="muted small">„Usuń” kasuje instrument bez transakcji razem z historią kursów i jego alertami.</p>
        )}
      </section>
    </>
  );
}
