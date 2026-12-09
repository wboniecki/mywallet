// Ostrzeżenia o oprocentowaniu posiadanych obligacji (do strony głównej).
import { BondType, BondWarning, bondWarnings, detectBondType } from "./bonds";
import { getDb } from "./db";
import { HAS_MARGIN } from "./bondAuto";
import { Position, PortfolioInput } from "./portfolio";

/** Najnowsza wycena z wyciągu / ręczna każdego instrumentu. */
function latestManualPrices(): Map<number, { date: string; close: number }> {
  const rows = getDb()
    .prepare(
      `SELECT p.instrument_id, p.date, p.close FROM prices p
       JOIN instruments i ON i.id = p.instrument_id AND i.kind = 'BOND'
       WHERE p.date = (SELECT MAX(date) FROM prices q WHERE q.instrument_id = p.instrument_id)`,
    )
    .all() as { instrument_id: number; date: string; close: number }[];
  return new Map(rows.map((r) => [r.instrument_id, { date: r.date, close: r.close }]));
}

export function loadBondWarnings(positions: Position[], input: PortfolioInput): BondWarning[] {
  const statements = latestManualPrices();
  // partie tej samej serii z różnych kont razem
  const byInst = new Map<number, { date: string; quantity: number }[]>();
  for (const p of positions) {
    if (p.quantity <= 0) continue;
    const inst = input.instruments.get(p.instrumentId);
    if (inst?.kind !== "BOND") continue;
    byInst.set(p.instrumentId, [...(byInst.get(p.instrumentId) ?? []), ...p.lots]);
  }
  const margins = new Map(
    (getDb().prepare("SELECT id, bond_margin FROM instruments WHERE kind = 'BOND'").all() as { id: number; bond_margin: number | null }[]).map((r) => [
      r.id,
      r.bond_margin,
    ]),
  );
  const out: BondWarning[] = [];
  for (const [id, lots] of byInst) {
    const inst = input.instruments.get(id)!;
    const type = (inst.bondType as BondType | null) ?? detectBondType(inst.symbol);
    if (!type) continue;
    const hint = HAS_MARGIN.includes(type) && margins.get(id) == null ? " Uzupełnij marżę serii, żeby kolejne stawki liczyły się same." : "";
    out.push(
      ...bondWarnings({
        instrumentId: id,
        symbol: inst.symbol,
        type,
        nominal: inst.nominal ?? 100,
        lots,
        rates: input.bondRates.get(id) ?? {},
        asOf: input.asOf,
        statement: statements.get(id) ?? null,
      }).map((w) => (hint && w.text.startsWith("brak oprocentowania na") ? { ...w, text: w.text + "." + hint } : w)),
    );
  }
  return out.sort((a, b) => (a.symbol < b.symbol ? -1 : 1));
}
