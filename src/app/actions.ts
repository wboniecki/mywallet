"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { COOKIE, SESSION_DAYS, checkPassword, createSessionToken } from "@/lib/auth";
import { backupNow } from "@/lib/backup";
import { BOND_TYPES, BondType, detectBondType } from "@/lib/bonds";
import { getDb } from "@/lib/db";
import { CURRENCIES, parseNumber } from "@/lib/format";
import { refreshMarketData } from "@/lib/jobs";
import { fillMissingTransactionFx, fxForTransaction } from "@/lib/nbp";
import { normalizeQuoteSymbol, toYahooSymbol } from "@/lib/symbols";
import { today } from "@/lib/repo";
import { ImportItem, mapCashOperations, readXtbFile, reconcile, Skipped } from "@/lib/xtb";

export type FormState = { error?: string; ok?: string };

function str(fd: FormData, k: string): string {
  return String(fd.get(k) ?? "").trim();
}

function revalidateAll() {
  revalidatePath("/", "layout");
}

// ---------- logowanie ----------

export async function login(_: FormState, fd: FormData): Promise<FormState> {
  if (!(await checkPassword(str(fd, "password")))) return { error: "Nieprawidłowe hasło." };
  (await cookies()).set(COOKIE, await createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: SESSION_DAYS * 86400,
    path: "/",
  });
  redirect("/");
}

export async function logout() {
  (await cookies()).delete(COOKIE);
  redirect("/login");
}

// ---------- konta ----------

function ensureAccount(name: string): number {
  const db = getDb();
  const row = db.prepare("SELECT id FROM accounts WHERE name = ?").get(name) as { id: number } | undefined;
  if (row) return row.id;
  return Number(db.prepare("INSERT INTO accounts(name) VALUES(?)").run(name).lastInsertRowid);
}

export async function saveAccount(_: FormState, fd: FormData): Promise<FormState> {
  const id = Number(str(fd, "id")) || null;
  const name = str(fd, "name");
  const broker = str(fd, "broker") || null;
  const kind = str(fd, "kind") || "ZWYKLE";
  if (!name) return { error: "Podaj nazwę konta." };
  const db = getDb();
  try {
    if (id) db.prepare("UPDATE accounts SET name = ?, broker = ?, kind = ? WHERE id = ?").run(name, broker, kind, id);
    else db.prepare("INSERT INTO accounts(name, broker, kind) VALUES(?, ?, ?)").run(name, broker, kind);
  } catch {
    return { error: "Konto o tej nazwie już istnieje." };
  }
  revalidateAll();
  return { ok: id ? "Zapisano zmiany." : `Dodano konto „${name}”.` };
}

export async function deleteAccount(fd: FormData) {
  const id = Number(fd.get("id"));
  const db = getDb();
  const used = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?").get(id) as { n: number };
  if (used.n === 0) db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
  revalidateAll();
}

// ---------- instrumenty ----------

function upsertInstrument(fd: FormData, symbol: string): number | string {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM instruments WHERE symbol = ?").get(symbol) as { id: number } | undefined;
  if (existing) return existing.id;
  const kind = str(fd, "inst_kind") || (detectBondType(symbol) ? "BOND" : "STOCK");
  if (!["STOCK", "ETF", "BOND"].includes(kind)) return "Nieznany rodzaj instrumentu.";
  const currency = kind === "BOND" ? "PLN" : str(fd, "inst_currency") || "PLN";
  if (!CURRENCIES.includes(currency)) return "Nieobsługiwana waluta.";
  const bondType = kind === "BOND" ? detectBondType(symbol) : null;
  const quote = kind === "BOND" ? null : str(fd, "inst_quote") ? normalizeQuoteSymbol(str(fd, "inst_quote")) : toYahooSymbol(symbol);
  const nominal = kind === "BOND" ? parseNumber(fd.get("inst_nominal")) ?? 100 : null;
  const name = str(fd, "inst_name") || (bondType ? `Obligacje ${BOND_TYPES[bondType].label}` : null);
  return Number(
    db
      .prepare("INSERT INTO instruments(symbol, name, kind, currency, quote_symbol, bond_type, nominal) VALUES(?,?,?,?,?,?,?)")
      .run(symbol, name, kind, currency, quote, bondType, nominal).lastInsertRowid,
  );
}

