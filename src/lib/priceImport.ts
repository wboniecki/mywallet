// Ręczny, ponowny import kursów z wybranego okresu (czyste funkcje, bez sieci i bazy).
import { samePrice } from "./alerts";
import { addDays, PricePoint, Split } from "./history";

/** Źródła ponownego importu. Dni z GPW i Tiingo nie są nadpisywane przez codzienne pobieranie z Yahoo. */
export const IMPORT_SOURCES = { gpw: "Archiwum GPW", tiingo: "Tiingo", yahoo: "Yahoo Finance" } as const;
export type ImportSource = keyof typeof IMPORT_SOURCES;
export const isImportSource = (s: unknown): s is ImportSource => typeof s === "string" && Object.hasOwn(IMPORT_SOURCES, s);

export type StoredPrice = PricePoint & { source: string };
export type PriceChange = { date: string; kind: "add" | "replace" | "delete"; old: number | null; next: number | null };
export type ImportPlan = {
  changes: PriceChange[];
  /** dni z innym kursem niż w źródle, których import nie rusza (kurs nie jest zamrożony) */
  keptDifferent: number;
  /** dni z innym kursem wpisanym ręcznie: nigdy nie zmieniane */
  keptManual: number;
};

/** Powyżej tylu dni kalendarzowych bez zmiany kursu (albo bez notowań) uznajemy dane za zamrożone. */
export const FROZEN_DAYS = 7;

/** Dopuszczalne odchylenie `scaleRatio` od 1, zanim pokażemy ostrzeżenie. */
export const SCALE_TOLERANCE = 0.03;

const days = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

/**
 * Serie tego samego kursu dłuższe niż FROZEN_DAYS. Pierwszy dzień serii to jeszcze prawdziwy kurs.
 * Kursy wpisane ręcznie pomijamy, żeby poprawiony pojedynczy dzień nie dzielił serii na krótsze.
 */
function frozenRuns(all: StoredPrice[]): { first: string; last: string; next: string | null }[] {
  const pts = all.filter((p) => p.source !== "manual");
  const out: { first: string; last: string; next: string | null }[] = [];
  let start = 0;
  for (let i = 1; i <= pts.length && pts.length > 0; i++) {
    if (i < pts.length && samePrice(pts[i].close, pts[start].close)) continue;
    if (days(pts[start].date, pts[i - 1].date) > FROZEN_DAYS) out.push({ first: pts[start].date, last: pts[i - 1].date, next: pts[i]?.date ?? null });
    start = i;
  }
  return out;
}

/** Dni z powtórzonym (zamrożonym) kursem, bez pierwszego dnia serii. */
export function frozenDates(pts: StoredPrice[]): Set<string> {
  const runs = frozenRuns(pts);
  return new Set(pts.filter((p) => p.source !== "manual" && runs.some((r) => p.date > r.first && p.date <= r.last)).map((p) => p.date));
}

/** Ostatni podejrzany okres (zamrożony kurs albo przerwa w notowaniach) jako podpowiedź zakresu. */
export function suspectRange(pts: StoredPrice[], today: string): { from: string; to: string } | null {
  if (!pts.length) return null;
  const found = frozenRuns(pts).map((r) => ({ from: addDays(r.first, 1), to: r.next ? addDays(r.next, -1) : today })); // z brakującymi dniami tuż po serii
  for (let i = 1; i < pts.length; i++)
    if (days(pts[i - 1].date, pts[i].date) > FROZEN_DAYS) found.push({ from: addDays(pts[i - 1].date, 1), to: addDays(pts[i].date, -1) });
  const last = pts[pts.length - 1].date;
  if (days(last, today) > FROZEN_DAYS) found.push({ from: addDays(last, 1), to: today });
  if (!found.length) return null;
  // sąsiadujące okresy (np. powtarzany kurs, a potem brak notowań) łączymy w jeden
  found.sort((a, b) => (a.from < b.from ? -1 : 1));
  let cur = found[0];
  for (const f of found.slice(1)) cur = f.from <= addDays(cur.to, 1) ? { from: cur.from, to: f.to > cur.to ? f.to : cur.to } : f;
  return cur;
}

/** Surowe kursy -> skorygowane o późniejsze splity, jak historia w bazie. */
export function adjustRaw(pts: PricePoint[], splits: Split[]): PricePoint[] {
  return pts.map((p) => ({ date: p.date, close: Number((p.close / splits.reduce((m, s) => (s.date > p.date ? m * s.ratio : m), 1)).toPrecision(10)) }));
}

/**
 * Co się zmieni w kursach z okresu [from, to]. Domyślnie tylko dni bez kursu i z zamrożonym kursem;
 * `overwrite` dopuszcza też pozostałe. Kursów wpisanych ręcznie nie zmieniamy nigdy.
 * `dropMissing`: zamrożony kurs w dniu, w którym źródło nie miało sesji (np. święto), jest usuwany.
 */
export function planImport(
  stored: StoredPrice[],
  fetched: PricePoint[],
  opts: { from: string; to: string; overwrite: boolean; dropMissing: boolean },
): ImportPlan {
  const inRange = (d: string) => d >= opts.from && d <= opts.to;
  const frozen = frozenDates(stored);
  const old = new Map(stored.map((p) => [p.date, p]));
  const plan: ImportPlan = { changes: [], keptDifferent: 0, keptManual: 0 };
  const seen = new Set<string>();
  for (const p of fetched) {
    if (!inRange(p.date) || seen.has(p.date)) continue;
    seen.add(p.date);
    const o = old.get(p.date);
    if (!o) plan.changes.push({ date: p.date, kind: "add", old: null, next: p.close });
    else if (samePrice(o.close, p.close)) continue;
    else if (o.source === "manual") plan.keptManual++;
    else if (opts.overwrite || frozen.has(p.date)) plan.changes.push({ date: p.date, kind: "replace", old: o.close, next: p.close });
    else plan.keptDifferent++;
  }
  if (opts.dropMissing && seen.size) {
    const got = [...seen].sort();
    for (const p of stored)
      if (p.date >= got[0] && p.date <= got[got.length - 1] && !seen.has(p.date) && frozen.has(p.date) && p.source !== "manual")
        plan.changes.push({ date: p.date, kind: "delete", old: p.close, next: null });
  }
  plan.changes.sort((a, b) => (a.date < b.date ? -1 : 1));
  return plan;
}

/**
 * Typowy stosunek kursu ze źródła do zapisanego, z dni z wiarygodnym kursem w okresie i do 60 dni od niego.
 * Wyraźnie różny od 1 oznacza inny instrument albo nieuwzględniony split. null: nie ma z czym porównać.
 */
export function scaleRatio(stored: StoredPrice[], fetched: PricePoint[], from: string, to: string): number | null {
  const frozen = frozenDates(stored);
  const src = new Map(fetched.map((p) => [p.date, p.close]));
  const lo = addDays(from, -60);
  const hi = addDays(to, 60);
  const ratios = stored
    .filter((p) => p.source !== "manual" && !frozen.has(p.date) && p.date >= lo && p.date <= hi && src.has(p.date))
    .map((p) => src.get(p.date)! / p.close)
    .sort((a, b) => a - b);
  return ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
}
