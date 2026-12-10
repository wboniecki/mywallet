// Benchmarki: lista z bazy, pobieranie historii indeksów z Yahoo, serie do wykresów i porównań.
import { Benchmark, BenchSeries, cpiIndex, toPln } from "./benchmarks";
import { loadCpi } from "./bondAutoSync";
import { getDb } from "./db";
import { addDays, PricePoint } from "./history";
import { fetchYahooHistory } from "./marketHistory";
import { today } from "./repo";

/** Ile historii benchmarków trzymamy co najmniej (kafelek 12M), niezależnie od daty pierwszej transakcji. */
export const BENCH_MIN_DAYS = 400;

export function listBenchmarks(): Benchmark[] {
  return getDb().prepare("SELECT id, key, name, kind, symbol, currency, sort FROM benchmarks ORDER BY sort, id").all() as Benchmark[];
}

/** Od kiedy potrzebna jest historia benchmarków (i kursów walut do ich przeliczenia). */
export function benchHistoryStart(now: string = today()): string {
  const first = (getDb().prepare("SELECT MIN(trade_date) AS d FROM transactions").get() as { d: string | null }).d;
  const min = addDays(now, -BENCH_MIN_DAYS);
  return first && first < min ? addDays(first, -14) : min;
}

/** Waluty potrzebne do przeliczenia benchmarków na PLN. */
export function benchCurrencies(): string[] {
  return [...new Set(listBenchmarks().map((b) => b.currency))].filter((c) => c !== "PLN");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Uzupełnia historię indeksów z Yahoo (pierwszy raz od `benchHistoryStart`, potem tylko brakujące dni). */
export async function syncBenchmarks(): Promise<{ points: number; errors: string[] }> {
  const db = getDb();
  const ins = db.prepare(
    "INSERT INTO benchmark_prices(benchmark_id, date, close) VALUES(?, ?, ?) ON CONFLICT(benchmark_id, date) DO UPDATE SET close = excluded.close",
  );
  const need = benchHistoryStart();
  const now = today();
  let points = 0;
  const errors: string[] = [];
  for (const b of listBenchmarks()) {
    if (b.kind !== "yahoo" || !b.symbol) continue;
    const r = db.prepare("SELECT MIN(date) AS first, MAX(date) AS last FROM benchmark_prices WHERE benchmark_id = ?").get(b.id) as {
      first: string | null;
      last: string | null;
    };
    // pełna historia, gdy jej brak albo zaczyna się za późno (np. po imporcie starszych transakcji)
    const covered = r.first !== null && r.first <= addDays(need, 7);
    if (covered && r.last && r.last >= now) continue;
    const from = covered && r.last ? addDays(r.last, -7) : need;
    try {
      const h = await fetchYahooHistory(b.symbol, from);
      if (!h || !h.points.length) {
        errors.push(`Benchmark ${b.name}: brak notowań dla „${b.symbol}” (popraw symbol w Kursy i kopie)`);
        continue;
      }
      if (h.currency && h.currency !== b.currency) {
        errors.push(`Benchmark ${b.name}: notowania są w ${h.currency}, a benchmark ma walutę ${b.currency}`);
        continue;
      }
      db.transaction(() => {
        for (const p of h.points) ins.run(b.id, p.date, p.close);
      })();
      points += h.points.length;
    } catch (e) {
      errors.push(`Benchmark ${b.name}: ${(e as Error).message}`);
    }
    await sleep(400);
  }
  return { points, errors };
}

/** Zmiana symbolu Yahoo benchmarku (kasuje pobraną historię, żeby pobrać ją od nowa). */
export function setBenchmarkSymbol(id: number, symbol: string) {
  const db = getDb();
  db.prepare("UPDATE benchmarks SET symbol = ? WHERE id = ? AND kind = 'yahoo'").run(symbol, id);
  db.prepare("DELETE FROM benchmark_prices WHERE benchmark_id = ?").run(id);
}

export function benchmarkStatus(): { id: number; name: string; kind: string; symbol: string | null; currency: string; first: string | null; last: string | null; count: number }[] {
  return getDb()
    .prepare(
      `SELECT b.id, b.name, b.kind, b.symbol, b.currency, MIN(p.date) AS first, MAX(p.date) AS last, COUNT(p.date) AS count
       FROM benchmarks b LEFT JOIN benchmark_prices p ON p.benchmark_id = b.id GROUP BY b.id ORDER BY b.sort, b.id`,
    )
    .all() as ReturnType<typeof benchmarkStatus>;
}

export function loadFx(): Map<string, PricePoint[]> {
  const fx = new Map<string, PricePoint[]>();
  for (const r of getDb().prepare("SELECT currency, date, rate FROM fx_rates ORDER BY currency, date").all() as {
    currency: string;
    date: string;
    rate: number;
  }[]) {
    let arr = fx.get(r.currency);
    if (!arr) fx.set(r.currency, (arr = []));
    arr.push({ date: r.date, close: r.rate });
  }
  return fx;
}

/** Serie wszystkich benchmarków (w PLN i w walucie indeksu); benchmarki bez danych są pomijane. */
export function benchSeries(fx: Map<string, PricePoint[]> = loadFx()): BenchSeries[] {
  const db = getDb();
  const out: BenchSeries[] = [];
  for (const b of listBenchmarks()) {
    const local =
      b.kind === "cpi"
        ? cpiIndex(loadCpi(), benchHistoryStart(), today())
        : (db.prepare("SELECT date, close FROM benchmark_prices WHERE benchmark_id = ? ORDER BY date").all(b.id) as PricePoint[]);
    if (local.length < 2) continue;
    const pln = toPln(local, b.currency, fx);
    if (pln.length < 2) continue;
    out.push({ key: b.key, name: b.name, currency: b.currency, pln, local: b.currency === "PLN" ? null : local });
  }
  return out;
}

/** Postać kompaktowa do przekazania do komponentu wykresu (zaokrąglone wartości). */
export function chartBenches(series: BenchSeries[]): { key: string; name: string; currency: string; pln: [string, number][]; local: [string, number][] | null }[] {
  const c = (pts: PricePoint[]): [string, number][] => pts.map((p) => [p.date, Math.round(p.close * 1e4) / 1e4]);
  return series.map((b) => ({ key: b.key, name: b.name, currency: b.currency, pln: c(b.pln), local: b.local ? c(b.local) : null }));
}
