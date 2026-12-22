"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { COOKIE, SESSION_DAYS, authEnabled, checkPassword, createSessionToken, verifySessionToken } from "@/lib/auth";
import { backupNow, restoreBackup } from "@/lib/backup";
import { BOND_TYPES, BondType, detectBondType } from "@/lib/bonds";
import { getDb } from "@/lib/db";
import { CURRENCIES, parseNumber } from "@/lib/format";
import { refreshMarketData } from "@/lib/jobs";
import { applyAutoRates } from "@/lib/bondAutoSync";
import { fillMissingTransactionFx, fxForTransaction } from "@/lib/nbp";
import { ISIN_RE, normalizeQuoteSymbol, toYahooSymbol } from "@/lib/symbols";
import { cashEffect, computeCash, isCashType, lowestCashFrom } from "@/lib/portfolio";
import { latestFx, listAccounts, listTransactions, toAccount, toTx, today } from "@/lib/repo";
import { parseBondStatement, statementDate, StatementError, StatementLot } from "@/lib/bondStatement";
import { fetchGpwHistory } from "@/lib/gpwArchive";
import { addDays, PricePoint, Split } from "@/lib/history";
import { fetchYahooHistory } from "@/lib/marketHistory";
import { fetchTiingoHistory, tiingoTicker } from "@/lib/tiingo";
import { adjustRaw, ImportPlan, ImportSource, isImportSource, planImport, SCALE_TOLERANCE, scaleRatio, StoredPrice } from "@/lib/priceImport";
import { cashSum, ImportItem, mapCashOperations, readXtbFile, reconcile, Skipped } from "@/lib/xtb";

export type FormState = { error?: string; ok?: string };

function str(fd: FormData, k: string): string {
  return String(fd.get(k) ?? "").trim();
}

/** Każda akcja (poza logowaniem) sprawdza sesję sama, bo żądania akcji omijają middleware. */
async function requireAuth() {
  if (!authEnabled()) return;
  if (!(await verifySessionToken((await cookies()).get(COOKIE)?.value))) redirect("/login");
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
  await requireAuth();
  (await cookies()).delete(COOKIE);
  redirect("/login");
}

// ---------- konta ----------

function ensureAccount(name: string, opts?: { currency: string; trackCash: boolean; broker?: string }): number {
  const db = getDb();
  const row = db.prepare("SELECT id FROM accounts WHERE name = ?").get(name) as { id: number } | undefined;
  if (row) return row.id;
  return Number(
    db
      .prepare("INSERT INTO accounts(name, broker, currency, track_cash) VALUES(?, ?, ?, ?)")
      .run(name, opts?.broker ?? null, opts?.currency ?? "PLN", opts?.trackCash ? 1 : 0).lastInsertRowid,
  );
}

export async function saveAccount(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const id = Number(str(fd, "id")) || null;
  const name = str(fd, "name");
  const broker = str(fd, "broker") || null;
  const kind = str(fd, "kind") || "ZWYKLE";
  const currency = str(fd, "currency") || "PLN";
  // konto gotówkowe zawsze śledzi saldo
  const trackCash = fd.get("track_cash") || kind === "GOTOWKA" ? 1 : 0;
  if (!name) return { error: "Podaj nazwę konta." };
  if (!CURRENCIES.includes(currency)) return { error: "Nieobsługiwana waluta." };
  const opening = parseNumber(fd.get("opening_balance"));
  if (opening !== null && Number.isNaN(opening)) return { error: "Sprawdź saldo: użyj cyfr i przecinka." };
  const db = getDb();
  let newId: number | null = null;
  try {
    if (id)
      db.prepare("UPDATE accounts SET name = ?, broker = ?, kind = ?, currency = ?, track_cash = ? WHERE id = ?").run(name, broker, kind, currency, trackCash, id);
    else
      newId = Number(
        db.prepare("INSERT INTO accounts(name, broker, kind, currency, track_cash) VALUES(?, ?, ?, ?, ?)").run(name, broker, kind, currency, trackCash)
          .lastInsertRowid,
      );
  } catch {
    return { error: "Konto o tej nazwie już istnieje." };
  }
  if (newId && opening && trackCash) insertBalanceCorrection(newId, today(), opening, currency, "saldo początkowe");
  revalidateAll();
  return { ok: id ? "Zapisano zmiany." : `Dodano konto „${name}”.` };
}

function insertBalanceCorrection(accountId: number, date: string, diff: number, currency: string, note: string) {
  const amount = Math.round(diff * 100) / 100;
  getDb()
    .prepare("INSERT INTO transactions(account_id, instrument_id, type, trade_date, amount, cash, currency, note) VALUES(?, NULL, 'OTHER', ?, ?, ?, ?, ?)")
    .run(accountId, date, amount, amount, currency, note);
}

/** Ustawia saldo gotówki konta na dany dzień: zapisuje korektę o różnicę (historia salda zostaje). */
export async function setAccountBalance(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const accountId = Number(str(fd, "account_id"));
  const date = str(fd, "date");
  const target = parseNumber(fd.get("balance"));
  const acc = listAccounts().find((a) => a.id === accountId);
  if (!acc) return { error: "Wybierz konto." };
  if (!acc.track_cash) return { error: "To konto nie śledzi wolnych środków. Włącz to w ustawieniach konta." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Podaj datę." };
  if (target === null || Number.isNaN(target)) return { error: "Podaj saldo (cyfry i przecinek)." };
  const fxNow = new Map([...latestFx()].map(([c, v]) => [c, v.rate]));
  const upTo = listTransactions()
    .map(toTx)
    .filter((t) => t.accountId === accountId && t.date <= date);
  const current = computeCash(upTo, [toAccount(acc)], fxNow)[0]?.balance ?? 0;
  const diff = Math.round((target - current) * 100) / 100;
  const m = (n: number) => n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Math.abs(diff) < 0.005) return { ok: `Saldo na ${date} już wynosi ${m(target)} ${acc.currency}.` };
  insertBalanceCorrection(accountId, date, diff, acc.currency, `korekta salda do ${m(target)} ${acc.currency}`);
  revalidateAll();
  return { ok: `Ustawiono saldo na ${date}: ${m(target)} ${acc.currency} (korekta ${diff > 0 ? "+" : ""}${m(diff)}).` };
}

