// Benchmarki (WIG20, S&P 500, inflacja PL): czyste obliczenia, bez bazy danych.
import { addDays, PricePoint } from "./history";

export type BenchmarkKind = "yahoo" | "cpi";
export type Benchmark = { id: number; key: string; name: string; kind: BenchmarkKind; symbol: string | null; currency: string; sort: number };

/** Seria benchmarku dla wykresów i porównań: w PLN oraz (dla indeksów zagranicznych) w walucie indeksu. */
export type BenchSeries = { key: string; name: string; currency: string; pln: PricePoint[]; local: PricePoint[] | null };

/** Domyślny benchmark dla instrumentu: GPW (PLN) -> WIG20, pozostałe -> S&P 500. */
export function defaultBenchFor(currency: string): string {
  return currency === "PLN" ? "wig20" : "sp500";
}

/**
 * Indeks „inflacji PL” dzień po dniu (start = 100) z inflacji r/r GUS (miesiąc -> % r/r).
 * W każdym dniu miesiąca wartość rośnie w tempie (1 + r/r)^(1/365), czyli w rocznym tempie inflacji z tego miesiąca.
 * Dla miesięcy bez danych (GUS publikuje z opóźnieniem) bierzemy ostatni znany odczyt.
 */
export function cpiIndex(cpi: Map<string, number>, from: string, to: string): PricePoint[] {
  const months = [...cpi.keys()].sort();
  if (!months.length || from > to) return [];
  let d = from < `${months[0]}-01` ? `${months[0]}-01` : from;
  const out: PricePoint[] = [];
  let level = 100;
  let mi = -1;
  let yoy: number | null = null;
  while (d <= to) {
    const m = d.slice(0, 7);
    while (mi + 1 < months.length && months[mi + 1] <= m) yoy = cpi.get(months[++mi])!;
    if (out.length && yoy !== null) level *= Math.pow(1 + yoy / 100, 1 / 365);
    out.push({ date: d, close: Math.round(level * 1e6) / 1e6 });
    d = addDays(d, 1);
  }
  return out;
}

/** Wartość z serii w dniu `date` albo ostatnia wcześniejsza (seria rosnąco po dacie). */
export function valueOn(pts: PricePoint[], date: string): number | null {
  let lo = 0;
  let hi = pts.length - 1;
  let found: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].date <= date) {
      found = pts[mid].close;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Przelicza serię w walucie na PLN kursami NBP (z dnia albo ostatniego wcześniejszego; przed pierwszym kursem – pierwszy znany). */
export function toPln(pts: PricePoint[], currency: string, fx: Map<string, PricePoint[]>): PricePoint[] {
  if (currency === "PLN") return pts;
  const rates = fx.get(currency) ?? [];
  if (!rates.length) return [];
  return pts.map((p) => ({ date: p.date, close: p.close * (valueOn(rates, p.date) ?? rates[0].close) }));
}

/** Zmiana serii między datami (ułamek). null, gdy seria zaczyna się po `from` albo brak danych. */
export function changeBetween(pts: PricePoint[], from: string, to: string): number | null {
  if (!pts.length || pts[0].date > from) return null;
  const a = valueOn(pts, from);
  const b = valueOn(pts, to);
  return a && b ? b / a - 1 : null;
}

export type ComparePeriod = { key: string; label: string; from: string };

/** Okresy kafelka porównania: 1M, 3M, od początku roku, 12M (względem dnia `end`). */
export function comparePeriods(end: string): ComparePeriod[] {
  const minus = (months: number) => {
    const d = new Date(end + "T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() - months);
    return d.toISOString().slice(0, 10);
  };
  return [
    { key: "1M", label: "1M", from: minus(1) },
    { key: "3M", label: "3M", from: minus(3) },
    { key: "YTD", label: "Od 1.01", from: `${Number(end.slice(0, 4)) - 1}-12-31` },
    { key: "12M", label: "12M", from: minus(12) },
  ];
}

export type CompareRow = { key: string; label: string; portfolio: number | null; bench: { key: string; name: string; ret: number | null; diffPp: number | null }[] };

/**
 * Zwrot portfela (indeks TWR) i benchmarków (w PLN) w okresach kafelka, z różnicą w punktach procentowych.
 * Okres, którego portfel nie obejmuje w całości, ma zwrot null.
 */
export function compareReturns(twr: PricePoint[], benches: BenchSeries[], end: string): CompareRow[] {
  return comparePeriods(end).map((p) => {
    const portfolio = changeBetween(twr, p.from, end);
    return {
      key: p.key,
      label: p.label,
      portfolio,
      bench: benches.map((b) => {
        const ret = changeBetween(b.pln, p.from, end);
        return { key: b.key, name: b.name, ret, diffPp: portfolio !== null && ret !== null ? (portfolio - ret) * 100 : null };
      }),
    };
  });
}

/** Miesiące wstecz od daty (z obcięciem do końca krótszego miesiąca). */
export function minusMonths(date: string, months: number): string {
  const d = new Date(date + "T00:00:00Z");
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/** Seria benchmarku w walucie instrumentu: lokalna, gdy waluty się zgadzają, inaczej z PLN przez kurs NBP waluty instrumentu. */
export function benchInCurrency(b: BenchSeries, currency: string, fx: Map<string, PricePoint[]>): PricePoint[] {
  if (b.local && b.currency === currency) return b.local;
  if (currency === "PLN") return b.pln;
  const rates = fx.get(currency) ?? [];
  if (!rates.length) return [];
  return b.pln.map((p) => ({ date: p.date, close: p.close / (valueOn(rates, p.date) ?? rates[0].close) }));
}
