// Alerty: ustawienia, ocena warunków na danych z bazy, zdarzenia.
import { AlertCondition, AlertSettings, builtinConditions, DEFAULT_ALERT_SETTINGS, newlyActive } from "./alerts";
import { getDb, getSetting, setSetting } from "./db";
import { PricePoint } from "./history";
import { computePositions } from "./portfolio";
import { loadPortfolioInput, today } from "./repo";

export const ALERT_DAYS = 30;

export function loadAlertSettings(): AlertSettings {
  const raw = getSetting("alert_settings");
  if (!raw) return { ...DEFAULT_ALERT_SETTINGS };
  try {
    return { ...DEFAULT_ALERT_SETTINGS, ...(JSON.parse(raw) as Partial<AlertSettings>) };
  } catch {
    return { ...DEFAULT_ALERT_SETTINGS };
  }
}

export function saveAlertSettings(s: AlertSettings) {
  setSetting("alert_settings", JSON.stringify(s));
}

function loadPrices(): Map<number, PricePoint[]> {
  const out = new Map<number, PricePoint[]>();
  for (const r of getDb().prepare("SELECT instrument_id, date, close FROM prices ORDER BY instrument_id, date").all() as {
    instrument_id: number;
    date: string;
    close: number;
  }[]) {
    let arr = out.get(r.instrument_id);
    if (!arr) out.set(r.instrument_id, (arr = []));
    arr.push({ date: r.date, close: r.close });
  }
  return out;
}

/**
 * Ocenia wszystkie warunki, zapisuje bieżący stan i tworzy zdarzenia dla warunków, które właśnie zaczęły być spełnione.
 * Warunki, których już nie ma (np. sprzedana pozycja, wyłączona reguła), są usuwane ze stanu.
 */
export function evaluateAlerts(): { events: number } {
  const db = getDb();
  const input = loadPortfolioInput();
  const conditions: AlertCondition[] = builtinConditions(computePositions(input), input.instruments, loadPrices(), loadAlertSettings());
  const prev = new Map(
    (db.prepare("SELECT key, active, since FROM alert_state").all() as { key: string; active: number; since: string | null }[]).map((r) => [
      r.key,
      r,
    ]),
  );
  const fresh = newlyActive(conditions, new Map([...prev].map(([k, r]) => [k, r.active === 1])));
  const day = today();
  const now = new Date().toISOString();
  db.transaction(() => {
    const upsert = db.prepare(
      `INSERT INTO alert_state (key, instrument_id, active, message, since, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET active = excluded.active, message = excluded.message, since = excluded.since, updated_at = excluded.updated_at`,
    );
    for (const c of conditions) {
      upsert.run(c.key, c.instrumentId, c.active ? 1 : 0, c.message, c.active ? (c.since ?? day) : null, now);
    }
    const keep = new Set(conditions.map((c) => c.key));
    const del = db.prepare("DELETE FROM alert_state WHERE key = ?");
    for (const k of prev.keys()) if (!keep.has(k)) del.run(k);
    const ins = db.prepare("INSERT INTO alert_events (date, key, instrument_id, kind, message) VALUES (?, ?, ?, ?, ?)");
    for (const c of fresh) ins.run(day, c.key, c.instrumentId, c.kind, c.message);
  })();
  setSetting("alerts_last_eval", day);
  return { events: fresh.length };
}

/** Ocena przy wejściu na stronę, jeśli dziś jeszcze jej nie było (np. tuż po aktualizacji kontenera). */
export function evaluateAlertsIfStale() {
  if (getSetting("alerts_last_eval") !== today()) evaluateAlerts();
}

export type ActiveAlert = { key: string; instrumentId: number; symbol: string; message: string; since: string | null };

export function activeAlerts(): ActiveAlert[] {
  return getDb()
    .prepare(
      `SELECT s.key, s.instrument_id AS instrumentId, i.symbol, s.message, s.since
       FROM alert_state s JOIN instruments i ON i.id = s.instrument_id
       WHERE s.active = 1 ORDER BY s.since, i.symbol`,
    )
    .all() as ActiveAlert[];
}

export type AlertEvent = { id: number; date: string; instrumentId: number | null; symbol: string | null; kind: string; message: string; read: number };

function cutoff(): string {
  const d = new Date(today() + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ALERT_DAYS);
  return d.toISOString().slice(0, 10);
}

export function recentAlertEvents(): AlertEvent[] {
  return getDb()
    .prepare(
      `SELECT e.id, e.date, e.instrument_id AS instrumentId, i.symbol, e.kind, e.message, e.read
       FROM alert_events e LEFT JOIN instruments i ON i.id = e.instrument_id
       WHERE e.date >= ? ORDER BY e.date DESC, e.id DESC`,
    )
    .all(cutoff()) as AlertEvent[];
}

export function unreadAlertCount(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM alert_events WHERE read = 0 AND date >= ?").get(cutoff()) as { n: number }).n;
}

export function markAlertsRead(id?: number) {
  if (id) getDb().prepare("UPDATE alert_events SET read = 1 WHERE id = ?").run(id);
  else getDb().prepare("UPDATE alert_events SET read = 1 WHERE read = 0").run();
}
