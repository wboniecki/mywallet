import { notFound } from "next/navigation";
import AlertRuleForm from "@/components/AlertRuleForm";
import ConfirmDelete from "@/components/ConfirmDelete";
import StatusForm from "@/components/StatusForm";
import TransactionsTable from "@/components/TransactionsTable";
import PriceImport from "@/components/PriceImport";
import PriceChart, { TradeMark } from "@/components/PriceChart";
import { computePositions } from "@/lib/portfolio";
import { BOND_TYPES, BondType, bondUnitValue, maturityFromSeries } from "@/lib/bonds";
import { getDb } from "@/lib/db";
import { describeRule } from "@/lib/alerts";
import { benchInCurrency, defaultBenchFor } from "@/lib/benchmarks";
import { benchSeries, listBenchmarks, loadFx } from "@/lib/benchmarksSync";
import { listAlertRules, loadAlertSettings, mutedKinds } from "@/lib/alertsSync";
import { eventText, gpwTicker } from "@/lib/gpwEvents";
import { instrumentEvents } from "@/lib/gpwEventsSync";
import { HAS_MARGIN } from "@/lib/bondAuto";
import { CURRENCIES, price } from "@/lib/format";
import Link from "next/link";
import { tiingoAvailable } from "@/lib/tiingo";
import { IMPORT_SOURCES, ImportSource, isImportSource, StoredPrice, suspectRange } from "@/lib/priceImport";
import { quoteLinks, strefaLink } from "@/lib/symbols";
import { InstrumentRow, bondRateDetails, bondRates, loadPortfolioInput, listAccounts, listPortfolios, listTransactions, portfolioItems, positionKey, today } from "@/lib/repo";
import {
  addAlertRuleAction,
  commitPriceImport,
  previewPriceImport,
  saveAlertMutesAction,
  deleteAlertRuleAction,
  deleteInstrument,
  deletePrice,
  saveInstrument,
  saveInstrumentPortfolios,
  savePrice,
  setWatchedAction,
  toggleAlertRuleAction,
} from "../../actions";

export const dynamic = "force-dynamic";

