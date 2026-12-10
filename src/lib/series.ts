// Ładowanie danych z bazy do wykresów wartości w czasie.
import { getDb } from "./db";
import { computeValueSeries, HistoryInput, HistoryScope, PricePoint, Split, ValuePoint } from "./history";
import { latestFx, listAccounts, listInstruments, listTransactions, bondRates, toAccount, toInstrument, toTx, today } from "./repo";

export function loadSplits(): Map<number, Split[]> {
  const out = new Map<number, Split[]>();
  for (const r of getDb().prepare("SELECT instrument_id, date, ratio FROM splits ORDER BY instrument_id, date").all() as {
    instrument_id: number;
    date: string;
    ratio: number;
  }[]) {
    out.set(r.instrument_id, [...(out.get(r.instrument_id) ?? []), { date: r.date, ratio: r.ratio }]);
  }
  return out;
}

export function loadHistoryInput(): HistoryInput {
  const db = getDb();
  const prices = new Map<number, PricePoint[]>();
  for (const r of db.prepare("SELECT instrument_id, date, close FROM prices ORDER BY instrument_id, date").all() as {
    instrument_id: number;
    date: string;
    close: number;
  }[]) {
    let arr = prices.get(r.instrument_id);
    if (!arr) prices.set(r.instrument_id, (arr = []));
    arr.push({ date: r.date, close: r.close });
  }
  const fx = new Map<string, PricePoint[]>();
  for (const r of db.prepare("SELECT currency, date, rate FROM fx_rates ORDER BY currency, date").all() as {
    currency: string;
    date: string;
    rate: number;
  }[]) {
    let arr = fx.get(r.currency);
    if (!arr) fx.set(r.currency, (arr = []));
    arr.push({ date: r.date, close: r.rate });
  }
  return {
    transactions: listTransactions().map(toTx),
    instruments: new Map(listInstruments().map((r) => [r.id, toInstrument(r)])),
    accounts: listAccounts().map((a) => ({ ...toAccount(a), kind: a.kind })),
    prices,
    fx,
    fxNow: new Map([...latestFx()].map(([c, v]) => [c, v.rate])),
    bondRates: bondRates(),
    to: today(),
    splits: loadSplits(),
  };
}

/** Kompaktowa postać do przekazania do wykresu: [data, wartość, wkład, indeks TWR]. */
export type SeriesRow = [string, number, number, number];

/** Seria do wykresu i uwaga, gdy dla części akcji/ETF brakuje historii notowań z okresu posiadania. */
export function valueSeries(scope: HistoryScope, input: HistoryInput = loadHistoryInput()): { rows: SeriesRow[]; note?: string } {
  const rows = computeValueSeries(input, scope).map((p: ValuePoint): SeriesRow => [p.date, p.value, p.invested, Math.round(p.twr * 1e6) / 1e6]);
  const firstTrade = new Map<number, string>();
  for (const t of input.transactions) {
    if (t.instrumentId === null || (t.type !== "BUY" && t.type !== "SELL") || !scope.position(t.accountId, t.instrumentId)) continue;
    if (input.instruments.get(t.instrumentId)?.kind === "BOND") continue;
    const d = firstTrade.get(t.instrumentId);
    if (!d || t.date < d) firstTrade.set(t.instrumentId, t.date);
  }
  const missing: string[] = [];
  for (const [id, d] of firstTrade) {
    const first = input.prices.get(id)?.[0]?.date;
    if (!first || first > d) missing.push(input.instruments.get(id)?.symbol ?? String(id));
  }
  const note = missing.length
    ? `Brak historii notowań z całego okresu posiadania dla: ${missing.sort().join(", ")}. Przed pierwszym kursem te pozycje są liczone po koszcie. Historię pobierzesz w zakładce Kursy i kopie (Odśwież teraz); jeśli to nie pomoże, sprawdź symbol notowań instrumentu.`
    : undefined;
  return { rows, note };
}

/** Najstarsza data notowania z historii (do informacji, czy historia została pobrana). */
export function priceHistoryStart(): string | null {
  const r = getDb().prepare("SELECT MIN(date) AS d FROM prices WHERE source = 'yahoo'").get() as { d: string | null };
  return r.d;
}
