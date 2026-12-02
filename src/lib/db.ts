import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { toYahooSymbol } from "./symbols";

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
export const DB_PATH = path.join(DATA_DIR, "mywallet.db");

// Kolejne migracje schematu. Nigdy nie zmieniaj istniejących wpisów, tylko dopisuj nowe.
type Migration = string | ((db: Database.Database) => void);
const MIGRATIONS: Migration[] = [
  `
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    broker TEXT,
    kind TEXT NOT NULL DEFAULT 'ZWYKLE',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE instruments (
    id INTEGER PRIMARY KEY,
    symbol TEXT NOT NULL UNIQUE,
    name TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('STOCK','ETF','BOND')),
    currency TEXT NOT NULL DEFAULT 'PLN',
    quote_symbol TEXT,
    bond_type TEXT,
    nominal REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    instrument_id INTEGER NOT NULL REFERENCES instruments(id),
    type TEXT NOT NULL CHECK (type IN ('BUY','SELL','DIVIDEND')),
    trade_date TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    fee REAL NOT NULL DEFAULT 0,
    amount REAL,
    tax REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'PLN',
    fx_rate REAL,
    fx_date TEXT,
    note TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    external_id TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_tx_date ON transactions(trade_date);

  CREATE TABLE prices (
    instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    close REAL NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    PRIMARY KEY (instrument_id, date)
  );

  CREATE TABLE fx_rates (
    currency TEXT NOT NULL,
    date TEXT NOT NULL,
    rate REAL NOT NULL,
    PRIMARY KEY (currency, date)
  );

  CREATE TABLE bond_rates (
    instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
    period_no INTEGER NOT NULL,
    rate REAL NOT NULL,
    PRIMARY KEY (instrument_id, period_no)
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  `,
  // 2: stooq zablokował pobieranie, przechodzimy na symbole Yahoo (pkn -> PKN.WA, nvda.us -> NVDA)
  (db) => {
    const rows = db.prepare("SELECT id, quote_symbol FROM instruments WHERE quote_symbol IS NOT NULL AND quote_symbol <> ''").all() as {
      id: number;
      quote_symbol: string;
    }[];
    const upd = db.prepare("UPDATE instruments SET quote_symbol = ? WHERE id = ?");
    for (const r of rows) upd.run(toYahooSymbol(r.quote_symbol), r.id);
  },
  // 3: naprawa symboli spółek zagranicznych, którym błędnie dopisano końcówkę GPW (NVDA -> NVDA.WA)
  (db) => {
    const rows = db
      .prepare("SELECT id, symbol, quote_symbol FROM instruments WHERE currency <> 'PLN' AND quote_symbol LIKE '%.WA'")
      .all() as { id: number; symbol: string; quote_symbol: string }[];
    const upd = db.prepare("UPDATE instruments SET quote_symbol = ? WHERE id = ?");
    for (const r of rows) {
      const fromSymbol = toYahooSymbol(r.symbol);
      upd.run(fromSymbol.endsWith(".WA") ? r.quote_symbol.replace(/\.WA$/, "") : fromSymbol, r.id);
    }
  },
];

declare global {
  // eslint-disable-next-line no-var
  var __mywalletDb: Database.Database | undefined;
}

export function migrate(db: Database.Database) {
  const version = db.pragma("user_version", { simple: true }) as number;
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      const m = MIGRATIONS[i];
      if (typeof m === "string") db.exec(m);
      else m(db);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

export function openDb(file: string = DB_PATH): Database.Database {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

export function getDb(): Database.Database {
  if (!globalThis.__mywalletDb) globalThis.__mywalletDb = openDb();
  return globalThis.__mywalletDb;
}

export function getSetting(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string) {
  getDb()
    .prepare("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}