export async function saveInstrument(_: FormState, fd: FormData): Promise<FormState> {
  const id = Number(str(fd, "id"));
  const db = getDb();
  const kind = str(fd, "kind");
  const currency = str(fd, "currency") || "PLN";
  const symbol = str(fd, "symbol").toUpperCase();
  if (!symbol) return { error: "Podaj symbol." };
  if (!["STOCK", "ETF", "BOND"].includes(kind)) return { error: "Nieznany rodzaj instrumentu." };
  const bondType = kind === "BOND" ? (str(fd, "bond_type") as BondType) || detectBondType(symbol) : null;
  if (kind === "BOND" && !bondType) return { error: "Wybierz typ obligacji." };
  const nominal = kind === "BOND" ? parseNumber(fd.get("nominal")) ?? 100 : null;
  try {
    db.prepare(
      "UPDATE instruments SET symbol = ?, name = ?, kind = ?, currency = ?, quote_symbol = ?, bond_type = ?, nominal = ? WHERE id = ?",
    ).run(symbol, str(fd, "name") || null, kind, kind === "BOND" ? "PLN" : currency, str(fd, "quote_symbol") ? normalizeQuoteSymbol(str(fd, "quote_symbol")) : null, bondType, nominal, id);
  } catch {
    return { error: "Instrument o tym symbolu już istnieje." };
  }

  // oprocentowanie obligacji: pola rate_1, rate_2, ...
  if (kind === "BOND") {
    const del = db.prepare("DELETE FROM bond_rates WHERE instrument_id = ? AND period_no = ?");
    const ins = db.prepare(
      "INSERT INTO bond_rates(instrument_id, period_no, rate) VALUES(?,?,?) ON CONFLICT(instrument_id, period_no) DO UPDATE SET rate = excluded.rate",
    );
    for (const [k, v] of fd.entries()) {
      const m = k.match(/^rate_(\d+)$/);
      if (!m) continue;
      const r = parseNumber(v);
      if (r === null) del.run(id, Number(m[1]));
      else if (Number.isNaN(r) || r < 0 || r > 50) return { error: `Nieprawidłowe oprocentowanie w okresie ${m[1]}.` };
      else ins.run(id, Number(m[1]), r);
    }
  }
  revalidateAll();
  return { ok: "Zapisano." };
}

export async function deleteInstrument(fd: FormData) {
  const id = Number(fd.get("id"));
  const db = getDb();
  const used = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE instrument_id = ?").get(id) as { n: number };
  if (used.n === 0) db.prepare("DELETE FROM instruments WHERE id = ?").run(id);
  revalidateAll();
  redirect("/instrumenty");
}

export async function savePrice(_: FormState, fd: FormData): Promise<FormState> {
  const id = Number(str(fd, "id"));
  const close = parseNumber(fd.get("close"));
  const date = str(fd, "date") || today();
  if (close === null || Number.isNaN(close) || close <= 0) return { error: "Podaj kurs większy od zera." };
  getDb()
    .prepare(
      "INSERT INTO prices(instrument_id, date, close, source) VALUES(?,?,?,'manual') ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = 'manual'",
    )
    .run(id, date, close);
  revalidateAll();
  return { ok: "Zapisano kurs." };
}

export async function deletePrice(fd: FormData) {
  getDb().prepare("DELETE FROM prices WHERE instrument_id = ? AND date = ?").run(Number(fd.get("id")), String(fd.get("date")));
  revalidateAll();
}

// ---------- transakcje ----------

