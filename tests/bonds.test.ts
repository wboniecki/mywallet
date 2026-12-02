import { describe, expect, it } from "vitest";
import { bondUnitValue, detectBondType, maturityFromSeries, rateForPeriod } from "@/lib/bonds";

describe("obligacje skarbowe", () => {
  it("rozpoznaje typ i wykup z serii", () => {
    expect(detectBondType("EDO0935")).toBe("EDO");
    expect(detectBondType("coi1129")).toBe("COI");
    expect(detectBondType("PKN")).toBeNull();
    expect(maturityFromSeries("EDO0935")).toBe("2035-09");
  });

  it("ostatnia znana stawka przechodzi na kolejne okresy", () => {
    expect(rateForPeriod({ 1: 6.8, 2: 5 }, 4)).toBe(5);
    expect(rateForPeriod({}, 1)).toBeNull();
  });

  it("EDO kapitalizuje odsetki co rok", () => {
    const rates = { 1: 6.8, 2: 5 };
    expect(bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-01-15", asOf: "2024-01-15", rates })).toBeCloseTo(100);
    expect(bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-01-15", asOf: "2025-01-15", rates })).toBeCloseTo(106.8);
    expect(bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-01-15", asOf: "2026-01-15", rates })).toBeCloseTo(112.14);
    // pół roku drugiego okresu: 106.8 * (1 + 5% * ~0.5)
    const mid = bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-01-15", asOf: "2025-07-16", rates })!;
    expect(mid).toBeGreaterThan(109.4);
    expect(mid).toBeLessThan(109.5);
  });

  it("COI wypłaca odsetki, więc wartość wraca do nominału po roku", () => {
    const rates = { 1: 6.55, 2: 6 };
    expect(bondUnitValue({ type: "COI", nominal: 100, purchaseDate: "2024-03-01", asOf: "2025-03-01", rates })).toBeCloseTo(100);
    const half = bondUnitValue({ type: "COI", nominal: 100, purchaseDate: "2024-03-01", asOf: "2024-09-01", rates })!;
    expect(half).toBeGreaterThan(103.2);
    expect(half).toBeLessThan(103.4);
  });

  it("po wykupie wartość się nie zmienia", () => {
    const rates = { 1: 7 };
    const atMaturity = bondUnitValue({ type: "TOS", nominal: 100, purchaseDate: "2020-01-10", asOf: "2023-01-10", rates })!;
    expect(atMaturity).toBeCloseTo(100 * 1.07 ** 3);
    expect(bondUnitValue({ type: "TOS", nominal: 100, purchaseDate: "2020-01-10", asOf: "2026-01-10", rates })).toBeCloseTo(atMaturity);
  });

  it("bez stawek nie wycenia", () => {
    expect(bondUnitValue({ type: "EDO", nominal: 100, purchaseDate: "2024-01-15", asOf: "2025-01-15", rates: {} })).toBeNull();
  });
});
