import { describe, expect, it } from "vitest";
import { adjustForSplits, computeValueSeries, HistoryInput, PricePoint } from "@/lib/history";
import { parseYahooHistory } from "@/lib/marketHistory";
import { Instrument, Tx } from "@/lib/portfolio";

const inst = (id: number, symbol: string, currency = "PLN", kind: Instrument["kind"] = "STOCK"): Instrument => ({
  id,
  symbol,
  name: null,
  kind,
  currency,
  bondType: kind === "BOND" ? symbol.slice(0, 3) : null,
  nominal: kind === "BOND" ? 100 : null,
});

let nextId = 1;
const tx = (p: Partial<Tx> & Pick<Tx, "type" | "date">): Tx => ({
  id: nextId++,
  accountId: 1,
  instrumentId: null,
  quantity: 0,
  price: 0,
  fee: 0,
  amount: null,
  tax: 0,
  currency: "PLN",
  fxRate: null,
  ...p,
});

const base = (over: Partial<HistoryInput>): HistoryInput => ({
  transactions: [],
  instruments: new Map([[1, inst(1, "PKN")]]),
  accounts: [
    { id: 1, name: "XTB_PLN", currency: "PLN", trackCash: true },
    { id: 2, name: "Inne", currency: "PLN", trackCash: false },
  ],
  prices: new Map(),
  fx: new Map(),
  fxNow: new Map(),
  bondRates: new Map(),
  to: "2024-01-05",
  ...over,
});

const all = { position: () => true, cash: () => true };
const byDate = (s: ReturnType<typeof computeValueSeries>) => new Map(s.map((p) => [p.date, p]));

describe("wartość w czasie", () => {
  it("wpłata, zakup i zmiana kursu: wkład się nie zmienia, wartość tak", () => {
    const prices: PricePoint[] = [
      { date: "2024-01-02", close: 50 },
      { date: "2024-01-03", close: 55 },
      { date: "2024-01-05", close: 60 },
    ];
    const s = computeValueSeries(
      base({
        transactions: [
          tx({ type: "DEPOSIT", date: "2024-01-01", amount: 1000 }),
          tx({ type: "BUY", date: "2024-01-02", instrumentId: 1, quantity: 10, price: 50 }),
        ],
        prices: new Map([[1, prices]]),
      }),
      all,
    );
    const d = byDate(s);
    expect(s[0].date).toBe("2024-01-01");
    expect(s.at(-1)!.date).toBe("2024-01-05");
    expect(d.get("2024-01-01")).toMatchObject({ value: 1000, invested: 1000 });
    expect(d.get("2024-01-02")).toMatchObject({ value: 1000, invested: 1000 });
    expect(d.get("2024-01-04")).toMatchObject({ value: 1050, invested: 1000 }); // weekend/brak notowania: ostatni kurs
    expect(d.get("2024-01-05")!.value).toBe(1100);
    expect(d.get("2024-01-05")!.twr).toBeCloseTo(1.1, 6);
  });

  it("konto bez śledzenia gotówki: zakup jest wkładem, sprzedaż go zmniejsza", () => {
    const s = computeValueSeries(
      base({
        transactions: [
          tx({ type: "BUY", date: "2024-01-01", accountId: 2, instrumentId: 1, quantity: 10, price: 50, fee: 1 }),
          tx({ type: "SELL", date: "2024-01-03", accountId: 2, instrumentId: 1, quantity: 5, price: 60 }),
        ],
        prices: new Map([[1, [{ date: "2024-01-01", close: 50 }, { date: "2024-01-03", close: 60 }]]]),
      }),
      all,
    );
    const d = byDate(s);
    expect(d.get("2024-01-01")).toMatchObject({ invested: 501, value: 500 });
    expect(d.get("2024-01-03")).toMatchObject({ invested: 201, value: 300 });
    // zwrot: 500 -> 600 przed sprzedażą, sprzedaż nie zmienia stopy zwrotu
    expect(d.get("2024-01-03")!.twr).toBeCloseTo(1.2, 6);
  });

  it("własny portfel bez gotówki: dywidenda wypływa z portfela", () => {
    const s = computeValueSeries(
      base({
        transactions: [
          tx({ type: "DEPOSIT", date: "2024-01-01", amount: 1000 }),
          tx({ type: "BUY", date: "2024-01-01", instrumentId: 1, quantity: 10, price: 50 }),
          tx({ type: "DIVIDEND", date: "2024-01-04", instrumentId: 1, amount: 20, tax: 3.8 }),
        ],
        prices: new Map([[1, [{ date: "2024-01-01", close: 50 }]]]),
      }),
      { position: () => true, cash: () => false },
    );
    const d = byDate(s);
    expect(d.get("2024-01-01")).toMatchObject({ value: 500, invested: 500 });
    expect(d.get("2024-01-04")).toMatchObject({ value: 500, invested: 483.8 });
    expect(d.get("2024-01-04")!.twr).toBeCloseTo(1.0324, 4);
  });

  it("gotówka bez części pozycji: zakup pozycji spoza portfela to wypływ", () => {
    const s = computeValueSeries(
      base({
        transactions: [
          tx({ type: "DEPOSIT", date: "2024-01-01", amount: 1000 }),
          tx({ type: "BUY", date: "2024-01-02", instrumentId: 1, quantity: 10, price: 50 }),
        ],
      }),
      { position: () => false, cash: () => true },
    );
    expect(byDate(s).get("2024-01-02")).toMatchObject({ value: 500, invested: 500 });
  });

  it("akcja w USD wyceniana po kursie NBP z danego dnia", () => {
    const s = computeValueSeries(
      base({
        instruments: new Map([[1, inst(1, "NVDA", "USD")]]),
        transactions: [tx({ type: "BUY", date: "2024-01-02", accountId: 2, instrumentId: 1, quantity: 2, price: 100, currency: "USD", fxRate: 4 })],
        prices: new Map([[1, [{ date: "2024-01-02", close: 100 }]]]),
        fx: new Map([["USD", [{ date: "2024-01-02", close: 4 }, { date: "2024-01-04", close: 4.2 }]]]),
      }),
      all,
    );
    const d = byDate(s);
    expect(d.get("2024-01-02")).toMatchObject({ value: 800, invested: 800 });
    expect(d.get("2024-01-05")).toMatchObject({ value: 840, invested: 800 });
  });

  it("korekta salda konta oszczędnościowego liczy się jako wkład, odsetki XTB nie", () => {
    const s = computeValueSeries(
      base({
        accounts: [
          { id: 1, name: "XTB_PLN", currency: "PLN", trackCash: true },
          { id: 3, name: "Konto oszcz.", currency: "PLN", trackCash: true, kind: "GOTOWKA" },
        ],
        transactions: [
          tx({ type: "OTHER", date: "2024-01-01", accountId: 3, amount: 5000, cash: 5000 }),
          tx({ type: "DEPOSIT", date: "2024-01-01", amount: 100 }),
          tx({ type: "INTEREST", date: "2024-01-03", amount: 1 }),
        ],
      }),
      all,
    );
    expect(s.at(-1)).toMatchObject({ value: 5101, invested: 5100 });
  });

  it("brak transakcji = pusta seria", () => {
    expect(computeValueSeries(base({}), all)).toEqual([]);
  });
});

