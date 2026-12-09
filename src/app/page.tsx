import Link from "next/link";
import DataTable, { Column, Row } from "@/components/DataTable";
import ValueChart from "@/components/ValueChart";
import { BOND_TYPES, BondType } from "@/lib/bonds";
import { KIND_LABEL, money, pct, price, qty, signed, tone } from "@/lib/format";
import { computeCash, computePositions, summarize } from "@/lib/portfolio";
import { valueSeries } from "@/lib/series";
import { loadBondWarnings } from "@/lib/bondChecks";
import { latestFx, listAccounts, listInstruments, listPortfolios, loadPortfolioInput, portfolioCash, portfolioItems, positionKey } from "@/lib/repo";

export const dynamic = "force-dynamic";

const OPEN_COLUMNS: Column[] = [
  { key: "instrument", label: "Instrument", filter: "text" },
  { key: "rodzaj", label: "Rodzaj", filter: "select" },
  { key: "konto", label: "Konto", filter: "select" },
  { key: "ilosc", label: "Ilość", numeric: true },
  { key: "srednia", label: "Śr. cena", numeric: true },
  { key: "kurs", label: "Kurs", numeric: true },
  { key: "koszt", label: "Koszt (PLN)", numeric: true, total: "money" },
  { key: "wartosc", label: "Wartość (PLN)", numeric: true, total: "money" },
  { key: "wynik", label: "Wynik", numeric: true, total: "signed" },
  { key: "proc", label: "%", numeric: true },
  { key: "dywidendy", label: "Dywid.", numeric: true, total: "money" },
  { key: "udzial", label: "Udział", numeric: true },
];

const CLOSED_COLUMNS: Column[] = [
  { key: "instrument", label: "Instrument", filter: "text" },
  { key: "konto", label: "Konto", filter: "select" },
  { key: "wynik", label: "Wynik zrealizowany", numeric: true, total: "signed" },
  { key: "dywidendy", label: "Dywidendy netto", numeric: true, total: "money" },
];

