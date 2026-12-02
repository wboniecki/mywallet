import { describe, expect, it } from "vitest";
import {
  cashSum,
  instrumentFromXtbSymbol,
  mapCashOperations,
  parseCsv,
  parseTradeComment,
  readCashSummary,
  readOpenPositions,
  reconcile,
  tableToRows,
} from "@/lib/xtb";

// Układ jak w eksporcie xStation (Historia konta -> Excel), dane przykładowe.
const HEADER = ["Type", "Instrument", "Ticker", "Category", "Time", "Amount", "ID", "Comment", "Product", "Position ID"];
const meta = [["Account number", 1], ["Cash Operations", ""], ["Date from (UTC)", "2006-01-01T00:00:00.000Z"], ["Date to (UTC)", "2026-12-02T12:00:00.000Z"]];

describe("import XTB", () => {
  it("czyta komentarz transakcji", () => {
    expect(parseTradeComment("OPEN BUY 10 @ 52.10")).toEqual({ side: "OPEN", quantity: 10, price: 52.1 });
    expect(parseTradeComment("CLOSE BUY 49/75 @ 10.190")).toEqual({ side: "CLOSE", quantity: 49, price: 10.19 });
    expect(parseTradeComment("OPEN BUY 0.7947/2.7947 @ 50.6875")).toEqual({ side: "OPEN", quantity: 0.7947, price: 50.6875 });
    expect(parseTradeComment("Free-funds Interest 2026-10")).toBeNull();
  });

  it("mapuje symbole na waluty i notowania Yahoo", () => {
    expect(instrumentFromXtbSymbol("PKN.PL")).toEqual({ symbol: "PKN.PL", quoteSymbol: "PKN.WA", currency: "PLN" });
    expect(instrumentFromXtbSymbol("AAPL.US")).toEqual({ symbol: "AAPL.US", quoteSymbol: "AAPL", currency: "USD" });
    expect(instrumentFromXtbSymbol("VWCE.DE")).toMatchObject({ currency: "EUR", quoteSymbol: "VWCE.DE" });
  });

  it("zamienia arkusz Cash Operations na transakcje", () => {
    const table = [
      ...meta,
      HEADER,
      ["Free funds interest", "", "", "", "2026-11-03T16:21:05.486Z", 0.14, "9001", "Free-funds Interest 2026-10", "My Trades", ""],
      ["Free funds interest tax", "", "", "", "2026-11-03T16:12:10.811Z", -0.03, "9002", "Free-funds Interest Tax 2026-10", "My Trades", ""],
      ["Withholding tax", "PZU", "PZU.PL", "STOCK", "2026-10-08T08:00:00.000Z", -19, "9003", "PZU.PL PLN WHT 19%", "My Trades", ""],
      ["Dividend", "PZU", "PZU.PL", "STOCK", "2026-10-08T08:00:00.000Z", 100, "9004", "PZU.PL PLN 5/ SHR", "My Trades", ""],
      ["Stock purchase", "PZU", "PZU.PL", "STOCK", "2026-09-24T12:00:00.000Z", -1500, "9005", "OPEN BUY 30 @ 50.000", "My Trades", "501"],
      ["Stock purchase", "Bitcoin ETN", "IB1T.DE", "ETN", "2026-09-25T09:00:00.000Z", -1290, "9006", "OPEN BUY 50 @ 6.0000", "My Trades", "502"],
      ["Close trade", "BITCOIN", "BITCOIN", "CFD", "2026-02-10T13:00:00.000Z", -5, "9007", "Profit of position #1", "My Trades", "503"],
      ["Deposit", "", "", "", "2026-01-02T10:00:00.000Z", 2500, "9008", "BLIK deposit", "My Trades", ""],
      ["Withdrawal", "", "", "", "2026-01-05T10:00:00.000Z", -100, "9009", "Withdrawal to bank", "My Trades", ""],
      ["Transfer", "", "", "", "2026-01-06T10:00:00.000Z", 50, "9010", "Transfer from USD", "My Trades", ""],
      ["Total", null, null, null, null, 4000],
    ];
    const { items, skipped } = mapCashOperations(tableToRows(table), "PLN");
    const trades = items.filter((i) => i.symbol);
    expect(trades.map((i) => i.externalId)).toEqual(["xtb:9005", "xtb:9006", "xtb:9004"]);
    expect(trades[0]).toMatchObject({ type: "BUY", symbol: "PZU.PL", name: "PZU", kind: "STOCK", quantity: 30, price: 50, fee: 0, instrumentCurrency: "PLN" });
    // ETN w EUR kupiony z rachunku PLN: cena efektywna w PLN, waluta instrumentu z końcówki
    expect(trades[1]).toMatchObject({ kind: "ETF", currency: "PLN", instrumentCurrency: "EUR", quoteSymbol: "IB1T.DE", cash: -1290 });
    expect(trades[1].price).toBeCloseTo(25.8);
    expect(trades[2]).toMatchObject({ type: "DIVIDEND", amount: 100, tax: 19, cash: 81 });
    // operacje gotówkowe: wpłata, wynik CFD, odsetki i podatek od nich
    const cash = Object.fromEntries(items.filter((i) => !i.symbol).map((i) => [i.externalId, [i.type, i.cash]]));
    expect(cash).toEqual({
      "xtb:9001": ["INTEREST", 0.14],
      "xtb:9002": ["TAX", -0.03],
      "xtb:9007": ["OTHER", -5],
      "xtb:9008": ["DEPOSIT", 2500],
      "xtb:9009": ["WITHDRAWAL", -100],
      "xtb:9010": ["DEPOSIT", 50],
    });
    expect(skipped).toEqual([]);
    // saldo = suma kwot z arkusza (wiersz Total)
    expect(readCashSummary(table)).toEqual({ total: 4000, dateFrom: "2006-01-01" });
    expect(cashSum(items)).toBeCloseTo(0.14 - 0.03 - 19 + 100 - 1500 - 1290 - 5 + 2500 - 100 + 50);
  });

  it("instrument notowany w walucie rachunku dostaje tę walutę (ETF z Londynu w USD)", () => {
    const table = [HEADER, ["Stock purchase", "S&P 500 IT Sector", "IUIT.UK", "ETF", "2025-05-06T08:00:00.000Z", -120, "1", "OPEN BUY 3 @ 40.000", "My Trades", "7"]];
    const { items } = mapCashOperations(tableToRows(table), "USD");
    expect(items[0]).toMatchObject({ instrumentCurrency: "USD", currency: "USD", price: 40, quoteSymbol: "IUIT.L" });
  });

  it("opłatę SEC z następnego dnia dopina do sprzedaży tej pozycji", () => {
    const table = [
      HEADER,
      ["SEC fee", "AT&T", "T.US", "STOCK", "2024-06-27T14:00:00.000Z", -0.01, "3", "Sec Fee adj T.US 20240626", "My Trades", "11"],
      ["Stock sell", "AT&T", "T.US", "STOCK", "2024-06-26T16:00:00.000Z", 200, "2", "CLOSE BUY 10 @ 20.00", "My Trades", "11"],
      ["Stock purchase", "AT&T", "T.US", "STOCK", "2024-05-15T14:00:00.000Z", -180, "1", "OPEN BUY 10 @ 18.00", "My Trades", "11"],
    ];
    const { items, skipped } = mapCashOperations(tableToRows(table), "USD");
    expect(items.find((i) => i.type === "SELL")).toMatchObject({ fee: 0.01, price: 20, cash: 199.99 });
    expect(skipped).toHaveLength(0);
  });

  it("rozpoznaje split po otwartych pozycjach i sprawdza zgodność", () => {
    const cash = [HEADER, ["Stock purchase", "Dino", "DNP.PL", "STOCK", "2024-08-21T08:00:00.000Z", -600, "1", "OPEN BUY 2 @ 300.00", "My Trades", "77"]];
    const open = [
      ["Account number", 1],
      ["Open Positions", ""],
      ["Product", "Metric", "Amount", "Currency"],
      ["My Trades", "Open position value", 700, "PLN"],
      [],
      ["Product", "Instrument/Position", "Ticker", "Category", "Type", "Volume", "Value", "Current price", "Open price", "Open time (UTC)"],
      ["My Trades", "Dino", "DNP.PL", "STOCK", "", 20, 700, "", 30, ""],
      ["My Trades", "77", "DNP.PL", "", "BUY", 20, 700, 35, 30, "2024-08-21T08:00:00.000Z"],
    ];
    const op = readOpenPositions(open);
    expect(op.currency).toBe("PLN");
    expect(op.positions).toEqual([{ symbol: "DNP.PL", quantity: 20 }]);
    const { items } = mapCashOperations(tableToRows(cash), "PLN", op.lots);
    expect(items[0]).toMatchObject({ quantity: 20 });
    expect(items[0].price).toBeCloseTo(30);
    expect(items[0].note).toContain("split 1:10");
    expect(reconcile(items, op.positions)).toEqual([]);
    expect(reconcile([], op.positions)).toEqual([{ symbol: "DNP.PL", imported: 0, xtb: 20 }]);
  });

  it("czyta CSV ze średnikiem", () => {
    const rows = parseCsv('ID;Type;Time;Comment;Symbol;Amount\n1;Stock purchase;2024-01-03 09:00:00;"OPEN BUY 2 @ 10.00";CDR.PL;-20\n');
    const { items } = mapCashOperations(tableToRows(rows), "PLN");
    expect(items[0]).toMatchObject({ symbol: "CDR.PL", quantity: 2, price: 10 });
  });
});
