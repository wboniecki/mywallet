// Pobieranie terminów raportów i dywidend GPW (raz w miesiącu, w pierwszą niedzielę, razem z kursami) i odczyt dla widoków.
// Zapisujemy terminy wszystkich spółek z list, więc nowo dodany instrument ma je od razu.
import { getDb, getSetting, setSetting } from "./db";
import { CompanyEvent, DIVIDENDS_URL, gpwTicker, parseDividends, parseReports, REPORTS_URL } from "./gpwEvents";
import { listInstruments, today } from "./repo";

const HEADERS = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) mywallet", Accept: "text/html" };

export type GpwSyncStatus = { at: string; reports: number; dividends: number; errors: string[] };

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, { cache: "no-store", headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Zastępuje przyszłe terminy danego rodzaju świeżo pobranymi (odwołane znikają), przeszłe zostają. */
function store(kinds: CompanyEvent["kind"][], events: CompanyEvent[]) {
  const db = getDb();
  const day = today();
  const now = new Date().toISOString();
  db.transaction(() => {
    const del = db.prepare("DELETE FROM company_events WHERE kind = ? AND date >= ?");
    for (const k of kinds) del.run(k, day);
    const ins = db.prepare(
      "INSERT OR REPLACE INTO company_events (ticker, isin, kind, date, detail, fetched_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const e of events) ins.run(e.ticker, e.isin, e.kind, e.date, e.detail, now);
  })();
}

export async function syncGpwEvents(): Promise<GpwSyncStatus> {
  const errors: string[] = [];
  let reports = 0;
  let dividends = 0;
  try {
    const evs = parseReports(await fetchHtml(REPORTS_URL));
    if (evs.length) store(["report"], evs);
    else errors.push("Terminy raportów: nie znaleziono tabeli na stronie (zmiana układu?)");
    reports = evs.length;
  } catch (e) {
    errors.push(`Terminy raportów: ${(e as Error).message}`);
  }
  try {
    const evs = parseDividends(await fetchHtml(DIVIDENDS_URL));
    if (evs.length) store(["dividend_day", "dividend_pay"], evs);
    else errors.push("Dywidendy: nie znaleziono tabeli na stronie (zmiana układu?)");
    dividends = evs.length;
  } catch (e) {
    errors.push(`Dywidendy: ${(e as Error).message}`);
  }
  fillIsins();
  const status = { at: new Date().toISOString(), reports, dividends, errors };
  setSetting("gpw_events_sync", JSON.stringify(status));
  return status;
}

/** Uzupełnia brakujący ISIN instrumentów GPW na podstawie tickerów z pobranych terminów (ręcznie wpisany zostaje). */
export function fillIsins(): number {
  const db = getDb();
  const byTicker = new Map(
    (db.prepare("SELECT ticker, isin FROM company_events WHERE isin IS NOT NULL GROUP BY ticker").all() as { ticker: string; isin: string }[]).map(
      (r) => [r.ticker, r.isin],
    ),
  );
  const upd = db.prepare("UPDATE instruments SET isin = ? WHERE id = ? AND (isin IS NULL OR isin = '')");
  let n = 0;
  for (const i of listInstruments()) {
    if (i.kind === "BOND" || i.isin) continue;
    const t = gpwTicker(i.symbol, i.quote_symbol, i.currency);
    const isin = t ? byTicker.get(t) : undefined;
    if (isin) n += upd.run(isin, i.id).changes;
  }
  return n;
}

export function gpwSyncStatus(): GpwSyncStatus | null {
  const raw = getSetting("gpw_events_sync");
  return raw ? (JSON.parse(raw) as GpwSyncStatus) : null;
}

/** W pierwszą niedzielę miesiąca, albo gdy od ostatniego pobrania minął ponad miesiąc (np. NAS był wyłączony). */
export function gpwSyncDue(now = new Date(), last: GpwSyncStatus | null = gpwSyncStatus()): boolean {
  if (!last) return true;
  const age = now.getTime() - Date.parse(last.at);
  if (age > 31 * 86_400_000) return true;
  return now.getDay() === 0 && now.getDate() <= 7 && age > 7 * 86_400_000;
}

export type InstrumentEvent = CompanyEvent & { instrumentId: number; symbol: string };

/** Terminy od `from` do `to` dla instrumentów GPW z bazy (dopasowanie po tickerze). */
export function instrumentEvents(from: string, to: string, instrumentIds?: Set<number>): InstrumentEvent[] {
  const byTicker = new Map<string, { id: number; symbol: string }[]>();
  for (const i of listInstruments()) {
    if (i.kind === "BOND" || (instrumentIds && !instrumentIds.has(i.id))) continue;
    const t = gpwTicker(i.symbol, i.quote_symbol, i.currency);
    if (!t) continue;
    byTicker.set(t, [...(byTicker.get(t) ?? []), { id: i.id, symbol: i.symbol }]);
  }
  if (!byTicker.size) return [];
  const rows = getDb()
    .prepare("SELECT ticker, isin, kind, date, detail FROM company_events WHERE date >= ? AND date <= ? ORDER BY date")
    .all(from, to) as CompanyEvent[];
  return rows.flatMap((e) => (byTicker.get(e.ticker) ?? []).map((i) => ({ ...e, instrumentId: i.id, symbol: i.symbol })));
}