export async function deleteAccount(fd: FormData) {
  await requireAuth();
  const id = Number(fd.get("id"));
  const db = getDb();
  const used = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?").get(id) as { n: number };
  if (used.n === 0) db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
  revalidateAll();
  redirect("/konta");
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
  await requireAuth();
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
  const isin = kind === "BOND" ? null : str(fd, "isin").toUpperCase() || null;
  if (isin && !ISIN_RE.test(isin)) return { error: "ISIN ma 12 znaków, np. PLPKN0000018." };
  try {
    db.prepare(
      "UPDATE instruments SET symbol = ?, name = ?, kind = ?, currency = ?, quote_symbol = ?, bond_type = ?, nominal = ? WHERE id = ?",
    ).run(symbol, str(fd, "name") || null, kind, kind === "BOND" ? "PLN" : currency, str(fd, "quote_symbol") ? normalizeQuoteSymbol(str(fd, "quote_symbol")) : null, bondType, nominal, id);
    db.prepare("UPDATE instruments SET isin = ? WHERE id = ?").run(isin, id);
  } catch {
    return { error: "Instrument o tym symbolu już istnieje." };
  }

  // oprocentowanie obligacji: pola rate_1, rate_2, ... oraz marża
  if (kind === "BOND") {
    const margin = parseNumber(fd.get("bond_margin"));
    if (margin !== null && (Number.isNaN(margin) || margin < 0 || margin > 10)) return { error: "Nieprawidłowa marża." };
    db.prepare("UPDATE instruments SET bond_margin = ? WHERE id = ?").run(margin, id);
    // puste pole kasuje tylko stawkę wpisaną ręcznie; stawki wyliczone automatycznie są pokazywane jako podpowiedź
    const del = db.prepare("DELETE FROM bond_rates WHERE instrument_id = ? AND period_no = ? AND source = 'manual'");
    const ins = db.prepare(
      "INSERT INTO bond_rates(instrument_id, period_no, rate, source, note) VALUES(?,?,?,'manual',NULL) ON CONFLICT(instrument_id, period_no) DO UPDATE SET rate = excluded.rate, source = 'manual', note = NULL",
    );
    for (const [k, v] of fd.entries()) {
      const m = k.match(/^rate_(\d+)$/);
      if (!m) continue;
      const r = parseNumber(v);
      if (r === null) del.run(id, Number(m[1]));
      else if (Number.isNaN(r) || r < 0 || r > 50) return { error: `Nieprawidłowe oprocentowanie w okresie ${m[1]}.` };
      else ins.run(id, Number(m[1]), r);
    }
    // wyliczenia z inflacji / stopy NBP od nowa (np. po zmianie marży)
    db.prepare("DELETE FROM bond_rates WHERE instrument_id = ? AND source = 'auto'").run(id);
    applyAutoRates();
  }
  revalidateAll();
  return { ok: "Zapisano." };
}

/** Usuwa instrument bez transakcji (kursy, alerty i portfele kaskadowo) i znacznik pobranej historii, bo id może zostać użyte ponownie. */
function dropInstrument(id: number) {
  const db = getDb();
  db.prepare("DELETE FROM instruments WHERE id = ?").run(id);
  db.prepare("DELETE FROM settings WHERE key = ?").run(`price_history_from:${id}`);
}

export async function deleteInstrument(fd: FormData) {
  await requireAuth();
  const id = Number(fd.get("id"));
  const db = getDb();
  const used = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE instrument_id = ?").get(id) as { n: number };
  if (used.n === 0) dropInstrument(id);
  revalidateAll();
  redirect("/instrumenty");
}

export async function savePrice(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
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
  await requireAuth();
  getDb().prepare("DELETE FROM prices WHERE instrument_id = ? AND date = ?").run(Number(fd.get("id")), String(fd.get("date")));
  revalidateAll();
}

// ---------- transakcje ----------

export async function saveTransaction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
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

  // kupno na koncie ze śledzeniem gotówki: środki muszą wystarczyć (opcjonalnie z wpłatą dodaną razem z zakupem)
  const cost = Math.round((quantity * price + fee) * 100) / 100;
  const withDeposit = type === "BUY" && !id && fd.get("add_deposit") === "1";
  const accRow = listAccounts().find((a) => a.id === accountId);
  if (type === "BUY" && accRow?.track_cash) {
    const others = listTransactions().map(toTx).filter((t) => t.id !== id);
    const draft = { id: Number.MAX_SAFE_INTEGER, accountId, instrumentId: inst, type: "BUY" as const, date, quantity, price, fee, amount: null, tax: 0, currency, fxRate: null };
    const dep = { ...draft, id: Number.MAX_SAFE_INTEGER - 1, instrumentId: null, type: "DEPOSIT" as const, quantity: 0, price: 0, fee: 0, amount: cost };
    const fxNow = new Map([...latestFx()].map(([c, v]) => [c, v.rate]));
    const check = lowestCashFrom([...others, ...(withDeposit ? [dep] : []), draft], toAccount(accRow), fxNow, date);
    if (check.lowest < -0.005) {
      const m = (n: number) => n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const later = check.date !== date ? ` Po tym zakupie saldo spadłoby do ${m(check.lowest)} ${accRow.currency} w dniu ${check.date}.` : "";
      return {
        error: `Za mało środków na koncie „${accRow.name}”: przed ${date} było ${m(check.before)} ${accRow.currency}, zakup kosztuje ${m(cost)} ${currency}.${later} Zaznacz „Dodaj wpłatę na ten zakup” albo dodaj wpłatę na stronie konta.`,
      };
    }
  }

  const values = [accountId, inst, type, date, quantity, price, fee, type === "DIVIDEND" ? amount : null, tax, currency, fx?.rate ?? null, fx?.date ?? null, str(fd, "note") || null];
  if (withDeposit) {
    db.prepare("INSERT INTO transactions(account_id, instrument_id, type, trade_date, amount, currency, note) VALUES(?, NULL, 'DEPOSIT', ?, ?, ?, ?)").run(
      accountId,
      date,
      cost,
      currency,
      `wpłata na zakup ${symbol}`,
    );
  }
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
  await requireAuth();
  getDb().prepare("DELETE FROM transactions WHERE id = ?").run(Number(fd.get("id")));
  revalidateAll();
  redirect("/transakcje");
}

