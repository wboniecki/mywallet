// Notowania dzienne z Yahoo Finance (nieoficjalne API wykresów, bez klucza).
// stooq.pl od 2026 r. wymaga klucza z captchą i weryfikacji przeglądarki, więc nie nadaje się do automatu.
import { getDb } from "./db";
import { toYahooSymbol } from "./symbols";

export { toYahooSymbol };

export type Quote = { date: string; close: number; currency: string | null; name?: string | null; instrumentType?: string | null };

type ChartResponse = {
  chart?: {
    result?: {
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
        currency?: string;
        exchangeTimezoneName?: string;
        longName?: string;
        shortName?: string;
        instrumentType?: string;
      };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[];
    error?: { code?: string; description?: string } | null;
  };
};

function dateInZone(epochSec: number, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(
      new Date(epochSec * 1000),
    );
  } catch {
    return new Date(epochSec * 1000).toISOString().slice(0, 10);
  }
}

export function parseYahooChart(json: ChartResponse): Quote | null {
  const r = json.chart?.result?.[0];
  if (!r?.meta) return null;
  const meta = r.meta;
  let close = meta.regularMarketPrice;
  let time = meta.regularMarketTime;
  if (!(typeof close === "number" && close > 0) || !time) {
    // awaryjnie: ostatnie niepuste zamknięcie z serii
    const closes = r.indicators?.quote?.[0]?.close ?? [];
    const ts = r.timestamp ?? [];
    for (let i = closes.length - 1; i >= 0; i--) {
      const c = closes[i];
      if (typeof c === "number" && c > 0 && ts[i]) {
        close = c;
        time = ts[i];
        break;
      }
    }
  }
  if (!(typeof close === "number" && close > 0) || !time) return null;
  let currency = meta.currency ?? null;
  // giełda londyńska podaje często pensy (GBp) - przeliczamy na funty
  if (currency === "GBp" || currency === "GBX") {
    close = close / 100;
    currency = "GBP";
  }
  return {
    date: dateInZone(time, meta.exchangeTimezoneName),
    close,
    currency,
    ...(meta.longName || meta.shortName ? { name: meta.longName || meta.shortName } : {}),
    ...(meta.instrumentType ? { instrumentType: meta.instrumentType } : {}),
  };
}

export async function fetchYahoo(symbol: string): Promise<Quote | null> {
  const y = symbol.trim().toUpperCase(); // zapisany symbol jest już w formacie Yahoo
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=5d&interval=1d`;
  const res = await fetch(url, {
    cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) mywallet", Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Yahoo ${y}: HTTP ${res.status}`);
  return parseYahooChart((await res.json()) as ChartResponse);
}

/** Odświeża notowania otwartych pozycji i obserwowanych instrumentów (akcje i ETF z symbolem notowań). */
export async function refreshQuotes(): Promise<{ updated: number; errors: string[] }> {
  const db = getDb();
  const insts = db
    .prepare(
      `SELECT i.id, i.symbol, i.currency, i.quote_symbol FROM instruments i
       WHERE i.kind <> 'BOND' AND i.quote_symbol IS NOT NULL AND i.quote_symbol <> ''
         AND (i.watched = 1 OR (SELECT COALESCE(SUM(CASE t.type WHEN 'BUY' THEN t.quantity WHEN 'SELL' THEN -t.quantity ELSE 0 END), 0)
              FROM transactions t WHERE t.instrument_id = i.id) > 0.000001)`,
    )
    .all() as { id: number; symbol: string; currency: string; quote_symbol: string }[];
  const stmt = db.prepare(
    "INSERT INTO prices(instrument_id, date, close, source) VALUES(?, ?, ?, 'yahoo') ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = excluded.source WHERE prices.source NOT IN ('manual','gpw','tiingo')",
  );
  let updated = 0;
  const errors: string[] = [];
  for (const i of insts) {
    try {
      const q = await fetchYahoo(i.quote_symbol);
      if (!q) {
        errors.push(`${i.symbol}: brak notowań dla „${i.quote_symbol}” (popraw symbol notowań w karcie instrumentu)`);
        continue;
      }
      if (q.currency && q.currency !== i.currency) {
        errors.push(`${i.symbol}: notowania są w ${q.currency}, a instrument ma walutę ${i.currency} (sprawdź symbol lub walutę)`);
        continue;
      }
      stmt.run(i.id, q.date, q.close);
      updated++;
    } catch (e) {
      errors.push(`${i.symbol}: ${(e as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 400)); // grzecznie, jedno zapytanie na raz
  }
  return { updated, errors };
}
