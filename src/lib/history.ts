// Wartość portfela dzień po dniu, liczona z transakcji oraz historii kursów i walut.
// Czyste obliczenia bez bazy danych, żeby łatwo je testować.
import { BondType, bondUnitValue, detectBondType } from "./bonds";
import { Account, Instrument, Tx, cashEffect } from "./portfolio";

export type PricePoint = { date: string; close: number };

export type HistoryInput = {
  transactions: Tx[];
  instruments: Map<number, Instrument>;
  /** konta z rodzajem (GOTOWKA: korekta salda liczy się jako wpłata/wypłata) */
  accounts: (Account & { kind?: string })[];
  /** historia kursów instrumentów, rosnąco po dacie (dla obligacji: ceny wpisane ręcznie / z wyciągu) */
  prices: Map<number, PricePoint[]>;
  /** historia kursów NBP: waluta -> punkty rosnąco po dacie */
  fx: Map<string, PricePoint[]>;
  /** awaryjny kurs bieżący, gdy brak historii waluty */
  fxNow: Map<string, number>;
  bondRates: Map<number, Record<number, number>>;
  /** ostatni dzień wykresu (zwykle dziś) */
  to: string;
  /** splity z Yahoo: instrument -> [data, współczynnik = licznik / mianownik] (np. 10:1 -> 10, scalenie 1:5 -> 0,2) */
  splits?: Map<number, Split[]>;
};

export type Split = { date: string; ratio: number };

/**
 * Historia notowań z Yahoo jest skorygowana o splity, a ilości w transakcjach z XTB:
 * - dla pozycji otwartej w dniu splitu są już przeliczone przez XTB (np. Dino 10:1),
 * - dla pozycji zamkniętej przed splitem zostają sprzed splitu (np. AMCR kupiony i sprzedany przed scaleniem 1:5).
 * Te drugie przeliczamy na jednostki po splicie (ilość × współczynnik, cena ÷ współczynnik; koszt bez zmian),
 * żeby pasowały do skorygowanej historii kursów.
 */
