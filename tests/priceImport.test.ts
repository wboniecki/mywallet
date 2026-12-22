import * as XLSX from "@e965/xlsx";
import { describe, expect, it } from "vitest";
import { findGpwName, parseGpwArchive } from "@/lib/gpwArchive";
import { addDays } from "@/lib/history";
import { adjustRaw, frozenDates, planImport, scaleRatio, StoredPrice, suspectRange } from "@/lib/priceImport";

// zmyślone kursy, tylko do testów
const row = (date: string, close: number, source = "yahoo"): StoredPrice => ({ date, close, source });
const seq = (start: string, closes: number[], source?: string) => closes.map((c, i) => row(addDays(start, i), c, source));

// 1-3 marca prawdziwe kursy, 3-14 marca zamrożone na 12, od 15 marca znów prawdziwe
const stored = [...seq("2025-03-01", [10, 11, 12]), ...seq("2025-03-04", new Array(11).fill(12)), ...seq("2025-03-15", [20, 21])];
const RANGE = { from: "2025-03-04", to: "2025-03-14", overwrite: false, dropMissing: true };

describe("zamrożone kursy", () => {
  it("pierwszy dzień serii jest prawdziwy, krótkie powtórzenia nie są zamrożone", () => {
    const f = frozenDates(stored);
    expect(f.has("2025-03-03")).toBe(false);
    expect(f.has("2025-03-04")).toBe(true);
    expect(f.has("2025-03-14")).toBe(true);
    expect(f.size).toBe(11);
    expect(frozenDates(seq("2025-03-01", [5, 5, 5, 6])).size).toBe(0);
    expect(frozenDates([]).size).toBe(0);
  });

  it("kurs wpisany ręcznie w środku nie dzieli zamrożonej serii", () => {
    const s = stored.map((p) => (p.date === "2025-03-12" ? row(p.date, 17, "manual") : p));
    const f = frozenDates(s);
    expect(f.has("2025-03-13")).toBe(true);
    expect(f.has("2025-03-12")).toBe(false);
    expect(suspectRange(s, "2025-03-16")).toEqual({ from: "2025-03-04", to: "2025-03-14" });
  });

  it("podpowiada zamrożony okres, przerwę w notowaniach i brak nowych kursów", () => {
    expect(suspectRange(stored, "2025-03-16")).toEqual({ from: "2025-03-04", to: "2025-03-14" });
    expect(suspectRange([row("2025-03-01", 1), row("2025-04-01", 2)], "2025-04-02")).toEqual({ from: "2025-03-02", to: "2025-03-31" });
    expect(suspectRange([row("2025-03-01", 1)], "2025-03-20")).toEqual({ from: "2025-03-02", to: "2025-03-20" });
    expect(suspectRange([row("2025-03-01", 1), row("2025-03-04", 2)], "2025-03-05")).toBeNull();
  });
});

describe("plan importu", () => {
  it("zmienia tylko zamrożone i brakujące dni w okresie, usuwa zamrożony kurs z dnia bez sesji", () => {
    const fetched = [
      { date: "2025-03-02", close: 99 }, // poza okresem
      { date: "2025-03-04", close: 13 },
      { date: "2025-03-06", close: 14 }, // 5 marca nie było sesji
      { date: "2025-03-15", close: 99 }, // poza okresem
    ];
    expect(planImport(stored, fetched, RANGE).changes).toEqual([
      { date: "2025-03-04", kind: "replace", old: 12, next: 13 },
      { date: "2025-03-05", kind: "delete", old: 12, next: null },
      { date: "2025-03-06", kind: "replace", old: 12, next: 14 },
    ]);
    expect(planImport(stored, fetched, { ...RANGE, dropMissing: false }).changes).toHaveLength(2);
  });

  it("nie nadpisuje zwykłych kursów bez zgody, a ręcznych nigdy", () => {
    const s = [row("2025-03-01", 10), row("2025-03-02", 11, "manual"), row("2025-03-03", 12)];
    const f = [30, 31, 32, 33].map((close, i) => ({ date: addDays("2025-03-01", i), close }));
    const o = { from: "2025-03-01", to: "2025-03-31", overwrite: false, dropMissing: true };
    const plan = planImport(s, f, o);
    expect(plan.changes).toEqual([{ date: "2025-03-04", kind: "add", old: null, next: 33 }]);
    expect(plan.keptDifferent).toBe(2);
    expect(plan.keptManual).toBe(1);
    const all = planImport(s, f, { ...o, overwrite: true });
    expect(all.changes.map((c) => c.date)).toEqual(["2025-03-01", "2025-03-03", "2025-03-04"]);
    expect(all.keptManual).toBe(1);
  });
});

describe("skala kursów", () => {
  it("surowe kursy sprzed splitu dzielone przez współczynnik", () => {
    const raw = [{ date: "2025-03-01", close: 500 }, { date: "2025-03-02", close: 50 }];
    expect(adjustRaw(raw, [{ date: "2025-03-02", ratio: 10 }]).map((p) => p.close)).toEqual([50, 50]);
  });

  it("porównanie pomija zamrożone dni i wykrywa nieznany split", () => {
    const good = [10, 11, 12].map((close, i) => ({ date: addDays("2025-03-01", i), close }));
    const frozen = [{ date: "2025-03-08", close: 40 }];
    expect(scaleRatio(stored, [...good, ...frozen], RANGE.from, RANGE.to)).toBeCloseTo(1);
    expect(scaleRatio(stored, good.map((p) => ({ ...p, close: p.close * 10 })), RANGE.from, RANGE.to)).toBeCloseTo(10);
    expect(scaleRatio(stored, frozen, RANGE.from, RANGE.to)).toBeNull();
  });
});

describe("plik archiwum GPW (.xls)", () => {
  const HEAD = ["Data", "Nazwa", "ISIN", "Waluta", "Kurs otwarcia", "Kurs zamknięcia"];
  const xls = (rows: unknown[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Arkusz");
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "biff8" }));
  };

  it("czyta wiersze i pomija kursy zerowe", () => {
    const rows = parseGpwArchive(xls([HEAD, ["2025-03-03", "SPOLKAX", "PLTEST000010", "PLN", 1, 12.34], ["2025-03-04", "SPOLKAX", "PLTEST000010", "PLN", 0, 0]]));
    expect(rows).toEqual([{ date: "2025-03-03", name: "SPOLKAX", isin: "PLTEST000010", currency: "PLN", close: 12.34 }]);
    expect(findGpwName(rows, "PLTEST000010", null)?.name).toBe("SPOLKAX");
    expect(findGpwName(rows, "PLINNY000010", "SPOLKAX")).toBeNull();
    expect(findGpwName(rows, null, "SPOLKAX")?.isin).toBe("PLTEST000010");
    expect(findGpwName(rows, null, "SPX")).toBeNull();
  });

  it("zgłasza zmieniony układ kolumn", () => {
    expect(() => parseGpwArchive(xls([["Data", "Nazwa"], ["2025-03-03", "X"]]))).toThrow(/inny układ/);
  });
});
