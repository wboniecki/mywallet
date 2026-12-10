import { getDb } from "./db";
import { adjustForSplits, PricePoint, Split } from "./history";
import { Account, Instrument, InstrumentKind, PortfolioInput, Tx, TxType } from "./portfolio";

export type AccountRow = { id: number; name: string; broker: string | null; kind: string; currency: string; track_cash: number };
export type InstrumentRow = {
  id: number;
  symbol: string;
  name: string | null;
  kind: InstrumentKind;
  currency: string;
  quote_symbol: string | null;
  bond_type: string | null;
  nominal: number | null;
  bond_margin?: number | null;
  isin?: string | null;
  watched?: number;
};
export type TxRow = {
  id: number;
  account_id: number;
  instrument_id: number | null;
  type: TxType;
  trade_date: string;
  quantity: number;
  price: number;
  fee: number;
  amount: number | null;
  tax: number;
  currency: string;
  fx_rate: number | null;
  fx_date: string | null;
  note: string | null;
  source: string;
  external_id: string | null;
  cash: number | null;
};

export function today(): string {
  // data w strefie czasowej serwera (ustaw TZ=Europe/Warsaw)
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function listAccounts(): AccountRow[] {
  return getDb().prepare("SELECT id, name, broker, kind, currency, track_cash FROM accounts ORDER BY name").all() as AccountRow[];
}

export function listInstruments(): InstrumentRow[] {
  return getDb()
    .prepare("SELECT id, symbol, name, kind, currency, quote_symbol, bond_type, nominal, isin, watched FROM instruments ORDER BY symbol")
    .all() as InstrumentRow[];
}

export function listTransactions(): TxRow[] {
  return getDb()
    .prepare("SELECT * FROM transactions ORDER BY trade_date DESC, id DESC")
    .all() as TxRow[];
}

export function getTransaction(id: number): TxRow | undefined {
  return getDb().prepare("SELECT * FROM transactions WHERE id = ?").get(id) as TxRow | undefined;
}

export function toInstrument(r: InstrumentRow): Instrument {
  return {
    id: r.id,
    symbol: r.symbol,
    name: r.name,
    kind: r.kind,
    currency: r.currency,
    bondType: r.bond_type,
    nominal: r.nominal,
  };
}

export function toTx(r: TxRow): Tx {
  return {
    id: r.id,
    accountId: r.account_id,
    instrumentId: r.instrument_id,
    type: r.type,
    date: r.trade_date,
    quantity: r.quantity,
    price: r.price,
    fee: r.fee,
    amount: r.amount,
    tax: r.tax,
    currency: r.currency,
    fxRate: r.fx_rate,
    cash: r.cash,
  };
}

export function toAccount(r: AccountRow): Account {
  return { id: r.id, name: r.name, currency: r.currency, trackCash: Boolean(r.track_cash) };
}

export function latestPrices(): Map<number, { close: number; date: string }> {
  const rows = getDb()
    .prepare(
      `SELECT p.instrument_id, p.close, p.date FROM prices p
       JOIN (SELECT instrument_id, MAX(date) AS d FROM prices GROUP BY instrument_id) m
         ON m.instrument_id = p.instrument_id AND m.d = p.date`,
    )
    .all() as { instrument_id: number; close: number; date: string }[];
  return new Map(rows.map((r) => [r.instrument_id, { close: r.close, date: r.date }]));
}

export function latestFx(): Map<string, { rate: number; date: string }> {
  const rows = getDb()
    .prepare(
      `SELECT f.currency, f.rate, f.date FROM fx_rates f
       JOIN (SELECT currency, MAX(date) AS d FROM fx_rates GROUP BY currency) m
         ON m.currency = f.currency AND m.d = f.date`,
    )
    .all() as { currency: string; rate: number; date: string }[];
  return new Map(rows.map((r) => [r.currency, { rate: r.rate, date: r.date }]));
}

export function bondRates(): Map<number, Record<number, number>> {
  const rows = getDb().prepare("SELECT instrument_id, period_no, rate FROM bond_rates").all() as {
    instrument_id: number;
    period_no: number;
    rate: number;
  }[];
  const map = new Map<number, Record<number, number>>();
  for (const r of rows) {
    const rec = map.get(r.instrument_id) ?? {};
    rec[r.period_no] = r.rate;
    map.set(r.instrument_id, rec);
  }
  return map;
}

/** Stawki obligacji z informacją, skąd pochodzą (ręcznie / automat z opisem). */
export function bondRateDetails(instrumentId: number): Map<number, { rate: number; source: string; note: string | null }> {
  const rows = getDb()
    .prepare("SELECT period_no, rate, source, note FROM bond_rates WHERE instrument_id = ?")
    .all(instrumentId) as { period_no: number; rate: number; source: string; note: string | null }[];
  return new Map(rows.map((r) => [r.period_no, { rate: r.rate, source: r.source, note: r.note }]));
}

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

/** Transakcje w jednostkach po splitach (patrz adjustForSplits); kursy ładujemy tylko dla instrumentów ze splitami. */
export function splitAdjustedTxs(txs: Tx[]): Tx[] {
  const splits = loadSplits();
  if (!splits.size) return txs;
  const prices = new Map<number, PricePoint[]>();
  const stmt = getDb().prepare("SELECT date, close FROM prices WHERE instrument_id = ? ORDER BY date");
  for (const id of splits.keys()) prices.set(id, stmt.all(id) as PricePoint[]);
  return adjustForSplits(txs, splits, prices);
}

export function loadPortfolioInput(): PortfolioInput {
  const fx = latestFx();
  return {
    transactions: splitAdjustedTxs(listTransactions().map(toTx)),
    instruments: new Map(listInstruments().map((r) => [r.id, toInstrument(r)])),
    lastPrices: latestPrices(),
    fxNow: new Map([...fx].map(([c, v]) => [c, v.rate])),
    bondRates: bondRates(),
    asOf: today(),
    accounts: listAccounts().map(toAccount),
  };
}

export function currenciesInUse(): string[] {
  const rows = getDb()
    .prepare("SELECT DISTINCT currency FROM instruments UNION SELECT DISTINCT currency FROM transactions UNION SELECT DISTINCT currency FROM accounts")
    .all() as { currency: string }[];
  return rows.map((r) => r.currency).filter((c) => c !== "PLN");
}

export type PortfolioRow = { id: number; name: string };

export function listPortfolios(): PortfolioRow[] {
  return getDb().prepare("SELECT id, name FROM portfolios ORDER BY name").all() as PortfolioRow[];
}

/** Klucz pozycji w portfelu: "kontoId:instrumentId". */
export const positionKey = (accountId: number, instrumentId: number) => `${accountId}:${instrumentId}`;

/** Pozycje przypisane do portfeli: portfolioId -> zbiór kluczy pozycji. */
export function portfolioItems(): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  const rows = getDb().prepare("SELECT portfolio_id, account_id, instrument_id FROM portfolio_items").all() as {
    portfolio_id: number;
    account_id: number;
    instrument_id: number;
  }[];
  for (const r of rows) {
    if (!out.has(r.portfolio_id)) out.set(r.portfolio_id, new Set());
    out.get(r.portfolio_id)!.add(positionKey(r.account_id, r.instrument_id));
  }
  return out;
}

/** Konta, których gotówka należy do portfeli: portfolioId -> zbiór id kont. */
export function portfolioCash(): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const r of getDb().prepare("SELECT portfolio_id, account_id FROM portfolio_cash").all() as { portfolio_id: number; account_id: number }[]) {
    if (!out.has(r.portfolio_id)) out.set(r.portfolio_id, new Set());
    out.get(r.portfolio_id)!.add(r.account_id);
  }
  return out;
}

/** Pary konto + instrument, na których są jakiekolwiek transakcje. */
export function tradedPositions(): { account_id: number; instrument_id: number }[] {
  return getDb()
    .prepare("SELECT DISTINCT account_id, instrument_id FROM transactions WHERE instrument_id IS NOT NULL")
    .all() as { account_id: number; instrument_id: number }[];
}
