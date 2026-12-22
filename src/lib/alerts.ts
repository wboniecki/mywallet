// Alerty: czyste obliczenia warunków (bez bazy danych).
import { changeBetween, minusMonths, toPln } from "./benchmarks";
import { PricePoint } from "./history";
import { Instrument, Position } from "./portfolio";

export type AlertSettings = {
  drawdownOn: boolean;
  drawdownPct: number; // spadek od szczytu 52 tyg., %
  drawdownSessions: number; // minimalna liczba sesji z rzędu
  belowAvgOn: boolean;
  belowAvgDays: number; // dni kalendarzowe pod średnią ceną zakupu
  frozenOn: boolean;
  frozenDays: number; // więcej niż tyle dni kalendarzowych bez zmiany kursu
};

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  drawdownOn: true,
  drawdownPct: 20,
  drawdownSessions: 20,
  belowAvgOn: true,
  belowAvgDays: 60,
  frozenOn: true,
  frozenDays: 7,
};

/** Stan warunku w danym dniu. `key` identyfikuje regułę i instrument; `active` = warunek spełniony. */
export type AlertCondition = {
  key: string;
  instrumentId: number;
  symbol: string;
  kind: "drawdown" | "below_avg" | "frozen" | "custom";
  active: boolean;
  message: string;
  /** data pierwszej sesji, od której warunek jest spełniony (gdy aktywny) */
  since: string | null;
};

const SESSIONS_52W = 252;
const fmtPct = (v: number) => `${v.toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%`;
const fmtPrice = (v: number) => v.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

/**
 * Spadek od szczytu z ostatnich 52 tygodni (252 sesji) i liczba ostatnich sesji z rzędu,
 * w których kurs był co najmniej `pct`% poniżej swojego szczytu z 52 tygodni.
 */
export function drawdownStreak(pts: PricePoint[], pct: number): { drawdown: number; peak: number; sessions: number } | null {
  if (pts.length < 2) return null;
  const limit = 1 - pct / 100;
  // kroczące maksimum z 252 sesji (deque indeksów)
  const dq: number[] = [];
  const peaks: number[] = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    while (dq.length && pts[dq[dq.length - 1]].close <= pts[i].close) dq.pop();
    dq.push(i);
    while (dq[0] <= i - SESSIONS_52W) dq.shift();
    peaks[i] = pts[dq[0]].close;
  }
  let sessions = 0;
  for (let i = pts.length - 1; i >= 0 && pts[i].close <= peaks[i] * limit; i--) sessions++;
  const last = pts.length - 1;
  return { drawdown: 1 - pts[last].close / peaks[last], peak: peaks[last], sessions };
}

/**
 * Od kiedy (data pierwszej sesji obecnej serii) kurs jest poniżej `avg`, liczone nie wcześniej niż od `since`
 * (pierwszy zakup obecnej pozycji). null, gdy ostatni kurs nie jest poniżej średniej.
 */
export function belowSince(pts: PricePoint[], avg: number, since: string): string | null {
  if (!pts.length || pts[pts.length - 1].close >= avg) return null;
  let start = pts[pts.length - 1].date;
  for (let i = pts.length - 1; i >= 0 && pts[i].close < avg && pts[i].date >= since; i--) start = pts[i].date;
  return start;
}

/** Ten sam kurs: Yahoo podaje historię z zaokrągleniem do float32 (np. 41,2999992), a bieżący kurs dokładnie (41,3). */
export const samePrice = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-6;

/**
 * Od kiedy kurs się nie zmienia: data pierwszej sesji z ostatnim znanym kursem i liczba dni kalendarzowych do `asOf`
 * (dzień ostatniego odświeżenia kursów). Obejmuje zarówno powtarzany kurs, jak i brak nowych notowań.
 */
export function unchangedSince(pts: PricePoint[], asOf: string): { since: string; days: number } | null {
  if (!pts.length) return null;
  const last = pts[pts.length - 1];
  let since = last.date;
  for (let i = pts.length - 2; i >= 0 && samePrice(pts[i].close, last.close); i--) since = pts[i].date;
  return { since, days: daysBetween(since, asOf > last.date ? asOf : last.date) };
}

