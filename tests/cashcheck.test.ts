import { describe, expect, it } from "vitest";
import { lowestCashFrom, type Tx } from "@/lib/portfolio";

let id = 0;
const tx = (p: Partial<Tx>): Tx =>
  ({ id: ++id, accountId: 1, instrumentId: null, type: "DEPOSIT", date: "2026-01-01", quantity: 0, price: 0, fee: 0, amount: null, tax: 0, currency: "PLN", fxRate: null, ...p }) as Tx;
const acc = { id: 1, name: "K", currency: "PLN", trackCash: true } as never;

describe("sprawdzenie środków przy zakupie", () => {
  it("liczy saldo przed dniem zakupu i najniższe saldo potem", () => {
    const txs = [
      tx({ type: "DEPOSIT", amount: 1000, date: "2026-01-01" }),
      tx({ type: "BUY", instrumentId: 5, quantity: 5, price: 100, date: "2026-02-01" }),
      tx({ type: "WITHDRAWAL", amount: 400, date: "2026-03-01" }),
    ];
    expect(lowestCashFrom(txs, acc, new Map(), "2026-02-01")).toEqual({ lowest: 100, date: "2026-03-01", before: 1000 });
  });

  it("wpłata tego samego dnia pokrywa zakup", () => {
    const txs = [tx({ type: "BUY", instrumentId: 5, quantity: 10, price: 100, date: "2026-02-01" }), tx({ type: "DEPOSIT", amount: 1000, date: "2026-02-01" })];
    expect(lowestCashFrom(txs, acc, new Map(), "2026-02-01").lowest).toBe(0);
  });

  it("wykrywa brak środków", () => {
    const txs = [tx({ type: "DEPOSIT", amount: 300, date: "2026-01-01" }), tx({ type: "BUY", instrumentId: 5, quantity: 5, price: 100, fee: 1, date: "2026-02-01" })];
    expect(lowestCashFrom(txs, acc, new Map(), "2026-02-01").lowest).toBe(-201);
  });
});
