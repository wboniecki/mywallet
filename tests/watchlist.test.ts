import { describe, expect, it } from "vitest";
import { builtinConditions, DEFAULT_ALERT_SETTINGS } from "@/lib/alerts";
import { Instrument } from "@/lib/portfolio";
import { parseTickerInput } from "@/lib/symbols";
import { watchStats } from "@/lib/watchlist";

// zmyślone kursy, tylko do testów
function series(closes: number[], start = "2026-01-01") {
  const d = new Date(start + "T00:00:00Z");
  return closes.map((close) => {
    const date = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 1);
    return { date, close };
  });
}

describe("ticker przy dodawaniu do obserwowanych", () => {
  it("styl XTB zostaje, symbol Yahoo i waluta wyliczone", () => {
    expect(parseTickerInput("pkn.pl")).toEqual({ symbol: "PKN.PL", quoteSymbol: "PKN.WA", currency: "PLN" });
    expect(parseTickerInput("AAPL.US")).toEqual({ symbol: "AAPL.US", quoteSymbol: "AAPL", currency: "USD" });
    expect(parseTickerInput("VWCE.DE")).toEqual({ symbol: "VWCE.DE", quoteSymbol: "VWCE.DE", currency: "EUR" });
  });

  it("TradingView: giełda zamieniana na końcówkę XTB", () => {
    expect(parseTickerInput("GPW:PKN")).toEqual({ symbol: "PKN.PL", quoteSymbol: "PKN.WA", currency: "PLN" });
    expect(parseTickerInput("NASDAQ:AAPL")).toEqual({ symbol: "AAPL.US", quoteSymbol: "AAPL", currency: "USD" });
    expect(parseTickerInput("NYSE:BRK.B")).toEqual({ symbol: "BRK-B.US", quoteSymbol: "BRK-B", currency: "USD" });
    expect(parseTickerInput("LSE:VUSA")).toEqual({ symbol: "VUSA.UK", quoteSymbol: "VUSA.L", currency: "GBP" });
    expect(parseTickerInput("XETR:SAP")).toEqual({ symbol: "SAP.DE", quoteSymbol: "SAP.DE", currency: "EUR" });
    expect("error" in parseTickerInput("EURONEXT:ASML")).toBe(true);
  });

  it("symbol Yahoo zapisany w stylu XTB, żeby import z XTB trafił w ten sam instrument", () => {
    expect(parseTickerInput("PKN.WA")).toEqual({ symbol: "PKN.PL", quoteSymbol: "PKN.WA", currency: "PLN" });
    expect(parseTickerInput("VUSA.L")).toEqual({ symbol: "VUSA.UK", quoteSymbol: "VUSA.L", currency: "GBP" });
  });

  it("sam ticker = GPW; puste i dziwne znaki odrzucone", () => {
    expect(parseTickerInput(" dad ")).toEqual({ symbol: "DAD.PL", quoteSymbol: "DAD.WA", currency: "PLN" });
    expect("error" in parseTickerInput("")).toBe(true);
    expect("error" in parseTickerInput("PKN/PL")).toBe(true);
  });
});

describe("statystyki obserwowanych", () => {
  it("zmiany 1D/1M/3M i odległość od szczytu", () => {
    const closes = new Array(100).fill(0).map((_, i) => 100 + i); // 2026-01-01 .. 2026-04-10, rośnie o 1 dziennie
    closes[50] = 300; // szczyt
    const s = watchStats(series(closes));
    expect(s.last).toEqual({ date: "2026-04-10", close: 199 });
    expect(s.d1).toBeCloseTo(199 / 198 - 1);
    expect(s.m1).toBeCloseTo(199 / (100 + 68) - 1); // 2026-03-10 = dzień 68
    expect(s.m3).toBeCloseTo(199 / (100 + 9) - 1); // 2026-01-10 = dzień 9
    expect(s.fromHigh).toBeCloseTo(199 / 300 - 1);
  });

  it("za krótka historia: brak zmian", () => {
    const s = watchStats(series([50]));
    expect(s.d1).toBeNull();
    expect(s.m3).toBeNull();
    expect(s.fromHigh).toBe(0);
    expect(watchStats([]).last).toBeNull();
  });
});

describe("wbudowane alerty dla obserwowanych", () => {
  const inst: Instrument = { id: 7, symbol: "XYZ.PL", name: null, kind: "STOCK", currency: "PLN", bondType: null, nominal: null };
  const prices = new Map([[7, series([100, ...new Array(25).fill(70)])]]);

  it("długi dołek działa bez pozycji, poniżej średniej ceny nie", () => {
    const c = builtinConditions([], new Map([[7, inst]]), prices, DEFAULT_ALERT_SETTINGS, new Set(), new Set([7]));
    expect(c.map((x) => x.kind)).toEqual(["drawdown"]);
    expect(c[0].active).toBe(true);
  });

  it("nieobserwowany instrument bez pozycji: brak warunków; wyciszenie działa", () => {
    expect(builtinConditions([], new Map([[7, inst]]), prices, DEFAULT_ALERT_SETTINGS)).toEqual([]);
    expect(builtinConditions([], new Map([[7, inst]]), prices, DEFAULT_ALERT_SETTINGS, new Set(["drawdown:7"]), new Set([7]))).toEqual([]);
  });
});

describe("Yahoo: nazwa i rodzaj przy sprawdzaniu tickera", () => {
  it("bierze longName i instrumentType z meta", async () => {
    const { parseYahooChart } = await import("@/lib/quotes");
    const q = parseYahooChart({
      chart: { result: [{ meta: { regularMarketPrice: 10, regularMarketTime: 1764600000, currency: "EUR", longName: "Przykładowy ETF", shortName: "PRZ", instrumentType: "ETF" } }] },
    });
    expect(q).toMatchObject({ close: 10, currency: "EUR", name: "Przykładowy ETF", instrumentType: "ETF" });
  });
});
