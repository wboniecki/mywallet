import { describe, expect, it } from "vitest";
import { bondUnitValue, bondWarnings, currentPeriod } from "@/lib/bonds";

describe("okres odsetkowy", () => {
  it("liczy okresy od daty zakupu", () => {
    expect(currentPeriod("EDO", "2024-05-15", "2024-05-15")).toEqual({ no: 1, start: "2024-05-15" });
    expect(currentPeriod("EDO", "2024-05-15", "2026-05-14")).toEqual({ no: 2, start: "2025-05-15" });
    expect(currentPeriod("EDO", "2024-05-15", "2026-05-15")).toEqual({ no: 3, start: "2026-05-15" });
    expect(currentPeriod("ROR", "2026-01-10", "2026-03-20")).toEqual({ no: 3, start: "2026-03-10" });
    expect(currentPeriod("OTS", "2026-01-10", "2026-05-01")).toBeNull();
  });
});

describe("ostrzeżenia obligacji", () => {
  const base = {
    instrumentId: 4,
    symbol: "EDO0534",
    type: "EDO" as const,
    nominal: 100,
    lots: [{ date: "2024-05-15", quantity: 10 }],
    asOf: "2026-06-01",
  };

  it("brak stawki na bieżący rok: liczy po ostatniej i ostrzega", () => {
    const w = bondWarnings({ ...base, rates: { 1: 6.8, 2: 5 } });
    expect(w.map((x) => x.text)).toEqual(["brak oprocentowania na 3. rok (od 15.05.2026), liczę po 5%"]);
  });

  it("komplet stawek i zgodny wyciąg: bez ostrzeżeń", () => {
    const rates = { 1: 6.8, 2: 5, 3: 4.5 };
    const close = bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-05-15", asOf: "2026-05-31", rates })!;
    expect(bondWarnings({ ...base, rates, statement: { date: "2026-05-31", close: close + 0.2 } })).toEqual([]);
  });

  it("rozjazd z wyciągiem powyżej 0,5%", () => {
    const rates = { 1: 6.8, 2: 5, 3: 4.5 };
    const w = bondWarnings({ ...base, rates, statement: { date: "2026-05-31", close: 100 } });
    expect(w).toHaveLength(1);
    expect(w[0].text).toMatch(/wyciąg podaje 100,00 zł .*sprawdź stawki/);
  });

  it("seria bez stawek", () => {
    expect(bondWarnings({ ...base, rates: {} })[0].text).toBe("brak oprocentowania, wartość liczona po koszcie");
    expect(bondWarnings({ ...base, rates: {}, statement: { date: "2026-05-31", close: 112 } })[0].text).toBe(
      "brak oprocentowania, wartość z wyciągu z 31.05.2026",
    );
  });
});

import { computePositions } from "@/lib/portfolio";

describe("wycena obligacji w tabeli", () => {
  const instruments = new Map([[4, { id: 4, symbol: "EDO0534", name: null, kind: "BOND" as const, currency: "PLN", bondType: "EDO", nominal: 100 }]]);
  const transactions = [
    { id: 1, accountId: 1, instrumentId: 4, type: "BUY" as const, date: "2024-05-15", quantity: 10, price: 100, fee: 0, amount: null, tax: 0, currency: "PLN", fxRate: null },
  ];
  const lastPrices = new Map([[4, { close: 111, date: "2026-05-31" }]]);
  const run = (rates: Record<number, number>) =>
    computePositions({ transactions, instruments, lastPrices, fxNow: new Map(), bondRates: new Map([[4, rates]]), asOf: "2026-06-01" })[0];

  it("z oprocentowaniem liczy z niego, nawet gdy jest wycena z wyciągu", () => {
    const p = run({ 1: 6.8, 2: 5 });
    expect(p.valueEstimated).toBe(true);
    expect(p.valuePln).toBeCloseTo(10 * bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-05-15", asOf: "2026-06-01", rates: { 1: 6.8, 2: 5 } })!, 6);
  });

  it("bez oprocentowania bierze wycenę z wyciągu", () => {
    expect(run({}).valuePln).toBe(1110);
  });
});

describe("brak wcześniejszych okresów", () => {
  it("ostrzega o nieuzupełnionym 1. roku, gdy jest tylko stawka z automatu", () => {
    const w = bondWarnings({ instrumentId: 4, symbol: "EDO0135", type: "EDO", nominal: 100, lots: [{ date: "2025-01-10", quantity: 5 }], rates: { 2: 4.5 }, asOf: "2026-12-09" });
    expect(w.map((x) => x.text)).toEqual(["brak oprocentowania za lata: 1; 1. okres wpisz z listu emisyjnego serii"]);
  });
});
