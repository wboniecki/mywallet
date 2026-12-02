// Kursy średnie NBP (tabela A): https://api.nbp.pl
import { getDb } from "./db";

type NbpRate = { no: string; effectiveDate: string; mid: number };

function shiftDate(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function fetchNbpRange(currency: string, from: string, to: string): Promise<NbpRate[]> {
  const url = `https://api.nbp.pl/api/exchangerates/rates/a/${currency.toLowerCase()}/${from}/${to}/?format=json`;
  const res = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
  if (res.status === 404) return []; // brak notowań w zakresie (np. same dni wolne)
  if (!res.ok) throw new Error(`NBP ${currency}: HTTP ${res.status}`);
  const json = (await res.json()) as { rates: NbpRate[] };
  return json.rates;
}

function storeRates(currency: string, rates: NbpRate[]) {
  const stmt = getDb().prepare(
    "INSERT INTO fx_rates(currency, date, rate) VALUES(?, ?, ?) ON CONFLICT(currency, date) DO UPDATE SET rate = excluded.rate",
  );
  for (const r of rates) stmt.run(currency, r.effectiveDate, r.mid);
}

/**
 * Kurs z ostatniego dnia roboczego PRZED datą transakcji (zasada z ustawy o PIT).
 * Najpierw szuka w lokalnej bazie, potem pyta NBP.
 */
export async function fxForTransaction(currency: string, tradeDate: string): Promise<{ rate: number; date: string } | null> {
  if (currency === "PLN") return { rate: 1, date: tradeDate };
  const db = getDb();
  const local = db
    .prepare("SELECT date, rate FROM fx_rates WHERE currency = ? AND date < ? AND date >= ? ORDER BY date DESC LIMIT 1")
    .get(currency, tradeDate, shiftDate(tradeDate, -10)) as { date: string; rate: number } | undefined;
  // lokalny kurs jest pewny tylko, jeśli mamy też notowania z dni pomiędzy; dla prostoty sprawdzamy NBP
  try {
    const rates = await fetchNbpRange(currency, shiftDate(tradeDate, -10), shiftDate(tradeDate, -1));
    storeRates(currency, rates);
    const last = rates.at(-1);
    if (last) return { rate: last.mid, date: last.effectiveDate };
  } catch {
    if (local) return { rate: local.rate, date: local.date };
  }
  return local ? { rate: local.rate, date: local.date } : null;
}

/** Pobiera najnowsze kursy dla podanych walut (do bieżącej wyceny). */
export async function refreshCurrentFx(currencies: string[]): Promise<string[]> {
  const errors: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const c of currencies) {
    if (c === "PLN") continue;
    try {
      const rates = await fetchNbpRange(c, shiftDate(today, -10), today);
      storeRates(c, rates);
    } catch (e) {
      errors.push(String((e as Error).message));
    }
  }
  return errors;
}

/** Uzupełnia kurs NBP w transakcjach walutowych, które go nie mają. */
export async function fillMissingTransactionFx(): Promise<number> {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, currency, trade_date FROM transactions WHERE currency <> 'PLN' AND fx_rate IS NULL")
    .all() as { id: number; currency: string; trade_date: string }[];
  let filled = 0;
  for (const r of rows) {
    const fx = await fxForTransaction(r.currency, r.trade_date);
    if (fx) {
      db.prepare("UPDATE transactions SET fx_rate = ?, fx_date = ? WHERE id = ?").run(fx.rate, fx.date, r.id);
      filled++;
    }
  }
  return filled;
}
