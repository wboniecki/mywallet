// Baza demo: fikcyjny portfel na prawdziwych instrumentach (GPW, USA, ETF, obligacje, gotówka).
// Ilości, kwoty i daty są zmyślone; ceny transakcji to zamknięcia z Yahoo z danego dnia (albo przybliżenia z tabeli niżej),
// kursy walut z NBP z dnia roboczego przed transakcją. Nic tu nie pochodzi z prawdziwego portfela.
import type Database from "better-sqlite3";
import type { PricePoint } from "./history";
import { instrumentFromXtbSymbol } from "./xtb";

export const DEMO_START = "2023-01-01";
export const DEMO_END = "2026-11-30";

type InstDef = { symbol: string; name: string; kind: "STOCK" | "ETF"; watched?: boolean };

/** Akcje i ETF-y w symbolach XTB (jak z importu); symbol Yahoo i waluta wynikają z końcówki. */
export const DEMO_INSTRUMENTS: InstDef[] = [
  { symbol: "PKN.PL", name: "Orlen", kind: "STOCK" },
  { symbol: "PKO.PL", name: "PKO BP", kind: "STOCK" },
  { symbol: "PZU.PL", name: "PZU", kind: "STOCK" },
  { symbol: "KRU.PL", name: "Kruk", kind: "STOCK" },
  { symbol: "DNP.PL", name: "Dino Polska", kind: "STOCK" },
  { symbol: "CDR.PL", name: "CD Projekt", kind: "STOCK" },
  { symbol: "AAPL.US", name: "Apple", kind: "STOCK" },
  { symbol: "MSFT.US", name: "Microsoft", kind: "STOCK" },
  { symbol: "NVDA.US", name: "Nvidia", kind: "STOCK" },
  { symbol: "KO.US", name: "Coca-Cola", kind: "STOCK" },
  { symbol: "AMCR.US", name: "Amcor", kind: "STOCK" },
  { symbol: "VWCE.DE", name: "Vanguard FTSE All-World (Acc)", kind: "ETF" },
  { symbol: "ETFBSPXPL.PL", name: "Beta ETF S&P 500 PLN-Hedged", kind: "ETF" },
  { symbol: "ALE.PL", name: "Allegro", kind: "STOCK", watched: true },
  { symbol: "LPP.PL", name: "LPP", kind: "STOCK", watched: true },
  { symbol: "ASML.US", name: "ASML", kind: "STOCK", watched: true },
];

/** Obligacje: seria, oprocentowanie w 1. roku i marża (z listów emisyjnych). */
const DEMO_BONDS = [
  { symbol: "EDO0133", rate1: 7.25, margin: 1.25 },
  { symbol: "COI0227", rate1: 7.0, margin: 1.0 },
  { symbol: "EDO0134", rate1: 6.9, margin: 1.5 },
];

/**
 * Prawdziwe splity w okresie demo (symbol Yahoo, pierwszy dzień notowań po splicie, współczynnik = licznik / mianownik).
 * Zapisywane razem z danymi demo, żeby przeliczanie jednostek działało także bez pobierania z Yahoo.
 */
export const DEMO_SPLITS: { quote: string; date: string; ratio: number }[] = [
  { quote: "NVDA", date: "2024-06-10", ratio: 10 }, // 10:1
  { quote: "DNP.WA", date: "2025-07-31", ratio: 10 }, // 10:1
  { quote: "AMCR", date: "2026-01-15", ratio: 0.2 }, // scalenie 1:5
];

export const demoQuoteSymbols = (): string[] => DEMO_INSTRUMENTS.map((i) => instrumentFromXtbSymbol(i.symbol).quoteSymbol);

/**
 * Przybliżone kursy na 1 stycznia 2023–2027 (w walucie notowań, po splitach jak w Yahoo),
 * używane tylko, gdy Yahoo nie odpowie. Między punktami liczymy liniowo.
 */