export async function saveCashOperation(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const db = getDb();
  const id = Number(str(fd, "id")) || null;
  const accountId = Number(str(fd, "account_id"));
  const type = str(fd, "type");
  const date = str(fd, "trade_date");
  const amount = parseNumber(fd.get("amount"));
  const account = db.prepare("SELECT id, currency FROM accounts WHERE id = ?").get(accountId) as { id: number; currency: string } | undefined;
  if (!account) return { error: "Wybierz konto." };
  if (!isCashType(type)) return { error: "Wybierz rodzaj operacji." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Podaj datę." };
  if (amount === null || Number.isNaN(amount) || amount === 0) return { error: "Podaj kwotę." };
  if (type !== "OTHER" && amount < 0) return { error: "Podaj kwotę bez minusa, kierunek wynika z rodzaju operacji." };
  const note = str(fd, "note") || null;
  const cash = cashEffect({ type, amount, quantity: 0, price: 0, fee: 0, tax: 0 } as Parameters<typeof cashEffect>[0]);
  if (id) {
    db.prepare("UPDATE transactions SET account_id=?, type=?, trade_date=?, amount=?, cash=?, currency=?, note=? WHERE id=? AND instrument_id IS NULL").run(
      accountId, type, date, amount, cash, account.currency, note, id,
    );
  } else {
    db.prepare(
      "INSERT INTO transactions(account_id, instrument_id, type, trade_date, amount, cash, currency, note) VALUES(?, NULL, ?, ?, ?, ?, ?, ?)",
    ).run(accountId, type, date, amount, cash, account.currency, note);
  }
  revalidateAll();
  return { ok: id ? "Zapisano zmiany." : "Dodano operację." };
}

// ---------- dane ----------

export async function refreshNow(): Promise<FormState> {
  await requireAuth();
  const r = await refreshMarketData();
  revalidateAll();
  const msg = `Zaktualizowano notowania: ${r.quotes}, uzupełnione kursy walut transakcji: ${r.fxFilled}, zapisane punkty historii: ${r.historyPoints ?? 0}.`;
  return r.errors.length ? { error: `${msg} Problemy: ${r.errors.join("; ")}` } : { ok: msg };
}

/** Usuwa operacje z importu XTB z wybranego konta (instrumenty, kursy i ręczne wpisy zostają). */
export async function deleteImported(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const accountId = Number(str(fd, "account_id"));
  const db = getDb();
  const acc = db.prepare("SELECT name FROM accounts WHERE id = ?").get(accountId) as { name: string } | undefined;
  if (!acc) return { error: "Wybierz konto." };
  if (str(fd, "confirm").toUpperCase() !== acc.name.toUpperCase()) return { error: `Wpisz nazwę konta „${acc.name}”, żeby potwierdzić.` };
  let file: string;
  try {
    file = await backupNow("przed-usunieciem-importu");
  } catch (e) {
    return { error: `Nie udało się zrobić kopii, nic nie usunięto: ${(e as Error).message}` };
  }
  const r = db.prepare("DELETE FROM transactions WHERE account_id = ? AND source = 'xtb'").run(accountId);
  revalidateAll();
  return { ok: `Usunięto ${r.changes} operacji z importu z konta „${acc.name}”. Kopia przed zmianą: ${file.split("/").pop()}.` };
}

/** Czyści całą bazę (tylko gdy ALLOW_DB_RESET=true, np. w kontenerze testowym). */
export async function resetDatabase(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  if (process.env.ALLOW_DB_RESET !== "true") return { error: "Czyszczenie bazy jest wyłączone (ALLOW_DB_RESET)." };
  if (str(fd, "confirm").toUpperCase() !== "WYCZYŚĆ") return { error: "Wpisz WYCZYŚĆ, żeby potwierdzić." };
  let file: string;
  try {
    file = await backupNow("przed-czyszczeniem");
  } catch (e) {
    return { error: `Nie udało się zrobić kopii, nic nie usunięto: ${(e as Error).message}` };
  }
  const { clearPortfolioData } = await import("@/lib/demo");
  const db = getDb();
  db.transaction(() => clearPortfolioData(db))();
  revalidateAll();
  return { ok: `Baza wyczyszczona. Kopia przed zmianą: ${file.split("/").pop()}.` };
}

/**
 * Czyści bazę i wczytuje fikcyjny portfel demo (tylko gdy ALLOW_DB_RESET=true).
 * Ceny transakcji to zamknięcia z Yahoo, kursy walut z NBP; przy braku danych przybliżenia z kodu.
 */
export async function loadDemoAction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  if (process.env.ALLOW_DB_RESET !== "true") return { error: "Dane demo można wczytać tylko na kontenerze testowym (ALLOW_DB_RESET)." };
  if (str(fd, "confirm").toUpperCase() !== "DEMO") return { error: "Wpisz DEMO, żeby potwierdzić." };
  const { DEMO_START, clearPortfolioData, demoMarket, demoQuoteSymbols, loadDemo } = await import("@/lib/demo");
  const { fetchYahooHistory } = await import("@/lib/marketHistory");
  const { fetchNbpRange } = await import("@/lib/nbp");
  const { addDays } = await import("@/lib/history");
  const from = addDays(DEMO_START, -31);
  const now = today();

  // najpierw pobieramy dane rynkowe, dopiero potem ruszamy bazę
  const prices = new Map<string, { date: string; close: number }[]>();
  for (const q of demoQuoteSymbols()) {
    try {
      const h = await fetchYahooHistory(q, from);
      if (h?.points.length) prices.set(q, h.points);
    } catch {
      // brak danych: loadDemo użyje przybliżeń
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  const fx = new Map<string, { date: string; close: number }[]>();
  for (const c of ["USD", "EUR"]) {
    const pts: { date: string; close: number }[] = [];
    try {
      for (let d = from; d <= now; d = addDays(d, 361)) {
        const to = addDays(d, 360) < now ? addDays(d, 360) : now;
        for (const r of await fetchNbpRange(c, d, to)) pts.push({ date: r.effectiveDate, close: r.mid });
      }
      if (pts.length) fx.set(c, pts);
    } catch {
      // jw.
    }
  }

  let file: string;
  try {
    file = await backupNow("przed-demo");
  } catch (e) {
    return { error: `Nie udało się zrobić kopii, nic nie zmieniono: ${(e as Error).message}` };
  }
  const db = getDb();
  const market = demoMarket(prices, fx);
  const summary = db.transaction(() => {
    clearPortfolioData(db);
    const s = loadDemo(db, market, now);
    // pobrana historia od razu trafia do bazy, więc wykresy są gotowe bez czekania na odświeżenie
    const insP = db.prepare("INSERT OR REPLACE INTO prices(instrument_id, date, close, source) VALUES(?, ?, ?, 'yahoo')");
    const insS = db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)");
    for (const r of db.prepare("SELECT id, quote_symbol FROM instruments WHERE quote_symbol IS NOT NULL").all() as { id: number; quote_symbol: string }[]) {
      const pts = prices.get(r.quote_symbol);
      if (!pts) continue;
      for (const p of pts) insP.run(r.id, p.date, p.close);
      insS.run(`price_history_from:${r.id}`, from);
    }
    const insF = db.prepare("INSERT OR REPLACE INTO fx_rates(currency, date, rate) VALUES(?, ?, ?)");
    for (const [c, pts] of fx) {
      for (const p of pts) insF.run(c, p.date, p.close);
      insS.run(`fx_history_from:${c}`, from);
    }
    return s;
  })();
  // bieżące kursy, benchmarki, oprocentowanie obligacji i alerty dociągną się w tle
  void refreshMarketData().catch((e) => console.error("[mywallet] odświeżenie po wczytaniu demo nie powiodło się", e));
  revalidateAll();
  const approx = summary.fallbacks.length ? ` Bez danych z sieci, ceny przybliżone dla: ${summary.fallbacks.join(", ")}.` : "";
  return {
    ok: `Wczytano dane demo: ${summary.accounts} kont, ${summary.instruments} instrumentów, ${summary.transactions} operacji, ${summary.portfolios} portfele. Kursy, benchmarki i alerty odświeżają się w tle (ok. minuty). Kopia przed zmianą: ${file.split("/").pop()}.${approx}`,
  };
}

/** Przywraca bazę z wybranej kopii (na każdym kontenerze); bieżący stan trafia najpierw do kopii. */
export async function restoreBackupAction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  if (str(fd, "confirm").toUpperCase() !== "PRZYWRÓĆ") return { error: "Wpisz PRZYWRÓĆ, żeby potwierdzić." };
  const name = str(fd, "name");
  try {
    const safety = await restoreBackup(name);
    revalidateAll();
    return { ok: `Przywrócono bazę z kopii ${name}. Stan sprzed przywrócenia jest w kopii ${safety}.` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function backupAction(): Promise<FormState> {
  await requireAuth();
  try {
    const f = await backupNow();
    revalidateAll();
    return { ok: `Utworzono kopię ${f.split("/").pop()}.` };
  } catch (e) {
    return { error: `Nie udało się utworzyć kopii: ${(e as Error).message}` };
  }
}

// ---------- import XTB ----------

export type ImportFileSummary = {
  name: string;
  account: string;
  currency: string;
  items: number;
  mismatches: { symbol: string; imported: number; xtb: number }[] | null;
  /** saldo gotówki wg wiersza Total w pliku i suma operacji odczytanych z pliku */
  cashXtb: number | null;
  cashFile: number;
  /** saldo konta w aplikacji po imporcie (istniejące operacje + nowe) */
  cashAfter: number;
  /** raport obejmuje całą historię rachunku (wtedy saldo po imporcie powinno równać się saldu XTB) */
  fullHistory: boolean;
};

export type ImportPreview = FormState & {
  items?: (ImportItem & { account: string; duplicate: boolean; newInstrument: boolean })[];
  skipped?: Skipped[];
  prefix?: string;
  imported?: number;
  files?: ImportFileSummary[];
  manualOnAccount?: { account: string; symbol: string; count: number }[];
};

function accountCurrencyConflict(name: string, currency: string): string | null {
  const row = getDb().prepare("SELECT currency FROM accounts WHERE name = ?").get(name) as { currency: string } | undefined;
  return row && row.currency !== currency ? `Konto „${name}” ma walutę ${row.currency}, a plik jest z rachunku ${currency}.` : null;
}

export async function previewXtb(_: ImportPreview, fd: FormData): Promise<ImportPreview> {
  await requireAuth();
  const files = fd.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  const prefix = str(fd, "account");
  const forced = str(fd, "currency"); // "auto" albo konkretna waluta
  if (!files.length) return { error: "Wybierz plik(i) z eksportu XTB (.xlsx)." };
  if (!prefix) return { error: "Podaj nazwę konta (np. XTB)." };
  const db = getDb();
  const dup = db.prepare("SELECT 1 FROM transactions WHERE external_id = ?");
  const known = db.prepare("SELECT quote_symbol FROM instruments WHERE symbol = ?");
  const accounts = listAccounts();
  const txs = listTransactions().map(toTx);
  const fxNow = new Map(
    (db.prepare("SELECT currency, rate FROM fx_rates f WHERE date = (SELECT MAX(date) FROM fx_rates g WHERE g.currency = f.currency)").all() as {
      currency: string;
      rate: number;
    }[]).map((r) => [r.currency, r.rate]),
  );
  const all: NonNullable<ImportPreview["items"]> = [];
  const skipped: Skipped[] = [];
  const summary: ImportFileSummary[] = [];
  for (const file of files) {
    try {
      const x = await readXtbFile(file.name, await file.arrayBuffer());
      const currency = forced && forced !== "auto" ? forced : x.accountCurrency ?? "PLN";
      const account = prefix.toUpperCase().endsWith(`_${currency}`) ? prefix : `${prefix}_${currency}`;
      const conflict = accountCurrencyConflict(account, currency);
      if (conflict) return { error: conflict };
      const { items, skipped: sk } = mapCashOperations(x.rows, currency, x.openLots);
      const marked = items.map((i) => {
        // zapisany instrument zostaje bez zmian: pokazujemy jego symbol notowań, nie ten z pliku
        const inst = i.symbol ? (known.get(i.symbol) as { quote_symbol: string | null } | undefined) : undefined;
        return {
          ...i,
          account,
          quoteSymbol: inst ? inst.quote_symbol ?? "" : i.quoteSymbol,
          duplicate: Boolean(dup.get(i.externalId)),
          newInstrument: Boolean(i.symbol) && !inst,
        };
      });
      const acc = accounts.find((a) => a.name === account);
      const before = acc ? computeCash(txs, [{ ...toAccount(acc), trackCash: true }], fxNow)[0].balance : 0;
      summary.push({
        name: file.name,
        account,
        currency,
        items: items.length,
        mismatches: x.openPositions ? reconcile(items, x.openPositions) : null,
        cashXtb: x.cashTotal,
        cashFile: cashSum(items),
        cashAfter: Math.round((before + cashSum(marked.filter((i) => !i.duplicate))) * 100) / 100,
        fullHistory: Boolean(x.dateFrom && x.dateFrom <= "2010-01-01"),
      });
      all.push(...marked);
      skipped.push(...sk);
    } catch (e) {
      return { error: `Nie udało się odczytać pliku ${file.name}: ${(e as Error).message}` };
    }
  }
  all.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const names = [...new Set(summary.map((f) => f.account))];
  const manualOnAccount = db
    .prepare(
      `SELECT a.name AS account, i.symbol, COUNT(*) AS count FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN instruments i ON i.id = t.instrument_id
       WHERE a.name IN (${names.map(() => "?").join(",")}) AND t.source = 'manual' GROUP BY a.name, i.symbol ORDER BY a.name, i.symbol`,
    )
    .all(...names) as { account: string; symbol: string; count: number }[];
  return { prefix, items: all, skipped, files: summary, manualOnAccount };
}

export async function commitXtb(_: ImportPreview, fd: FormData): Promise<ImportPreview> {
  await requireAuth();
  const raw = str(fd, "payload");
  let items: (ImportItem & { account: string })[];
  try {
    items = JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error("payload nie jest listą");
  } catch (e) {
    console.error(`[import] niepoprawne dane importu (${raw.length} znaków):`, e);
    return { error: `Nie udało się odczytać danych podglądu (${raw.length} znaków). Pokaż podgląd jeszcze raz i spróbuj ponownie.` };
  }
  if (items.some((i) => !i.account)) return { error: "Brak konta przy operacjach. Pokaż podgląd jeszcze raz." };
  for (const name of new Set(items.map((i) => i.account))) {
    const conflict = accountCurrencyConflict(name, items.find((i) => i.account === name)!.currency);
    if (conflict) return { error: conflict };
  }
  const db = getDb();
  const perAccount = new Map<string, number>();
  db.transaction(() => {
    const findInst = db.prepare("SELECT id FROM instruments WHERE symbol = ?");
    const addInst = db.prepare("INSERT INTO instruments(symbol, name, kind, currency, quote_symbol) VALUES(?, ?, ?, ?, ?)");
    const addTx = db.prepare(
      `INSERT OR IGNORE INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, fee, amount, tax, currency, note, source, external_id, cash)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,'xtb',?,?)`,
    );
    const accIds = new Map<string, number>();
    for (const i of items) {
      let accountId = accIds.get(i.account);
      if (!accountId) {
        accountId = ensureAccount(i.account, { currency: i.currency, trackCash: true, broker: "XTB" });
        db.prepare("UPDATE accounts SET track_cash = 1 WHERE id = ?").run(accountId);
        accIds.set(i.account, accountId);
      }
      let inst: number | null = null;
      if (!isCashType(i.type)) {
        inst = (findInst.get(i.symbol) as { id: number } | undefined)?.id ?? null;
        // istniejący instrument (np. z poprawionym ręcznie symbolem Yahoo) zostaje bez zmian
        if (!inst) inst = Number(addInst.run(i.symbol, i.name ?? null, i.kind ?? "STOCK", i.instrumentCurrency, i.quoteSymbol).lastInsertRowid);
      }
      const r = addTx.run(accountId, inst, i.type, i.date, i.quantity, i.price, i.fee, i.amount, i.tax, i.currency, i.note, i.externalId, i.cash ?? null);
      perAccount.set(i.account, (perAccount.get(i.account) ?? 0) + r.changes);
    }
  })();
  try {
    await fillMissingTransactionFx();
  } catch {
    /* kursy uzupełni zadanie w tle */
  }
  revalidateAll();
  const imported = [...perAccount.values()].reduce((a, b) => a + b, 0);
  const detail = [...perAccount].map(([a, n]) => `${a}: ${n}`).join(", ");
  return { ok: `Zaimportowano ${imported} operacji (${detail}).`, imported };
}

// ---------- własne portfele ----------

export async function savePortfolio(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const id = Number(str(fd, "id")) || null;
  const name = str(fd, "name");
  if (!name) return { error: "Podaj nazwę portfela." };
  const db = getDb();
  let newId: number | null = null;
  try {
    if (id) db.prepare("UPDATE portfolios SET name = ? WHERE id = ?").run(name, id);
    else newId = Number(db.prepare("INSERT INTO portfolios(name) VALUES(?)").run(name).lastInsertRowid);
  } catch {
    return { error: "Portfel o tej nazwie już istnieje." };
  }
  revalidateAll();
  if (newId) redirect(`/portfele/${newId}`);
  return { ok: "Zapisano nazwę." };
}

export async function deletePortfolio(fd: FormData) {
  await requireAuth();
  getDb().prepare("DELETE FROM portfolios WHERE id = ?").run(Number(fd.get("id")));
  revalidateAll();
  redirect("/portfele");
}

function parsePairs(fd: FormData, field: string): [number, number][] {
  return fd
    .getAll(field)
    .map((v) => String(v).split(":").map(Number))
    .filter((p): p is [number, number] => p.length === 2 && p.every((n) => Number.isInteger(n) && n > 0));
}

/** Zapisuje pełny skład portfela (zaznaczone pozycje "konto:instrument"). */
export async function savePortfolioItems(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const id = Number(str(fd, "id"));
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM portfolios WHERE id = ?").get(id)) return { error: "Nie ma takiego portfela." };
  const items = parsePairs(fd, "item");
  const cash = fd.getAll("cash").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  db.transaction(() => {
    db.prepare("DELETE FROM portfolio_items WHERE portfolio_id = ?").run(id);
    const ins = db.prepare("INSERT OR IGNORE INTO portfolio_items(portfolio_id, account_id, instrument_id) VALUES(?, ?, ?)");
    for (const [acc, inst] of items) ins.run(id, acc, inst);
    db.prepare("DELETE FROM portfolio_cash WHERE portfolio_id = ?").run(id);
    const insCash = db.prepare("INSERT OR IGNORE INTO portfolio_cash(portfolio_id, account_id) VALUES(?, ?)");
    for (const acc of cash) insCash.run(id, acc);
  })();
  revalidateAll();
  return { ok: `Zapisano skład portfela (${items.length} poz.${cash.length ? `, gotówka z ${cash.length} kont` : ""}).` };
}

/** Zapisuje przynależność pozycji jednego instrumentu do portfeli (zaznaczone "portfel:konto"). */
export async function saveInstrumentPortfolios(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const instrumentId = Number(str(fd, "instrument_id"));
  const pairs = parsePairs(fd, "item");
  const db = getDb();
  db.transaction(() => {
    // tylko konta pokazane w formularzu; przypisania na innych kontach zostają
    const del = db.prepare("DELETE FROM portfolio_items WHERE instrument_id = ? AND account_id = ?");
    for (const acc of fd.getAll("scope").map(Number)) del.run(instrumentId, acc);
    const ins = db.prepare("INSERT OR IGNORE INTO portfolio_items(portfolio_id, account_id, instrument_id) VALUES(?, ?, ?)");
    for (const [pid, acc] of pairs) ins.run(pid, acc, instrumentId);
  })();
  revalidateAll();
  return { ok: "Zapisano." };
}

// ---------- obligacje z wyciągu ----------

/** Tekst z PDF (wyciąg z banku), strona po stronie. */
async function pdfText(buf: ArrayBuffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

export type BondPreview = FormState & {
  account?: string;
  /** dzień, na który bank podał wartość obligacji */
  asOf?: string | null;
  lots?: (StatementLot & { duplicate: boolean })[];
  errors?: StatementError[];
  imported?: number;
};

const bondExternalId = (account: string, l: { series: string; purchaseDate: string }) => `wyciag:${account}:${l.series}:${l.purchaseDate}`;

export async function previewBonds(_: BondPreview, fd: FormData): Promise<BondPreview> {
  await requireAuth();
  const account = str(fd, "account");
  let text = String(fd.get("text") ?? "");
  const file = fd.get("file");
  if (file instanceof File && file.size > 0) {
    try {
      text = await pdfText(await file.arrayBuffer());
    } catch (e) {
      return { error: `Nie udało się odczytać PDF ${file.name}: ${(e as Error).message}` };
    }
  }
  if (!account) return { error: "Podaj nazwę konta, np. Obligacje Pekao." };
  if (!text.trim()) return { error: "Wybierz plik PDF z wyciągiem albo wklej jego tekst." };
  const { lots, errors } = parseBondStatement(text);
  if (!lots.length && !errors.length) return { error: "Nie znalazłem żadnej serii obligacji (np. EDO0335, COI1128) w tekście." };
  const db = getDb();
  const dupId = db.prepare("SELECT 1 FROM transactions WHERE external_id = ?");
  // ręcznie wpisany zakup tej samej serii w tym samym dniu na tym koncie też traktujemy jako duplikat
  const dupManual = db.prepare(
    `SELECT 1 FROM transactions t JOIN accounts a ON a.id = t.account_id JOIN instruments i ON i.id = t.instrument_id
     WHERE a.name = ? AND i.symbol = ? AND t.trade_date = ? AND t.type = 'BUY'`,
  );
  return {
    account,
    asOf: statementDate(text),
    errors,
    lots: lots.map((l) => ({
      ...l,
      duplicate: Boolean(dupId.get(bondExternalId(account, l)) || dupManual.get(account, l.series, l.purchaseDate)),
    })),
  };
}

export async function commitBonds(_: BondPreview, fd: FormData): Promise<BondPreview> {
  await requireAuth();
  const account = str(fd, "account");
  const asOf = str(fd, "as_of");
  const saveValues = str(fd, "save_values") === "1" && /^\d{4}-\d{2}-\d{2}$/.test(asOf);
  let lots: StatementLot[];
  try {
    lots = JSON.parse(str(fd, "payload"));
    if (!Array.isArray(lots)) throw new Error();
  } catch {
    return { error: "Nie udało się odczytać podglądu. Pokaż podgląd jeszcze raz." };
  }
  if (!account) return { error: "Brak nazwy konta." };
  // wycena dotyczy wszystkich serii z wyciągu, także już zapisanych wcześniej
  let allLots: StatementLot[] = lots;
  try {
    const all = JSON.parse(str(fd, "all") || "[]");
    if (Array.isArray(all) && all.length) allLots = all;
  } catch {
    /* zostaje lista nowych partii */
  }
  let priced = 0;
  let deposits = 0;
  const db = getDb();
  const existing = db.prepare("SELECT currency FROM accounts WHERE name = ?").get(account) as { currency: string } | undefined;
  if (existing && existing.currency !== "PLN") return { error: `Konto „${account}” ma walutę ${existing.currency}, obligacje są w PLN.` };
  let imported = 0;
  db.transaction(() => {
    const accountId = ensureAccount(account, { currency: "PLN", trackCash: true });
    if (!existing) db.prepare("UPDATE accounts SET kind = 'OBLIGACJE' WHERE id = ?").run(accountId);
    db.prepare("UPDATE accounts SET track_cash = 1 WHERE id = ?").run(accountId);
    const findInst = db.prepare("SELECT id FROM instruments WHERE symbol = ?");
    const addInst = db.prepare("INSERT INTO instruments(symbol, name, kind, currency, quote_symbol, bond_type, nominal) VALUES(?, ?, 'BOND', 'PLN', NULL, ?, 100)");
    const addTx = db.prepare(
      `INSERT OR IGNORE INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, fee, currency, note, source, external_id)
       VALUES(?, ?, 'BUY', ?, ?, 100, 0, 'PLN', ?, 'wyciąg', ?)`,
    );
    for (const l of lots) {
      if (!(l.type in BOND_TYPES) || !(l.quantity > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(l.purchaseDate)) continue;
      let inst = (findInst.get(l.series) as { id: number } | undefined)?.id;
      if (!inst) inst = Number(addInst.run(l.series, `Obligacje ${BOND_TYPES[l.type].label}`, l.type).lastInsertRowid);
      imported += addTx.run(accountId, inst, l.purchaseDate, l.quantity, `z wyciągu, wykup ${l.maturity}`, bondExternalId(account, l)).changes;
    }
    // wpłata na każdy zakup z wyciągu (także zapisany wcześniej), żeby saldo gotówki konta obligacji nie spadło poniżej zera
    const imported_ = db.prepare("SELECT quantity, price, fee FROM transactions WHERE external_id = ?");
    const addDep = db.prepare(
      `INSERT OR IGNORE INTO transactions(account_id, instrument_id, type, trade_date, amount, currency, note, source, external_id)
       VALUES(?, NULL, 'DEPOSIT', ?, ?, 'PLN', ?, 'wyciąg', ?)`,
    );
    for (const l of allLots) {
      const buy = imported_.get(bondExternalId(account, l)) as { quantity: number; price: number; fee: number } | undefined;
      if (!buy) continue;
      deposits += addDep.run(accountId, l.purchaseDate, buy.quantity * buy.price + buy.fee, `wpłata na zakup ${l.series}`, `${bondExternalId(account, l)}:wplata`).changes;
    }
    if (saveValues) {
      // wycena z wyciągu: wartość serii / liczba sztuk (zsumowane, gdyby seria wystąpiła kilka razy)
      const per = new Map<string, { value: number; qty: number }>();
      for (const l of allLots) {
        if (l.value === undefined || !(l.quantity > 0)) continue;
        const v = per.get(l.series) ?? { value: 0, qty: 0 };
        per.set(l.series, { value: v.value + l.value, qty: v.qty + l.quantity });
      }
      const setPrice = db.prepare(
        "INSERT INTO prices(instrument_id, date, close, source) VALUES(?,?,?,'wyciąg') ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = excluded.source",
      );
      for (const [series, v] of per) {
        const inst = (findInst.get(series) as { id: number } | undefined)?.id;
        if (inst) setPrice.run(inst, asOf, Math.round((v.value / v.qty) * 10000) / 10000);
        priced++;
      }
    }
  })();
  revalidateAll();
  return {
    ok: `Dodano ${imported} partii obligacji na konto „${account}”${deposits ? ` i ${deposits} wpłat na ich zakup` : ""}.${saveValues ? ` Zapisano wycenę z wyciągu (${asOf}) dla ${priced} serii.` : ""}`,
    imported,
  };
}

// ---------- alerty ----------

export async function saveAlertSettingsAction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const { evaluateAlerts, saveAlertSettings } = await import("@/lib/alertsSync");
  const num = (k: string, min: number, max: number) => {
    const v = parseNumber(fd.get(k));
    return v != null && v >= min && v <= max ? v : null;
  };
  const drawdownPct = num("drawdownPct", 1, 95);
  const drawdownSessions = num("drawdownSessions", 1, 500);
  const belowAvgDays = num("belowAvgDays", 1, 3650);
  const frozenDays = num("frozenDays", 1, 365);
  if (drawdownPct == null || drawdownSessions == null || belowAvgDays == null || frozenDays == null)
    return { error: "Sprawdź progi: spadek 1–95%, sesje 1–500, dni pod średnią 1–3650, dni bez zmiany kursu 1–365." };
  saveAlertSettings({
    drawdownOn: fd.get("drawdownOn") === "on",
    drawdownPct,
    drawdownSessions: Math.round(drawdownSessions),
    belowAvgOn: fd.get("belowAvgOn") === "on",
    belowAvgDays: Math.round(belowAvgDays),
    frozenOn: fd.get("frozenOn") === "on",
    frozenDays: Math.round(frozenDays),
  });
  const r = evaluateAlerts();
  revalidateAll();
  return { ok: r.events ? `Zapisano. Nowe alerty: ${r.events}.` : "Zapisano." };
}

export async function markAlertsReadAction(fd: FormData): Promise<void> {
  await requireAuth();
  const { markAlertsRead } = await import("@/lib/alertsSync");
  const id = Number(fd.get("id") ?? 0);
  markAlertsRead(id > 0 ? id : undefined);
  revalidateAll();
}

export async function addAlertRuleAction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const { RULE_TYPES } = await import("@/lib/alerts");
  const { addAlertRule, evaluateAlerts } = await import("@/lib/alertsSync");
  const instrumentId = Number(fd.get("instrumentId"));
  const type = str(fd, "type") as keyof typeof RULE_TYPES;
  if (!instrumentId || !RULE_TYPES[type]) return { error: "Wybierz rodzaj alertu." };
  const dir = str(fd, "dir") === "above" ? "above" : "below";
  const value = type === "sma_cross" ? 0 : parseNumber(fd.get("value"));
  if (value == null || value < 0 || (type !== "price" && value > 1000)) return { error: "Podaj prawidłową wartość progu." };
  // vs_bench: N to liczba miesięcy, dopuszczamy od 1
  if (type !== "sma_cross" && value <= 0) return { error: "Próg musi być większy od zera." };
  let n: number | null = null;
  if (RULE_TYPES[type].needsN) {
    n = Math.round(parseNumber(fd.get("n")) ?? 0);
    if (n < (type === "vs_bench" ? 1 : 2) || n > 1000) return { error: "N musi być od 2 do 1000." };
  }
  let bench: string | null = null;
  if (type === "vs_bench") {
    const { listBenchmarks } = await import("@/lib/benchmarksSync");
    bench = str(fd, "bench");
    if (!listBenchmarks().some((b) => b.key === bench)) return { error: "Wybierz benchmark." };
    if (n === null || n > 60) return { error: "Okres: od 1 do 60 miesięcy." };
  }
  addAlertRule({ instrumentId, type, dir: type === "drawdown" ? "below" : dir, value, n, bench, once: fd.get("once") === "on" });
  const r = evaluateAlerts();
  revalidateAll();
  return { ok: r.events ? "Dodano. Warunek jest już spełniony, alert pojawił się na liście." : "Dodano alert." };
}

export async function deleteAlertRuleAction(fd: FormData): Promise<void> {
  await requireAuth();
  const { deleteAlertRule } = await import("@/lib/alertsSync");
  deleteAlertRule(Number(fd.get("id")));
  revalidateAll();
}

export async function toggleAlertRuleAction(fd: FormData): Promise<void> {
  await requireAuth();
  const { evaluateAlerts, setAlertRuleEnabled } = await import("@/lib/alertsSync");
  setAlertRuleEnabled(Number(fd.get("id")), fd.get("enabled") === "1");
  evaluateAlerts();
  revalidateAll();
}

export async function saveAlertMutesAction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const { evaluateAlerts, setMutedKinds } = await import("@/lib/alertsSync");
  const id = Number(fd.get("instrumentId"));
  if (!id) return { error: "Brak instrumentu." };
  // pola formularza to "włączone"; wyłączamy te bez zaznaczenia
  const kinds = (["drawdown", "below_avg", "frozen"] as const).filter((k) => fd.get(k) !== "on");
  setMutedKinds(id, kinds);
  evaluateAlerts();
  revalidateAll();
  return { ok: "Zapisano." };
}

export async function syncGpwEventsAction(): Promise<FormState> {
  await requireAuth();
  const { syncGpwEvents } = await import("@/lib/gpwEventsSync");
  const r = await syncGpwEvents();
  revalidateAll();
  const msg = `Pobrano terminy raportów: ${r.reports}, terminy dywidend: ${r.dividends}.`;
  return r.errors.length ? { error: `${msg} Problemy: ${r.errors.join("; ")}` } : { ok: msg };
}

// ---------- obserwowane ----------

export type WatchState = FormState & {
  preview?: { symbol: string; quoteSymbol: string; name: string | null; currency: string; close: number; date: string; kind: "STOCK" | "ETF" };
  addedId?: number;
  /** instrument został dodany (także gdy pobieranie historii zgłosiło problem) */
  added?: boolean;
};

/** Formularz „Dodaj do obserwowanych”: intent=check pokazuje, co znalazł Yahoo, intent=add zapisuje. */
export async function watchAction(_: WatchState, fd: FormData): Promise<WatchState> {
  await requireAuth();
  const { parseTickerInput } = await import("@/lib/symbols");
  const { fetchYahoo } = await import("@/lib/quotes");
  const parsed = parseTickerInput(str(fd, "ticker"));
  if ("error" in parsed) return { error: parsed.error };
  const db = getDb();
  const existing = db.prepare("SELECT id, quote_symbol, watched, kind FROM instruments WHERE symbol = ?").get(parsed.symbol) as
    | { id: number; quote_symbol: string | null; watched: number; kind: string }
    | undefined;
  if (existing?.kind === "BOND") return { error: "Obligacji nie da się obserwować (nie mają notowań)." };
  if (existing?.watched) return { error: `${parsed.symbol} jest już na liście obserwowanych.`, addedId: existing.id };
  // symbol Yahoo: ręczna poprawka > zapisany w istniejącym instrumencie > wyliczony z tickera
  const quoteSymbol = str(fd, "quote_symbol") ? normalizeQuoteSymbol(str(fd, "quote_symbol")) : existing?.quote_symbol || parsed.quoteSymbol;
  let q;
  try {
    q = await fetchYahoo(quoteSymbol);
  } catch (e) {
    return { error: `Nie udało się pobrać kursu z Yahoo: ${(e as Error).message}` };
  }
  if (!q) return { error: `Yahoo nie zna symbolu „${quoteSymbol}”. Wpisz poprawny symbol Yahoo (np. DAD.WA) w polu „Symbol Yahoo”.` };
  const currency = q.currency || parsed.currency || "PLN";
  if (!CURRENCIES.includes(currency)) return { error: `Notowania są w ${currency}, a aplikacja obsługuje tylko: ${CURRENCIES.join(", ")}.` };
  const kind = q.instrumentType === "ETF" ? "ETF" : "STOCK";
  const preview = { symbol: parsed.symbol, quoteSymbol, name: q.name ?? null, currency, close: q.close, date: q.date, kind } as const;
  const name = str(fd, "name") || preview.name;
  if (str(fd, "intent") !== "add") return { preview };

  let id: number;
  if (existing) {
    id = existing.id;
    // istniejący instrument (np. z transakcji) zostaje bez zmian, dostaje tylko flagę
    db.prepare(
      "UPDATE instruments SET watched = 1, quote_symbol = COALESCE(NULLIF(quote_symbol, ''), ?), name = COALESCE(NULLIF(name, ''), ?) WHERE id = ?",
    ).run(quoteSymbol, name, id);
  } else {
    id = Number(
      db
        .prepare("INSERT INTO instruments(symbol, name, kind, currency, quote_symbol, watched) VALUES(?, ?, ?, ?, ?, 1)")
        .run(parsed.symbol, name, kind, currency, quoteSymbol).lastInsertRowid,
    );
  }
  // kurs ze sprawdzenia od razu w bazie (historia z roku dociąga się niżej)
  db.prepare(
    "INSERT INTO prices(instrument_id, date, close, source) VALUES(?, ?, ?, 'yahoo') ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = excluded.source WHERE prices.source NOT IN ('manual','gpw','tiingo')",
  ).run(id, q.date, q.close);
  const problems = await afterWatch(id);
  revalidateAll();
  return problems
    ? { error: `Dodano ${parsed.symbol}, ale: ${problems}`, addedId: id, added: true }
    : { ok: `Dodano ${parsed.symbol} do obserwowanych.`, addedId: id, added: true };
}

/** Po dodaniu do obserwowanych: historia kursu z roku, ISIN (GPW), ocena alertów. Zwraca opis problemów albo "". */
async function afterWatch(id: number): Promise<string> {
  const { syncPriceHistory } = await import("@/lib/marketHistory");
  const { fillIsins } = await import("@/lib/gpwEventsSync");
  const { evaluateAlerts } = await import("@/lib/alertsSync");
  const h = await syncPriceHistory(id);
  try {
    fillIsins();
  } catch {
    /* terminy GPW mogą jeszcze nie być pobrane */
  }
  evaluateAlerts();
  return h.errors.join("; ");
}

/** Przycisk „Obserwuj” / „Przestań obserwować” na stronie instrumentu. */
export async function setWatchedAction(fd: FormData): Promise<void> {
  await requireAuth();
  const id = Number(fd.get("id"));
  const on = fd.get("on") === "1";
  getDb().prepare("UPDATE instruments SET watched = ? WHERE id = ? AND kind <> 'BOND'").run(on ? 1 : 0, id);
  if (on) await afterWatch(id);
  else (await import("@/lib/alertsSync")).evaluateAlerts();
  revalidateAll();
}

/** Usunięcie z listy obserwowanych: instrument bez transakcji znika razem z kursami i alertami, pozostałe tracą tylko flagę. */
export async function removeWatchedAction(fd: FormData): Promise<void> {
  await requireAuth();
  const id = Number(fd.get("id"));
  const db = getDb();
  const used = db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE instrument_id = ?").get(id) as { n: number };
  if (used.n === 0) dropInstrument(id);
  else db.prepare("UPDATE instruments SET watched = 0 WHERE id = ?").run(id);
  (await import("@/lib/alertsSync")).evaluateAlerts();
  revalidateAll();
}

// ---------- benchmarki ----------

export async function saveBenchmarkSymbolAction(_: FormState, fd: FormData): Promise<FormState> {
  await requireAuth();
  const { setBenchmarkSymbol, syncBenchmarks } = await import("@/lib/benchmarksSync");
  const symbol = str(fd, "symbol").toUpperCase();
  if (!/^[\^A-Z0-9.\-=]+$/.test(symbol)) return { error: "Podaj symbol Yahoo, np. WIG20.WA albo ^GSPC." };
  setBenchmarkSymbol(Number(fd.get("id")), symbol);
  const r = await syncBenchmarks();
  revalidateAll();
  return r.errors.length ? { error: r.errors.join("; ") } : { ok: `Zapisano, pobrano ${r.points} notowań.` };
}

// ---------- ponowny import kursów ----------

export type PriceImportState = {
  error?: string;
  ok?: string;
  preview?: {
    source: ImportSource;
    /** co znaleziono w źródle, np. „PZU (PLPZU0000011)” */
    found: string;
    from: string;
    to: string;
    overwrite: boolean;
    currency: string;
    plan: ImportPlan;
    /** ostrzeżenie o innej skali kursów niż w sąsiednich dniach */
    warning: string | null;
    /** pobrane kursy z okresu i splity; zapis korzysta z nich, bez ponownego pobierania */
    points: PricePoint[];
    splits: Split[];
  };
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Ticker GPW z symbolu (PZU.WA, PZU.PL -> PZU), także dłuższe tickery ETF-ów; null poza GPW. */
function gpwImportTicker(quoteSymbol: string | null, symbol: string): string | null {
  for (const s of [quoteSymbol, symbol]) {
    const m = s?.trim().toUpperCase().match(/^([A-Z0-9]+)\.(WA|PL)$/);
    if (m) return m[1];
  }
  return null;
}

function storedPrices(id: number): StoredPrice[] {
  return getDb().prepare("SELECT date, close, source FROM prices WHERE instrument_id = ? ORDER BY date").all(id) as StoredPrice[];
}

/** Pobiera kursy z wybranego źródła i pokazuje, co by się zmieniło. Niczego nie zapisuje. */
export async function previewPriceImport(_: PriceImportState, fd: FormData): Promise<PriceImportState> {
  await requireAuth();
  const id = Number(str(fd, "id"));
  const source = str(fd, "source");
  if (!isImportSource(source)) return { error: "Wybierz źródło kursów." };
  const from = str(fd, "from");
  const to = str(fd, "to");
  const overwrite = fd.get("overwrite") === "on";
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to)) return { error: "Podaj obie daty: od i do." };
  if (from > to) return { error: "Data „od” jest późniejsza niż „do”." };
  if (to > today()) return { error: "Data „do” nie może być w przyszłości." };
  const db = getDb();
  const inst = db.prepare("SELECT id, symbol, kind, currency, quote_symbol, isin FROM instruments WHERE id = ? AND kind <> 'BOND'").get(id) as
    | { id: number; symbol: string; kind: string; currency: string; quote_symbol: string | null; isin: string | null }
    | undefined;
  if (!inst) return { error: "Nie ma takiego instrumentu." };
  const stored = storedPrices(id);
  const knownSplits = db.prepare("SELECT date, ratio FROM splits WHERE instrument_id = ?").all(id) as Split[];
  let points: PricePoint[];
  let splits: Split[] = [];
  let found: string;
  let currency: string | null;
  try {
    if (source === "gpw") {
      const h = await fetchGpwHistory({ kind: inst.kind, isin: inst.isin, ticker: gpwImportTicker(inst.quote_symbol, inst.symbol), near: to });
      points = adjustRaw(h.points, knownSplits);
      found = `${h.name} (${h.isin})`;
      currency = h.currency || null;
    } else if (source === "tiingo") {
      const ticker = tiingoTicker(inst.quote_symbol, inst.currency);
      if (!ticker) return { error: "Tiingo ma tylko instrumenty z giełd w USA." };
      // zapas dni wokół okresu służy do porównania skali kursów
      const h = await fetchTiingoHistory(ticker, addDays(from, -60), addDays(to, 60) < today() ? addDays(to, 60) : today());
      points = adjustRaw(h.points, knownSplits);
      found = h.name;
      currency = "USD";
    } else {
      if (!inst.quote_symbol) return { error: "Instrument nie ma symbolu notowań Yahoo." };
      const h = await fetchYahooHistory(inst.quote_symbol, addDays(from, -60));
      if (!h) return { error: `Yahoo nie ma historii dla „${inst.quote_symbol}”.` };
      points = h.points;
      splits = h.splits;
      found = inst.quote_symbol;
      currency = h.currency;
    }
  } catch (e) {
    return { error: `Nie udało się pobrać kursów: ${(e as Error).message}.` };
  }
  if (currency && currency !== inst.currency) return { error: `Kursy w źródle są w ${currency}, a instrument ma walutę ${inst.currency}.` };
  const inRange = points.filter((p) => p.date >= from && p.date <= to);
  if (!inRange.length) return { error: `${found}: źródło nie ma kursów z tego okresu.` };
  const ratio = scaleRatio(stored, points, from, to);
  const warning =
    ratio !== null && Math.abs(ratio - 1) > SCALE_TOLERANCE
      ? `Kursy ze źródła to zwykle ${ratio.toLocaleString("pl-PL", { maximumFractionDigits: 3 })} × kursy zapisane w sąsiednich dniach. Możliwa przyczyna: split, którego aplikacja nie zna, albo inny instrument. Sprawdź przed zapisem.`
      : null;
  return {
    preview: {
      source,
      found,
      from,
      to,
      overwrite,
      currency: inst.currency,
      plan: planImport(stored, inRange, { from, to, overwrite, dropMissing: source !== "yahoo" }),
      warning,
      points: inRange,
      splits,
    },
  };
}

/** Zapisuje kursy z podglądu. Plan jest liczony od nowa z bazy, więc reguły ochrony kursów działają także tutaj. */
export async function commitPriceImport(id: number, p: NonNullable<PriceImportState["preview"]>): Promise<PriceImportState> {
  await requireAuth();
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM instruments WHERE id = ? AND kind <> 'BOND'").get(id)) return { error: "Nie ma takiego instrumentu." };
  const source = p.source;
  if (!isImportSource(source)) return { error: "Nieznane źródło kursów." };
  const valid =
    ISO_DATE.test(p.from) &&
    ISO_DATE.test(p.to) &&
    Array.isArray(p.points) &&
    p.points.every((x) => ISO_DATE.test(x.date) && Number.isFinite(x.close) && x.close > 0) &&
    Array.isArray(p.splits) &&
    p.splits.every((x) => ISO_DATE.test(x.date) && Number.isFinite(x.ratio) && x.ratio > 0);
  if (!valid) return { error: "Nieprawidłowe dane podglądu. Pobierz podgląd jeszcze raz." };
  const count = db.transaction(() => {
    const { changes } = planImport(storedPrices(id), p.points, { from: p.from, to: p.to, overwrite: p.overwrite === true, dropMissing: source !== "yahoo" });
    const put = db.prepare(
      "INSERT INTO prices(instrument_id, date, close, source) VALUES(?, ?, ?, ?) ON CONFLICT(instrument_id, date) DO UPDATE SET close = excluded.close, source = excluded.source WHERE prices.source <> 'manual'",
    );
    const del = db.prepare("DELETE FROM prices WHERE instrument_id = ? AND date = ? AND source <> 'manual'");
    const split = db.prepare("INSERT INTO splits(instrument_id, date, ratio) VALUES(?, ?, ?) ON CONFLICT(instrument_id, date) DO UPDATE SET ratio = excluded.ratio");
    for (const c of changes) {
      if (c.next === null) del.run(id, c.date);
      else put.run(id, c.date, c.next, source);
    }
    for (const s of p.splits) split.run(id, s.date, s.ratio);
    return changes.length;
  })();
  (await import("@/lib/alertsSync")).evaluateAlerts();
  revalidateAll();
  return { ok: `Zapisano zmiany kursów: ${count}.` };
}
