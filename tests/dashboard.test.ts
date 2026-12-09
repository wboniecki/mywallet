import { describe, expect, it } from "vitest";
import { businessDaysBetween, dividendsByMonth, movers, seriesKpis, upcomingBondEvents } from "@/lib/dashboard";
import { Instrument, Position, Tx } from "@/lib/portfolio";

// zmyślone dane, tylko do testów
const pos = (instrumentId: number, quantity: number, lots = [{ date: "2026-01-01", quantity, price: 1 }]): Position => ({
  accountId: 1,
  instrumentId,
  quantity,
  costCur: null,
  costPln: 0,
  avgPriceCur: null,
  realizedPln: 0,
  dividendsNetPln: 0,
  lastPrice: null,
  lastPriceDate: null,
  valuePln: null,
  unrealizedPln: null,
  valueEstimated: false,
  missingFx: false,
  oversold: false,
  lots,
});
const inst = (id: number, symbol: string, kind: Instrument["kind"], currency = "PLN"): Instrument => ({
  id,
  symbol,
  name: null,
  kind,
  currency,
  bondType: null,
  nominal: kind === "BOND" ? 100 : null,
});

describe("wskaźniki z serii", () => {
  it("zmiana dzienna i od początku roku bez wpłat", () => {
    const rows: [string, number, number, number][] = [
      ["2025-12-31", 1000, 900, 1.1],
      ["2026-06-01", 1500, 1300, 1.155],
      ["2026-06-02", 1600, 1350, 1.1781],
    ];
    const k = seriesKpis(rows, "2026")!;
    expect(k.value).toBe(1600);
    expect(k.dayChange).toBeCloseTo(50);
    expect(k.dayPct).toBeCloseTo(0.02);
    expect(k.ytdProfit).toBeCloseTo(150);
    expect(k.ytdPct).toBeCloseTo(0.071);
  });

  it("historia zaczęta w tym roku liczy wynik od początku", () => {
    const k = seriesKpis([["2026-03-01", 100, 100, 1], ["2026-03-02", 110, 100, 1.1]], "2026")!;
    expect(k.ytdProfit).toBeCloseTo(10);
    expect(k.ytdPct).toBeCloseTo(0.1);
  });

  it("pusta seria", () => {
    expect(seriesKpis([], "2026")).toBeNull();
  });
});

describe("dywidendy po miesiącach", () => {
  it("netto w PLN po kursie z transakcji lub bieżącym", () => {
    const base = { id: 1, accountId: 1, instrumentId: 1, quantity: 0, price: 0, fee: 0, fxRate: null } as const;
    const txs: Tx[] = [
      { ...base, type: "DIVIDEND", date: "2026-05-10", amount: 100, tax: 19, currency: "PLN" },
      { ...base, type: "DIVIDEND", date: "2026-05-20", amount: 10, tax: 1.5, currency: "USD", fxRate: 4 },
      { ...base, type: "DIVIDEND", date: "2026-07-01", amount: 10, tax: 0, currency: "EUR" },
      { ...base, type: "BUY", date: "2026-07-02", amount: null, tax: 0, currency: "PLN", quantity: 1, price: 50 },
    ];
    const m = dividendsByMonth(txs, new Map([["EUR", 4.3]]));
    expect(m.get("2026-05")).toBeCloseTo(81 + 34);
    expect(m.get("2026-07")).toBeCloseTo(43);
    expect(m.size).toBe(2);
  });
});

describe("największe ruchy", () => {
  const instruments = new Map([
    [1, inst(1, "AAA", "STOCK")],
    [2, inst(2, "BBB", "STOCK", "USD")],
    [3, inst(3, "EDO0135", "BOND")],
  ]);
  const prices = new Map([
    [1, [{ date: "2026-05-01", close: 10 }, { date: "2026-05-29", close: 12 }, { date: "2026-06-01", close: 11 }]],
    [2, [{ date: "2026-05-01", close: 100 }, { date: "2026-05-29", close: 100 }, { date: "2026-06-01", close: 102 }]],
    [3, [{ date: "2026-05-01", close: 100 }, { date: "2026-06-01", close: 105 }]],
  ]);
  const positions = [pos(1, 10), pos(1, 5), pos(2, 2), pos(3, 10)];
  const fx = new Map([["USD", 4]]);

  it("ostatnia sesja, bez obligacji, sortowane po zł", () => {
    const m = movers(positions, instruments, prices, fx, 0);
    expect(m.map((x) => x.symbol)).toEqual(["BBB", "AAA"]);
    expect(m[0].pln).toBeCloseTo(16);
    expect(m[1].pln).toBeCloseTo(-15);
    expect(m[1].pct).toBeCloseTo(-1 / 12);
  });

  it("miesiąc: kurs z ostatniego dnia nie późniejszego niż 31 dni wstecz", () => {
    const m = movers(positions, instruments, prices, fx, 31);
    expect(m.find((x) => x.symbol === "AAA")!.pct).toBeCloseTo(0.1);
    expect(m.find((x) => x.symbol === "BBB")!.pln).toBeCloseTo(16);
  });
});

describe("nadchodzące wydarzenia obligacji", () => {
  const instruments = new Map([
    [1, inst(1, "EDO0135", "BOND")],
    [2, inst(2, "TOS0627", "BOND")],
    [3, inst(3, "ROR0127", "BOND")],
  ]);
  it("kapitalizacja, wypłata, wykup; ROR tylko wykup", () => {
    const positions = [
      pos(1, 10, [{ date: "2025-01-15", quantity: 10, price: 100 }]),
      pos(1, 5, [{ date: "2025-01-15", quantity: 5, price: 100 }]),
      pos(2, 3, [{ date: "2024-06-20", quantity: 3, price: 100 }]),
      pos(3, 7, [{ date: "2026-01-10", quantity: 7, price: 100 }]),
    ];
    const ev = upcomingBondEvents(positions, instruments, "2026-12-09", 60);
    expect(ev).toEqual([
      { date: "2027-01-10", instrumentId: 3, symbol: "ROR0127", text: "wykup (7 szt.)" },
      { date: "2027-01-15", instrumentId: 1, symbol: "EDO0135", text: "koniec 2. roku, kapitalizacja odsetek (15 szt.)" },
    ]);
  });
});

describe("dni robocze", () => {
  it("pomija weekend", () => {
    expect(businessDaysBetween("2026-12-04", "2026-12-08")).toBe(2); // pt -> wt
    expect(businessDaysBetween("2026-12-08", "2026-12-08")).toBe(0);
  });
});

describe("zmiana od ostatniej sesji", () => {
  it("rano, bez dzisiejszych kursów, liczy od dnia przed ostatnią sesją", () => {
    const rows: [string, number, number, number][] = [
      ["2026-12-07", 1000, 1000, 1],
      ["2026-12-08", 1020, 1000, 1.02],
      ["2026-12-09", 1020.1, 1000, 1.0201],
    ];
    const k = seriesKpis(rows, "2026", "2026-12-08")!;
    expect(k.dayChange).toBeCloseTo(20.1);
    expect(k.dayPct).toBeCloseTo(0.0201);
  });
});
