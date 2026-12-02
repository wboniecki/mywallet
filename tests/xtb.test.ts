import { describe, expect, it } from "vitest";
import { instrumentFromXtbSymbol, mapCashOperations, parseCsv, parseTradeComment, tableToRows } from "@/lib/xtb";

describe("import XTB", () => {
  it("czyta komentarz transakcji", () => {
    expect(parseTradeComment("OPEN BUY 10 @ 52.10")).toEqual({ side: "OPEN", quantity: 10, price: 52.1 });
    expect(parseTradeComment("CLOSE BUY 3/10 @ 61.5")).toEqual({ side: "CLOSE", quantity: 3, price: 61.5 });
    expect(parseTradeComment("OPEN BUY 0.5 @ 180,25")).toEqual({ side: "OPEN", quantity: 0.5, price: 180.25 });
    expect(parseTradeComment("deposit")).toBeNull();
  });

  it("mapuje symbole na waluty i notowania Yahoo", () => {
    expect(instrumentFromXtbSymbol("PKN.PL")).toEqual({ symbol: "PKN.PL", quoteSymbol: "PKN.WA", currency: "PLN" });
    expect(instrumentFromXtbSymbol("AAPL.US")).toEqual({ symbol: "AAPL.US", quoteSymbol: "AAPL", currency: "USD" });
    expect(instrumentFromXtbSymbol("VWCE.DE")).toMatchObject({ currency: "EUR", quoteSymbol: "VWCE.DE" });
  });

  it("zamienia arkusz operacji gotówkowych na transakcje", () => {
    const table = [
      ["Cash Operations"],
      [],
      ["ID", "Type", "Time", "Comment", "Symbol", "Amount"],
      ["101", "deposit", "02.01.2024 10:00:00", "Deposit", "", 5000],
      ["102", "Stocks/ETF purchase", "03.01.2024 09:15:00", "OPEN BUY 10 @ 52.10", "PKN.PL", -521],
      ["103", "Stocks/ETF sale", "05.03.2024 12:00:00", "CLOSE BUY 4/10 @ 60.00", "PKN.PL", 240],
      ["104", "DIVIDENT", "20.08.2024 08:00:00", "PKN.PL PLN 4.1500/ SHR", "PKN.PL", 24.9],
      ["105", "Withholding tax", "20.08.2024 08:00:00", "PKN.PL PLN WHT 19%", "PKN.PL", -4.73],
      ["106", "Stocks/ETF purchase", "06.01.2024 16:00:00", "OPEN BUY 1 @ 185.00", "AAPL.US", -745.2],
      ["", "Total", "", "", "", 4000],
    ];
    const { items, skipped } = mapCashOperations(tableToRows(table), "PLN");
    expect(items).toHaveLength(4);
    const buy = items.find((i) => i.externalId === "xtb:102")!;
    expect(buy).toMatchObject({ type: "BUY", date: "2024-01-03", quantity: 10, price: 52.1, fee: 0, currency: "PLN" });
    const sell = items.find((i) => i.externalId === "xtb:103")!;
    expect(sell).toMatchObject({ type: "SELL", quantity: 4, price: 60 });
    const div = items.find((i) => i.type === "DIVIDEND")!;
    expect(div).toMatchObject({ amount: 24.9, tax: 4.73 });
    // akcja w USD kupiona z konta PLN: cena efektywna w PLN
    const aapl = items.find((i) => i.externalId === "xtb:106")!;
    expect(aapl).toMatchObject({ currency: "PLN", instrumentCurrency: "USD" });
    expect(aapl.price).toBeCloseTo(745.2);
    expect(skipped.map((s) => s.id)).toEqual(["101"]);
  });

  it("czyta CSV ze średnikiem", () => {
    const rows = parseCsv('ID;Type;Time;Comment;Symbol;Amount\n1;Stocks/ETF purchase;2024-01-03 09:00:00;"OPEN BUY 2 @ 10.00";CDR.PL;-20\n');
    const { items } = mapCashOperations(tableToRows(rows), "PLN");
    expect(items[0]).toMatchObject({ symbol: "CDR.PL", quantity: 2, price: 10 });
  });
});
