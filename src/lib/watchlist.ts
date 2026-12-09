// Lista obserwowanych: instrumenty śledzone (kursy, alerty) niezależnie od tego, czy są w portfelu.
import { getDb } from "./db";
import { addDays, PricePoint } from "./history";

export type WatchStats = {
  last: PricePoint | null;
  /** zmiany jako ułamki (0,05 = +5%) */
  d1: number | null;
  m1: number | null;
  m3: number | null;
  /** odległość od najwyższego zamknięcia z 52 tygodni (≤ 0) */
  fromHigh: number | null;
};

function minusMonths(date: string, months: number): string {
  const d = new Date(date + "T00:00:00Z");
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

function closeOnOrBefore(pts: PricePoint[], date: string): PricePoint | null {
  for (let i = pts.length - 1; i >= 0; i--) if (pts[i].date <= date) return pts[i];
  return null;
}

/** Zmiany kursu i odległość od szczytu liczone z dziennych zamknięć (posortowanych rosnąco po dacie). */
export function watchStats(pts: PricePoint[]): WatchStats {
  const last = pts.length ? pts[pts.length - 1] : null;
  if (!last) return { last: null, d1: null, m1: null, m3: null, fromHigh: null };
  const change = (ref: PricePoint | null) => (ref && ref.date < last.date ? last.close / ref.close - 1 : null);
  const prev = pts.length > 1 ? pts[pts.length - 2] : null;
  const yearAgo = addDays(last.date, -364);
  const high = Math.max(...pts.filter((p) => p.date >= yearAgo).map((p) => p.close));
  return {
    last,
    d1: change(prev),
    m1: change(closeOnOrBefore(pts, minusMonths(last.date, 1))),
    m3: change(closeOnOrBefore(pts, minusMonths(last.date, 3))),
    fromHigh: high > 0 ? last.close / high - 1 : null,
  };
}

export type WatchedRow = {
  id: number;
  symbol: string;
  name: string | null;
  currency: string;
  quote_symbol: string | null;
  isin: string | null;
  kind: "STOCK" | "ETF" | "BOND";
  /** liczba transakcji kupna/sprzedaży (0 = instrument tylko obserwowany) */
  txCount: number;
  /** ilość w portfelu (wszystkie konta) */
  qty: number;
};

export function listWatched(): WatchedRow[] {
  return getDb()
    .prepare(
      `SELECT i.id, i.symbol, i.name, i.currency, i.quote_symbol, i.isin, i.kind,
              (SELECT COUNT(*) FROM transactions t WHERE t.instrument_id = i.id) AS txCount,
              (SELECT COALESCE(SUM(CASE t.type WHEN 'BUY' THEN t.quantity WHEN 'SELL' THEN -t.quantity ELSE 0 END), 0)
                 FROM transactions t WHERE t.instrument_id = i.id) AS qty
       FROM instruments i WHERE i.watched = 1 ORDER BY i.symbol`,
    )
    .all() as WatchedRow[];
}

export function priceHistory(instrumentId: number): PricePoint[] {
  return getDb().prepare("SELECT date, close FROM prices WHERE instrument_id = ? ORDER BY date").all(instrumentId) as PricePoint[];
}