type Agg = { qty: number; costCur: number; costKnown: boolean; firstLot: string | null };

/** Otwarte pozycje zsumowane po kontach: ilość, koszt w walucie instrumentu, data pierwszego zakupu. */
function aggregate(positions: Position[]): Map<number, Agg> {
  const agg = new Map<number, Agg>();
  for (const p of positions) {
    if (p.quantity <= 0) continue;
    const a = agg.get(p.instrumentId) ?? { qty: 0, costCur: 0, costKnown: true, firstLot: null };
    a.qty += p.quantity;
    if (p.costCur == null) a.costKnown = false;
    else a.costCur += p.costCur;
    for (const l of p.lots) if (!a.firstLot || l.date < a.firstLot) a.firstLot = l.date;
    agg.set(p.instrumentId, a);
  }
  return agg;
}

/** Średnia cena zakupu otwartych pozycji w walucie instrumentu (null, gdy brak pozycji lub koszt w mieszanych walutach). */
export function averagePrices(positions: Position[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const [id, a] of aggregate(positions)) if (a.costKnown && a.qty > 0) out.set(id, a.costCur / a.qty);
  return out;
}

/**
 * Warunki alertów wbudowanych dla otwartych pozycji (akcje, ETF), zsumowanych po wszystkich kontach,
 * oraz dla obserwowanych instrumentów (bez alertu pod średnią ceną: bez pozycji nie ma średniej ceny zakupu).
 */
export function builtinConditions(
  positions: Position[],
  instruments: Map<number, Instrument>,
  prices: Map<number, PricePoint[]>,
  s: AlertSettings,
  /** wyłączone dla instrumentu, klucze "drawdown:ID" / "below_avg:ID" / "frozen:ID" */
  muted: Set<string> = new Set(),
  /** obserwowane instrumenty (id) */
  watched: Set<number> = new Set(),
  /** dzień ostatniego odświeżenia kursów; null = jeszcze nie odświeżano, więc nie oceniamy niezmienionego kursu */
  asOf: string | null = null,
): AlertCondition[] {
  const agg = aggregate(positions);
  const out: AlertCondition[] = [];
  for (const id of new Set([...agg.keys(), ...watched])) {
    const a = agg.get(id);
    const inst = instruments.get(id);
    if (!inst || inst.kind === "BOND") continue;
    const pts = prices.get(id) ?? [];
    if (!pts.length) continue;
    const last = pts[pts.length - 1];
    if (s.frozenOn && asOf && !muted.has(`frozen:${id}`)) {
      const u = unchangedSince(pts, asOf)!;
      const active = u.days > s.frozenDays;
      const gap = daysBetween(last.date, asOf);
      out.push({
        key: `frozen:${id}`,
        instrumentId: id,
        symbol: inst.symbol,
        kind: "frozen",
        active,
        since: active ? u.since : null,
        message:
          `kurs ${fmtPrice(last.close)} ${inst.currency} bez zmian od ${u.days} dni` +
          (gap > s.frozenDays ? ` (brak nowych notowań od ${last.date.split("-").reverse().join(".")})` : "") +
          ", wycena może być nieaktualna",
      });
    }
    if (pts.length < 2) continue;
    if (s.drawdownOn && !muted.has(`drawdown:${id}`)) {
      const d = drawdownStreak(pts, s.drawdownPct);
      if (d) {
        const active = d.sessions >= s.drawdownSessions;
        out.push({
          key: `drawdown:${id}`,
          instrumentId: id,
          symbol: inst.symbol,
          kind: "drawdown",
          active,
          since: active ? pts[pts.length - d.sessions].date : null,
          message: `${fmtPct(d.drawdown * 100)} poniżej szczytu z 52 tyg. (${fmtPrice(d.peak)} ${inst.currency}), od ${d.sessions} sesji`,
        });
      }
    }
    if (s.belowAvgOn && !muted.has(`below_avg:${id}`) && a && a.costKnown && a.qty > 0 && a.firstLot) {
      const avg = a.costCur / a.qty;
      const since = belowSince(pts, avg, a.firstLot);
      const days = since ? daysBetween(since, last.date) : 0;
      out.push({
        key: `below_avg:${id}`,
        instrumentId: id,
        symbol: inst.symbol,
        kind: "below_avg",
        active: since !== null && days >= s.belowAvgDays,
        since: since !== null && days >= s.belowAvgDays ? since : null,
        message: `kurs ${fmtPrice(last.close)} ${inst.currency} poniżej średniej ceny zakupu ${fmtPrice(avg)} (${fmtPct((last.close / avg - 1) * 100)}) od ${days} dni`,
      });
    }
  }
  return out;
}

