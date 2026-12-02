import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { parseYahooChart } from "@/lib/quotes";
import { currencyFromSymbol, toYahooSymbol } from "@/lib/symbols";

describe("notowania Yahoo", () => {
  it("przelicza symbole na format Yahoo", () => {
    expect(toYahooSymbol("xtb")).toBe("XTB.WA");
    expect(toYahooSymbol("PKN.PL")).toBe("PKN.WA");
    expect(toYahooSymbol("nvda.us")).toBe("NVDA");
    expect(toYahooSymbol("vwce.de")).toBe("VWCE.DE");
    expect(toYahooSymbol("VUSA.UK")).toBe("VUSA.L");
    expect(toYahooSymbol("PKN.WA")).toBe("PKN.WA");
    expect(toYahooSymbol("VUSA.L")).toBe("VUSA.L");
  });

  it("zgaduje walutę z końcówki symbolu", () => {
    expect(currencyFromSymbol("NVDA.US")).toBe("USD");
    expect(currencyFromSymbol("vwce.de")).toBe("EUR");
    expect(currencyFromSymbol("VUSA.L")).toBe("GBP");
    expect(currencyFromSymbol("PKN.WA")).toBe("PLN");
    expect(currencyFromSymbol("PKN")).toBeNull();
  });

  it("czyta odpowiedź wykresu", () => {
    const q = parseYahooChart({
      chart: {
        result: [{ meta: { regularMarketPrice: 61.42, regularMarketTime: 1764689400, currency: "PLN", exchangeTimezoneName: "Europe/Warsaw" } }],
        error: null,
      },
    });
    expect(q).toEqual({ date: "2025-12-02", close: 61.42, currency: "PLN" });
  });

  it("pensy z Londynu zamienia na funty, a brak ceny bierze z serii", () => {
    const q = parseYahooChart({
      chart: {
        result: [
          {
            meta: { currency: "GBp", exchangeTimezoneName: "Europe/London" },
            timestamp: [1764576000, 1764662400],
            indicators: { quote: [{ close: [9100, null] }] },
          },
        ],
      },
    });
    expect(q).toEqual({ date: "2025-12-01", close: 91, currency: "GBP" });
    expect(parseYahooChart({ chart: { result: [], error: { code: "Not Found" } } })).toBeNull();
  });

  it("migracja przestawia zapisane symbole stooq na Yahoo", () => {
    const db = openDb(":memory:");
    // symulacja bazy sprzed migracji 2
    db.pragma("user_version = 1");
    db.prepare("INSERT INTO instruments(symbol, kind, currency, quote_symbol) VALUES('XTB','STOCK','PLN','xtb'),('NVDA.US','STOCK','USD','nvda.us')").run();
    migrate(db);
    const rows = db.prepare("SELECT symbol, quote_symbol FROM instruments ORDER BY symbol").all();
    expect(rows).toEqual([
      { symbol: "NVDA.US", quote_symbol: "NVDA" },
      { symbol: "XTB", quote_symbol: "XTB.WA" },
    ]);
    db.close();
  });
});
