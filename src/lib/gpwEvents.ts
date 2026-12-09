// Terminy raportów i dywidend spółek GPW ze stron strefainwestorow.pl (czyste funkcje, bez sieci i bazy).
// Strony nie mają API: czytamy tabele HTML, kolumny rozpoznajemy po nagłówkach, więc drobne zmiany układu nie psują odczytu.

export const STREFA = "https://strefainwestorow.pl";
export const REPORTS_URL = `${STREFA}/dane/raporty/lista-publikacji-raportow-okresowych/all`;
export const DIVIDENDS_URL = `${STREFA}/dane/dywidendy/lista-dywidend`;

export type CompanyEvent = {
  ticker: string;
  isin: string | null;
  kind: "report" | "dividend_day" | "dividend_pay";
  date: string; // YYYY-MM-DD
  detail: string; // np. "Raport półroczny", "0,40 zł"
};

type Cell = { text: string; lines: string[]; isin: string | null };
type Table = { headers: string[]; rows: Cell[][] };

const ENTITIES: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&oacute;": "ó" };

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&[a-z]+;|&#39;/gi, (e) => ENTITIES[e.toLowerCase()] ?? e);
}

function cellOf(html: string): Cell {
  const isin = html.match(/\/notowania\/spolki\/([A-Z]{2}[A-Z0-9]{9}\d)/)?.[1] ?? null;
  const lines = html
    .split(/<br\s*\/?>/i)
    .map((part) => decode(part.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return { text: lines.join(" "), lines, isin };
}

/** Wszystkie tabele z dokumentu: nagłówki (th) i wiersze komórek (td). */
export function parseTables(html: string): Table[] {
  const out: Table[] = [];
  for (const t of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    const headers = (t.match(/<th[\s\S]*?<\/th>/gi) ?? []).map((h) => cellOf(h.replace(/^<th[^>]*>|<\/th>$/gi, "")).text.toLowerCase());
    const rows: Cell[][] = [];
    for (const tr of t.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
      if (!tds) continue;
      rows.push(tds.map((td) => cellOf(td.replace(/^<td[^>]*>|<\/td>$/gi, ""))));
    }
    out.push({ headers, rows });
  }
  return out;
}

/** "10-12-2026", "10.12.2026", "2026-12-10" -> "2026-12-10". */
export function parseDate(s: string): string | null {
  let m = s.match(/(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const col = (headers: string[], ...keys: string[]) => headers.findIndex((h) => keys.some((k) => h.includes(k)));

/** Ticker z komórki: tekst w stylu "FTE" (2–6 znaków). */
function tickerOf(c: Cell | undefined): string | null {
  const t = c?.text.trim().toUpperCase() ?? "";
  return /^[A-Z0-9]{2,6}$/.test(t) ? t : null;
}

function isinOfRow(row: Cell[]): string | null {
  for (const c of row) if (c.isin) return c.isin;
  return null;
}

/** Lista publikacji raportów okresowych: ticker, data, rodzaj raportu. */
export function parseReports(html: string): CompanyEvent[] {
  const out: CompanyEvent[] = [];
  for (const t of parseTables(html)) {
    const iT = col(t.headers, "ticker");
    const iD = col(t.headers, "data publikacji", "data");
    const iR = col(t.headers, "raport");
    if (iT < 0 || iD < 0) continue;
    for (const r of t.rows) {
      const ticker = tickerOf(r[iT]);
      const date = r[iD] ? parseDate(r[iD].text) : null;
      if (!ticker || !date) continue;
      out.push({ ticker, isin: isinOfRow(r), kind: "report", date, detail: (iR >= 0 ? r[iR]?.text : "") || "Raport okresowy" });
    }
  }
  return dedupe(out);
}

/** Lista dywidend: ticker, dzień dywidendy, kwota na akcję, dzień (lub dni) wypłaty. */
export function parseDividends(html: string): CompanyEvent[] {
  const out: CompanyEvent[] = [];
  for (const t of parseTables(html)) {
    const iT = col(t.headers, "ticker");
    const iDay = col(t.headers, "dzień dywidendy", "dzien dywidendy", "prawem do dywidendy", "ustalenia prawa");
    const iPay = col(t.headers, "wypłaty", "wyplaty");
    const iAmt = col(t.headers, "na akcję", "na akcje");
    if (iT < 0 || (iDay < 0 && iPay < 0)) continue;
    for (const r of t.rows) {
      const ticker = tickerOf(r[iT]);
      if (!ticker) continue;
      const isin = isinOfRow(r);
      const amount = iAmt >= 0 ? (r[iAmt]?.text ?? "") : "";
      const day = iDay >= 0 && r[iDay] ? parseDate(r[iDay].text) : null;
      if (day) out.push({ ticker, isin, kind: "dividend_day", date: day, detail: amount });
      if (iPay >= 0 && r[iPay])
        for (const line of r[iPay].lines) {
          const d = parseDate(line);
          if (d) out.push({ ticker, isin, kind: "dividend_pay", date: d, detail: amount });
        }
    }
  }
  return dedupe(out);
}

function dedupe(evs: CompanyEvent[]): CompanyEvent[] {
  const seen = new Set<string>();
  return evs.filter((e) => {
    const k = `${e.kind}|${e.ticker}|${e.date}|${e.detail}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Ticker GPW instrumentu: z symbolu notowań "PKN.WA" albo symbolu XTB "PKN.PL"; null dla innych giełd. */
export function gpwTicker(symbol: string, quoteSymbol: string | null, currency: string): string | null {
  for (const s of [quoteSymbol, symbol]) {
    const m = s?.trim().toUpperCase().match(/^([A-Z0-9]{2,6})\.(WA|PL)$/);
    if (m) return m[1];
  }
  const plain = symbol.trim().toUpperCase();
  return currency === "PLN" && /^[A-Z0-9]{2,6}$/.test(plain) && !quoteSymbol?.includes(".") ? plain : null;
}

/** Tekst wpisu w „Nadchodzące”. */
export function eventText(e: Pick<CompanyEvent, "kind" | "detail">): string {
  const amt = e.detail ? ` ${e.detail.replace(/(\d)\.(\d)/, "$1,$2")}/akcję` : "";
  if (e.kind === "report") return e.detail; // bez zmiany wielkości liter (III kwartał)
  if (e.kind === "dividend_day") return `dzień dywidendy${amt}`;
  return `wypłata dywidendy${amt}`;
}