export function adjustClosedForSplits(txs: Tx[], splits: Map<number, Split[]> | undefined): Tx[] {
  if (!splits || splits.size === 0) return txs;
  const factor = new Map<number, number>(); // id transakcji -> współczynnik
  const groups = new Map<string, Tx[]>();
  for (const t of txs) {
    if (t.instrumentId === null || (t.type !== "BUY" && t.type !== "SELL") || !splits.has(t.instrumentId)) continue;
    const k = `${t.accountId}:${t.instrumentId}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
    for (const sp of splits.get(list[0].instrumentId!) ?? []) {
      // ostatnie wyzerowanie pozycji przed dniem splitu: wszystko do niego to zamknięte okresy w jednostkach sprzed splitu
      let qty = 0;
      let closedUpTo = -1;
      for (let i = 0; i < list.length && list[i].date < sp.date; i++) {
        qty += list[i].type === "BUY" ? list[i].quantity : -list[i].quantity;
        if (Math.abs(qty) < 1e-6) closedUpTo = i;
      }
      for (let i = 0; i <= closedUpTo; i++) factor.set(list[i].id, (factor.get(list[i].id) ?? 1) * sp.ratio);
    }
  }
  if (factor.size === 0) return txs;
  return txs.map((t) => {
    const f = factor.get(t.id);
    return f ? { ...t, quantity: t.quantity * f, price: t.price / f } : t;
  });
}

/**
 * Co należy do oglądanego portfela: pozycje (konto + instrument) i gotówka kont.
 * Wpłaty, wypłaty i przepływy przez granicę tego zbioru to „wkład własny”, reszta to wynik.
 */
export type HistoryScope = {
  position: (accountId: number, instrumentId: number) => boolean;
  cash: (accountId: number) => boolean;
};

export type ValuePoint = {
  date: string;
  /** wartość papierów i gotówki w PLN */
  value: number;
  /** skumulowany wkład własny w PLN (wpłaty minus wypłaty) */
  invested: number;
  /** indeks zwrotu ważonego czasem (TWR), 1 = start */
  twr: number;
};

const EPS = 1e-9;

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Wskaźnik do „ostatniej wartości nie później niż data” dla rosnących dat. */
class Cursor {
  private i = -1;
  constructor(private readonly pts: PricePoint[]) {}
  at(date: string): number | null {
    while (this.i + 1 < this.pts.length && this.pts[this.i + 1].date <= date) this.i++;
    return this.i >= 0 ? this.pts[this.i].close : null;
  }
  first(): number | null {
    return this.pts.length ? this.pts[0].close : null;
  }
  firstPoint(): PricePoint | null {
    return this.pts[0] ?? null;
  }
}

type Pos = {
  accountId: number;
  instrumentId: number;
  quantity: number;
  costPln: number;
  lots: { date: string; quantity: number }[];
};

const TRADE = new Set(["BUY", "SELL", "DIVIDEND"]);

/** Seria wartości portfela od pierwszej transakcji w zakresie do `input.to`. */
export function computeValueSeries(input: HistoryInput, scope: HistoryScope): ValuePoint[] {
  const accounts = new Map(input.accounts.map((a) => [a.id, a]));
  const inCash = (accountId: number) => {
    const a = accounts.get(accountId);
    return Boolean(a?.trackCash) && scope.cash(accountId);
  };
  const txs = adjustClosedForSplits(input.transactions, input.splits)
    .filter((t) => {
      if (t.instrumentId !== null && TRADE.has(t.type)) return scope.position(t.accountId, t.instrumentId) || inCash(t.accountId);
      return inCash(t.accountId);
    })
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
  if (txs.length === 0) return [];

  const fxCursors = new Map<string, Cursor>();
  const fxAt = (currency: string, date: string): number | null => {
    if (currency === "PLN") return 1;
    let c = fxCursors.get(currency);
    if (!c) {
      c = new Cursor(input.fx.get(currency) ?? []);
      fxCursors.set(currency, c);
    }
    return c.at(date) ?? c.first() ?? input.fxNow.get(currency) ?? null;
  };
  // kurs transakcji: z dnia poprzedzającego (zapisany przy transakcji), inaczej z historii
  const txFx = (t: Tx) => (t.currency === "PLN" ? 1 : t.fxRate ?? fxAt(t.currency, t.date) ?? 0);

  const priceCursors = new Map<number, Cursor>();
  const cursorOf = (instrumentId: number): Cursor => {
    let c = priceCursors.get(instrumentId);
    if (!c) {
      c = new Cursor(input.prices.get(instrumentId) ?? []);
      priceCursors.set(instrumentId, c);
    }
    return c;
  };
  const priceAt = (instrumentId: number, date: string): number | null => cursorOf(instrumentId).at(date);

  const positions = new Map<string, Pos>();
  const cash = new Map<number, number>(); // saldo w walucie konta
  let invested = 0;
  let twr = 1;
  let prevValue: number | null = null;
  const out: ValuePoint[] = [];

  let idx = 0;
  const start = txs[0].date;
  const end = input.to < start ? start : input.to;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    let flow = 0;
    // wpływy i wypływy osobno: do TWR wpływ liczymy na początek dnia, wypływ na koniec
    let flowIn = 0;
    let flowOut = 0;
    const addFlow = (v: number) => {
      flow += v;
      if (v > 0) flowIn += v;
      else flowOut -= v;
    };
    while (idx < txs.length && txs[idx].date <= day) {
      const t = txs[idx++];
      const acc = accounts.get(t.accountId);
      const cashIn = inCash(t.accountId);
      // gotówka konta
      if (cashIn && acc) {
        const v = cashEffect(t);
        let inAccCur = v;
        if (t.currency !== acc.currency) {
          const from = fxAt(t.currency, day);
          const to = fxAt(acc.currency, day);
          inAccCur = from !== null && to ? (v * from) / to : 0;
        }
        cash.set(t.accountId, (cash.get(t.accountId) ?? 0) + inAccCur);
      }
      if (t.instrumentId === null || !TRADE.has(t.type)) {
        // operacje gotówkowe: wpłata i wypłata to wkład; korekta salda konta oszczędnościowego też
        const external = t.type === "DEPOSIT" || t.type === "WITHDRAWAL" || (t.type === "OTHER" && acc?.kind === "GOTOWKA");
        if (external && cashIn) addFlow(cashEffect(t) * txFx(t));
        continue;
      }
      const posIn = scope.position(t.accountId, t.instrumentId);
      const fx = txFx(t);
      if (posIn) {
        const key = `${t.accountId}:${t.instrumentId}`;
        let p = positions.get(key);
        if (!p) {
          p = { accountId: t.accountId, instrumentId: t.instrumentId, quantity: 0, costPln: 0, lots: [] };
          positions.set(key, p);
        }
        if (t.type === "BUY") {
          p.quantity += t.quantity;
          p.costPln += (t.quantity * t.price + t.fee) * fx;
          p.lots.push({ date: t.date, quantity: t.quantity });
        } else if (t.type === "SELL") {
          const q = Math.min(t.quantity, p.quantity);
          const share = p.quantity > EPS ? q / p.quantity : 0;
          p.costPln -= p.costPln * share;
          p.quantity -= q;
          let left = q;
          while (left > EPS && p.lots.length) {
            const lot = p.lots[0];
            const take = Math.min(lot.quantity, left);
            lot.quantity -= take;
            left -= take;
            if (lot.quantity <= EPS) p.lots.shift();
          }
          if (p.quantity <= EPS) {
            p.quantity = 0;
            p.costPln = 0;
          }
        }
      }
      // przepływ przez granicę portfela: pieniądze pozycji „spoza” gotówki portfela
      if (posIn !== cashIn) {
        const sign = posIn ? -1 : 1; // pozycja w środku, gotówka na zewnątrz: kupno to wpłata (−(−koszt))
        addFlow(sign * cashEffect(t) * fx);
      }
    }

    // wycena na koniec dnia
    let value = 0;
    for (const p of positions.values()) {
      if (p.quantity <= EPS) continue;
      const inst = input.instruments.get(p.instrumentId);
      if (!inst) continue;
      const px = priceAt(inst.id, day);
      if (inst.kind === "BOND") {
        const bt = (inst.bondType as BondType | null) ?? detectBondType(inst.symbol);
        const rates = input.bondRates.get(inst.id) ?? {};
        // wycena z wyciągu tylko dla serii bez oprocentowania (jak w tabeli pozycji)
        if (px !== null && (!bt || Object.keys(rates).length === 0)) {
          value += px * p.quantity;
          continue;
        }
        let total = 0;
        let ok = Boolean(bt);
        if (bt)
          for (const lot of p.lots) {
            const v = bondUnitValue({ type: bt, nominal: inst.nominal ?? 100, purchaseDate: lot.date, asOf: day, rates });
            if (v === null) {
              ok = false;
              break;
            }
            total += v * lot.quantity;
          }
        if (ok) {
          value += total;
          continue;
        }
        // brak oprocentowania, ale jest późniejsza wycena (np. z wyciągu): każda partia rośnie liniowo
        // od nominału w dniu zakupu do ceny z pierwszej wyceny
        const fp = cursorOf(inst.id).firstPoint();
        if (fp && fp.date > day) {
          const nominal = inst.nominal ?? 100;
          const t = (d: string) => Date.parse(d + "T00:00:00Z");
          for (const lot of p.lots) {
            const span = t(fp.date) - t(lot.date);
            const frac = span > 0 ? Math.min(1, Math.max(0, (t(day) - t(lot.date)) / span)) : 1;
            value += (nominal + (fp.close - nominal) * frac) * lot.quantity;
          }
          continue;
        }
        value += p.costPln;
        continue;
      }
      const fx = fxAt(inst.currency, day);
      value += px !== null && fx !== null ? px * p.quantity * fx : p.costPln;
    }
    for (const [accountId, bal] of cash) {
      const a = accounts.get(accountId);
      const r = a ? fxAt(a.currency, day) : null;
      if (r !== null) value += bal * r;
    }

    invested += flow;
    // Wpłata powiększa kapitał od rana: r = (wartość + wypłaty) / (wczoraj + wpłaty). Gdy wczorajsza wartość jest
    // mała (start portfela), drobne różnice kursów walut przy dużej wpłacie nie wywindują już stopy zwrotu.
    const startCap = (prevValue ?? 0) + flowIn;
    if (prevValue !== null && startCap > 1) {
      const r = (value + flowOut) / startCap;
      if (Number.isFinite(r) && r > 0) twr *= r;
    }
    prevValue = value;
    out.push({ date: day, value: round2(value), invested: round2(invested), twr });
  }
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