describe("historia z Yahoo", () => {
  it("odczytuje dzienne zamknięcia i przelicza pensy na funty", () => {
    const h = parseYahooHistory({
      chart: {
        result: [
          {
            meta: { currency: "GBp", exchangeTimezoneName: "Europe/London" },
            timestamp: [1704186000, 1704272400, 1704358800],
            indicators: { quote: [{ close: [1000, null, 1100] }] },
          },
        ],
      },
    });
    expect(h).toEqual({
      currency: "GBP",
      points: [
        { date: "2024-01-02", close: 10 },
        { date: "2024-01-04", close: 11 },
      ],
      splits: [],
    });
  });
});

describe("obligacje na wykresie", () => {
  it("bez oprocentowania: od nominału przy zakupie liniowo do wyceny z wyciągu, bez skoku", () => {
    const s = computeValueSeries(
      base({
        instruments: new Map([[4, inst(4, "EDO0533", "PLN", "BOND")]]),
        accounts: [{ id: 3, name: "Obligacje", currency: "PLN", trackCash: true }],
        transactions: [
          tx({ type: "DEPOSIT", date: "2024-01-01", accountId: 3, amount: 1000 }),
          tx({ type: "BUY", date: "2024-01-01", accountId: 3, instrumentId: 4, quantity: 10, price: 100 }),
        ],
        prices: new Map([[4, [{ date: "2024-01-11", close: 110 }]]]),
        to: "2024-01-12",
      }),
      all,
    );
    const d = byDate(s);
    expect(d.get("2024-01-01")!.value).toBe(1000);
    expect(d.get("2024-01-06")!.value).toBe(1050);
    expect(d.get("2024-01-11")!.value).toBe(1100);
    expect(d.get("2024-01-12")!.value).toBe(1100);
  });
});

