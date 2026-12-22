import { afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { migrate, openDb } from "@/lib/db";
import { parseYahooChart, refreshQuotes } from "@/lib/quotes";
import { currencyFromSymbol, normalizeQuoteSymbol, quoteLinks, toYahooSymbol } from "@/lib/symbols";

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
    // baza sprzed migracji 2
    const db = new Database(":memory:");
    migrate(db, 1);
    db.prepare("INSERT INTO instruments(symbol, kind, currency, quote_symbol) VALUES('XTB','STOCK','PLN','xtb'),('NVDA.US','STOCK','USD','nvda.us')").run();
    migrate(db);
    const rows = db.prepare("SELECT symbol, quote_symbol FROM instruments ORDER BY symbol").all();
    expect(rows).toEqual([
      { symbol: "NVDA.US", quote_symbol: "NVDA" },
      { symbol: "XTB", quote_symbol: "XTB.WA" },
    ]);
    db.close();
  });
  it("ręcznie wpisany symbol notowań traktuje jako Yahoo", () => {
    expect(normalizeQuoteSymbol("nvda")).toBe("NVDA");
    expect(normalizeQuoteSymbol("T")).toBe("T");
    expect(normalizeQuoteSymbol("NVDA.US")).toBe("NVDA");
    expect(normalizeQuoteSymbol("pkn.pl")).toBe("PKN.WA");
    expect(normalizeQuoteSymbol("VUSA.UK")).toBe("VUSA.L");
    expect(normalizeQuoteSymbol("PKN.WA")).toBe("PKN.WA");
  });

  it("migracja 3 zdejmuje końcówkę .WA ze spółek zagranicznych", () => {
    const db = new Database(":memory:");
    migrate(db, 2);
    db.prepare(
      "INSERT INTO instruments(symbol, kind, currency, quote_symbol) VALUES('NVDA.US','STOCK','USD','NVDA.WA'),('AMD','STOCK','USD','AMD.WA'),('XTB.PL','STOCK','PLN','XTB.WA')",
    ).run();
    migrate(db);
    expect(db.prepare("SELECT symbol, quote_symbol FROM instruments ORDER BY symbol").all()).toEqual([
      { symbol: "AMD", quote_symbol: "AMD" },
      { symbol: "NVDA.US", quote_symbol: "NVDA" },
      { symbol: "XTB.PL", quote_symbol: "XTB.WA" },
    ]);
    db.close();
  });

  describe("odświeżanie", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      globalThis.__mywalletDb?.close();
      globalThis.__mywalletDb = undefined;
    });

    it("pobiera tylko otwarte pozycje i używa zapisanego symbolu bez zmian", async () => {
      const db = openDb(":memory:");
      globalThis.__mywalletDb = db;
      db.prepare("INSERT INTO accounts(id, name) VALUES(1, 'XTB')").run();
      db.prepare(
        "INSERT INTO instruments(id, symbol, kind, currency, quote_symbol) VALUES(1,'KO.US','STOCK','USD','KO'),(2,'PEP.US','STOCK','USD','PEP'),(3,'NVDA.US','STOCK','USD','NVDA')",
      ).run();
      // zmyślone transakcje: KO.US otwarta; PEP.US kupiona i sprzedana; NVDA.US bez transakcji
      db.prepare(
        `INSERT INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, currency) VALUES
         (1,1,'BUY','2023-03-01',10,60,'USD'),(1,2,'BUY','2023-03-01',10,170,'USD'),(1,2,'SELL','2023-04-03',10,175,'USD')`,
      ).run();
      const urls: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => {
        urls.push(url);
        return new Response(
          JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 27.5, regularMarketTime: 1764689400, currency: "USD" } }] } }),
          { status: 200 },
        );
      });
      const r = await refreshQuotes();
      expect(r).toEqual({ updated: 1, errors: [] });
      expect(urls).toHaveLength(1);
      expect(urls[0]).toContain("/chart/KO?");
    });

    it("nie nadpisuje kursu wpisanego ręcznie ani wziętego z archiwum GPW lub Tiingo", async () => {
      const db = openDb(":memory:");
      globalThis.__mywalletDb = db;
      db.prepare("INSERT INTO instruments(id, symbol, kind, currency, quote_symbol, watched) VALUES(1,'A.US','STOCK','USD','A',1),(2,'B.US','STOCK','USD','B',1),(3,'C.US','STOCK','USD','C',1),(4,'D.US','STOCK','USD','D',1)").run();
      db.prepare("INSERT INTO prices(instrument_id, date, close, source) VALUES(1,'2025-12-02',5,'manual'),(2,'2025-12-02',6,'gpw'),(3,'2025-12-02',7,'yahoo'),(4,'2025-12-02',8,'tiingo')").run();
      vi.stubGlobal("fetch", async () =>
        new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: 27.5, regularMarketTime: 1764689400, currency: "USD" } }] } }), { status: 200 }),
      );
      await refreshQuotes();
      expect(db.prepare("SELECT close FROM prices ORDER BY instrument_id").all()).toEqual([{ close: 5 }, { close: 6 }, { close: 27.5 }, { close: 8 }]);
    });
  });
});


describe("linki do notowań", () => {
  it("buduje adresy Yahoo i TradingView", () => {
    expect(quoteLinks("PKN.WA")).toEqual({
      yahoo: "https://finance.yahoo.com/quote/PKN.WA",
      tradingview: "https://www.tradingview.com/chart/?symbol=GPW%3APKN",
    });
    expect(quoteLinks("NVDA")?.tradingview).toBe("https://www.tradingview.com/chart/?symbol=NVDA");
    expect(quoteLinks("VWCE.DE")?.tradingview).toBe("https://www.tradingview.com/chart/?symbol=XETR%3AVWCE");
    expect(quoteLinks("")).toBeNull();
  });
});
