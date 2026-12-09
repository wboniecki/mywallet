// Obliczenia pulpitu: wskaźniki z serii wartości, dywidendy po miesiącach, największe ruchy, nadchodzące wydarzenia.
// Czyste funkcje bez bazy danych.
import { BOND_TYPES, BondType, detectBondType } from "./bonds";
import { PricePoint } from "./history";
import { Instrument, Position, Tx } from "./portfolio";

type Row = [string, number, number, number]; // data, wartość, wkład, TWR

export type Kpis = {
  value: number;
  dayChange: number | null;
  dayPct: number | null;
  ytdProfit: number | null;
  ytdPct: number | null;
};

/**
 * Zmiana od poprzedniej sesji i od początku roku, bez wpływu wpłat i wypłat.
 * `sessionDate` = data najnowszego kursu; zmiana liczona od ostatniego dnia przed nią
 * (rano, zanim pojawią się nowe kursy, pokazuje wczorajszą sesję zamiast zera).
 */
export function seriesKpis(rows: Row[], year: string, sessionDate?: string | null): Kpis | null {
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  let prev: Row | null = rows.length > 1 ? rows[rows.length - 2] : null;
  if (sessionDate) {
    prev = null;
    for (let i = rows.length - 1; i >= 0; i--)
      if (rows[i][0] < sessionDate) {
        prev = rows[i];
        break;
      }
  }
  const dayChange = prev ? last[1] - prev[1] - (last[2] - prev[2]) : null;
  const dayPct = prev && prev[3] ? last[3] / prev[3] - 1 : null;
  // punkt odniesienia: ostatni dzień poprzedniego roku, a gdy historia zaczyna się w tym roku, jej pierwszy dzień
  let base = rows[0];
  let fromStart = true;
  for (const r of rows) {
    if (r[0] < `${year}-01-01`) {
      base = r;
      fromStart = false;
    } else break;
  }
  const ytdProfit = fromStart ? last[1] - last[2] : last[1] - base[1] - (last[2] - base[2]);
  const ytdPct = base[3] ? last[3] / base[3] - 1 : null;
  return { value: last[1], dayChange, dayPct, ytdProfit, ytdPct };
}

/** Dywidendy netto w PLN po miesiącach (YYYY-MM). */
export function dividendsByMonth(txs: Tx[], fxNow: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of txs) {
    if (t.type !== "DIVIDEND") continue;
    const gross = t.amount ?? t.quantity * t.price;
    const fx = t.currency === "PLN" ? 1 : t.fxRate ?? fxNow.get(t.currency) ?? 0;
    const m = t.date.slice(0, 7);
    out.set(m, (out.get(m) ?? 0) + (gross - t.tax) * fx);
  }
  return out;
}

export type Mover = { instrumentId: number; symbol: string; pct: number; pln: number };

/** Zmiana kursu otwartych pozycji (akcje, ETF) od zamknięcia sprzed `days` dni kalendarzowych (0 = poprzednia sesja). */
export function movers(
  positions: Position[],
  instruments: Map<number, Instrument>,
  prices: Map<number, PricePoint[]>,
  fxNow: Map<string, number>,
  days: number,
): Mover[] {
  const qty = new Map<number, number>();
  for (const p of positions) if (p.quantity > 0) qty.set(p.instrumentId, (qty.get(p.instrumentId) ?? 0) + p.quantity);
  const out: Mover[] = [];
  for (const [id, q] of qty) {
    const inst = instruments.get(id);
    if (!inst || inst.kind === "BOND") continue;
    const pts = prices.get(id) ?? [];
    if (pts.length < 2) continue;
    const last = pts[pts.length - 1];
    let ref: PricePoint | undefined;
    if (days === 0) ref = pts[pts.length - 2];
    else {
      const d = new Date(last.date + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - days);
      const cut = d.toISOString().slice(0, 10);
      for (let i = pts.length - 1; i >= 0; i--)
        if (pts[i].date <= cut) {
          ref = pts[i];
          break;
        }
    }
    if (!ref || !(ref.close > 0)) continue;
    const fx = inst.currency === "PLN" ? 1 : fxNow.get(inst.currency) ?? 0;
    out.push({ instrumentId: id, symbol: inst.symbol, pct: last.close / ref.close - 1, pln: (last.close - ref.close) * q * fx });
  }
  return out.sort((a, b) => b.pln - a.pln);
}

export type Upcoming = { date: string; instrumentId: number; symbol: string; text: string };

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Wykupy obligacji i końce okresów odsetkowych w najbliższych `days` dniach. */
export function upcomingBondEvents(
  positions: Position[],
  instruments: Map<number, Instrument>,
  asOf: string,
  days = 90,
): Upcoming[] {
  const until = new Date(asOf + "T00:00:00Z");
  until.setUTCDate(until.getUTCDate() + days);
  const end = until.toISOString().slice(0, 10);
  const seen = new Map<string, Upcoming & { qty: number }>();
  for (const p of positions) {
    if (p.quantity <= 0) continue;
    const inst = instruments.get(p.instrumentId);
    if (inst?.kind !== "BOND") continue;
    const type = (inst.bondType as BondType | null) ?? detectBondType(inst.symbol);
    if (!type) continue;
    const spec = BOND_TYPES[type];
    for (const lot of p.lots) {
      const periods = Math.ceil(spec.termMonths / spec.periodMonths);
      for (let n = 1; n <= periods; n++) {
        const d = addMonths(lot.date, spec.periodMonths * n);
        if (d <= asOf) continue;
        if (d > end) break;
        const maturity = n === periods;
        if (!maturity && spec.periodMonths === 1) continue; // ROR, DOR: odsetki co miesiąc, pokazujemy tylko wykup
        const text = maturity
          ? "wykup"
          : spec.capitalized
            ? `koniec ${n}. roku, kapitalizacja odsetek`
            : `wypłata odsetek za ${n}. rok`;
        const key = `${d}:${inst.id}:${text}`;
        const e = seen.get(key) ?? { date: d, instrumentId: inst.id, symbol: inst.symbol, text, qty: 0 };
        e.qty += lot.quantity;
        seen.set(key, e);
      }
    }
  }
  return [...seen.values()]
    .map(({ qty, ...e }) => ({ ...e, text: `${e.text} (${qty} szt.)` }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.symbol < b.symbol ? -1 : 1));
}

/** Liczba dni roboczych (pon–pt) między datami. */
export function businessDaysBetween(from: string, to: string): number {
  const d = new Date(from + "T00:00:00Z");
  const t = new Date(to + "T00:00:00Z");
  let n = 0;
  while (d < t) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}