export default async function PortfolioPage({ searchParams }: { searchParams: Promise<{ konto?: string; portfel?: string }> }) {
  const { konto, portfel } = await searchParams;
  const accountFilter = konto ? Number(konto) : null;
  const portfolios = listPortfolios();
  const custom = portfel ? portfolios.find((p) => p.id === Number(portfel)) ?? null : null;
  const members = custom ? portfolioItems().get(custom.id) ?? new Set<string>() : null;
  const cashMembers = custom ? portfolioCash().get(custom.id) ?? new Set<number>() : null;
  const inPortfolio = (accountId: number, instrumentId: number) => members === null || members.has(positionKey(accountId, instrumentId));
  const allAccounts = listAccounts();
  const accounts =
    members === null ? allAccounts : allAccounts.filter((a) => cashMembers!.has(a.id) || [...members].some((k) => k.startsWith(`${a.id}:`)));
  const href = (q: { konto?: number | null; portfel?: number | null }) => {
    const sp = new URLSearchParams();
    if (q.portfel) sp.set("portfel", String(q.portfel));
    if (q.konto) sp.set("konto", String(q.konto));
    const s = sp.toString();
    return s ? `/?${s}` : "/";
  };
  const instruments = new Map(listInstruments().map((i) => [i.id, i]));
  const accName = new Map(allAccounts.map((a) => [a.id, a.name]));
  const input = loadPortfolioInput();
  const all = computePositions(input).filter(
    (p) => (accountFilter === null || p.accountId === accountFilter) && inPortfolio(p.accountId, p.instrumentId),
  );
  // gotówka: w całym portfelu każde konto śledzące środki (także z saldem 0), we własnym tylko wybrane konta
  const cash = computeCash(input.transactions, input.accounts ?? [], input.fxNow).filter(
    (c) => (accountFilter === null || c.accountId === accountFilter) && (cashMembers === null || cashMembers.has(c.accountId)),
  );
  const summary = summarize(all, cash);
  const open = all.filter((p) => p.quantity > 0).sort((a, b) => (b.valuePln ?? b.costPln) - (a.valuePln ?? a.costPln));
  const closed = all.filter((p) => p.quantity === 0);
  const fx = latestFx();
  const bondIssues = loadBondWarnings(all, input);
  const series = valueSeries({
    position: (a, i) => (accountFilter === null || a === accountFilter) && inPortfolio(a, i),
    cash: (a) => (accountFilter === null || a === accountFilter) && (cashMembers === null || cashMembers.has(a)),
  });

  const byKind = new Map<string, number>();
  for (const p of open) {
    const k = instruments.get(p.instrumentId)?.kind ?? "STOCK";
    byKind.set(k, (byKind.get(k) ?? 0) + (p.valuePln ?? p.costPln));
  }

  if (input.transactions.length === 0) {
    return (
      <>
        <h1>Portfel</h1>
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

  const instCell = (id: number, accountId: number) => {
    const inst = instruments.get(id)!;
    return { inst, account: accName.get(accountId) ?? "" };
  };
  const accountLink = (id: number) => <Link href={`/konta/${id}`}>{accName.get(id)}</Link>;

  const openRows: Row[] = [
    ...open.map((p): Row => {
      const { inst, account } = instCell(p.instrumentId, p.accountId);
      const value = p.valuePln ?? p.costPln;
      const share = summary.totalPln ? value / summary.totalPln : null;
      const kind = KIND_LABEL[inst.kind];
      const ret = p.unrealizedPln !== null && p.costPln ? p.unrealizedPln / p.costPln : null;
      return {
        key: `${p.accountId}:${p.instrumentId}`,
        cells: [
          <>
            <Link className="sym" href={`/instrumenty/${inst.id}`}>
              {inst.symbol}
            </Link>
            {p.valueEstimated && <span className="chip">szacunek</span>}
            {p.oversold && <span className="chip warn">sprzedano więcej niż kupiono</span>}
            {p.missingFx && <span className="chip warn">brak kursu waluty</span>}
            <div className="muted small">{inst.name ?? (inst.bond_type ? BOND_TYPES[inst.bond_type as BondType]?.label : "")}</div>
          </>,
          <>
            {kind}
            {inst.bond_type && <span className="muted"> {inst.bond_type}</span>}
          </>,
          <span className="muted">{accountLink(p.accountId)}</span>,
          qty(p.quantity),
          p.avgPriceCur !== null ? price(p.avgPriceCur) : "–",
          p.lastPrice !== null ? (
            <>
              {price(p.lastPrice)} <span className="muted small">{inst.kind === "BOND" ? "PLN" : inst.currency}</span>
              <div className="muted small">{p.lastPriceDate}</div>
            </>
          ) : (
            <span className="chip warn">brak</span>
          ),
          money(p.costPln),
          p.valuePln !== null ? (
            money(p.valuePln)
          ) : (
            <>
              {money(p.costPln)}
              <div className="muted small">wg kosztu</div>
            </>
          ),
          <span className={tone(p.unrealizedPln)}>{signed(p.unrealizedPln)}</span>,
          <span className={tone(p.unrealizedPln)}>{ret !== null ? pct(ret) : "–"}</span>,
          p.dividendsNetPln ? money(p.dividendsNetPln) : "",
          pct(share).replace("+", ""),
        ],
        sort: [inst.symbol, kind, account, p.quantity, p.avgPriceCur, p.lastPrice, p.costPln, value, p.unrealizedPln, ret, p.dividendsNetPln || null, share],
        filter: [`${inst.symbol} ${inst.name ?? ""} ${inst.bond_type ?? ""}`, kind, account],
      };
    }),
    ...cash.map((c): Row => {
      const account = accName.get(c.accountId) ?? "";
      const share = summary.totalPln && c.valuePln !== null ? c.valuePln / summary.totalPln : null;
      return {
        key: `cash:${c.accountId}`,
        cells: [
          <>
            <Link className="sym" href={`/konta/${c.accountId}`}>
              Gotówka {c.currency}
            </Link>
            {c.approx && <span className="chip warn">przybliżona</span>}
            {c.balance < 0 && <span className="chip warn">ujemne saldo</span>}
            {c.valuePln === null && <span className="chip warn">brak kursu waluty</span>}
            <div className="muted small">wolne środki</div>
          </>,
          "Gotówka",
          <span className="muted">{accountLink(c.accountId)}</span>,
          money(c.balance, c.currency),
          "",
          "",
          money(c.valuePln),
          money(c.valuePln),
          "",
          "",
          "",
          pct(share).replace("+", ""),
        ],
        sort: [`Gotówka ${c.currency}`, "Gotówka", account, null, null, null, c.valuePln, c.valuePln, null, null, null, share],
        filter: [`Gotówka ${c.currency} ${c.currency}`, "Gotówka", account],
      };
    }),
  ];

  const closedRows: Row[] = closed.map((p) => {
    const { inst, account } = instCell(p.instrumentId, p.accountId);
    return {
      key: `${p.accountId}:${p.instrumentId}`,
      cells: [
        <Link key="i" className="sym" href={`/instrumenty/${inst.id}`}>
          {inst.symbol}
        </Link>,
        <span key="a" className="muted">
          {accountLink(p.accountId)}
        </span>,
        <span key="w" className={tone(p.realizedPln)}>
          {signed(p.realizedPln)}
        </span>,
        money(p.dividendsNetPln),
      ],
      sort: [inst.symbol, account, p.realizedPln, p.dividendsNetPln],
      filter: [`${inst.symbol} ${inst.name ?? ""}`, account],
    };
  });

  return (
    <>
      <div className="head">
        <h1>{custom ? custom.name : "Portfel"}</h1>
        <div className="actions">
          {custom ? (
            <Link className="btn" href={`/portfele/${custom.id}`}>
              Edytuj skład
            </Link>
          ) : null}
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
          <Link href="/portfele" className="add">
            + portfel
          </Link>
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

      {custom && all.length === 0 && cash.length === 0 && (
        <div className="panel empty">
          Portfel „{custom.name}” nie ma jeszcze pozycji. <Link href={`/portfele/${custom.id}`}>Dodaj instrumenty</Link>
        </div>
      )}

      <section className="stats">
        <div className="stat">
          <div className="label">Wartość</div>
          <div className="value">{money(summary.totalPln)}</div>
          <div className="sub">
            {cash.length > 0 ? `papiery ${money(summary.valuePln)} · gotówka ${money(summary.cashPln)}` : `koszt ${money(summary.costPln)}`}
          </div>
        </div>
        <div className="stat">
          <div className="label">Wynik niezrealizowany</div>
          <div className={`value ${tone(summary.unrealizedPln)}`}>{signed(summary.unrealizedPln)}</div>
          <div className="sub">{pct(summary.costPln ? summary.unrealizedPln / summary.costPln : null)}</div>
        </div>
        <div className="stat">
          <div className="label">Zrealizowany</div>
          <div className={`value ${tone(summary.realizedPln)}`}>{signed(summary.realizedPln)}</div>
          <div className="sub">ze sprzedaży</div>
        </div>
        <div className="stat">
          <div className="label">Dywidendy i odsetki</div>
          <div className={`value ${tone(summary.dividendsNetPln)}`}>{signed(summary.dividendsNetPln)}</div>
          <div className="sub">netto, po podatku u źródła</div>
        </div>
        <div className="stat">
          <div className="label">Wynik całkowity</div>
          <div className={`value ${tone(summary.totalResultPln)}`}>{signed(summary.totalResultPln)}</div>
          <div className="sub">
            {[...byKind, ...(summary.cashPln ? ([["CASH", summary.cashPln]] as [string, number][]) : [])]
              .map(([k, v]) => `${k === "CASH" ? "Gotówka" : KIND_LABEL[k]} ${pct(summary.totalPln ? v / summary.totalPln : null).replace("+", "")}`)
              .join(" · ")}
          </div>
        </div>
      </section>

      {bondIssues.length > 0 && (
        <div className="note warn">
          <b>Oprocentowanie obligacji do sprawdzenia</b>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {bondIssues.map((w, i) => (
              <li key={i}>
                <Link href={`/instrumenty/${w.instrumentId}`}>{w.symbol}</Link>: {w.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary.positionsWithoutPrice > 0 && (
        <div className="note warn">
          {summary.positionsWithoutPrice} poz. bez kursu jest liczonych po koszcie. Uzupełnij kurs w zakładce{" "}
          <Link href="/instrumenty">Instrumenty</Link> lub odśwież notowania w <Link href="/dane">Kursy i kopie</Link>.
        </div>
      )}

      {series.rows.length > 1 && <ValueChart rows={series.rows} note={series.note} />}

      <section className="panel scroll">
        <h2>Otwarte pozycje{cash.length > 0 ? " i gotówka" : ""}</h2>
        <DataTable columns={OPEN_COLUMNS} rows={openRows} prefix="p" defaultSort="-wartosc" />
        {fx.size > 0 && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            Kursy NBP: {[...fx].map(([c, v]) => `${c} ${price(v.rate)} (${v.date})`).join(", ")}. Wycena obligacji szacunkowa,
            brutto, bez opłaty za przedterminowy wykup.
          </p>
        )}
      </section>

      {closed.length > 0 && (
        <details className="panel scroll">
          <summary>
            <strong>Zamknięte pozycje</strong> <span className="muted">({closed.length})</span>
          </summary>
          <div style={{ marginTop: 10 }}>
            <DataTable columns={CLOSED_COLUMNS} rows={closedRows} prefix="z" defaultSort="-wynik" />
          </div>
        </details>
      )}
    </>
  );
}
