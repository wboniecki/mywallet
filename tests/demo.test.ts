import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate } from "@/lib/db";
import { clearPortfolioData, DEMO_SPLITS, demoMarket, loadDemo, workday } from "@/lib/demo";
import { adjustForSplits, type PricePoint } from "@/lib/history";
import { cashEffect } from "@/lib/portfolio";
import { toTx, type TxRow } from "@/lib/repo";

function freshDb() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

describe("dane demo", () => {
  it("wczytują się do pustej bazy (bez sieci: ceny przybliżone)", () => {
    const db = freshDb();
    const s = db.transaction(() => loadDemo(db, demoMarket(new Map(), new Map()), "2026-11-30"))();
    expect(s.accounts).toBe(6);
    expect(s.instruments).toBe(19);
    expect(s.portfolios).toBe(3);
    expect(s.transactions).toBeGreaterThan(200);
    expect(s.fallbacks).toContain("USD");

    const byType = Object.fromEntries(
      (db.prepare("SELECT type, COUNT(*) AS n FROM transactions GROUP BY type").all() as { type: string; n: number }[]).map((r) => [r.type, r.n]),
    );
    expect(byType.BUY).toBeGreaterThan(60);
    expect(byType.SELL).toBe(8);
    expect(byType.DIVIDEND).toBeGreaterThan(30);
    expect(byType.WITHDRAWAL).toBeGreaterThan(2);
    expect(byType.DEPOSIT).toBeGreaterThan(90);
    // operacje walutowe mają kurs NBP
    expect((db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE currency <> 'PLN' AND fx_rate IS NULL").get() as { n: number }).n).toBe(0);
    // obserwowane i alerty
    expect((db.prepare("SELECT COUNT(*) AS n FROM instruments WHERE watched = 1").get() as { n: number }).n).toBe(3);
    expect((db.prepare("SELECT COUNT(*) AS n FROM alert_rules").get() as { n: number }).n).toBe(2);
  });

  it("saldo gotówki żadnego konta nie spada poniżej zera, a pozycje poniżej zera sztuk", () => {
    const db = freshDb();
    db.transaction(() => loadDemo(db, demoMarket(new Map(), new Map()), "2026-11-30"))();
    const rows = db.prepare("SELECT * FROM transactions ORDER BY trade_date, id").all() as TxRow[];
    const cash = new Map<number, number>();
    const qty = new Map<string, number>();
    for (const r of rows) {
      const t = toTx(r);
      cash.set(t.accountId, (cash.get(t.accountId) ?? 0) + cashEffect(t));
      expect(cash.get(t.accountId)!, `${r.trade_date} ${r.type} konto ${r.account_id}`).toBeGreaterThan(-0.01);
      if (t.instrumentId !== null && (t.type === "BUY" || t.type === "SELL")) {
        const k = `${t.accountId}:${t.instrumentId}`;
        qty.set(k, (qty.get(k) ?? 0) + (t.type === "BUY" ? t.quantity : -t.quantity));
        expect(qty.get(k)!).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("korzysta z pobranych notowań i kursów, a operacje z przyszłości pomija", () => {
    const db = freshDb();
    const prices = new Map([["PKO.WA", [{ date: "2022-12-30", close: 31.5 }]]]);
    const fx = new Map([["USD", [{ date: "2022-12-30", close: 4.4018 }]]]);
    const s = db.transaction(() => loadDemo(db, demoMarket(prices, fx), "2023-01-31"))();
    expect(s.fallbacks).not.toContain("PKO.WA");
    const pko = db
      .prepare("SELECT t.price FROM transactions t JOIN instruments i ON i.id = t.instrument_id WHERE i.symbol = 'PKO.PL' AND t.type = 'BUY'")
      .get() as { price: number };
    expect(pko.price).toBe(31.5);
    const usd = db.prepare("SELECT fx_rate FROM transactions WHERE currency = 'USD' LIMIT 1").get() as { fx_rate: number };
    expect(usd.fx_rate).toBe(4.4018);
    expect((db.prepare("SELECT MAX(trade_date) AS d FROM transactions").get() as { d: string }).d <= "2023-01-31").toBe(true);
  });

  it("czyszczenie usuwa dane portfela, a zostawia benchmarki", () => {
    const db = freshDb();
    db.transaction(() => loadDemo(db, demoMarket(new Map(), new Map()), "2026-11-30"))();
    clearPortfolioData(db);
    for (const t of ["accounts", "instruments", "transactions", "portfolios", "alert_rules"])
      expect((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM benchmarks").get() as { n: number }).n).toBe(3);
  });

  it("przypadki splitów: jednostki rozpoznawane po cenie jak w aplikacji", () => {
    const db = freshDb();
    const market = demoMarket(new Map(), new Map());
    db.transaction(() => loadDemo(db, market, "2026-11-30"))();
    const splits = new Map<number, { date: string; ratio: number }[]>();
    for (const r of db.prepare("SELECT instrument_id, date, ratio FROM splits ORDER BY date").all() as { instrument_id: number; date: string; ratio: number }[])
      splits.set(r.instrument_id, [...(splits.get(r.instrument_id) ?? []), { date: r.date, ratio: r.ratio }]);
    expect(splits.size).toBe(DEMO_SPLITS.length);

    const rows = db
      .prepare("SELECT t.*, i.symbol, i.quote_symbol FROM transactions t JOIN instruments i ON i.id = t.instrument_id WHERE t.type IN ('BUY','SELL') AND i.symbol IN ('NVDA.US','DNP.PL','AMCR.US') ORDER BY t.trade_date, t.id")
      .all() as (TxRow & { symbol: string; quote_symbol: string })[];
    // skorygowana historia (jak z Yahoo) w dniach transakcji
    const prices = new Map<number, PricePoint[]>();
    for (const r of rows) prices.set(r.instrument_id!, [...(prices.get(r.instrument_id!) ?? []), { date: r.trade_date, close: market.price(r.quote_symbol, r.trade_date) }]);
    const txs = rows.map(toTx);
    const adj = adjustForSplits(txs, splits, prices);
    const qty = (sym: string, list: typeof txs) =>
      list.reduce((q, t, i) => (rows[i].symbol === sym ? q + (t.type === "BUY" ? t.quantity : -t.quantity) : q), 0);
    const factor = (i: number) => adj[i].quantity / txs[i].quantity;

    rows.forEach((r, i) => {
      if (r.symbol === "NVDA.US") expect(factor(i)).toBe(1); // już przeliczone przez brokera
      if (r.symbol === "AMCR.US") expect(factor(i)).toBeCloseTo(0.2); // zamknięte przed scaleniem 1:5
      if (r.symbol === "DNP.PL") expect(factor(i)).toBe(r.trade_date < "2025-07-31" ? 10 : 1); // przed splitem 10:1 i po nim
    });
    expect(rows.some((r) => r.symbol === "DNP.PL" && r.source === "manual" && r.trade_date < "2025-07-31")).toBe(true);
    expect(rows.some((r) => r.symbol === "DNP.PL" && r.trade_date > "2025-07-31")).toBe(true);
    // pozycje zamknięte przed splitem po przeliczeniu nadal mają zero sztuk; wartość transakcji się nie zmienia
    expect(qty("AMCR.US", adj)).toBeCloseTo(0);
    adj.forEach((t, i) => expect(t.quantity * t.price).toBeCloseTo(txs[i].quantity * txs[i].price, 6));
  });

  it("dzień roboczy przesuwa weekend na poniedziałek", () => {
    expect(workday(2023, 1, 8)).toBe("2023-01-09"); // niedziela
    expect(workday(2023, 1, 7)).toBe("2023-01-09"); // sobota
    expect(workday(2023, 1, 5)).toBe("2023-01-05");
  });
});