const FALLBACK_PRICES: Record<string, number[]> = {
  "PKN.WA": [62, 64, 62, 85, 90],
  "PKO.WA": [30, 52, 60, 72, 75],
  "PZU.WA": [35, 48, 50, 62, 65],
  "KRU.WA": [330, 480, 430, 450, 470],
  "DNP.WA": [35, 42, 38, 40, 40],
  "CDR.WA": [120, 115, 180, 250, 260],
  AAPL: [130, 190, 250, 245, 270],
  MSFT: [240, 375, 420, 480, 500],
  NVDA: [15, 50, 135, 180, 190],
  KO: [63, 59, 62, 70, 70],
  AMCR: [60, 52, 47, 42, 45],
  "VWCE.DE": [90, 105, 125, 135, 140],
  "ETFBSPXPL.WA": [140, 180, 220, 250, 270],
  "ALE.WA": [22, 32, 28, 33, 35],
  "LPP.WA": [9000, 15000, 15500, 17000, 17000],
  ASML: [550, 700, 700, 720, 900],
};
const FALLBACK_FX: Record<string, number[]> = {
  USD: [4.4, 3.93, 4.1, 3.7, 3.65],
  EUR: [4.69, 4.34, 4.27, 4.25, 4.23],
};

function interpolate(anchors: number[], date: string): number {
  const y = Number(date.slice(0, 4));
  const start = Date.UTC(y, 0, 1);
  const frac = (Date.parse(date + "T00:00:00Z") - start) / (Date.UTC(y + 1, 0, 1) - start);
  const i = Math.min(Math.max(y - 2023, 0), anchors.length - 2);
  return anchors[i] + (anchors[i + 1] - anchors[i]) * Math.min(Math.max(frac, 0), 1);
}

function onOrBefore(pts: PricePoint[] | undefined, date: string, strict = false): PricePoint | null {
  if (!pts?.length) return null;
  for (let i = pts.length - 1; i >= 0; i--) if (strict ? pts[i].date < date : pts[i].date <= date) return pts[i];
  return null;
}

export type DemoMarket = {
  /** kurs zamknięcia z dnia (albo ostatniej sesji przed nim) */
  price(quoteSymbol: string, date: string): number;
  /** kurs NBP z ostatniego dnia roboczego przed datą */
  fx(currency: string, date: string): { rate: number; date: string };
  /** symbole/waluty, dla których zabrakło danych i użyto przybliżeń */
  fallbacks: Set<string>;
};

