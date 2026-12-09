// Automatyczne oprocentowanie kolejnych okresów obligacji skarbowych.
// Zasady z listów emisyjnych (np. EDO1235 nr 138/2025, ROR1226 nr 134/2025):
// - EDO, COI, ROS, ROD: od 2. okresu stopa = inflacja r/r ogłoszona przez GUS w miesiącu poprzedzającym
//   pierwszy miesiąc okresu (czyli wskaźnik za miesiąc o dwa wcześniejszy) + marża; inflacja ujemna = 0.
// - ROR, DOR: od 2. okresu stopa = stopa referencyjna NBP obowiązująca w 10. dniu roboczym przed pierwszym
//   dniem miesiąca, w którym zaczyna się okres, + marża (ROR 0); stopa ujemna = 0.
// - TOS, OTS: stała stawka, nic do wyliczania.
// Pierwszy okres zawsze wpisuje się ręcznie (z listu emisyjnego serii).
import { BOND_TYPES, BondType } from "./bonds";

export const INDEXED: BondType[] = ["EDO", "COI", "ROS", "ROD"];
export const FLOATING: BondType[] = ["ROR", "DOR"];

/** Typy, które mają marżę w formularzu (ROR ma marżę 0 z definicji). */
export const HAS_MARGIN: BondType[] = ["EDO", "COI", "ROS", "ROD", "DOR"];

export type AutoRate = { period: number; rate: number; note: string };

function addMonthsYm(ym: string, months: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 7);
}