export type AlertState = { key: string; active: boolean };

/** Warunki, które właśnie zaczęły być spełnione (wcześniej nie były albo nie było stanu) – z nich powstają zdarzenia. */
export function newlyActive(conditions: AlertCondition[], previous: Map<string, boolean>): AlertCondition[] {
  return conditions.filter((c) => c.active && !previous.get(c.key));
}

// ---------- własne alerty na instrumencie ----------

export type RuleType = "price" | "day_change" | "n_day_change" | "drawdown" | "vs_avg" | "sma_cross" | "vs_bench";
export type RuleDir = "above" | "below";

export type AlertRule = {
  id: number;
  instrumentId: number;
  type: RuleType;
  dir: RuleDir;
  value: number;
  n: number | null;
  /** klucz benchmarku (tylko vs_bench) */
  bench?: string | null;
  once: boolean;
  enabled: boolean;
};

export const RULE_TYPES: Record<RuleType, { label: string; needsN?: boolean; unit: string }> = {
  price: { label: "Kurs", unit: "" },
  day_change: { label: "Zmiana dzienna", unit: "%" },
  n_day_change: { label: "Zmiana w ostatnich N dniach", needsN: true, unit: "%" },
  drawdown: { label: "Spadek od szczytu z 52 tyg.", unit: "%" },
  vs_avg: { label: "Kurs względem Twojej średniej ceny", unit: "%" },
  sma_cross: { label: "Kurs względem średniej z N sesji", needsN: true, unit: "" },
  vs_bench: { label: "Zwrot względem benchmarku (N miesięcy)", needsN: true, unit: "pp" },
};

/** Nazwy benchmarków w opisach reguł (gdy brak listy z bazy). */
export const BENCH_LABEL: Record<string, string> = { wig20: "WIG20TR (ETF)", sp500: "S&P 500", cpi_pl: "inflacja PL" };

/** Opis reguły, np. "Kurs ≤ 45,00 PLN" albo "Zmiana w 30 dniach ≤ −15%". */
export function describeRule(r: AlertRule, currency: string, benchNames: Record<string, string> = BENCH_LABEL): string {
  const v = r.value.toLocaleString("pl-PL", { maximumFractionDigits: 2 });
  const up = r.dir === "above";
  switch (r.type) {
    case "price":
      return `Kurs ${up ? "≥" : "≤"} ${v} ${currency}`;
    case "day_change":
      return `Zmiana dzienna ${up ? "≥ +" : "≤ −"}${v}%`;
    case "n_day_change":
      return `Zmiana w ${r.n} dniach ${up ? "≥ +" : "≤ −"}${v}%`;
    case "drawdown":
      return `Spadek od szczytu z 52 tyg. ≥ ${v}%`;
    case "vs_avg":
      return `Kurs ${v}% ${up ? "powyżej" : "poniżej"} Twojej średniej ceny`;
    case "sma_cross":
      return `Kurs ${up ? "powyżej" : "poniżej"} średniej z ${r.n} sesji`;
    case "vs_bench":
      return `${up ? "Lepszy" : "Gorszy"} od ${benchNames[r.bench ?? ""] ?? r.bench ?? "benchmarku"} o ≥ ${v} pp w ${r.n} mies.`;
  }
}

function closeOnOrBefore(pts: PricePoint[], date: string): PricePoint | null {
  for (let i = pts.length - 1; i >= 0; i--) if (pts[i].date <= date) return pts[i];
  return null;
}

