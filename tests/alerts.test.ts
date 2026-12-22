import { describe, expect, it } from "vitest";
import { belowSince, builtinConditions, customConditions, DEFAULT_ALERT_SETTINGS, drawdownStreak, newlyActive, unchangedSince } from "@/lib/alerts";
import { Instrument, Position } from "@/lib/portfolio";

// zmyślone kursy, tylko do testów
function series(closes: number[], start = "2026-01-01") {
  const d = new Date(start + "T00:00:00Z");
  return closes.map((close) => {
    const date = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 1);
    return { date, close };
  });
}

describe("długi dołek", () => {
  it("liczy sesje z rzędu poniżej progu od szczytu", () => {
    const pts = series([100, 120, 110, 95, 90, 92, 99]);
    // szczyt 120, próg 20% => <= 96
    const d = drawdownStreak(pts, 20)!;
    expect(d.peak).toBe(120);
    expect(d.sessions).toBe(0); // ostatni kurs 99 jest powyżej progu
    expect(drawdownStreak(pts.slice(0, 6), 20)!.sessions).toBe(3); // 95, 90, 92
    expect(drawdownStreak(pts.slice(0, 6), 20)!.drawdown).toBeCloseTo(1 - 92 / 120);
  });

  it("szczyt sprzed ponad 52 tygodni wypada z okna", () => {
    const closes = [200, ...new Array(260).fill(100)];
    const d = drawdownStreak(series(closes), 20)!;
    expect(d.peak).toBe(100);
    expect(d.sessions).toBe(0);
  });
});

describe("pod średnią ceną", () => {
  it("data początku serii pod średnią, nie wcześniej niż pierwszy zakup", () => {
    const pts = series([12, 9, 8, 11, 9, 8]);
    expect(belowSince(pts, 10, "2026-01-01")).toBe("2026-01-05");
    expect(belowSince(series([9, 9, 9]), 10, "2026-01-02")).toBe("2026-01-02");
    expect(belowSince(series([9, 11]), 10, "2026-01-01")).toBeNull();
  });
});

describe("warunki wbudowane", () => {
  const inst = (id: number, kind: Instrument["kind"]): Instrument => ({
    id,
    symbol: `S${id}`,
    name: null,
    kind,
    currency: "PLN",
    bondType: null,
    nominal: null,
  });
  const pos = (instrumentId: number, quantity: number, costCur: number, date: string): Position => ({
    accountId: 1,
    instrumentId,
    quantity,
    costCur,
    costPln: costCur,
    avgPriceCur: costCur / quantity,
    realizedPln: 0,
    dividendsNetPln: 0,
    lastPrice: null,
    lastPriceDate: null,
    valuePln: null,
    unrealizedPln: null,
    valueEstimated: false,
    missingFx: false,
    oversold: false,
    lots: [{ date, quantity, price: costCur / quantity }],
  });

  it("dołek i pod średnią dla akcji, bez obligacji i zamkniętych pozycji", () => {
    // 30 sesji wzrostu do 150, potem 70 dni ok. 100
    const closes = [...Array.from({ length: 30 }, (_, i) => 120 + i), ...new Array(70).fill(100)];
    const pts = series(closes);
    const instruments = new Map([
      [1, inst(1, "STOCK")],
      [2, inst(2, "BOND")],
      [3, inst(3, "ETF")],
    ]);
    const prices = new Map([
      [1, pts],
      [2, pts],
      [3, pts],
    ]);
    // dwie pozycje S1 na różnych kontach: średnia (1200+1300)/20 = 125
    const positions = [pos(1, 10, 1200, "2026-01-01"), { ...pos(1, 10, 1300, "2026-01-01"), accountId: 2 }, pos(2, 10, 1000, "2026-01-01"), pos(3, 0, 0, "2026-01-01")];
    const c = builtinConditions(positions, instruments, prices, DEFAULT_ALERT_SETTINGS);
    expect(c.map((x) => x.key)).toEqual(["drawdown:1", "below_avg:1"]);
    expect(c[0].active).toBe(true); // 70 sesji >= 20% poniżej szczytu 149
    expect(c[0].message).toContain("od 70 sesji");
    expect(c[0].since).toBe("2026-01-31");
    expect(c[1].since).toBe("2026-01-31");
    expect(c[1].active).toBe(true); // pod 125 od 70 dni (> 60)
    expect(c[1].message).toContain("125,00");
    const muted = builtinConditions(positions, instruments, prices, DEFAULT_ALERT_SETTINGS, new Set(["drawdown:1"]));
    expect(muted.map((x) => x.key)).toEqual(["below_avg:1"]);
    const strict = builtinConditions(positions, instruments, prices, { ...DEFAULT_ALERT_SETTINGS, belowAvgDays: 90, drawdownSessions: 80 });
    expect(strict.map((x) => x.active)).toEqual([false, false]);
  });

  it("zdarzenie tylko przy przejściu z niespełnionego na spełniony", () => {
    const cond = (key: string, active: boolean) => ({ key, instrumentId: 1, symbol: "S", kind: "drawdown" as const, active, message: "", since: null });
    const prev = new Map([
      ["a", true],
      ["b", false],
    ]);
    expect(newlyActive([cond("a", true), cond("b", true), cond("c", true), cond("d", false)], prev).map((c) => c.key)).toEqual(["b", "c"]);
  });
});

