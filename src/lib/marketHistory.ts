// Historia notowań (Yahoo Finance) i kursów walut (NBP) potrzebna do wykresów wartości w czasie.
// Pierwsze uruchomienie pobiera dane od pierwszej transakcji, kolejne tylko dopisują brakujące dni.
import { getDb, getSetting, setSetting } from "./db";
import { addDays, PricePoint, Split } from "./history";
import { fetchNbpRange } from "./nbp";
import { today } from "./repo";

type ChartResponse = {
  chart?: {
    result?: {
      meta?: { currency?: string; exchangeTimezoneName?: string };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
      events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> };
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

/**
 * Dzienne zamknięcia z odpowiedzi Yahoo (skorygowane o splity, bez dywidend) i lista splitów.
 * Korekty nie cofamy: XTB przelicza ilości pozycji otwartych w dniu splitu, więc pasują do skorygowanej historii;
 * pozycje zamknięte przed splitem przelicza `adjustForSplits`.
 */
export function parseYahooHistory(json: ChartResponse): { currency: string | null; points: PricePoint[]; splits: Split[] } | null {
  const r = json.chart?.result?.[0];
  if (!r) return null;
  let currency = r.meta?.currency ?? null;
  let div = 1;
  if (currency === "GBp" || currency === "GBX") {
    currency = "GBP";
    div = 100;
  }
  const ts = r.timestamp ?? [];
  const closes = r.indicators?.quote?.[0]?.close ?? [];
  const byDate = new Map<string, number>();
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (typeof c !== "number" || !(c > 0)) continue;
    byDate.set(dateInZone(ts[i], r.meta?.exchangeTimezoneName), c / div); // przy dwóch wpisach z jednego dnia wygrywa późniejszy
  }
  const points = [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1));
  const splits = Object.values(r.events?.splits ?? {})
    .filter((x) => x.date && x.numerator && x.denominator && x.numerator > 0 && x.denominator > 0)
    .map((x) => ({ date: dateInZone(x.date!, r.meta?.exchangeTimezoneName), ratio: x.numerator! / x.denominator! }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  return { currency, points, splits };
}

export async function fetchYahooHistory(symbol: string, from: string): Promise<{ currency: string | null; points: PricePoint[]; splits: Split[] } | null> {
  const y = symbol.trim().toUpperCase();
  const p1 = Math.floor(Date.parse(from + "T00:00:00Z") / 1000);
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?period1=${p1}&period2=${p2}&interval=1d&includePrePost=false&events=split`;
  const res = await fetch(url, {
    cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) mywallet", Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Yahoo ${y}: HTTP ${res.status}`);
  return parseYahooHistory((await res.json()) as ChartResponse);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ile historii pobieramy dla obserwowanych instrumentów (szczyt z 52 tyg., średnie z N sesji). */
export const WATCH_HISTORY_DAYS = 372;

/**
 * Uzupełnia historię notowań akcji i ETF od pierwszej transakcji (minus tydzień zapasu),
 * a dla obserwowanych co najmniej od roku wstecz.
 * Pozycje zamknięte (i nieobserwowane) pobieramy tylko do momentu, gdy historia obejmuje ostatnią transakcję.
 * `onlyId` ogranicza pobieranie do jednego instrumentu (np. tuż po dodaniu do obserwowanych).
 */
export async function syncPriceHistory(onlyId?: number): Promise<{ instruments: number; points: number; errors: string[] }> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.id, i.symbol, i.currency, i.quote_symbol, i.watched,
              (SELECT MIN(t.trade_date) FROM transactions t WHERE t.instrument_id = i.id AND t.type IN ('BUY','SELL')) AS first_tx,
              (SELECT MAX(t.trade_date) FROM transactions t WHERE t.instrument_id = i.id AND t.type IN ('BUY','SELL')) AS last_tx,
              (SELECT COALESCE(SUM(CASE t.type WHEN 'BUY' THEN t.quantity WHEN 'SELL' THEN -t.quantity ELSE 0 END), 0)
                 FROM transactions t WHERE t.instrument_id = i.id) AS qty,
              (SELECT MAX(p.date) FROM prices p WHERE p.instrument_id = i.id) AS last_price
       FROM instruments i
       WHERE i.kind <> 'BOND' AND i.quote_symbol IS NOT NULL AND i.quote_symbol <> ''
         AND (i.watched = 1 OR EXISTS (SELECT 1 FROM transactions t WHERE t.instrument_id = i.id AND t.type IN ('BUY','SELL')))
         AND (? IS NULL OR i.id = ?)`,
    )
    .all(onlyId ?? null, onlyId ?? null) as {
    id: number;
    symbol: string;
    currency: string;
    quote_symbol: string;
    watched: number;
    first_tx: string | null;
    last_tx: string | null;
    qty: number;
    last_price: string | null;
  }[];
  const stmt = db.prepare(
    "INSERT INTO prices(instrument_id, date, close, source) VALUES(?, ?, ?, 'yahoo') ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = excluded.source WHERE prices.source NOT IN ('manual','gpw','tiingo')",
  );
  const splitStmt = db.prepare("INSERT INTO splits(instrument_id, date, ratio) VALUES(?, ?, ?) ON CONFLICT(instrument_id, date) DO UPDATE SET ratio = excluded.ratio");
  const now = today();
  let instruments = 0;
  let points = 0;
  const errors: string[] = [];
  for (const r of rows) {
    const needs = [r.first_tx ? addDays(r.first_tx, -7) : null, r.watched ? addDays(now, -WATCH_HISTORY_DAYS) : null].filter(
      (d): d is string => d !== null,
    );
    const need = needs.sort()[0];
    const key = `price_history_from:${r.id}`;
    const done = getSetting(key);
    const covered = done !== null && done <= need;
    const open = r.qty > 1e-6 || r.watched === 1;
    if (covered && !open && r.last_price && r.last_tx && r.last_price >= r.last_tx) continue; // zamknięta i kompletna
    if (covered && r.last_price && r.last_price >= now) continue;
    const from = covered && r.last_price ? addDays(r.last_price, -7) : need;
    try {
      const h = await fetchYahooHistory(r.quote_symbol, from);
      if (!h) {
        errors.push(`${r.symbol}: brak historii notowań dla „${r.quote_symbol}”`);
        continue;
      }
      if (h.currency && h.currency !== r.currency) {
        errors.push(`${r.symbol}: historia jest w ${h.currency}, a instrument ma walutę ${r.currency}`);
        continue;
      }
      db.transaction(() => {
        for (const p of h.points) stmt.run(r.id, p.date, p.close);
        for (const sp of h.splits) splitStmt.run(r.id, sp.date, sp.ratio);
      })();
      if (!covered) setSetting(key, need);
      instruments++;
      points += h.points.length;
    } catch (e) {
      errors.push(`${r.symbol}: ${(e as Error).message}`);
    }
    await sleep(400); // grzecznie, jedno zapytanie na raz
  }
  return { instruments, points, errors };
}

/** Uzupełnia historię kursów NBP walut w użyciu, od najwcześniejszej transakcji. NBP oddaje maks. 367 dni na zapytanie. */
export async function syncFxHistory(currencies: string[], since?: string): Promise<{ points: number; errors: string[] }> {
  const db = getDb();
  const firstTx = (db.prepare("SELECT MIN(trade_date) AS d FROM transactions").get() as { d: string | null }).d;
  // `since`: wcześniejszy początek potrzebny np. do przeliczenia benchmarków na PLN
  const first = since && (!firstTx || since < firstTx) ? since : firstTx;
  const now = today();
  const stmt = db.prepare("INSERT INTO fx_rates(currency, date, rate) VALUES(?, ?, ?) ON CONFLICT(currency, date) DO UPDATE SET rate = excluded.rate");
  let points = 0;
  const errors: string[] = [];
  for (const c of currencies) {
    if (c === "PLN") continue;
    const need = addDays(first ?? now, -14);
    const key = `fx_history_from:${c}`;
    const done = getSetting(key);
    const covered = done !== null && done <= need;
    const last = (db.prepare("SELECT MAX(date) AS d FROM fx_rates WHERE currency = ?").get(c) as { d: string | null }).d;
    let from = covered && last ? addDays(last, -5) : need;
    try {
      while (from <= now) {
        const to = addDays(from, 360) < now ? addDays(from, 360) : now;
        const rates = await fetchNbpRange(c, from, to);
        db.transaction(() => {
          for (const r of rates) stmt.run(c, r.effectiveDate, r.mid);
        })();
        points += rates.length;
        from = addDays(to, 1);
        await sleep(200);
      }
      if (!covered) setSetting(key, need);
    } catch (e) {
      errors.push(`Historia kursu ${c}: ${(e as Error).message}`);
    }
  }
  return { points, errors };
}
