import Link from "next/link";
import DividendBars from "@/components/DividendBars";
import StructureBar, { Slice } from "@/components/StructureBar";
import ValueChart from "@/components/ValueChart";
import { activeAlerts, evaluateAlertsIfStale } from "@/lib/alertsSync";
import { loadBondWarnings } from "@/lib/bondChecks";
import { eventText } from "@/lib/gpwEvents";
import { instrumentEvents } from "@/lib/gpwEventsSync";
import { businessDaysBetween, dividendsByMonth, movers, seriesKpis, upcomingBondEvents } from "@/lib/dashboard";
import { getSetting } from "@/lib/db";
import { KIND_LABEL, MAIN_TX_TYPES, TX_LABEL, money, pct, signed, tone } from "@/lib/format";
import { computeCash, computePositions, summarize } from "@/lib/portfolio";
import { listInstruments, loadPortfolioInput, today } from "@/lib/repo";
import { resolveScope } from "@/lib/scope";
import { loadHistoryInput, valueSeries } from "@/lib/series";
import { compareReturns } from "@/lib/benchmarks";
import { benchSeries, chartBenches } from "@/lib/benchmarksSync";

export const dynamic = "force-dynamic";

const MONTHS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
const MONTHS_FULL = ["Styczeń", "Luty", "Marzec", "Kwiecień", "Maj", "Czerwiec", "Lipiec", "Sierpień", "Wrzesień", "Październik", "Listopad", "Grudzień"];
const fmtDate = (d: string) => d.split("-").reverse().join(".");

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ konto?: string; portfel?: string }> }) {
  const sc = resolveScope(await searchParams);
  const { portfolios, custom, accountFilter, accounts, allAccounts } = sc;
  const href = (q: { konto?: number | null; portfel?: number | null }) => sc.href("/", q);
  const input = loadPortfolioInput();

  if (input.transactions.length === 0) {
    return (
      <>
        <h1>Pulpit</h1>
        <div className="panel empty">
          <p style={{ fontSize: 17, color: "var(--fg)" }}>Portfel jest pusty.</p>
          <p>Dodaj pierwszą transakcję albo zaimportuj historię z XTB.</p>
          <div className="actions" style={{ justifyContent: "center" }}>
            <Link className="btn primary" href="/transakcje/nowa">
              Dodaj transakcję
            </Link>
            <Link className="btn" href="/import">
              Import z XTB
            </Link>
          </div>
        </div>
      </>
    );
  }

  const today_ = today();
  const year = today_.slice(0, 4);
  const instrumentRows = new Map(listInstruments().map((i) => [i.id, i]));
  const accName = new Map(allAccounts.map((a) => [a.id, a.name]));
  const accCur = new Map(allAccounts.map((a) => [a.id, a.currency]));
  const positions = computePositions(input).filter((p) => sc.position(p.accountId, p.instrumentId));
  const open = positions.filter((p) => p.quantity > 0);
  const cash = computeCash(input.transactions, input.accounts ?? [], input.fxNow).filter((c) => sc.cash(c.accountId));
  const summary = summarize(positions, cash);
  const history = loadHistoryInput();
  const series = valueSeries({ position: sc.position, cash: sc.cash }, history);
  const sessionDate = open
    .filter((p) => input.instruments.get(p.instrumentId)?.kind !== "BOND")
    .reduce<string | null>((m, p) => (p.lastPriceDate && (!m || p.lastPriceDate > m) ? p.lastPriceDate : m), null);
  const kpi = seriesKpis(series.rows, year, sessionDate);
  const benches = benchSeries(history.fx);
  const lastRow = series.rows[series.rows.length - 1];
  const compare = lastRow
    ? compareReturns(
        series.rows.map((r) => ({ date: r[0], close: r[3] })),
        benches,
        lastRow[0],
      )
    : [];

  // dywidendy z pozycji w zbiorze
  const scopedTx = input.transactions.filter((t) => t.instrumentId !== null && sc.position(t.accountId, t.instrumentId));
  const divs = dividendsByMonth(scopedTx, input.fxNow);
  const prevYear = String(Number(year) - 1);
  const divYear = [...divs].filter(([m]) => m.startsWith(year)).reduce((s, [, v]) => s + v, 0);
  const divPrev = [...divs].filter(([m]) => m.startsWith(prevYear)).reduce((s, [, v]) => s + v, 0);

  // struktura
  const kindOf = (id: number) => {
    const i = input.instruments.get(id)!;
    if (i.kind === "STOCK") return i.currency === "PLN" ? "Akcje PL" : "Akcje zagraniczne";
    return KIND_LABEL[i.kind] === "Obligacja" ? "Obligacje" : KIND_LABEL[i.kind];
  };
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const byKind = new Map<string, number>();
  const byCur = new Map<string, number>();
  const byAcc = new Map<string, number>();
  for (const p of open) {
    const v = p.valuePln ?? p.costPln;
    add(byKind, kindOf(p.instrumentId), v);
    add(byCur, input.instruments.get(p.instrumentId)!.currency, v);
    add(byAcc, accName.get(p.accountId) ?? "?", v);
  }
  for (const c of cash) {
    const v = c.valuePln ?? 0;
    add(byKind, "Gotówka", v);
    add(byCur, c.currency, v);
    add(byAcc, accName.get(c.accountId) ?? "?", v);
  }
  const slices = (m: Map<string, number>): Slice[] => [...m].map(([label, value]) => ({ label, value }));

  // największe ruchy
  const day = movers(open, input.instruments, history.prices, input.fxNow, 0);
  const month = movers(open, input.instruments, history.prices, input.fxNow, 30);
  const top = (list: typeof day) => {
    const up = list.filter((m) => m.pln > 0).slice(0, 5);
    const down = list.filter((m) => m.pln < 0).reverse().slice(0, 5);
    return { up, down };
  };

  // nadchodzące i do sprawdzenia
  const in90 = new Date(today_ + "T00:00:00Z");
  in90.setUTCDate(in90.getUTCDate() + 90);
  const gpwEvents = instrumentEvents(today_, in90.toISOString().slice(0, 10), new Set(open.map((p) => p.instrumentId))).map((e) => ({
    date: e.date,
    instrumentId: e.instrumentId,
    symbol: e.symbol,
    text: eventText(e),
  }));
  const upcoming = [...upcomingBondEvents(open, input.instruments, today_, 90), ...gpwEvents]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(0, 10);
  const checks: { text: React.ReactNode }[] = [];
  for (const w of loadBondWarnings(positions, input))
    checks.push({
      text: (
        <>
          <Link href={`/instrumenty/${w.instrumentId}`}>{w.symbol}</Link>: {w.text}
        </>
      ),
    });
  for (const p of open) {
    const inst = input.instruments.get(p.instrumentId)!;
    if (inst.kind === "BOND") continue;
    const link = <Link href={`/instrumenty/${inst.id}`}>{inst.symbol}</Link>;
    if (p.valuePln === null) checks.push({ text: <>{link}: brak kursu, liczony po koszcie</> });
    else if (p.lastPriceDate && businessDaysBetween(p.lastPriceDate, today_) > 3)
      checks.push({ text: <>{link}: ostatni kurs z {fmtDate(p.lastPriceDate)}</> });
  }
  const last = getSetting("last_refresh");
  const refresh = last ? (JSON.parse(last) as { at: string; errors: string[] }) : null;
  if (refresh?.errors.length)
    checks.push({
      text: (
        <>
          Ostatnie odświeżanie: {refresh.errors.length} problem(y). <Link href="/dane">Szczegóły</Link>
        </>
      ),
    });

  // alerty spełnione teraz, dla instrumentów w wybranym zakresie
  evaluateAlertsIfStale();
  const inScope = new Set(open.map((p) => p.instrumentId));
  const alerts = activeAlerts().filter((a) => inScope.has(a.instrumentId));

  // ostatnie transakcje
  const recent = input.transactions
    .filter((t) => MAIN_TX_TYPES.has(t.type))
    .filter((t) => (t.instrumentId !== null ? sc.position(t.accountId, t.instrumentId) : sc.cash(t.accountId)))
    .sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1))
    .slice(0, 5);

  const resultPct = summary.costPln ? summary.totalResultPln / summary.costPln : null;

  return (
    <>
      <div className="head">
        <h1>{custom ? custom.name : "Pulpit"}</h1>
        <div className="actions">
          <Link className="btn" href={sc.href("/portfel", { portfel: custom?.id, konto: accountFilter })}>
            Pozycje
          </Link>
          <Link className="btn primary" href="/transakcje/nowa">
            Dodaj transakcję
          </Link>
        </div>
      </div>

      {portfolios.length > 0 && (
        <div className="chips">
          <Link href={href({ konto: custom ? null : accountFilter })} className={custom === null ? "on" : ""}>
            Cały portfel
          </Link>
          {portfolios.map((p) => (
            <Link key={p.id} href={href({ portfel: p.id })} className={custom?.id === p.id ? "on" : ""}>
              {p.name}
            </Link>
          ))}
        </div>
      )}
      {accounts.length > 1 && (
        <div className="chips">
          <Link href={href({ portfel: custom?.id })} className={accountFilter === null ? "on sub" : "sub"}>
            Wszystkie konta
          </Link>
          {accounts.map((a) => (
            <Link key={a.id} href={href({ portfel: custom?.id, konto: a.id })} className={accountFilter === a.id ? "on sub" : "sub"}>
              {a.name}
            </Link>
          ))}
        </div>
      )}

      <section className="stats">
        <div className="stat">
          <div className="label">Wartość</div>
          <div className="value">{money(summary.totalPln)}</div>
          <div className="sub">
            {kpi?.dayChange != null ? (
              <span className={tone(kpi.dayChange)}>
                ostatnia sesja {signed(kpi.dayChange)} ({pct(kpi.dayPct)})
              </span>
            ) : (
              "brak zmiany dziennej"
            )}
          </div>
        </div>
        <div className="stat">
          <div className="label">Wynik całkowity</div>
          <div className={`value ${tone(summary.totalResultPln)}`}>{signed(summary.totalResultPln)}</div>
          <div className="sub">{pct(resultPct)} kosztu otwartych pozycji</div>
        </div>
        <div className="stat">
          <div className="label">Od początku roku</div>
          <div className={`value ${tone(kpi?.ytdProfit)}`}>{signed(kpi?.ytdProfit)}</div>
          <div className="sub">{pct(kpi?.ytdPct)} (TWR)</div>
        </div>
        <div className="stat">
          <div className="label">Dywidendy {year}</div>
          <div className="value">{money(divYear)}</div>
          <div className="sub">netto · w {prevYear}: {money(divPrev)}</div>
        </div>
        <div className="stat">
          <div className="label">Wolna gotówka</div>
          <div className="value">{money(summary.cashPln)}</div>
          <div className="sub">{summary.totalPln ? pct(summary.cashPln / summary.totalPln).replace("+", "") : "–"} portfela</div>
        </div>
      </section>

      {series.rows.length > 1 && <ValueChart rows={series.rows} note={series.note} benches={chartBenches(benches)} />}

      <div className="dash-grid">
        <section className={`panel${alerts.length ? " alert-panel" : ""}`}>
          <div className="chart-head">
            <h2 style={{ margin: 0 }}>Alerty</h2>
            <Link className="small" href="/alerty">
              Ostatnie 30 dni
            </Link>
          </div>
          {alerts.length === 0 ? (
            <p className="muted small" style={{ marginBottom: 0 }}>
              Żaden alert nie jest teraz spełniony.
            </p>
          ) : (
            <ul className="list" style={{ marginTop: 8 }}>
              {alerts.map((a) => (
                <li key={a.key}>
                  <span>
                    <Link href={`/instrumenty/${a.instrumentId}`}>{a.symbol}</Link> {a.message}
                  </span>
                  {a.since && <span className="muted small nowrap">od {fmtDate(a.since)}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {benches.length > 0 && compare.length > 0 && (
          <section className="panel">
            <div className="chart-head">
              <h2 style={{ margin: 0 }} title="Zwrot ważony czasem (TWR) portfela i zmiana benchmarku w PLN">
                Portfel vs benchmarki
              </h2>
              <span className="muted small">różnica w pp</span>
            </div>
            <table className="bench-table" style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th></th>
                  {compare.map((c) => (
                    <th key={c.key} className="n">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Portfel</td>
                  {compare.map((c) => (
                    <td key={c.key} className={`n ${tone(c.portfolio)}`}>
                      {pct(c.portfolio)}
                    </td>
                  ))}
                </tr>
                {benches.map((b) => (
                  <tr key={b.key}>
                    <td className="muted">vs {b.name}</td>
                    {compare.map((c) => {
                      const x = c.bench.find((y) => y.key === b.key);
                      const d = x?.diffPp ?? null;
                      return (
                        <td
                          key={c.key}
                          className={`n ${d === null ? "" : d > 0 ? "pos" : d < 0 ? "neg" : ""}`}
                          title={x?.ret != null ? `${b.name}: ${pct(x.ret)}` : undefined}
                        >
                          {d === null ? "–" : `${d > 0 ? "+" : ""}${d.toLocaleString("pl-PL", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} pp`}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="panel">
          <h2>Do sprawdzenia</h2>
          {checks.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              Wszystko w porządku.
            </p>
          ) : (
            <ul className="list">
              {checks.map((c, i) => (
                <li key={i}>
                  <span>{c.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <StructureBar groups={{ rodzaj: slices(byKind), waluta: slices(byCur), konto: slices(byAcc) }} />

        <section className="panel">
          <h2>Największe ruchy</h2>
          {day.length === 0 && month.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              Brak historii kursów akcji i ETF.
            </p>
          ) : (
            <div className="movers">
              {(
                [
                  ["Ostatnia sesja", top(day)],
                  ["Miesiąc", top(month)],
                ] as const
              ).map(([title, t]) => (
                <div key={title}>
                  <h3>{title}</h3>
                  <ul className="list">
                    {[...t.up, ...t.down].map((m) => (
                      <li key={m.instrumentId}>
                        <Link href={`/instrumenty/${m.instrumentId}`}>{m.symbol}</Link>
                        <span className={tone(m.pln)}>
                          {pct(m.pct)} · {signed(m.pln)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        <DividendBars
          year={year}
          prevYear={prevYear}
          currentMonth={Number(today_.slice(5, 7)) - 1}
          months={MONTHS.map((label, i) => {
            const mm = String(i + 1).padStart(2, "0");
            return { label, full: MONTHS_FULL[i], cur: divs.get(`${year}-${mm}`) ?? 0, prev: divs.get(`${prevYear}-${mm}`) ?? 0 };
          })}
        />

        <section className="panel">
          <h2>Nadchodzące</h2>
          {upcoming.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              Nic w najbliższych 90 dniach. Terminy raportów i dywidend GPW pobierane są raz w miesiącu (Kursy i kopie).
            </p>
          ) : (
            <ul className="list">
              {upcoming.map((u, i) => (
                <li key={i}>
                  <span>
                    <Link href={`/instrumenty/${u.instrumentId}`}>{u.symbol}</Link> {u.text}
                  </span>
                  <span className="muted">{fmtDate(u.date)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="chart-head">
            <h2 style={{ margin: 0 }}>Ostatnie transakcje</h2>
            <Link className="small" href="/transakcje">
              Wszystkie
            </Link>
          </div>
          <ul className="list" style={{ marginTop: 8 }}>
            {recent.map((t) => {
              const inst = t.instrumentId !== null ? instrumentRows.get(t.instrumentId) : null;
              return (
                <li key={t.id}>
                  <span>
                    <span className="muted">{fmtDate(t.date)}</span> {TX_LABEL[t.type] ?? t.type}{" "}
                    {inst ? <Link href={`/instrumenty/${inst.id}`}>{inst.symbol}</Link> : <span className="muted">{accName.get(t.accountId)}</span>}
                  </span>
                  <span>{money(Math.abs(t.amount ?? t.quantity * t.price), t.currency || accCur.get(t.accountId) || "PLN")}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}