export async function saveTransaction(_: FormState, fd: FormData): Promise<FormState> {
  const db = getDb();
  const id = Number(str(fd, "id")) || null;
  const type = str(fd, "type");
  if (!["BUY", "SELL", "DIVIDEND"].includes(type)) return { error: "Wybierz rodzaj transakcji." };

  const accountName = str(fd, "account");
  if (!accountName) return { error: "Podaj konto (np. „XTB”, „IKE mBank”, „Obligacje PKO”)." };
  const symbol = str(fd, "symbol").toUpperCase();
  if (!symbol) return { error: "Podaj symbol instrumentu (np. PKN, AAPL.US, EDO0935)." };

  const date = str(fd, "trade_date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Podaj datę transakcji." };

  const quantity = parseNumber(fd.get("quantity")) ?? 0;
  const price = parseNumber(fd.get("price")) ?? 0;
  const fee = parseNumber(fd.get("fee")) ?? 0;
  const amount = parseNumber(fd.get("amount"));
  const tax = parseNumber(fd.get("tax")) ?? 0;
  if ([quantity, price, fee, tax].some(Number.isNaN) || Number.isNaN(amount)) return { error: "Sprawdź liczby: użyj cyfr i przecinka." };
  if (type !== "DIVIDEND" && (quantity <= 0 || price <= 0)) return { error: "Ilość i cena muszą być większe od zera." };
  if (type === "DIVIDEND" && !(amount && amount > 0)) return { error: "Podaj kwotę dywidendy brutto." };
  if (fee < 0 || tax < 0) return { error: "Prowizja i podatek nie mogą być ujemne." };

  const currency = str(fd, "currency") || "PLN";
  if (!CURRENCIES.includes(currency)) return { error: "Nieobsługiwana waluta." };

  const accountId = ensureAccount(accountName);
  const inst = upsertInstrument(fd, symbol);
  if (typeof inst === "string") return { error: inst };

  // oprocentowanie pierwszego okresu obligacji (przy kupnie)
  const rate1 = parseNumber(fd.get("bond_rate"));
  if (rate1 !== null && !Number.isNaN(rate1)) {
    db.prepare("INSERT INTO bond_rates(instrument_id, period_no, rate) VALUES(?,1,?) ON CONFLICT DO NOTHING").run(inst, rate1);
  }

  let fx: { rate: number; date: string } | null = null;
  try {
    fx = await fxForTransaction(currency, date);
  } catch {
    fx = null; // uzupełni zadanie w tle
  }

  const values = [accountId, inst, type, date, quantity, price, fee, type === "DIVIDEND" ? amount : null, tax, currency, fx?.rate ?? null, fx?.date ?? null, str(fd, "note") || null];
  if (id) {
    db.prepare(
      `UPDATE transactions SET account_id=?, instrument_id=?, type=?, trade_date=?, quantity=?, price=?, fee=?, amount=?, tax=?, currency=?, fx_rate=?, fx_date=?, note=? WHERE id=?`,
    ).run(...values, id);
  } else {
    db.prepare(
      `INSERT INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, fee, amount, tax, currency, fx_rate, fx_date, note)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(...values);
  }
  revalidateAll();
  if (str(fd, "next") === "again") return { ok: `Zapisano: ${symbol}, ${date}. Możesz dodać kolejną.` };
  redirect("/transakcje");
}

export async function deleteTransaction(fd: FormData) {
  getDb().prepare("DELETE FROM transactions WHERE id = ?").run(Number(fd.get("id")));
  revalidateAll();
  redirect("/transakcje");
}

// ---------- dane ----------

export async function refreshNow(): Promise<FormState> {
  const r = await refreshMarketData();
  revalidateAll();
  const msg = `Zaktualizowano notowania: ${r.quotes}, uzupełnione kursy walut transakcji: ${r.fxFilled}.`;
  return r.errors.length ? { error: `${msg} Problemy: ${r.errors.join("; ")}` } : { ok: msg };
}

export async function backupAction(): Promise<FormState> {
  try {
    const f = await backupNow();
    revalidateAll();
    return { ok: `Utworzono kopię ${f.split("/").pop()}.` };
  } catch (e) {
    return { error: `Nie udało się utworzyć kopii: ${(e as Error).message}` };
  }
}

// ---------- import XTB ----------

export type ImportPreview = FormState & {
  items?: (ImportItem & { duplicate: boolean; newInstrument: boolean })[];
  skipped?: Skipped[];
  account?: string;
  imported?: number;
  files?: { name: string; currency: string; items: number; mismatches: { symbol: string; imported: number; xtb: number }[] | null }[];
  manualOnAccount?: { symbol: string; count: number }[];
};

export async function previewXtb(_: ImportPreview, fd: FormData): Promise<ImportPreview> {
  const files = fd.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  const account = str(fd, "account");
  const forced = str(fd, "currency"); // "auto" albo konkretna waluta
  if (!files.length) return { error: "Wybierz plik(i) z eksportu XTB (.xlsx)." };
  if (!account) return { error: "Podaj konto, do którego trafią transakcje." };
  const db = getDb();
  const dup = db.prepare("SELECT 1 FROM transactions WHERE external_id = ?");
  const known = db.prepare("SELECT 1 FROM instruments WHERE symbol = ?");
  const all: NonNullable<ImportPreview["items"]> = [];
  const skipped: Skipped[] = [];
  const summary: NonNullable<ImportPreview["files"]> = [];
  for (const file of files) {
    try {
      const x = await readXtbFile(file.name, await file.arrayBuffer());
      const currency = forced && forced !== "auto" ? forced : x.accountCurrency ?? "PLN";
      const { items, skipped: sk } = mapCashOperations(x.rows, currency, x.openLots);
      summary.push({
        name: file.name,
        currency,
        items: items.length,
        mismatches: x.openPositions ? reconcile(items, x.openPositions) : null,
      });
      all.push(...items.map((i) => ({ ...i, duplicate: Boolean(dup.get(i.externalId)), newInstrument: !known.get(i.symbol) })));
      skipped.push(...sk);
    } catch (e) {
      return { error: `Nie udało się odczytać pliku ${file.name}: ${(e as Error).message}` };
    }
  }
  all.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const manualOnAccount = db
    .prepare(
      `SELECT i.symbol, COUNT(*) AS count FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN instruments i ON i.id = t.instrument_id
       WHERE a.name = ? AND t.source = 'manual' GROUP BY i.symbol ORDER BY i.symbol`,
    )
    .all(account) as { symbol: string; count: number }[];
  return { account, items: all, skipped, files: summary, manualOnAccount };
}

export async function commitXtb(_: ImportPreview, fd: FormData): Promise<ImportPreview> {
  const account = str(fd, "account");
  const raw = str(fd, "payload");
  let items: ImportItem[];
  try {
    items = JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error("payload nie jest listą");
  } catch (e) {
    console.error(`[import] niepoprawne dane importu (${raw.length} znaków):`, e);
    return { error: `Nie udało się odczytać danych podglądu (${raw.length} znaków). Pokaż podgląd jeszcze raz i spróbuj ponownie.` };
  }
  if (!account) return { error: "Podaj konto w aplikacji." };
  const db = getDb();
  const accountId = ensureAccount(account);
  let imported = 0;
  db.transaction(() => {
    const findInst = db.prepare("SELECT id FROM instruments WHERE symbol = ?");
    const addInst = db.prepare("INSERT INTO instruments(symbol, name, kind, currency, quote_symbol) VALUES(?, ?, ?, ?, ?)");
    const addTx = db.prepare(
      `INSERT OR IGNORE INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, fee, amount, tax, currency, note, source, external_id)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,'xtb',?)`,
    );
    for (const i of items) {
      let inst = (findInst.get(i.symbol) as { id: number } | undefined)?.id;
      if (!inst) inst = Number(addInst.run(i.symbol, i.name ?? null, i.kind ?? "STOCK", i.instrumentCurrency, i.quoteSymbol).lastInsertRowid);
      const r = addTx.run(accountId, inst, i.type, i.date, i.quantity, i.price, i.fee, i.amount, i.tax, i.currency, i.note, i.externalId);
      imported += r.changes;
    }
  })();
  try {
    await fillMissingTransactionFx();
  } catch {
    /* kursy uzupełni zadanie w tle */
  }
  revalidateAll();
  return { ok: `Zaimportowano ${imported} transakcji na konto „${account}”.`, imported };
}
