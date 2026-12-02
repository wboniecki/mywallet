import Link from "next/link";
import { BOND_TYPES, BondType } from "@/lib/bonds";
import { KIND_LABEL, money, pct, price, qty, signed, tone } from "@/lib/format";
import { computeCash, computePositions, summarize } from "@/lib/portfolio";
import { latestFx, listAccounts, listInstruments, loadPortfolioInput } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default async function PortfolioPage({ searchParams }: { searchParams: Promise<{ konto?: string }> }) {
  const { konto } = await searchParams;
  const accountFilter = konto ? Number(konto) : null;
  const accounts = listAccounts();
  const instruments = new Map(listInstruments().map((i) => [i.id, i]));
  const accName = new Map(accounts.map((a) => [a.id, a.name]));
  const input = loadPortfolioInput();
  const all = computePositions(input).filter((p) => accountFilter === null || p.accountId === accountFilter);
  const cash = computeCash(input.transactions, input.accounts ?? [], input.fxNow).filter(
    (c) => (accountFilter === null || c.accountId === accountFilter) && (Math.abs(c.balance) >= 0.005 || accountFilter !== null),
  );
  const summary = summarize(all, cash);
  const open = all.filter((p) => p.quantity > 0).sort((a, b) => (b.valuePln ?? b.costPln) - (a.valuePln ?? a.costPln));
  const closed = all.filter((p) => p.quantity === 0);
  const fx = latestFx();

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

  return (
    <>
      <div className="head">
        <h1>Portfel</h1>
        <Link className="btn primary" href="/transakcje/nowa">
          Dodaj transakcję
        </Link>
      </div>

      {accounts.length > 1 && (
        <div className="chips">
          <Link href="/" className={accountFilter === null ? "on" : ""}>
            Wszystkie konta
          </Link>
          {accounts.map((a) => (
            <Link key={a.id} href={`/?konto=${a.id}`} className={accountFilter === a.id ? "on" : ""}>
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

      {summary.positionsWithoutPrice > 0 && (
        <div className="note warn">
          {summary.positionsWithoutPrice} poz. bez kursu jest liczonych po koszcie. Uzupełnij kurs w zakładce{" "}
          <Link href="/instrumenty">Instrumenty</Link> lub odśwież notowania w <Link href="/dane">Kursy i kopie</Link>.
        </div>
      )}

      <section className="panel scroll">
        <h2>Otwarte pozycje{cash.length > 0 ? " i gotówka" : ""}</h2>
        <table>
          <thead>
            <tr>
              <th>Instrument</th>
              <th>Konto</th>
              <th className="n">Ilość</th>
              <th className="n">Śr. cena</th>
              <th className="n">Kurs</th>
              <th className="n">Koszt (PLN)</th>
              <th className="n">Wartość (PLN)</th>
              <th className="n">Wynik</th>
              <th className="n">%</th>
              <th className="n">Dywid.</th>
              <th className="n">Udział</th>
            </tr>
          </thead>
          <tbody>
            {open.map((p) => {
              const inst = instruments.get(p.instrumentId)!;
              const share = summary.totalPln ? (p.valuePln ?? p.costPln) / summary.totalPln : null;
              return (
                <tr key={`${p.accountId}:${p.instrumentId}`}>
                  <td>
                    <Link className="sym" href={`/instrumenty/${inst.id}`}>
                      {inst.symbol}
                    </Link>
                    <span className="chip">{inst.bond_type ? inst.bond_type : KIND_LABEL[inst.kind]}</span>
                    {p.valueEstimated && <span className="chip">szacunek</span>}
                    {p.oversold && <span className="chip warn">sprzedano więcej niż kupiono</span>}
                    {p.missingFx && <span className="chip warn">brak kursu waluty</span>}
                    <div className="muted small">
                      {inst.name ?? (inst.bond_type ? BOND_TYPES[inst.bond_type as BondType]?.label : "")}
                    </div>
                  </td>
                  <td className="muted">{accName.get(p.accountId)}</td>
                  <td className="n">{qty(p.quantity)}</td>
                  <td className="n">{p.avgPriceCur !== null ? price(p.avgPriceCur) : "–"}</td>
                  <td className="n">
                    {p.lastPrice !== null ? (
                      <>
                        {price(p.lastPrice)} <span className="muted small">{inst.kind === "BOND" ? "PLN" : inst.currency}</span>
                        <div className="muted small">{p.lastPriceDate}</div>
                      </>
                    ) : (
                      <span className="chip warn">brak</span>
                    )}
                  </td>
                  <td className="n">{money(p.costPln)}</td>
                  <td className="n">{money(p.valuePln)}</td>
                  <td className={`n ${tone(p.unrealizedPln)}`}>{signed(p.unrealizedPln)}</td>
                  <td className={`n ${tone(p.unrealizedPln)}`}>
                    {p.unrealizedPln !== null && p.costPln ? pct(p.unrealizedPln / p.costPln) : "–"}
                  </td>
                  <td className="n">{p.dividendsNetPln ? money(p.dividendsNetPln) : ""}</td>
                  <td className="n">{pct(share).replace("+", "")}</td>
                </tr>
              );
            })}
            {cash.map((c) => (
              <tr key={`cash:${c.accountId}`}>
                <td>
                  <Link className="sym" href="/konta">
                    Gotówka {c.currency}
                  </Link>
                  {c.approx && <span className="chip warn">przybliżona</span>}
                  {c.balance < 0 && <span className="chip warn">ujemne saldo</span>}
                  {c.valuePln === null && <span className="chip warn">brak kursu waluty</span>}
                  <div className="muted small">wolne środki</div>
                </td>
                <td className="muted">{accName.get(c.accountId)}</td>
                <td className="n">{money(c.balance, c.currency)}</td>
                <td colSpan={2}></td>
                <td className="n">{money(c.valuePln)}</td>
                <td className="n">{money(c.valuePln)}</td>
                <td colSpan={3}></td>
                <td className="n">{pct(summary.totalPln && c.valuePln !== null ? c.valuePln / summary.totalPln : null).replace("+", "")}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5}>Razem</td>
              <td className="n">{money(summary.costPln + summary.cashPln)}</td>
              <td className="n">{money(summary.totalPln)}</td>
              <td className={`n ${tone(summary.unrealizedPln)}`}>{signed(summary.unrealizedPln)}</td>
              <td colSpan={3}></td>
            </tr>
          </tfoot>
        </table>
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
          <table style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>Instrument</th>
                <th>Konto</th>
                <th className="n">Wynik zrealizowany</th>
                <th className="n">Dywidendy netto</th>
              </tr>
            </thead>
            <tbody>
              {closed.map((p) => (
                <tr key={`${p.accountId}:${p.instrumentId}`}>
                  <td className="sym">{instruments.get(p.instrumentId)?.symbol}</td>
                  <td className="muted">{accName.get(p.accountId)}</td>
                  <td className={`n ${tone(p.realizedPln)}`}>{signed(p.realizedPln)}</td>
                  <td className="n">{money(p.dividendsNetPln)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