describe("TWR na starcie portfela", () => {
  it("duża wpłata w walucie przy małej wartości portfela nie zawyża zwrotu", () => {
    // 100 zł wpłaty, potem 10 000 USD wpłacone po kursie z transakcji 4,00, a wycena kursem dnia 4,20
    const s = computeValueSeries(
      base({
        accounts: [
          { id: 1, name: "XTB_PLN", currency: "PLN", trackCash: true },
          { id: 3, name: "XTB_USD", currency: "USD", trackCash: true },
        ],
        transactions: [
          tx({ type: "DEPOSIT", date: "2024-01-01", amount: 100 }),
          tx({ type: "DEPOSIT", date: "2024-01-02", accountId: 3, amount: 10000, currency: "USD", fxRate: 4 }),
        ],
        fx: new Map([["USD", [{ date: "2024-01-01", close: 4.2 }]]]),
        to: "2024-01-03",
      }),
      all,
    );
    const twr = s.at(-1)!.twr;
    // stara formuła: (42 100 − 40 000) / 100 = 21×; teraz różnica kursu rozkłada się na cały kapitał (~5%)
    expect(twr).toBeGreaterThan(1);
    expect(twr).toBeLessThan(1.06);
  });

  it("zwraca historię skorygowaną o splity i listę splitów", () => {
    const day = (d: string) => Date.parse(d + "T21:00:00Z") / 1000;
    const h = parseYahooHistory({
      chart: {
        result: [
          {
            meta: { currency: "USD", exchangeTimezoneName: "America/New_York" },
            timestamp: [day("2023-03-01"), day("2026-01-15")],
            indicators: { quote: [{ close: [60, 48.5] }] },
            events: { splits: { x: { date: Date.parse("2026-01-15T14:30:00Z") / 1000, numerator: 1, denominator: 5 } } },
          },
        ],
      },
    });
    expect(h!.points.map((p) => p.close)).toEqual([60, 48.5]);
    expect(h!.splits).toEqual([{ date: "2026-01-15", ratio: 0.2 }]);
  });
});

describe("splity a transakcje", () => {
  it("pozycja zamknięta przed splitem: ilości przeliczone; otwarta w dniu splitu: bez zmian (XTB już przeliczył)", () => {
    const splits = new Map([
      [1, [{ date: "2026-01-15", ratio: 0.2 }]],
      [2, [{ date: "2025-07-01", ratio: 10 }]],
    ]);
    const txs = [
      tx({ type: "BUY", date: "2023-03-01", instrumentId: 1, quantity: 50, price: 12 }),
      tx({ type: "SELL", date: "2023-04-03", instrumentId: 1, quantity: 50, price: 13 }),
      tx({ type: "BUY", date: "2023-05-02", instrumentId: 2, quantity: 50, price: 40 }), // XTB: już po przeliczeniu 10:1
    ];
    const out = adjustForSplits(txs, splits);
    expect(out[0].quantity).toBeCloseTo(10);
    expect(out[0].price).toBeCloseTo(60);
    expect(out[1].quantity).toBeCloseTo(10);
    expect(out[2]).toBe(txs[2]);
  });

  it("wartość pozycji zamkniętej przed scaleniem liczona po skorygowanym kursie", () => {
    const s = computeValueSeries(
      base({
        transactions: [
          tx({ type: "DEPOSIT", date: "2024-01-01", amount: 1000 }),
          tx({ type: "BUY", date: "2024-01-02", instrumentId: 1, quantity: 20, price: 10 }),
          tx({ type: "SELL", date: "2024-01-04", instrumentId: 1, quantity: 20, price: 10 }),
        ],
        prices: new Map([[1, [{ date: "2024-01-02", close: 50 }]]]), // Yahoo po scaleniu 1:5
        splits: new Map([[1, [{ date: "2025-01-01", ratio: 0.2 }]]]),
      }),
      all,
    );
    expect(byDate(s).get("2024-01-03")!.value).toBe(1000);
  });

  it("pozycja otwarta przez split wpisana ręcznie (jednostki sprzed splitu) jest przeliczana po cenie", () => {
    // zmyślone dane: split 10:1, kursy z Yahoo już skorygowane
    const prices = new Map([[1, [{ date: "2025-01-02", close: 10 }, { date: "2025-07-01", close: 11 }]]]);
    const splits = new Map([[1, [{ date: "2025-06-01", ratio: 10 }]]]);
    const manual = tx({ type: "BUY", date: "2025-01-02", instrumentId: 1, quantity: 10, price: 100 });
    const fromXtb = tx({ type: "BUY", date: "2025-01-02", accountId: 2, instrumentId: 1, quantity: 100, price: 10 });
    const [m, x] = adjustForSplits([manual, fromXtb], splits, prices);
    expect(m.quantity).toBeCloseTo(100);
    expect(m.price).toBeCloseTo(10);
    expect(x).toBe(fromXtb);

    const s = computeValueSeries(
      base({
        transactions: [tx({ type: "DEPOSIT", date: "2025-01-01", amount: 1000 }), manual],
        prices,
        splits,
        to: "2025-07-01",
      }),
      all,
    );
    expect(byDate(s).get("2025-01-02")!.value).toBe(1000);
    expect(byDate(s).get("2025-07-01")!.value).toBe(1100);
    expect(s.at(-1)!.twr).toBeCloseTo(1.1, 6);
  });

  it("transakcja po splicie zostaje bez zmian", () => {
    const prices = new Map([[1, [{ date: "2025-07-01", close: 11 }]]]);
    const t = tx({ type: "BUY", date: "2025-07-01", instrumentId: 1, quantity: 5, price: 11 });
    expect(adjustForSplits([t], new Map([[1, [{ date: "2025-06-01", ratio: 10 }]]]), prices)[0]).toBe(t);
  });
});