/** Dzień roboczy (pon-pt) o `n` dni roboczych przed `date` (bez świąt; różnica wobec świąt to najwyżej kilka dni). */
export function businessDaysBefore(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const pl = (n: number) => String(round2(n)).replace(".", ",");

/** Stopa referencyjna obowiązująca w danym dniu: ostatnia zmiana nie później niż ten dzień. */
export function refRateOn(refRates: { date: string; rate: number }[], date: string): number | null {
  let best: number | null = null;
  for (const r of refRates) if (r.date <= date) best = r.rate;
  return best;
}

/**
 * Stawki okresów od 2. do bieżącego (włącznie), które da się wyliczyć z danych GUS / NBP.
 * `purchaseMonth` = miesiąc zakupu (YYYY-MM); dla serii okresy liczą się od miesiąca zakupu.
 */
export function autoRates(opts: {
  type: BondType;
  purchaseDate: string;
  asOf: string;
  margin: number | null;
  /** inflacja r/r w %: "YYYY-MM" -> np. 2.8 */
  cpi: Map<string, number>;
  /** zmiany stopy referencyjnej NBP, rosnąco */
  refRates: { date: string; rate: number }[];
}): AutoRate[] {
  const spec = BOND_TYPES[opts.type];
  const periods = Math.ceil(spec.termMonths / spec.periodMonths);
  const out: AutoRate[] = [];
  const startMonth = opts.purchaseDate.slice(0, 7);
  const asOfMonth = opts.asOf.slice(0, 7);
  if (INDEXED.includes(opts.type)) {
    if (opts.margin === null) return out;
    for (let p = 2; p <= periods; p++) {
      const periodMonth = addMonthsYm(startMonth, spec.periodMonths * (p - 1));
      if (periodMonth > addMonthsYm(asOfMonth, 1)) break; // przyszłe okresy (poza najbliższym) pomijamy
      const cpiMonth = addMonthsYm(periodMonth, -2);
      const infl = opts.cpi.get(cpiMonth);
      if (infl === undefined) continue;
      const rate = round2(Math.max(0, infl) + opts.margin);
      out.push({ period: p, rate, note: `inflacja ${cpiMonth.slice(5)}.${cpiMonth.slice(0, 4)} ${pl(infl)}% + marża ${pl(opts.margin)}%` });
    }
  } else if (FLOATING.includes(opts.type)) {
    const margin = opts.type === "ROR" ? 0 : opts.margin;
    if (margin === null) return out;
    for (let p = 2; p <= periods; p++) {
      const periodMonth = addMonthsYm(startMonth, spec.periodMonths * (p - 1));
      if (periodMonth > addMonthsYm(asOfMonth, 1)) break;
      const fixDay = businessDaysBefore(`${periodMonth}-01`, 10);
      if (fixDay > opts.asOf) break; // stopa na ten okres jeszcze nieustalona
      const ref = refRateOn(opts.refRates, fixDay);
      if (ref === null) continue;
      const rate = round2(Math.max(0, ref) + margin);
      out.push({ period: p, rate, note: `stopa ref. NBP z ${fixDay.split("-").reverse().join(".")} ${pl(ref)}%${margin ? ` + marża ${pl(margin)}%` : ""}` });
    }
  }
  return out;
}

// ---------- odczyt źródeł ----------

const num = (s: string) => {
  const t = s.replace(/^"|"$/g, "").trim().replace(/\s/g, "").replace(",", ".");
  return t === "" || t === "-" || t === "." ? NaN : Number(t);
};

/**
 * Inflacja r/r z pliku CSV GUS „Miesięczne wskaźniki cen towarów i usług konsumpcyjnych od 1982 roku”.
 * Bierze wiersze ze sposobem prezentacji „Analogiczny miesiąc poprzedniego roku = 100”. Obsługuje układ
 * szeroki (rok + 12 kolumn miesięcy) i długi (rok, miesiąc, wartość), separator ; lub , .
 */
export function parseGusCpiCsv(text: string): Map<string, number> {
  const out = new Map<string, number>();
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const sep = (lines.slice(0, 20).join("\n").match(/;/g)?.length ?? 0) > (lines.slice(0, 20).join("\n").match(/\t/g)?.length ?? 0) ? ";" : lines.slice(0, 20).some((l) => l.includes("\t")) ? "\t" : ",";
  for (const line of lines) {
    if (!/analogiczny\s+miesi/i.test(line)) continue;
    const cells = line.split(sep).map((c) => c.replace(/^"|"$/g, "").trim());
    const yi = cells.findIndex((c) => /^(19|20)\d{2}$/.test(c));
    if (yi < 0) continue;
    const year = cells[yi];
    const rest = cells.slice(yi + 1).map(num);
    const first = rest[0];
    const second = rest[1];
    if (Number.isInteger(first) && first >= 1 && first <= 12 && second > 50) {
      out.set(`${year}-${String(first).padStart(2, "0")}`, round2(second - 100));
      continue;
    }
    for (let m = 0; m < 12 && m < rest.length; m++) {
      const v = rest[m];
      if (Number.isFinite(v) && v > 50) out.set(`${year}-${String(m + 1).padStart(2, "0")}`, round2(v - 100));
    }
  }
  return out;
}

/** Zmiany stopy referencyjnej z archiwum NBP (stopy_procentowe_archiwum.xml), rosnąco po dacie. */
export function parseNbpRates(xml: string): { date: string; rate: number }[] {
  const out: { date: string; rate: number }[] = [];
  const blocks = xml.split(/<pozycje\b/).slice(1);
  for (const b of blocks) {
    const date = b.match(/obowiazuje_od\s*=\s*"(\d{4}-\d{2}-\d{2})"/)?.[1];
    const ref = b.match(/<pozycja\b[^>]*\bid\s*=\s*"ref"[^>]*>/)?.[0];
    const rate = ref?.match(/oprocentowanie\s*=\s*"([\d,.\-]+)"/)?.[1];
    if (date && rate) out.push({ date, rate: Number(rate.replace(",", ".")) });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Link do pliku CSV na stronie GUS (nazwa pliku zmienia się co miesiąc). */
export function findGusCsvLink(html: string, base: string): string | null {
  const hrefs = [...html.matchAll(/href\s*=\s*"([^"]+\.csv)"/gi)].map((m) => m[1]);
  const pick = hrefs.find((h) => /miesieczne_wskazniki/i.test(h)) ?? hrefs[0];
  return pick ? new URL(pick.replace(/&amp;/g, "&"), base).toString() : null;
}