/** Warunki własnych reguł (tylko włączonych), oceniane na ostatnim kursie instrumentu. */
export function customConditions(
  rules: AlertRule[],
  instruments: Map<number, Instrument>,
  prices: Map<number, PricePoint[]>,
  avgPrices: Map<number, number>,
  /** benchmarki w PLN (klucz -> punkty) i kursy NBP, dla reguł vs_bench */
  ctx: { bench: Map<string, PricePoint[]>; fx: Map<string, PricePoint[]> } = { bench: new Map(), fx: new Map() },
): AlertCondition[] {
  const out: AlertCondition[] = [];
  for (const r of rules) {
    if (!r.enabled) continue;
    const inst = instruments.get(r.instrumentId);
    const pts = prices.get(r.instrumentId) ?? [];
    if (!inst || !pts.length) continue;
    const last = pts[pts.length - 1];
    const cur = inst.currency;
    const up = r.dir === "above";
    let active = false;
    let detail = "";
    switch (r.type) {
      case "price":
        active = up ? last.close >= r.value : last.close <= r.value;
        detail = `kurs ${fmtPrice(last.close)} ${cur}`;
        break;
      case "day_change": {
        if (pts.length < 2) continue;
        const ch = (last.close / pts[pts.length - 2].close - 1) * 100;
        active = up ? ch >= r.value : ch <= -r.value;
        detail = `zmiana ${ch >= 0 ? "+" : ""}${fmtPct(ch)}`;
        break;
      }
      case "n_day_change": {
        const d = new Date(last.date + "T00:00:00Z");
        d.setUTCDate(d.getUTCDate() - (r.n ?? 0));
        const ref = closeOnOrBefore(pts, d.toISOString().slice(0, 10));
        if (!ref || ref === last) continue;
        const ch = (last.close / ref.close - 1) * 100;
        active = up ? ch >= r.value : ch <= -r.value;
        detail = `zmiana w ${r.n} dniach ${ch >= 0 ? "+" : ""}${fmtPct(ch)}`;
        break;
      }
      case "drawdown": {
        const dd = drawdownStreak(pts, r.value);
        if (!dd) continue;
        active = dd.drawdown * 100 >= r.value;
        detail = `${fmtPct(dd.drawdown * 100)} poniżej szczytu ${fmtPrice(dd.peak)} ${cur}`;
        break;
      }
      case "vs_avg": {
        const avg = avgPrices.get(r.instrumentId);
        if (!avg) continue;
        const diff = (last.close / avg - 1) * 100;
        active = up ? diff >= r.value : diff <= -r.value;
        detail = `kurs ${fmtPrice(last.close)} ${cur}, średnia ${fmtPrice(avg)} (${diff >= 0 ? "+" : ""}${fmtPct(diff)})`;
        break;
      }
      case "sma_cross": {
        const n = r.n ?? 0;
        if (n < 2 || pts.length < n) continue;
        const sma = pts.slice(-n).reduce((s, p) => s + p.close, 0) / n;
        active = up ? last.close > sma : last.close < sma;
        detail = `kurs ${fmtPrice(last.close)} ${cur}, średnia ${fmtPrice(sma)}`;
        break;
      }
      case "vs_bench": {
        const b = ctx.bench.get(r.bench ?? "");
        if (!b || !r.n) continue;
        // oba zwroty w PLN, czyli z perspektywy inwestora z Polski
        const pln = toPln(pts, cur, ctx.fx);
        const from = minusMonths(last.date, r.n);
        const ri = changeBetween(pln, from, last.date);
        const rb = changeBetween(b, from, last.date);
        if (ri === null || rb === null) continue;
        const diff = (ri - rb) * 100;
        active = up ? diff >= r.value : diff <= -r.value;
        const sg = (x: number) => `${x >= 0 ? "+" : "−"}${fmtPct(Math.abs(x))}`;
        detail = `instrument ${sg(ri * 100)}, ${BENCH_LABEL[r.bench ?? ""] ?? r.bench} ${sg(rb * 100)} (${sg(diff).replace("%", "")} pp, w PLN)`;
        break;
      }
    }
    out.push({
      key: `rule:${r.id}`,
      instrumentId: r.instrumentId,
      symbol: inst.symbol,
      kind: "custom",
      active,
      since: active ? last.date : null,
      message: `${describeRule(r, cur)}: ${detail}`,
    });
  }
  return out;
}
