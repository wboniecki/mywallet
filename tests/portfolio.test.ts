import { describe, expect, it } from "vitest";
import { computePositions, Instrument, summarize, Tx } from "@/lib/portfolio";

const inst = (id: number, symbol: string, kind: Instrument["kind"] = "STOCK", currency = "PLN", bondType: string | null = null): Instrument => ({
  id,
  symbol,
  name: null,
  kind,
  currency,
  bondType,
  nominal: kind === "BOND" ? 100 : null,
});

let nextId = 1;
const tx = (p: Partial<Tx> & Pick<Tx, "type" | "instrumentId" | "date">): Tx => ({
  id: nextId++,
  accountId: 1,
  quantity: 0,
  price: 0,
  fee: 0,
  amount: null,
  tax: 0,
  currency: "PLN",
  fxRate: null,
  ...p,
});

describe("pozycje", () => {
  it("średnia cena, sprzedaż częściowa i wynik zrealizowany", () => {
    const instruments = new Map([[1, inst(1, "PKN")]]);
    const positions = computePositions({
      transactions: [
        tx({ type: "BUY", instrumentId: 1, date: "2024-01-10", quantity: 10, price: 60, fee: 5 }),
        tx({ type: "BUY", instrumentId: 1, date: "2024-02-10", quantity: 10, price: 70, fee: 5 }),
        tx({ type: "SELL", instrumentId: 1, date: "2024-03-10", quantity: 5, price: 80, fee: 2 }),
        tx({ type: "DIVIDEND", instrumentId: 1, date: "2024-06-10", amount: 60, tax: 11.4 }),
      ],
      instruments,
      lastPrices: new Map([[1, { close: 75, date: "2024-07-01" }]]),
      fxNow: new Map(),
      bondRates: new Map(),
      asOf: "2024-07-01",
    });
    const p = positions[0];
    expect(p.quantity).toBe(15);
    // koszt 1310 -> po sprzedaży 1/4: 982.5
    expect(p.costPln).toBeCloseTo(982.5);
    expect(p.avgPriceCur).toBeCloseTo(65.5);
    expect(p.realizedPln).toBeCloseTo(398 - 327.5);
    expect(p.dividendsNetPln).toBeCloseTo(48.6);
    expect(p.valuePln).toBeCloseTo(1125);
    expect(p.unrealizedPln).toBeCloseTo(142.5);
    const s = summarize(positions);
    expect(s.totalResultPln).toBeCloseTo(142.5 + 70.5 + 48.6);
  });

  it("akcje zagraniczne: koszt po kursie z transakcji, wartość po bieżącym", () => {
    const positions = computePositions({
      transactions: [tx({ type: "BUY", instrumentId: 2, date: "2024-01-10", quantity: 2, price: 100, currency: "USD", fxRate: 4 })],
      instruments: new Map([[2, inst(2, "AAPL.US", "STOCK", "USD")]]),
      lastPrices: new Map([[2, { close: 110, date: "2024-07-01" }]]),
      fxNow: new Map([["USD", 3.9]]),
      bondRates: new Map(),
      asOf: "2024-07-01",
    });
    expect(positions[0].costPln).toBeCloseTo(800);
    expect(positions[0].valuePln).toBeCloseTo(858);
    expect(positions[0].avgPriceCur).toBeCloseTo(100);
  });

  it("brak kursu waluty jest sygnalizowany", () => {
    const positions = computePositions({
      transactions: [tx({ type: "BUY", instrumentId: 2, date: "2024-01-10", quantity: 1, price: 100, currency: "USD" })],
      instruments: new Map([[2, inst(2, "AAPL.US", "STOCK", "USD")]]),
      lastPrices: new Map(),
      fxNow: new Map(),
      bondRates: new Map(),
      asOf: "2024-07-01",
    });
    expect(positions[0].missingFx).toBe(true);
  });

  it("bez kursu z dnia transakcji używa tymczasowo kursu bieżącego", () => {
    const positions = computePositions({
      transactions: [tx({ type: "BUY", instrumentId: 2, date: "2024-01-10", quantity: 1, price: 100, currency: "USD" })],
      instruments: new Map([[2, inst(2, "AAPL.US", "STOCK", "USD")]]),
      lastPrices: new Map(),
      fxNow: new Map([["USD", 4]]),
      bondRates: new Map(),
      asOf: "2024-07-01",
    });
    expect(positions[0].costPln).toBeCloseTo(400);
    expect(positions[0].missingFx).toBe(true);
  });

  it("obligacje: partie FIFO i wycena z oprocentowania", () => {
    const positions = computePositions({
      transactions: [
        tx({ type: "BUY", instrumentId: 3, date: "2024-01-15", quantity: 10, price: 100 }),
        tx({ type: "BUY", instrumentId: 3, date: "2025-01-15", quantity: 10, price: 100 }),
        tx({ type: "SELL", instrumentId: 3, date: "2025-06-01", quantity: 5, price: 107 }),
      ],
      instruments: new Map([[3, inst(3, "EDO0134", "BOND", "PLN", "EDO")]]),
      lastPrices: new Map(),
      fxNow: new Map(),
      bondRates: new Map([[3, { 1: 6.8, 2: 5 }]]),
      asOf: "2026-01-15",
    });
    const p = positions[0];
    expect(p.quantity).toBe(15);
    expect(p.lots[0]).toMatchObject({ date: "2024-01-15", quantity: 5 });
    // 5 szt. po 2 latach (112.14) + 10 szt. po roku (106.8)
    expect(p.valuePln).toBeCloseTo(5 * 112.14 + 10 * 106.8, 1);
    expect(p.valueEstimated).toBe(true);
  });

  it("sprzedaż ponad stan jest oznaczana", () => {
    const positions = computePositions({
      transactions: [
        tx({ type: "BUY", instrumentId: 1, date: "2024-01-10", quantity: 1, price: 10 }),
        tx({ type: "SELL", instrumentId: 1, date: "2024-01-11", quantity: 2, price: 10 }),
      ],
      instruments: new Map([[1, inst(1, "X")]]),
      lastPrices: new Map(),
      fxNow: new Map(),
      bondRates: new Map(),
      asOf: "2024-07-01",
    });
    expect(positions[0].oversold).toBe(true);
    expect(positions[0].quantity).toBe(0);
  });
});
