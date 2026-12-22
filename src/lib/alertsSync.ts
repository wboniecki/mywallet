// Alerty: ustawienia, ocena warunków na danych z bazy, zdarzenia.
import {
  AlertCondition,
  AlertRule,
  AlertSettings,
  averagePrices,
  builtinConditions,
  customConditions,
  DEFAULT_ALERT_SETTINGS,
  newlyActive,
  RuleDir,
  RuleType,
} from "./alerts";
import { benchSeries, loadFx } from "./benchmarksSync";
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

/** Benchmarki w PLN i kursy NBP dla reguł „względem benchmarku” (liczone tylko, gdy taka reguła istnieje). */
function benchContext(): { bench: Map<string, PricePoint[]>; fx: Map<string, PricePoint[]> } {
  const has = getDb().prepare("SELECT 1 FROM alert_rules WHERE type = 'vs_bench' AND enabled = 1 LIMIT 1").get();
  if (!has) return { bench: new Map(), fx: new Map() };
  const fx = loadFx();
  return { bench: new Map(benchSeries(fx).map((b) => [b.key, b.pln])), fx };
}

function watchedIds(): Set<number> {
  return new Set((getDb().prepare("SELECT id FROM instruments WHERE watched = 1").all() as { id: number }[]).map((r) => r.id));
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

/** Dzień ostatniego odświeżenia kursów. Po przerwie w działaniu aplikacji nie liczymy dni, w których nikt nie pytał o kursy. */
function lastRefreshDay(): string | null {
  const raw = getSetting("last_refresh");
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as { at?: string }).at?.slice(0, 10) ?? null;
  } catch {
    return null;
  }
}

/**
 * Ocenia wszystkie warunki, zapisuje bieżący stan i tworzy zdarzenia dla warunków, które właśnie zaczęły być spełnione.
 * Warunki, których już nie ma (np. sprzedana pozycja, wyłączona reguła), są usuwane ze stanu.
 * `asOf`: dzień, na który kursy są odświeżone (domyślnie z ostatniego odświeżenia).
 */
export function evaluateAlerts(asOf: string | null = lastRefreshDay()): { events: number } {
  const db = getDb();
  const input = loadPortfolioInput();
  const positions = computePositions(input);
  const prices = loadPrices();
  const conditions: AlertCondition[] = [
    ...builtinConditions(positions, input.instruments, prices, loadAlertSettings(), mutedKeys(), watchedIds(), asOf),
    ...customConditions(listAlertRules(), input.instruments, prices, averagePrices(positions), benchContext()),
  ];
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
    const fired = db.prepare("UPDATE alert_rules SET triggered_at = ?, enabled = CASE WHEN once = 1 THEN 0 ELSE enabled END WHERE id = ?");
    for (const c of fresh) {
      ins.run(day, c.key, c.instrumentId, c.kind, c.message);
      if (c.key.startsWith("rule:")) fired.run(day, Number(c.key.slice(5)));
    }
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

// ---------- własne reguły ----------

type RuleRow = { id: number; instrument_id: number; type: string; dir: string; value: number; n: number | null; bench: string | null; once: number; enabled: number; triggered_at: string | null };

export type StoredRule = AlertRule & { triggeredAt: string | null; activeNow: boolean };

export function listAlertRules(instrumentId?: number): StoredRule[] {
  const db = getDb();
  const rows = (
    instrumentId
      ? db.prepare("SELECT * FROM alert_rules WHERE instrument_id = ? ORDER BY id").all(instrumentId)
      : db.prepare("SELECT * FROM alert_rules ORDER BY id").all()
  ) as RuleRow[];
  const active = new Set(
    (db.prepare("SELECT key FROM alert_state WHERE active = 1 AND key LIKE 'rule:%'").all() as { key: string }[]).map((r) => r.key),
  );
  return rows.map((r) => ({
    id: r.id,
    instrumentId: r.instrument_id,
    type: r.type as RuleType,
    dir: r.dir as RuleDir,
    value: r.value,
    n: r.n,
    bench: r.bench,
    once: r.once === 1,
    enabled: r.enabled === 1,
    triggeredAt: r.triggered_at,
    activeNow: active.has(`rule:${r.id}`),
  }));
}

export function addAlertRule(r: Omit<AlertRule, "id" | "enabled">): number {
  const res = getDb()
    .prepare("INSERT INTO alert_rules (instrument_id, type, dir, value, n, bench, once) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(r.instrumentId, r.type, r.dir, r.value, r.n, r.bench ?? null, r.once ? 1 : 0);
  return Number(res.lastInsertRowid);
}

export function deleteAlertRule(id: number) {
  const db = getDb();
  db.prepare("DELETE FROM alert_rules WHERE id = ?").run(id);
  db.prepare("DELETE FROM alert_state WHERE key = ?").run(`rule:${id}`);
}

export function setAlertRuleEnabled(id: number, enabled: boolean) {
  getDb().prepare("UPDATE alert_rules SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
}

// ---------- wyłączenie alertów wbudowanych na instrumencie ----------

export type BuiltinKind = "drawdown" | "below_avg" | "frozen";

function mutedKeys(): Set<string> {
  return new Set(
    (getDb().prepare("SELECT instrument_id, kind FROM alert_mutes").all() as { instrument_id: number; kind: string }[]).map(
      (r) => `${r.kind}:${r.instrument_id}`,
    ),
  );
}

export function mutedKinds(instrumentId: number): Set<BuiltinKind> {
  return new Set(
    (getDb().prepare("SELECT kind FROM alert_mutes WHERE instrument_id = ?").all(instrumentId) as { kind: BuiltinKind }[]).map((r) => r.kind),
  );
}

export function setMutedKinds(instrumentId: number, kinds: BuiltinKind[]) {
  const db = getDb();
  db.transaction(() => {
    db.prepare("DELETE FROM alert_mutes WHERE instrument_id = ?").run(instrumentId);
    const ins = db.prepare("INSERT INTO alert_mutes (instrument_id, kind) VALUES (?, ?)");
    for (const k of kinds) ins.run(instrumentId, k);
  })();
}
