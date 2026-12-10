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
  // 4: konta z walutą i saldem gotówki; operacje gotówkowe (wpłaty, odsetki, opłaty) bez instrumentu
  (db) => {
    db.exec(`
      ALTER TABLE accounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'PLN';
      ALTER TABLE accounts ADD COLUMN track_cash INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE transactions_new (
        id INTEGER PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        instrument_id INTEGER REFERENCES instruments(id),
        type TEXT NOT NULL CHECK (type IN ('BUY','SELL','DIVIDEND','DEPOSIT','WITHDRAWAL','INTEREST','FEE','TAX','OTHER')),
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
        cash REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        CHECK (instrument_id IS NOT NULL OR type NOT IN ('BUY','SELL','DIVIDEND'))
      );
      INSERT INTO transactions_new(id, account_id, instrument_id, type, trade_date, quantity, price, fee, amount, tax, currency, fx_rate, fx_date, note, source, external_id, created_at)
        SELECT id, account_id, instrument_id, type, trade_date, quantity, price, fee, amount, tax, currency, fx_rate, fx_date, note, source, external_id, created_at FROM transactions;
      DROP TABLE transactions;
      ALTER TABLE transactions_new RENAME TO transactions;
      CREATE INDEX idx_tx_date ON transactions(trade_date);
      CREATE INDEX idx_tx_account ON transactions(account_id);
    `);

    // Konto z importem XTB w kilku walutach rozdzielamy na konta walutowe: XTB -> XTB_PLN, XTB_USD...
    const accounts = db
      .prepare("SELECT DISTINCT a.id, a.name FROM accounts a JOIN transactions t ON t.account_id = a.id WHERE t.source = 'xtb'")
      .all() as { id: number; name: string }[];
    for (const a of accounts) {
      const currencies = (
        db.prepare("SELECT DISTINCT currency FROM transactions WHERE account_id = ? AND source = 'xtb'").all(a.id) as { currency: string }[]
      ).map((r) => r.currency);
      for (const cur of currencies) {
        const name = a.name.toUpperCase().endsWith(`_${cur}`) ? a.name : `${a.name}_${cur}`;
        let target = (db.prepare("SELECT id FROM accounts WHERE name = ?").get(name) as { id: number } | undefined)?.id;
        if (!target) {
          target = Number(
            db
              .prepare("INSERT INTO accounts(name, broker, kind, currency, track_cash) SELECT ?, COALESCE(broker, 'XTB'), kind, ?, 1 FROM accounts WHERE id = ?")
              .run(name, cur, a.id).lastInsertRowid,
          );
        } else db.prepare("UPDATE accounts SET currency = ?, track_cash = 1 WHERE id = ?").run(cur, target);
        db.prepare("UPDATE transactions SET account_id = ? WHERE account_id = ? AND source = 'xtb' AND currency = ?").run(target, a.id, cur);
      }
      const left = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?").get(a.id) as { n: number };
      if (left.n === 0) db.prepare("DELETE FROM accounts WHERE id = ?").run(a.id);
    }
  },
  // 5: własne portfele: nazwane zestawy pozycji (instrument na konkretnym koncie), bez gotówki
  `
  CREATE TABLE portfolios (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE portfolio_items (
    portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
    PRIMARY KEY (portfolio_id, account_id, instrument_id)
  );
  `,
  // 6: gotówka kont (saldo całego konta) jako składnik własnego portfela
  `
  CREATE TABLE portfolio_cash (
    portfolio_id INTEGER NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    PRIMARY KEY (portfolio_id, account_id)
  );
  `,
  // 7: marża obligacji indeksowanych inflacją (EDO, COI, ROS, ROD) i DOR, do wyliczania kolejnych okresów
  `ALTER TABLE instruments ADD COLUMN bond_margin REAL;`,
  // 8: automatyczne oprocentowanie obligacji: inflacja GUS, stopa referencyjna NBP, źródło stawki
  `
  CREATE TABLE cpi (month TEXT PRIMARY KEY, yoy REAL NOT NULL);
  CREATE TABLE nbp_ref (date TEXT PRIMARY KEY, rate REAL NOT NULL);
  ALTER TABLE bond_rates ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
  ALTER TABLE bond_rates ADD COLUMN note TEXT;
  `,
  // 9: alerty: bieżący stan warunków (do wykrywania przejść) i zdarzenia
  `
  CREATE TABLE alert_state (
    key TEXT PRIMARY KEY,
    instrument_id INTEGER REFERENCES instruments(id) ON DELETE CASCADE,
    active INTEGER NOT NULL,
    message TEXT NOT NULL,
    since TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE alert_events (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    key TEXT NOT NULL,
    instrument_id INTEGER REFERENCES instruments(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX alert_events_date ON alert_events(date);
  `,
  // 10: własne alerty na instrumencie
  `
  CREATE TABLE alert_rules (
    id INTEGER PRIMARY KEY,
    instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    dir TEXT NOT NULL DEFAULT 'below',
    value REAL NOT NULL,
    n INTEGER,
    once INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    triggered_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 11: wyłączenie alertów wbudowanych dla pojedynczego instrumentu
  `
  CREATE TABLE alert_mutes (
    instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    PRIMARY KEY (instrument_id, kind)
  );
  `,
  // 12: terminy raportów i dywidend spółek GPW (strefainwestorow.pl), dopasowanie do instrumentów po tickerze
  `
  CREATE TABLE company_events (
    ticker TEXT NOT NULL,
    isin TEXT,
    kind TEXT NOT NULL,
    date TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (kind, ticker, date, detail)
  );
  CREATE INDEX company_events_date ON company_events(date);
  `,
  // 13: ISIN instrumentu (dla GPW uzupełniany z terminów strefainwestorow.pl albo wpisany ręcznie)
  `ALTER TABLE instruments ADD COLUMN isin TEXT;`,
  // 14: lista obserwowanych (instrumenty śledzone bez pozycji w portfelu: kursy i alerty)
  `ALTER TABLE instruments ADD COLUMN watched INTEGER NOT NULL DEFAULT 0;`,
  // 15: benchmarki (indeksy z Yahoo, inflacja z GUS) i ich historia; alert względem benchmarku
  `
  CREATE TABLE benchmarks (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('yahoo','cpi')),
    symbol TEXT,
    currency TEXT NOT NULL DEFAULT 'PLN',
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE benchmark_prices (
    benchmark_id INTEGER NOT NULL REFERENCES benchmarks(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    close REAL NOT NULL,
    PRIMARY KEY (benchmark_id, date)
  );
  INSERT INTO benchmarks(key, name, kind, symbol, currency, sort) VALUES
    ('wig20', 'WIG20', 'yahoo', 'WIG20.WA', 'PLN', 1),
    ('sp500', 'S&P 500', 'yahoo', '^GSPC', 'USD', 2),
    ('cpi_pl', 'Inflacja PL', 'cpi', NULL, 'PLN', 3);
  ALTER TABLE alert_rules ADD COLUMN bench TEXT;
  `,
  // 16: WIG20.WA w Yahoo nie ma historii; domyślnie ETF Beta WIG20TR (WIG20 z dywidendami, notowany na GPW)
  `
  DELETE FROM benchmark_prices WHERE benchmark_id IN (SELECT id FROM benchmarks WHERE key = 'wig20' AND symbol = 'WIG20.WA');
  UPDATE benchmarks SET symbol = 'ETFBW20TR.WA' WHERE key = 'wig20' AND symbol = 'WIG20.WA';
  UPDATE benchmarks SET name = 'WIG20TR (ETF)' WHERE key = 'wig20' AND symbol = 'ETFBW20TR.WA';
  `,
  // 17: historia notowań bez korekty o splity (np. scalenie AMCR 1:5): pobierz ją od nowa przy najbliższym odświeżeniu
  `
  DELETE FROM settings WHERE key LIKE 'price_history_from:%';
  DELETE FROM benchmark_prices;
  `,
  // 18: z powrotem historia skorygowana o splity (jak w XTB dla pozycji otwartych, np. Dino 10:1) + lista splitów,
  // którą przeliczamy transakcje pozycji zamkniętych przed splitem (np. AMCR 1:5); historia do ponownego pobrania
  `
  CREATE TABLE splits (
    instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    ratio REAL NOT NULL,
    PRIMARY KEY (instrument_id, date)
  );
  DELETE FROM settings WHERE key LIKE 'price_history_from:%';
  DELETE FROM benchmark_prices;
  `,
];

declare global {
  // eslint-disable-next-line no-var
  var __mywalletDb: Database.Database | undefined;
}

/** Uruchamia brakujące migracje (opcjonalnie tylko do wersji `upTo`, np. w testach). */
export function migrate(db: Database.Database, upTo: number = MIGRATIONS.length) {
  const version = db.pragma("user_version", { simple: true }) as number;
  for (let i = version; i < Math.min(upTo, MIGRATIONS.length); i++) {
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

/** Liczba migracji, czyli wersja schematu tej wersji aplikacji. */
export const SCHEMA_VERSION = MIGRATIONS.length;

/** Zamyka połączenie (np. przed podmianą pliku bazy); następne getDb() otworzy bazę od nowa. */
export function closeDb() {
  const db = globalThis.__mywalletDb;
  globalThis.__mywalletDb = undefined;
  db?.close();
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
