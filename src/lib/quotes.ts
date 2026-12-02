// Notowania dzienne ze stooq.pl (CSV). Symbole: "pkn" (GPW), "aapl.us", "vwce.de", "iusq.de" itd.
import { getDb } from "./db";

export type Quote = { date: string; close: number };

export function parseStooqCsv(csv: string): Quote | null {
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return null;
  const cols = lines[1].split(",");
  // Symbol,Data,Czas,Otwarcie,Najwyzszy,Najnizszy,Zamkniecie,Wolumen
  const date = cols[1];
  const close = Number(cols[6]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || !Number.isFinite(close) || close <= 0) return null;
  return { date, close };
}

export async function fetchStooq(symbol: string): Promise<Quote | null> {
  const url = `https://stooq.pl/q/l/?s=${encodeURIComponent(symbol.toLowerCase())}&f=sd2t2ohlcv&h&e=csv`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`stooq ${symbol}: HTTP ${res.status}`);
  return parseStooqCsv(await res.text());
}

/** Odświeża notowania wszystkich akcji i ETF, które mają symbol notowań. */
export async function refreshQuotes(): Promise<{ updated: number; errors: string[] }> {
  const db = getDb();
  const insts = db
    .prepare("SELECT id, symbol, quote_symbol FROM instruments WHERE kind <> 'BOND' AND quote_symbol IS NOT NULL AND quote_symbol <> ''")
    .all() as { id: number; symbol: string; quote_symbol: string }[];
  const stmt = db.prepare(
    "INSERT INTO prices(instrument_id, date, close, source) VALUES(?, ?, ?, 'stooq') ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = excluded.source WHERE prices.source <> 'manual'",
  );
  let updated = 0;
  const errors: string[] = [];
  for (const i of insts) {
    try {
      const q = await fetchStooq(i.quote_symbol);
      if (!q) {
        errors.push(`${i.symbol}: brak notowania dla „${i.quote_symbol}”`);
        continue;
      }
      stmt.run(i.id, q.date, q.close);
      updated++;
    } catch (e) {
      errors.push(`${i.symbol}: ${(e as Error).message}`);
    }
  }
  return { updated, errors };
}
