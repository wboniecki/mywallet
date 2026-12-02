import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate } from "@/lib/db";
import { cashEffect, computeCash, summarize, type Tx } from "@/lib/portfolio";

const tx = (p: Partial<Tx>): Tx => ({
  id: 1,
  accountId: 1,
  instrumentId: null,
  type: "DEPOSIT",
  date: "2026-01-02",
  quantity: 0,
  price: 0,
  fee: 0,
  amount: null,
  tax: 0,
  currency: "USD",
  fxRate: null,
  ...p,
});

describe("gotówka na kontach", () => {
  it("liczy wpływ operacji na gotówkę", () => {
    expect(cashEffect(tx({ type: "DEPOSIT", amount: 100 }))).toBe(100);
    expect(cashEffect(tx({ type: "WITHDRAWAL", amount: 40 }))).toBe(-40);
    expect(cashEffect(tx({ type: "TAX", amount: 3 }))).toBe(-3);
    expect(cashEffect(tx({ type: "OTHER", amount: -5 }))).toBe(-5);
    expect(cashEffect(tx({ type: "BUY", instrumentId: 1, quantity: 2, price: 10, fee: 1 }))).toBe(-21);
    expect(cashEffect(tx({ type: "SELL", instrumentId: 1, quantity: 2, price: 10, fee: 1 }))).toBe(19);
    expect(cashEffect(tx({ type: "DIVIDEND", instrumentId: 1, amount: 10, tax: 1.5 }))).toBe(8.5);
    // dokładna kwota z importu ma pierwszeństwo
    expect(cashEffect(tx({ type: "BUY", instrumentId: 1, quantity: 2, price: 10, cash: -20.37 }))).toBe(-20.37);
  });

  it("saldo konta w jego walucie, wycena w PLN i wliczenie do portfela", () => {
    const txs = [
      tx({ id: 1, type: "DEPOSIT", amount: 1000 }),
      tx({ id: 2, type: "BUY", instrumentId: 7, quantity: 3, price: 100, fee: 0 }),
      tx({ id: 3, type: "DIVIDEND", instrumentId: 7, amount: 10, tax: 1.5 }),
      tx({ id: 4, accountId: 2, currency: "PLN", type: "BUY", instrumentId: 8, quantity: 1, price: 100 }),
    ];
    const accounts = [
      { id: 1, name: "XTB_USD", currency: "USD", trackCash: true },
      { id: 2, name: "Obligacje", currency: "PLN", trackCash: false },
    ];
    const cash = computeCash(txs, accounts, new Map([["USD", 4]]));
    expect(cash).toEqual([{ accountId: 1, currency: "USD", balance: 708.5, valuePln: 2834, approx: false }]);
    const s = summarize([], cash);
    expect(s.cashPln).toBe(2834);
    expect(s.totalPln).toBe(2834);
  });

  it("migracja 4 rozdziela konto XTB na konta walutowe", () => {
    const db = new Database(":memory:");
    migrate(db, 3);
    db.exec(`
      INSERT INTO accounts(id, name) VALUES (1, 'XTB'), (2, 'IKE');
      INSERT INTO instruments(id, symbol, kind, currency) VALUES (1, 'PZU.PL', 'STOCK', 'PLN'), (2, 'T.US', 'STOCK', 'USD');
      INSERT INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, currency, source, external_id) VALUES
        (1, 1, 'BUY', '2026-01-02', 1, 50, 'PLN', 'xtb', 'xtb:1'),
        (1, 2, 'BUY', '2026-01-02', 1, 20, 'USD', 'xtb', 'xtb:2'),
        (2, 1, 'BUY', '2026-01-02', 1, 50, 'PLN', 'manual', NULL);
    `);
    migrate(db);
    const accounts = db.prepare("SELECT name, currency, track_cash FROM accounts ORDER BY name").all();
    expect(accounts).toEqual([
      { name: "IKE", currency: "PLN", track_cash: 0 },
      { name: "XTB_PLN", currency: "PLN", track_cash: 1 },
      { name: "XTB_USD", currency: "USD", track_cash: 1 },
    ]);
    const moved = db.prepare("SELECT a.name, t.external_id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.source = 'xtb' ORDER BY 2").all();
    expect(moved).toEqual([
      { name: "XTB_PLN", external_id: "xtb:1" },
      { name: "XTB_USD", external_id: "xtb:2" },
    ]);
    // operacja gotówkowa bez instrumentu
    db.prepare("INSERT INTO transactions(account_id, type, trade_date, amount, cash, currency) VALUES (2, 'DEPOSIT', '2026-01-03', 100, 100, 'PLN')").run();
    expect(() => db.prepare("INSERT INTO transactions(account_id, type, trade_date, currency) VALUES (2, 'BUY', '2026-01-03', 'PLN')").run()).toThrow();
    db.close();
  });
});