describe("kurs bez zmian", () => {
  const instruments = new Map([[1, { id: 1, symbol: "AAA", name: null, kind: "STOCK" as const, currency: "PLN", bondType: null, nominal: null }]]);
  const run = (pts: ReturnType<typeof series>, asOf: string | null, s = DEFAULT_ALERT_SETTINGS, muted = new Set<string>()) =>
    builtinConditions([], instruments, new Map([[1, pts]]), s, muted, new Set([1]), asOf).find((c) => c.kind === "frozen");

  it("źródło powtarza ten sam kurs: alert dopiero po ponad 7 dniach", () => {
    const pts = series([10, 11, ...new Array(9).fill(12)]); // 12 od 3 stycznia
    expect(unchangedSince(pts.slice(0, 10), "2026-01-10")).toEqual({ since: "2026-01-03", days: 7 });
    expect(run(pts.slice(0, 10), "2026-01-10")!.active).toBe(false);
    const c = run(pts, "2026-01-11")!;
    expect(c.active).toBe(true);
    expect(c.since).toBe("2026-01-03");
    expect(c.message).toContain("12,00 PLN bez zmian od 8 dni");
    expect(c.message).not.toContain("brak nowych notowań");
  });

  it("brak nowych notowań: dni liczone do ostatniego odświeżenia", () => {
    const pts = series([10, 11, 12]);
    expect(run(pts, "2026-01-10")!.active).toBe(false);
    const c = run(pts, "2026-01-11")!;
    expect(c.active).toBe(true);
    expect(c.message).toContain("brak nowych notowań od 03.01.2026");
    // także przy jednym notowaniu w bazie
    expect(run(series([10]), "2026-01-20")!.active).toBe(true);
  });

  it("nowy kurs kasuje alert, a różnica z zaokrąglenia float32 nie jest zmianą", () => {
    const flat = new Array(12).fill(Math.fround(41.3));
    expect(run(series([40, ...flat, 41.3]), "2026-01-14")!.since).toBe("2026-01-02");
    expect(run(series([40, ...flat, 41.31]), "2026-01-14")!.active).toBe(false);
  });

  it("bez odświeżenia, wyłączony lub wyciszony: brak warunku; próg można zmienić", () => {
    const pts = series([10, 11, 12]);
    expect(run(pts, null)).toBeUndefined();
    expect(run(pts, "2026-01-20", { ...DEFAULT_ALERT_SETTINGS, frozenOn: false })).toBeUndefined();
    expect(run(pts, "2026-01-20", DEFAULT_ALERT_SETTINGS, new Set(["frozen:1"]))).toBeUndefined();
    expect(run(pts, "2026-01-20", { ...DEFAULT_ALERT_SETTINGS, frozenDays: 30 })!.active).toBe(false);
  });
});

describe("własne alerty", () => {
  const instruments = new Map([[1, { id: 1, symbol: "AAA", name: null, kind: "STOCK" as const, currency: "PLN", bondType: null, nominal: null }]]);
  // 100 przez 40 dni, potem 90, ostatnia sesja 85
  const pts = series([...new Array(40).fill(100), 90, 90, 85]);
  const prices = new Map([[1, pts]]);
  const rule = (o: Partial<import("@/lib/alerts").AlertRule>) => ({
    id: 1,
    instrumentId: 1,
    type: "price" as const,
    dir: "below" as const,
    value: 0,
    n: null,
    once: false,
    enabled: true,
    ...o,
  });
  const run = (o: Partial<import("@/lib/alerts").AlertRule>, avg = new Map<number, number>()) =>
    customConditions([rule(o)], instruments, prices, avg)[0];

  it("kurs, zmiana dzienna, zmiana w N dniach", () => {
    expect(run({ value: 86 }).active).toBe(true);
    expect(run({ value: 84 }).active).toBe(false);
    expect(run({ dir: "above", value: 85 }).active).toBe(true);
    expect(run({ type: "day_change", value: 5 }).active).toBe(true); // -5,6%
    expect(run({ type: "day_change", value: 6 }).active).toBe(false);
    expect(run({ type: "n_day_change", value: 15, n: 10 }).active).toBe(true); // 100 -> 85
    expect(run({ type: "n_day_change", value: 15, n: 10 }).message).toContain("Zmiana w 10 dniach ≤ −15%");
  });

  it("spadek od szczytu, średnia cena, średnia z N sesji", () => {
    expect(run({ type: "drawdown", value: 15 }).active).toBe(true);
    expect(run({ type: "drawdown", value: 16 }).active).toBe(false);
    expect(run({ type: "vs_avg", value: 10 }, new Map([[1, 100]])).active).toBe(true);
    expect(run({ type: "vs_avg", value: 10 })).toBeUndefined(); // bez pozycji nie ma średniej
    expect(run({ type: "sma_cross", n: 20 }).active).toBe(true); // 85 < średnia
    expect(run({ type: "sma_cross", dir: "above", n: 20 }).active).toBe(false);
  });

  it("wyłączone reguły pomijane", () => {
    expect(customConditions([rule({ value: 86, enabled: false })], instruments, prices, new Map())).toEqual([]);
  });
});