export default async function InstrumentPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const db = getDb();
  const inst = db.prepare("SELECT * FROM instruments WHERE id = ?").get(id) as InstrumentRow | undefined;
  if (!inst) notFound();
  const prices = db.prepare("SELECT date, close, source FROM prices WHERE instrument_id = ? ORDER BY date DESC LIMIT 20").all(id) as {
    date: string;
    close: number;
    source: string;
  }[];
  const txs = listTransactions().filter((t) => t.instrument_id === id);
  const used = txs.length;
  const history =
    inst.kind === "BOND"
      ? []
      : (db.prepare("SELECT date, close FROM prices WHERE instrument_id = ? ORDER BY date").all(id) as { date: string; close: number }[]).map(
          (p): [string, number] => [p.date, p.close],
        );
  const marks: TradeMark[] = txs
    .filter((t) => t.type === "BUY" || t.type === "SELL")
    .map((t) => ({ date: t.trade_date, type: t.type as "BUY" | "SELL", quantity: t.quantity, price: t.price }));
  // średnia cena zakupu otwartych pozycji (wszystkie konta), w walucie instrumentu
  const open = history.length > 1 ? computePositions(loadPortfolioInput()).filter((p) => p.instrumentId === id && p.quantity > 0) : [];
  const openQty = open.reduce((s, p) => s + p.quantity, 0);
  const avgPrice = open.length && open.every((p) => p.costCur !== null) && openQty > 0 ? open.reduce((s, p) => s + (p.costCur ?? 0), 0) / openQty : null;
  const benchList = listBenchmarks();
  const benchNames = Object.fromEntries(benchList.map((b) => [b.key, b.name]));
  const fx = history.length > 1 ? loadFx() : new Map();
  const allBenches = history.length > 1 ? benchSeries(fx) : [];
  const priceBench = (() => {
    const b = allBenches.find((x) => x.key === defaultBenchFor(inst.currency));
    if (!b) return null;
    const pts = benchInCurrency(b, inst.currency, fx);
    return pts.length > 1 ? { name: b.name, points: pts.map((p): [string, number] => [p.date, p.close]) } : null;
  })();
  const rules = inst.kind === "BOND" ? [] : listAlertRules(id);
  const muted = mutedKinds(id);
  const isGpw = inst.kind !== "BOND" && gpwTicker(inst.symbol, inst.quote_symbol, inst.currency) !== null;
  const yearAgo = new Date(today() + "T00:00:00Z");
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const events = isGpw ? instrumentEvents(yearAgo.toISOString().slice(0, 10), "9999-12-31", new Set([id])).reverse() : [];
  const importGpw = inst.currency === "PLN" && [inst.quote_symbol, inst.symbol].some((x) => /\.(WA|PL)$/i.test(x ?? ""));
  const importSources: ImportSource[] = [
    ...(importGpw ? (["gpw"] as const) : []),
    ...(tiingoAvailable(inst.quote_symbol, inst.currency) ? (["tiingo"] as const) : []),
    ...(inst.quote_symbol ? (["yahoo"] as const) : []),
  ];
  const suspect =
    inst.kind === "BOND"
      ? null
      : suspectRange(db.prepare("SELECT date, close, source FROM prices WHERE instrument_id = ? ORDER BY date").all(id) as StoredPrice[], today());
  const alertSettings = loadAlertSettings();
  const fmtDate = (d: string) => d.split("-").reverse().join(".");
  const links = inst.kind === "BOND" ? null : quoteLinks(inst.quote_symbol);
  const strefa = inst.kind === "BOND" ? null : strefaLink(inst.isin);
  const accounts = listAccounts();
  const portfolios = listPortfolios();
  const membership = portfolioItems();
  const assignedAccounts = [...membership.values()].flatMap((set) =>
    [...set].map((k) => k.split(":").map(Number)).filter(([, i]) => i === id).map(([a]) => a),
  );
  const posAccounts = accounts.filter((a) => txs.some((t) => t.account_id === a.id) || assignedAccounts.includes(a.id));
  const rates = bondRates().get(id) ?? {};
  const rateInfo = bondRateDetails(id);
  const spec = inst.bond_type ? BOND_TYPES[inst.bond_type as BondType] : null;
  const periods = spec ? Math.ceil(spec.termMonths / spec.periodMonths) : 0;
  const shownPeriods = spec && spec.periodMonths === 1 ? Math.min(periods, Math.max(3, Object.keys(rates).length + 1)) : periods;
  const firstBuy = db
    .prepare("SELECT MIN(trade_date) AS d FROM transactions WHERE instrument_id = ? AND type = 'BUY'")
    .get(id) as { d: string | null };
  const example =
    spec && firstBuy.d
      ? bondUnitValue({ type: inst.bond_type as BondType, nominal: inst.nominal ?? 100, purchaseDate: firstBuy.d, asOf: today(), rates })
      : null;

  return (
    <>
      <div className="head">
        <h1>
          {inst.symbol} <span className="muted" style={{ fontWeight: 400 }}>{inst.name}</span>
        </h1>
        <div className="actions">
          {links && (
            <>
              <a className="btn small" href={links.tradingview} target="_blank" rel="noopener noreferrer">
                TradingView ↗
              </a>
              <a className="btn small" href={links.yahoo} target="_blank" rel="noopener noreferrer">
                Yahoo Finance ↗
              </a>
            </>
          )}
          {strefa && (
            <a className="btn small" href={strefa} target="_blank" rel="noopener noreferrer">
              Strefa Inwestorów ↗
            </a>
          )}
          {inst.kind !== "BOND" && (
            <form action={setWatchedAction}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="on" value={inst.watched ? "0" : "1"} />
              <button className={`btn small ${inst.watched ? "" : "primary"}`} title={inst.watched ? "Usuń z listy obserwowanych" : "Dodaj do listy obserwowanych"}>
                {inst.watched ? "★ Obserwujesz · przestań" : "☆ Obserwuj"}
              </button>
            </form>
          )}
          {used === 0 && <ConfirmDelete action={deleteInstrument} id={id} label="Usuń instrument" />}
        </div>
      </div>

      {history.length > 1 && <PriceChart points={history} trades={marks} avgPrice={avgPrice} currency={inst.currency} bench={priceBench} />}

      {isGpw && (
        <section className="panel">
          <h2>Terminy</h2>
          {events.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              Brak znanych terminów raportów i dywidend. Pobierane raz w miesiącu ze strefainwestorow.pl (Kursy i kopie).
            </p>
          ) : (
            <ul className="list">
              {events.map((e, i) => (
                <li key={i} className={e.date < today() ? "muted" : undefined}>
                  <span>{eventText(e)}</span>
                  <span className="muted">{fmtDate(e.date)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {inst.kind !== "BOND" && (
        <section className="panel">
          <div className="chart-head">
            <h2 style={{ margin: 0 }}>Alerty</h2>
            <Link className="small" href="/alerty">
              Wszystkie alerty
            </Link>
          </div>
          <StatusForm action={saveAlertMutesAction} submit="Zapisz" primary={false} className="alert-mutes">
            <input type="hidden" name="instrumentId" value={id} />
            <span className="muted small">Alerty wbudowane dla tego instrumentu:</span>
            <label className="check">
              <input type="checkbox" name="drawdown" defaultChecked={!muted.has("drawdown")} /> długi dołek
              {!alertSettings.drawdownOn && <span className="muted small"> (wyłączony dla wszystkich)</span>}
            </label>
            <label className="check">
              <input type="checkbox" name="below_avg" defaultChecked={!muted.has("below_avg")} /> pod średnią ceną
              {!alertSettings.belowAvgOn && <span className="muted small"> (wyłączony dla wszystkich)</span>}
            </label>
            <label className="check">
              <input type="checkbox" name="frozen" defaultChecked={!muted.has("frozen")} /> kurs bez zmian
              {!alertSettings.frozenOn && <span className="muted small"> (wyłączony dla wszystkich)</span>}
            </label>
          </StatusForm>
          {rules.length === 0 ? (
            <p className="muted small" style={{ marginBottom: 0 }}>
              Brak własnych alertów dla tego instrumentu.
            </p>
          ) : (
            <ul className="list" style={{ marginTop: 8 }}>
              {rules.map((r) => (
                <li key={r.id}>
                  <span>
                    {describeRule(r, inst.currency, benchNames)}
                    {r.once && <span className="chip">jednorazowy</span>}
                    {r.activeNow && r.enabled && <span className="chip warn">spełniony</span>}
                    {!r.enabled && <span className="chip">wyłączony</span>}
                    {r.triggeredAt && <span className="muted small"> · ostatnio {fmtDate(r.triggeredAt)}</span>}
                  </span>
                  <span className="row-actions">
                    <form action={toggleAlertRuleAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="enabled" value={r.enabled ? "0" : "1"} />
                      <button className="link small">{r.enabled ? "wyłącz" : "włącz"}</button>
                    </form>
                    <form action={deleteAlertRuleAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <button className="link small">usuń</button>
                    </form>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <AlertRuleForm
            action={addAlertRuleAction}
            instrumentId={id}
            currency={inst.currency}
            hasAvg={avgPrice !== null}
            benches={benchList.map((b) => ({ key: b.key, name: b.name }))}
            defaultBench={defaultBenchFor(inst.currency)}
          />
        </section>
      )}

      <section className="panel scroll">
        <h2>Transakcje</h2>
        <TransactionsTable txs={txs} accounts={accounts} instruments={[inst]} hide={["instrument"]} empty="Brak transakcji na tym instrumencie." />
      </section>

      {posAccounts.length > 0 && (
        <section className="panel">
          <h2>Portfele</h2>
          {portfolios.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              Nie masz jeszcze własnych portfeli. <Link href="/portfele">Utwórz portfel</Link>
            </p>
          ) : (
            <StatusForm action={saveInstrumentPortfolios} submit="Zapisz portfele" primary={false}>
              <input type="hidden" name="instrument_id" value={id} />
              {posAccounts.map((a) => (
                <input key={a.id} type="hidden" name="scope" value={a.id} />
              ))}
              <div className="scroll" style={{ marginBottom: 12 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Portfel</th>
                      {posAccounts.map((a) => (
                        <th key={a.id}>{a.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {portfolios.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link href={`/portfele/${p.id}`}>{p.name}</Link>
                        </td>
                        {posAccounts.map((a) => (
                          <td key={a.id}>
                            <input
                              type="checkbox"
                              name="item"
                              value={`${p.id}:${a.id}`}
                              defaultChecked={membership.get(p.id)?.has(positionKey(a.id, id)) ?? false}
                              aria-label={`${p.name}: ${inst.symbol} na ${a.name}`}
                              style={{ width: "auto" }}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </StatusForm>
          )}
        </section>
      )}

      <section className="panel">
        <h2>Dane instrumentu</h2>
        <StatusForm action={saveInstrument} className="grid" submit="Zapisz">
          <input type="hidden" name="id" value={id} />
          <label>
            Symbol
            <input id="symbol" name="symbol" defaultValue={inst.symbol} required />
          </label>
          <label>
            Nazwa
            <input id="name" name="name" defaultValue={inst.name ?? ""} />
          </label>
          <label>
            Rodzaj
            <select id="kind" name="kind" defaultValue={inst.kind}>
              <option value="STOCK">Akcja</option>
              <option value="ETF">ETF</option>
              <option value="BOND">Obligacja skarbowa</option>
            </select>
          </label>
          {inst.kind !== "BOND" ? (
            <>
              <label>
                Waluta notowań
                <select id="currency" name="currency" defaultValue={inst.currency}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Symbol notowań (Yahoo)
                <input id="quote_symbol" name="quote_symbol" defaultValue={inst.quote_symbol ?? ""} placeholder="PKN.WA, NVDA, VWCE.DE" />
              </label>
              <label>
                ISIN
                <input id="isin" name="isin" defaultValue={inst.isin ?? ""} placeholder="PLPKN0000018" />
              </label>
            </>
          ) : (
            <>
              <label>
                Typ obligacji
                <select id="bond_type" name="bond_type" defaultValue={inst.bond_type ?? ""}>
                  {Object.entries(BOND_TYPES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Wartość nominalna
                <input id="nominal" name="nominal" defaultValue={String(inst.nominal ?? 100).replace(".", ",")} inputMode="decimal" />
              </label>
              {spec && HAS_MARGIN.includes(inst.bond_type as BondType) && (
                <label>
                  Marża (%)
                  <input
                    id="bond_margin"
                    name="bond_margin"
                    inputMode="decimal"
                    placeholder="np. 2"
                    defaultValue={inst.bond_margin != null ? String(inst.bond_margin).replace(".", ",") : ""}
                  />
                </label>
              )}
              {spec && (
                <fieldset className="span-all grid" style={{ border: "1px dashed var(--line)", borderRadius: 8, padding: 12, margin: 0 }}>
                  <legend className="small muted">
                    Oprocentowanie w kolejnych {spec.periodMonths === 1 ? "miesiącach" : "latach"} (%). Pierwszy okres wpisz z listu emisyjnego
                    serii.
                    {["EDO", "COI", "ROS", "ROD", "ROR", "DOR"].includes(inst.bond_type ?? "")
                      ? " Kolejne są wyliczane automatycznie z inflacji GUS lub stopy NBP (szare podpowiedzi); wpisana wartość ma pierwszeństwo."
                      : " Puste pola przyjmują ostatnią znaną stawkę."}
                  </legend>
                  {Array.from({ length: shownPeriods }, (_, i) => i + 1).map((p) => {
                    const d = rateInfo.get(p);
                    const manual = d && d.source === "manual";
                    return (
                      <label key={p} title={d?.note ?? undefined}>
                        <span>
                          {spec.periodMonths === 1 ? `Miesiąc ${p}` : `Rok ${p}`}
                          {d && !manual && " (auto)"}
                        </span>
                        <input
                          id={`rate_${p}`}
                          name={`rate_${p}`}
                          inputMode="decimal"
                          defaultValue={manual ? String(d.rate).replace(".", ",") : ""}
                          placeholder={d && !manual ? String(d.rate).replace(".", ",") : ""}
                        />
                        {d && !manual && d.note && <span className="muted" style={{ fontSize: 11 }}>{d.note}</span>}
                      </label>
                    );
                  })}
                </fieldset>
              )}
            </>
          )}
        </StatusForm>
        {spec && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            {spec.label}, wykup {maturityFromSeries(inst.symbol) ?? "?"}.{" "}
            {spec.capitalized ? "Odsetki kapitalizowane co rok." : "Odsetki wypłacane, wartość wraca do nominału po każdym okresie."}
            {example !== null && ` Szacunkowa wartość sztuki z najstarszej partii (${firstBuy.d}): ${price(example)} zł.`}
          </p>
        )}
      </section>

      <section className="panel">
        <h2>{inst.kind === "BOND" ? "Wycena z wyciągu lub ręczna (używana, gdy seria nie ma oprocentowania)" : "Kurs"}</h2>
        <StatusForm action={savePrice} className="grid" submit="Zapisz kurs">
          <input type="hidden" name="id" value={id} />
          <label>
            Kurs ({inst.currency})
            <input id="close" name="close" inputMode="decimal" required />
          </label>
          <label>
            Data
            <input id="date" name="date" type="date" defaultValue={today()} />
          </label>
        </StatusForm>
        {prices.length > 0 && (
          <div className="scroll" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th className="n">Kurs</th>
                  <th>Źródło</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {prices.map((p) => (
                  <tr key={p.date}>
                    <td className="num">{p.date}</td>
                    <td className="n">{price(p.close)}</td>
                    <td className="muted">{p.source === "manual" ? "ręcznie" : p.source !== "yahoo" && isImportSource(p.source) ? IMPORT_SOURCES[p.source] : p.source}</td>
                    <td>
                      <ConfirmDelete action={deletePrice} id={id} extra={{ date: p.date }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {inst.kind !== "BOND" && importSources.length > 0 && (
        <PriceImport id={id} sources={importSources} suspect={suspect} today={today()} preview={previewPriceImport} commit={commitPriceImport} />
      )}
    </>
  );
}
