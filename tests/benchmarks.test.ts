import { describe, expect, it } from "vitest";
import { benchInCurrency, changeBetween, compareReturns, cpiIndex, defaultBenchFor, minusMonths, toPln, valueOn } from "@/lib/benchmarks";
import { customConditions, describeRule } from "@/lib/alerts";
import { Instrument } from "@/lib/portfolio";

// zmyślone dane, tylko do testów
function series(closes: number[], start = "2026-01-01") {
  const d = new Date(start + "T00:00:00Z");
  return closes.map((close) => {
    const date = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 1);
    return { date, close };
  });
}

describe("inflacja jako benchmark", () => {
  it("rośnie w rocznym tempie r/r z danego miesiąca", () => {
    const idx = cpiIndex(new Map([["2025-01", 3.65]]), "2025-01-01", "2026-01-01");
    expect(idx[0]).toEqual({ date: "2025-01-01", close: 100 });
    expect(idx.length).toBe(366);
    expect(idx[idx.length - 1].close).toBeCloseTo(103.65, 2); // ostatni znany odczyt dla kolejnych miesięcy
  });

  it("zaczyna się od pierwszego miesiąca z danymi i zmienia tempo co miesiąc", () => {
    const idx = cpiIndex(new Map([["2025-02", 0], ["2025-03", 10]]), "2025-01-15", "2025-03-03");
    expect(idx[0].date).toBe("2025-02-01");
    expect(valueOn(idx, "2025-02-28")).toBe(100); // luty 0%
    expect(valueOn(idx, "2025-03-03")).toBeCloseTo(100 * Math.pow(1.1, 3 / 365), 4);
    expect(cpiIndex(new Map(), "2025-01-01", "2025-02-01")).toEqual([]);
  });
});

describe("przeliczenia i zwroty", () => {
  const fx = new Map([["USD", [{ date: "2026-01-01", close: 4 }, { date: "2026-01-03", close: 5 }]]]);

  it("PLN kursem z dnia albo wcześniejszym", () => {
    const usd = series([10, 10, 10, 10]);
    expect(toPln(usd, "USD", fx).map((p) => p.close)).toEqual([40, 40, 50, 50]);
    expect(toPln(usd, "PLN", fx)).toBe(usd);
    expect(toPln(usd, "EUR", fx)).toEqual([]);
  });

  it("zmiana między datami; okres sprzed początku serii = null", () => {
    const pts = series([100, 110, 121]);
    expect(changeBetween(pts, "2026-01-01", "2026-01-03")).toBeCloseTo(0.21);
    expect(changeBetween(pts, "2025-12-31", "2026-01-03")).toBeNull();
  });

  it("seria w walucie instrumentu", () => {
    const b = { key: "sp500", name: "S&P 500", currency: "USD", local: series([10, 10, 10]), pln: series([40, 40, 50]) };
    expect(benchInCurrency(b, "USD", fx)).toBe(b.local);
    expect(benchInCurrency(b, "PLN", fx)).toBe(b.pln);
  });

  it("kafelek: różnica w pp względem benchmarku", () => {
    const twr = series(new Array(400).fill(0).map((_, i) => 1 + i * 0.001), "2025-01-01");
    const end = twr[twr.length - 1].date; // 2026-02-04
    const bench = { key: "wig20", name: "WIG20", currency: "PLN", local: null, pln: series(new Array(400).fill(100), "2025-01-01") };
    const rows = compareReturns(twr, [bench], end);
    expect(rows.map((r) => r.key)).toEqual(["1M", "3M", "YTD", "12M"]);
    const m1 = rows[0];
    const p = valueOn(twr, end)! / valueOn(twr, minusMonths(end, 1))! - 1;
    expect(m1.portfolio).toBeCloseTo(p);
    expect(m1.bench[0].diffPp).toBeCloseTo(p * 100);
  });

  it("domyślny benchmark wg waluty", () => {
    expect(defaultBenchFor("PLN")).toBe("wig20");
    expect(defaultBenchFor("USD")).toBe("sp500");
  });
});

describe("alert względem benchmarku", () => {
  const inst: Instrument = { id: 1, symbol: "XYZ.PL", name: null, kind: "STOCK", currency: "PLN", bondType: null, nominal: null };
  // instrument -20% w ok. 3 miesiące, WIG20 +5%
  const days = 100;
  const prices = new Map([[1, series(new Array(days).fill(0).map((_, i) => 100 - (20 * i) / (days - 1)))]]);
  const wig = series(new Array(days).fill(0).map((_, i) => 1000 + (50 * i) / (days - 1)));
  const rule = { id: 9, instrumentId: 1, type: "vs_bench" as const, dir: "below" as const, value: 15, n: 3, bench: "wig20", once: false, enabled: true };

  it("gorszy od WIG20 o ≥ 15 pp w 3 miesiące", () => {
    const c = customConditions([rule], new Map([[1, inst]]), prices, new Map(), { bench: new Map([["wig20", wig]]), fx: new Map() });
    expect(c).toHaveLength(1);
    expect(c[0].active).toBe(true);
    expect(c[0].message).toContain("WIG20TR");
    expect(describeRule(rule, "PLN", { wig20: "WIG20" })).toBe("Gorszy od WIG20 o ≥ 15 pp w 3 mies.");
  });

  it("bez danych benchmarku albo za krótka historia: brak warunku", () => {
    expect(customConditions([rule], new Map([[1, inst]]), prices, new Map())).toEqual([]);
    expect(customConditions([{ ...rule, n: 12 }], new Map([[1, inst]]), prices, new Map(), { bench: new Map([["wig20", wig]]), fx: new Map() })).toEqual([]);
  });
});