/** Rynek z pobranych historii (Yahoo, NBP), z przybliżeniami, gdy danych brak. */
export function demoMarket(prices: Map<string, PricePoint[]>, fx: Map<string, PricePoint[]>): DemoMarket {
  const fallbacks = new Set<string>();
  return {
    fallbacks,
    price(q, date) {
      const p = onOrBefore(prices.get(q), date);
      if (p) return p.close;
      fallbacks.add(q);
      return interpolate(FALLBACK_PRICES[q] ?? [100, 100], date);
    },
    fx(cur, date) {
      if (cur === "PLN") return { rate: 1, date };
      const p = onOrBefore(fx.get(cur), date, true);
      if (p) return { rate: p.close, date: p.date };
      fallbacks.add(cur);
      return { rate: Math.round(interpolate(FALLBACK_FX[cur] ?? [1, 1], date) * 10000) / 10000, date };
    },
  };
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Dzień roboczy (pon–pt) w danym miesiącu; sobota i niedziela przesuwają się na poniedziałek. */
export function workday(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.getUTCDay();
  if (wd === 6) dt.setUTCDate(dt.getUTCDate() + 2);
  if (wd === 0) dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

type Step = { date: string; order: number; run: () => void };

export type DemoSummary = { accounts: number; instruments: number; transactions: number; portfolios: number; fallbacks: string[] };

/**
 * Wczytuje dane demo do pustej bazy (wywołujący odpowiada za wyczyszczenie i transakcję).
 * `asOf` obcina operacje z przyszłości.
 */
export function loadDemo(db: Database.Database, market: DemoMarket, asOf: string): DemoSummary {
  const end = asOf < DEMO_END ? asOf : DEMO_END;

  // --- konta ---
  const addAccount = db.prepare("INSERT INTO accounts(name, broker, kind, currency, track_cash) VALUES(?, ?, ?, ?, 1)");
  const acc = {
    xtbPln: Number(addAccount.run("XTB PLN", "XTB", "ZWYKLE", "PLN").lastInsertRowid),
    xtbUsd: Number(addAccount.run("XTB USD", "XTB", "ZWYKLE", "USD").lastInsertRowid),
    xtbEur: Number(addAccount.run("XTB EUR", "XTB", "ZWYKLE", "EUR").lastInsertRowid),
    ike: Number(addAccount.run("IKE", "XTB", "IKE", "PLN").lastInsertRowid),
    bonds: Number(addAccount.run("Obligacje skarbowe", "PKO BP", "OBLIGACJE", "PLN").lastInsertRowid),
    savings: Number(addAccount.run("Konto oszczędnościowe", "Bank", "GOTOWKA", "PLN").lastInsertRowid),
  };
  const accCur = new Map<number, string>([
    [acc.xtbPln, "PLN"],
    [acc.xtbUsd, "USD"],
    [acc.xtbEur, "EUR"],
    [acc.ike, "PLN"],
    [acc.bonds, "PLN"],
    [acc.savings, "PLN"],
  ]);

  // --- instrumenty ---
  type Inst = { id: number; quote: string | null; currency: string };
  const inst = new Map<string, Inst>();
  const addInst = db.prepare(
    "INSERT INTO instruments(symbol, name, kind, currency, quote_symbol, bond_type, nominal, bond_margin, watched) VALUES(?,?,?,?,?,?,?,?,?)",
  );
  for (const d of DEMO_INSTRUMENTS) {
    const x = instrumentFromXtbSymbol(d.symbol);
    const id = Number(addInst.run(x.symbol, d.name, d.kind, x.currency, x.quoteSymbol, null, null, null, d.watched ? 1 : 0).lastInsertRowid);
    inst.set(d.symbol, { id, quote: x.quoteSymbol, currency: x.currency });
  }
  const addRate = db.prepare("INSERT INTO bond_rates(instrument_id, period_no, rate) VALUES(?, 1, ?)");
  for (const b of DEMO_BONDS) {
    const id = Number(addInst.run(b.symbol, null, "BOND", "PLN", null, b.symbol.slice(0, 3), 100, b.margin, 0).lastInsertRowid);
    addRate.run(id, b.rate1);
    inst.set(b.symbol, { id, quote: null, currency: "PLN" });
  }

  // --- operacje: stan symulacji pilnuje, żeby gotówka nie spadła poniżej zera ---
  const cash = new Map<number, number>();
  const held = new Map<string, number>();
  const hk = (a: number, s: string) => `${a}:${s}`;
  let seq = 0;
  const insTx = db.prepare(
    `INSERT INTO transactions(account_id, instrument_id, type, trade_date, quantity, price, fee, amount, tax, currency, fx_rate, fx_date, note, source, external_id)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const write = (a: number, instId: number | null, type: string, date: string, f: { qty?: number; price?: number; fee?: number; amount?: number; tax?: number; note?: string; source?: string }) => {
    const cur = accCur.get(a)!;
    const fx = cur === "PLN" ? null : market.fx(cur, date);
    insTx.run(a, instId, type, date, f.qty ?? 0, f.price ?? 0, f.fee ?? 0, f.amount ?? null, f.tax ?? 0, cur, fx?.rate ?? null, fx?.date ?? null, f.note ?? null, f.source ?? "demo", `demo:${++seq}`);
  };
  const addCash = (a: number, v: number) => cash.set(a, round2((cash.get(a) ?? 0) + v));

  const deposit = (a: number, date: string, amount: number, note?: string) => {
    amount = round2(amount);
    if (amount <= 0) return;
    write(a, null, "DEPOSIT", date, { amount, note });
    addCash(a, amount);
  };
  const withdraw = (a: number, date: string, amount: number, note?: string): number => {
    amount = round2(Math.min(amount, cash.get(a) ?? 0));
    if (amount <= 0) return 0;
    write(a, null, "WITHDRAWAL", date, { amount, note });
    addCash(a, -amount);
    return amount;
  };
  /** Przelew między kontami; przy innej walucie przewalutowanie po kursie NBP z marżą 0,5% (jak w XTB). */
  const transfer = (from: number, to: number, date: string, amount: number, note: string) => {
    const out = withdraw(from, date, amount, note);
    if (!out) return;
    const cf = accCur.get(from)!;
    const ct = accCur.get(to)!;
    const conv = cf === ct ? out : ((out * market.fx(cf, date).rate) / market.fx(ct, date).rate) * 0.995;
    deposit(to, date, conv, note);
  };
  /** Iloczyn współczynników splitów po dacie (1 = brak splitu później). */
  const splitRatioAfter = (s: string, date: string) =>
    DEMO_SPLITS.filter((sp) => sp.quote === inst.get(s)!.quote && sp.date > date).reduce((m, sp) => m * sp.ratio, 1);
  /**
   * Cena z historii Yahoo (skorygowanej o splity). `preSplit`: w jednostkach sprzed późniejszego splitu,
   * jak w transakcjach wpisanych ręcznie albo pozycjach zamkniętych przed splitem (XTB ich nie przelicza).
   */
  const priceOf = (s: string, date: string, preSplit = false) =>
    round2(market.price(inst.get(s)!.quote!, date) * (preSplit ? splitRatioAfter(s, date) : 1));
  type Units = { preSplit?: boolean; manual?: boolean; note?: string };
  /** Kupno za kwotę (całe sztuki, nie więcej niż wolna gotówka); budżet null = cała gotówka. */
  const buy = (a: number, s: string, date: string, budget: number | null, u: Units = {}) => {
    const price = priceOf(s, date, u.preSplit);
    const avail = cash.get(a) ?? 0;
    const qty = Math.floor(Math.min(budget ?? avail, avail) / price);
    if (qty < 1) return;
    write(a, inst.get(s)!.id, "BUY", date, { qty, price, note: u.note, source: u.manual ? "manual" : undefined });
    addCash(a, -qty * price);
    held.set(hk(a, s), (held.get(hk(a, s)) ?? 0) + qty);
  };
  const buyBond = (s: string, date: string, qty: number) => {
    write(acc.bonds, inst.get(s)!.id, "BUY", date, { qty, price: 100 });
    addCash(acc.bonds, -qty * 100);
    held.set(hk(acc.bonds, s), (held.get(hk(acc.bonds, s)) ?? 0) + qty);
  };
  /** Sprzedaż części pozycji (1 = całość). */
  const sell = (a: number, s: string, date: string, fraction: number, fee = 0, u: Units = {}) => {
    const h = held.get(hk(a, s)) ?? 0;
    const qty = fraction >= 1 ? h : Math.floor(h * fraction);
    if (qty < 1) return;
    const price = priceOf(s, date, u.preSplit);
    write(a, inst.get(s)!.id, "SELL", date, { qty, price });
    addCash(a, qty * price);
    held.set(hk(a, s), h - qty);
    if (fee > 0) {
      write(a, null, "FEE", date, { amount: fee, note: "Opłata SEC od sprzedaży" });
      addCash(a, -fee);
    }
  };
  /** Dywidenda na sztukę; podatek pobrany u źródła jako ułamek brutto. */
  const dividend = (a: number, s: string, date: string, dps: number, taxRate: number) => {
    const h = held.get(hk(a, s)) ?? 0;
    if (h < 1) return;
    const amount = round2(h * dps);
    const tax = round2(amount * taxRate);
    write(a, inst.get(s)!.id, "DIVIDEND", date, { amount, tax });
    addCash(a, amount - tax);
  };
  /** Odsetki od gotówki za okres (oprocentowanie roczne / liczba okresów w roku), z podatkiem Belki. */
  const interest = (a: number, date: string, yearly: number, perYear: number, separateTax: boolean) => {
    const gross = round2(((cash.get(a) ?? 0) * yearly) / perYear);
    if (gross <= 0) return;
    const tax = round2(gross * 0.19);
    if (separateTax) {
      write(a, null, "INTEREST", date, { amount: gross, note: "Odsetki od wolnych środków" });
      write(a, null, "TAX", date, { amount: tax, note: "Podatek od odsetek" });
    } else write(a, null, "INTEREST", date, { amount: round2(gross - tax), note: "Kapitalizacja odsetek (netto)" });
    addCash(a, gross - tax);
  };

  const steps: Step[] = [];
  const at = (date: string, order: number, run: () => void) => steps.push({ date, order, run });

  // stały plan miesięczny
  const plRotation = ["PKO.PL", "PZU.PL", "PKN.PL", "KRU.PL", "DNP.PL", "CDR.PL"];
  const soldOut: Record<string, string> = { "DNP.PL": "2024-09-24", "CDR.PL": "2025-01-28" };
  const usRotation = ["AAPL.US", "MSFT.US", "NVDA.US", "KO.US"];
  let i = 0;
  let q = 0;
  for (let y = 2023; y <= 2026; y++) {
    for (let m = 1; m <= 12; m++) {
      const mi = i++;
      at(workday(y, m, 3), 0, () => deposit(acc.xtbPln, workday(y, m, 3), 4000, "Wpłata miesięczna"));
      at(workday(y, m, 8), 2, () => {
        const d = workday(y, m, 8);
        const active = plRotation.filter((s) => !soldOut[s] || d < soldOut[s]);
        const s = active[mi % active.length];
        // Dino zamknięte przed splitem 10:1: transakcje w jednostkach sprzed splitu, jak w eksporcie XTB
        buy(acc.xtbPln, s, d, 2500, { preSplit: s === "DNP.PL" });
      });
      if (m % 3 === 1) {
        const qi = q++;
        at(workday(y, m, 5), 1, () => transfer(acc.xtbPln, acc.xtbUsd, workday(y, m, 5), 3000, "Przewalutowanie PLN → USD"));
        at(workday(y, m, 9), 2, () => buy(acc.xtbUsd, usRotation[qi % usRotation.length], workday(y, m, 9), null));
      }
      if (m === 2 || m === 8) {
        at(workday(y, m, 5), 1, () => transfer(acc.xtbPln, acc.xtbEur, workday(y, m, 5), 2500, "Przewalutowanie PLN → EUR"));
        at(workday(y, m, 9), 2, () => buy(acc.xtbEur, "VWCE.DE", workday(y, m, 9), null));
      }
      if (m % 3 === 0) at(workday(y, m, 28), 5, () => interest(acc.xtbPln, workday(y, m, 28), 0.02, 4, true));
      at(workday(y, m, 10), 0, () => deposit(acc.ike, workday(y, m, 10), 1200, "Wpłata na IKE"));
      at(workday(y, m, 12), 2, () => buy(acc.ike, "ETFBSPXPL.PL", workday(y, m, 12), null));
      at(workday(y, m, 28), 5, () => interest(acc.savings, workday(y, m, 28), 0.045, 12, false));
    }
  }

  // oszczędności i obligacje
  at("2023-01-02", 0, () => deposit(acc.savings, "2023-01-02", 40000, "Oszczędności na start"));
  const bondBuy = (date: string, s: string, qty: number) => {
    at(date, 1, () => transfer(acc.savings, acc.bonds, date, qty * 100, `Zakup obligacji ${s}`));
    at(date, 2, () => buyBond(s, date, qty));
  };
  bondBuy("2023-01-16", "EDO0133", 50);
  bondBuy("2023-02-14", "COI0227", 30);
  bondBuy("2024-01-15", "EDO0134", 80);
  at("2025-06-16", 3, () => withdraw(acc.savings, "2025-06-16", 10000, "Remont mieszkania"));

  // wypłaty z XTB
  at("2024-07-22", 3, () => withdraw(acc.xtbPln, "2024-07-22", 5000, "Wakacje"));
  at("2025-12-15", 3, () => withdraw(acc.xtbPln, "2025-12-15", 4000, "Prezenty"));

  // sprzedaże: z zyskiem, ze stratą, częściowe
  at("2024-03-12", 3, () => sell(acc.xtbPln, "PKN.PL", "2024-03-12", 0.5));
  at("2024-06-25", 3, () => sell(acc.xtbUsd, "NVDA.US", "2024-06-25", 0.4, 0.05));
  at("2024-09-24", 3, () => sell(acc.xtbPln, "DNP.PL", "2024-09-24", 1, 0, { preSplit: true }));
  at("2025-01-28", 3, () => sell(acc.xtbPln, "CDR.PL", "2025-01-28", 1));
  at("2025-06-10", 3, () => sell(acc.xtbPln, "PZU.PL", "2025-06-10", 0.3));
  at("2026-03-10", 3, () => sell(acc.xtbUsd, "AAPL.US", "2026-03-10", 0.5, 0.05));
  at("2026-09-15", 3, () => sell(acc.xtbPln, "KRU.PL", "2026-09-15", 0.25));

  // splity (przypadki testowe):
  // - Nvidia 10:1 (2024-06-10): pozycja otwarta przez split, transakcje sprzed splitu już przeliczone przez XTB
  // - Dino 10:1 (2025-07-31): pozycja zamknięta przed splitem (wyżej), powrót z kupnem wpisanym ręcznie w jednostkach
  //   sprzed splitu i trzymanym przez split, potem kupno po splicie
  // - Amcor scalenie 1:5 (2026-01-15): pozycja zamknięta przed scaleniem, w jednostkach sprzed scalenia
  at("2025-03-11", 3, () =>
    buy(acc.xtbPln, "DNP.PL", "2025-03-11", 3000, { preSplit: true, manual: true, note: "Wpisane ręcznie przed splitem 10:1 (jednostki sprzed splitu)" }),
  );
  at("2025-09-09", 3, () => buy(acc.xtbPln, "DNP.PL", "2025-09-09", 1500, { note: "Kupno po splicie 10:1" }));
  at("2023-04-06", 3, () => buy(acc.xtbUsd, "AMCR.US", "2023-04-06", 600, { preSplit: true }));
  at("2024-11-19", 3, () => sell(acc.xtbUsd, "AMCR.US", "2024-11-19", 1, 0.05, { preSplit: true }));

  // dywidendy GPW (podatek 19%)
  const gpwDiv: [string, string, number][] = [
    ["KRU.PL", "2023-05-12", 10],
    ["PKN.PL", "2023-08-23", 5.5],
    ["PZU.PL", "2023-10-26", 1.94],
    ["KRU.PL", "2024-05-13", 15],
    ["PKO.PL", "2024-07-04", 5.86],
    ["PKN.PL", "2024-08-22", 4.15],
    ["PZU.PL", "2024-10-24", 4.36],
    ["KRU.PL", "2025-05-12", 15],
    ["PKO.PL", "2025-07-03", 5.85],
    ["PKN.PL", "2025-08-21", 6],
    ["PZU.PL", "2025-10-23", 4.84],
    ["KRU.PL", "2026-05-12", 17],
    ["PKO.PL", "2026-07-02", 5.5],
    ["PKN.PL", "2026-08-20", 6.5],
    ["PZU.PL", "2026-10-22", 2.8],
  ];
  for (const [s, d, dps] of gpwDiv) at(d, 4, () => dividend(acc.xtbPln, s, d, dps, 0.19));

  // dywidendy kwartalne z USA (podatek u źródła 15%, formularz W-8BEN)
  const usDps: Record<string, number[]> = {
    "AAPL.US": [0.23, 0.24, 0.25, 0.26],
    "MSFT.US": [0.68, 0.75, 0.83, 0.91],
    "KO.US": [0.46, 0.485, 0.51, 0.53],
  };
  const usMonths: Record<string, [number, number][]> = {
    "AAPL.US": [
      [2, 16],
      [5, 16],
      [8, 15],
      [11, 14],
    ],
    "MSFT.US": [
      [3, 14],
      [6, 13],
      [9, 12],
      [12, 12],
    ],
    "KO.US": [
      [4, 1],
      [7, 1],
      [10, 1],
      [12, 15],
    ],
  };
  for (const s of Object.keys(usDps))
    for (let y = 2023; y <= 2026; y++)
      for (const [m, d] of usMonths[s]) {
        const date = workday(y, m, d);
        at(date, 4, () => dividend(acc.xtbUsd, s, date, usDps[s][y - 2023], 0.15));
      }

  steps
    .filter((s) => s.date <= end)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order))
    .forEach((s) => s.run());

  const addSplit = db.prepare("INSERT OR REPLACE INTO splits(instrument_id, date, ratio) VALUES(?,?,?)");
  for (const sp of DEMO_SPLITS) {
    const i = [...inst.values()].find((x) => x.quote === sp.quote);
    if (i) addSplit.run(i.id, sp.date, sp.ratio);
  }

  // --- portfele modelowe ---
  const addPf = db.prepare("INSERT INTO portfolios(name) VALUES(?)");
  const addItem = db.prepare("INSERT INTO portfolio_items(portfolio_id, account_id, instrument_id) VALUES(?,?,?)");
  const addPfCash = db.prepare("INSERT INTO portfolio_cash(portfolio_id, account_id) VALUES(?,?)");
  const portfolio = (name: string, items: [number, string][], cashAccounts: number[]) => {
    const id = Number(addPf.run(name).lastInsertRowid);
    for (const [a, s] of items) addItem.run(id, a, inst.get(s)!.id);
    for (const a of cashAccounts) addPfCash.run(id, a);
  };
  portfolio(
    "Emerytalny",
    [
      [acc.ike, "ETFBSPXPL.PL"],
      [acc.xtbEur, "VWCE.DE"],
      ...DEMO_BONDS.map((b) => [acc.bonds, b.symbol] as [number, string]),
    ],
    [acc.ike, acc.xtbEur, acc.bonds],
  );
  portfolio(
    "Dywidendowy",
    [
      [acc.xtbPln, "PZU.PL"],
      [acc.xtbPln, "PKO.PL"],
      [acc.xtbPln, "KRU.PL"],
      [acc.xtbPln, "PKN.PL"],
      [acc.xtbUsd, "KO.US"],
    ],
    [],
  );
  portfolio(
    "Wzrostowy USA",
    [
      [acc.xtbUsd, "NVDA.US"],
      [acc.xtbUsd, "MSFT.US"],
      [acc.xtbUsd, "AAPL.US"],
    ],
    [acc.xtbUsd],
  );

  // --- własne alerty ---
  const addRule = db.prepare("INSERT INTO alert_rules(instrument_id, type, dir, value, n, bench) VALUES(?,?,?,?,?,?)");
  addRule.run(inst.get("NVDA.US")!.id, "drawdown", "below", 20, null, null);
  addRule.run(inst.get("PZU.PL")!.id, "vs_bench", "below", 10, 12, "wig20");

  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  return {
    accounts: count("accounts"),
    instruments: count("instruments"),
    transactions: count("transactions"),
    portfolios: count("portfolios"),
    fallbacks: [...market.fallbacks].sort(),
  };
}

/** Tabele z danymi portfela, czyszczone przed wczytaniem demo i przy „Wyczyść bazę”. */
export const RESET_TABLES = [
  "alert_events",
  "alert_state",
  "alert_rules",
  "alert_mutes",
  "splits",
  "portfolio_cash",
  "portfolio_items",
  "portfolios",
  "transactions",
  "prices",
  "bond_rates",
  "instruments",
  "accounts",
  "fx_rates",
];

export function clearPortfolioData(db: Database.Database) {
  for (const t of RESET_TABLES) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("DELETE FROM settings").run();
}
