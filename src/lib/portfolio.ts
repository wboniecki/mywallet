// Czyste obliczenia portfela: bez bazy danych, łatwe do testowania.
import { BondType, bondUnitValue, detectBondType } from "./bonds";

export type TxType = "BUY" | "SELL" | "DIVIDEND";
export type InstrumentKind = "STOCK" | "ETF" | "BOND";

export type Tx = {
  id: number;
  accountId: number;
  instrumentId: number;
  type: TxType;
  date: string; // YYYY-MM-DD
  quantity: number;
  price: number;
  fee: number;
  amount: number | null; // dywidenda brutto (cała kwota)
  tax: number; // podatek pobrany (cała kwota)
  currency: string;
  fxRate: number | null; // PLN za 1 jednostkę waluty transakcji
};

export type Instrument = {
  id: number;
  symbol: string;
  name: string | null;
  kind: InstrumentKind;
  currency: string;
  bondType: string | null;
  nominal: number | null;
};

export type Lot = { date: string; quantity: number; price: number };

export type Position = {
  accountId: number;
  instrumentId: number;
  quantity: number;
  /** Koszt w walucie instrumentu, gdy wszystkie transakcje są w tej walucie; inaczej null. */
  costCur: number | null;
  costPln: number;
  avgPriceCur: number | null;
  realizedPln: number;
  dividendsNetPln: number;
  lastPrice: number | null; // w walucie instrumentu
  lastPriceDate: string | null;
  valuePln: number | null;
  unrealizedPln: number | null;
  valueEstimated: boolean; // wycena szacunkowa (obligacje)
  missingFx: boolean;
  oversold: boolean; // sprzedano więcej niż posiadano
  lots: Lot[];
};

export type PortfolioInput = {
  transactions: Tx[];
  instruments: Map<number, Instrument>;
  lastPrices: Map<number, { close: number; date: string }>;
  fxNow: Map<string, number>; // aktualny kurs PLN za 1 jednostkę
  bondRates: Map<number, Record<number, number>>;
  asOf: string;
};

export type Summary = {
  valuePln: number;
  costPln: number;
  unrealizedPln: number;
  realizedPln: number;
  dividendsNetPln: number;
  totalResultPln: number;
  positionsWithoutPrice: number;
};

const EPS = 1e-9;

function fxOf(tx: Tx, fxNow: Map<string, number>): number | null {
  if (tx.currency === "PLN") return 1;
  // brak kursu z dnia transakcji (np. NBP niedostępny): tymczasowo kurs bieżący
  return tx.fxRate ?? fxNow.get(tx.currency) ?? null;
}

export function computePositions(input: PortfolioInput): Position[] {
  const txs = [...input.transactions].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
  const byKey = new Map<string, Position & { mixed: boolean }>();

  for (const tx of txs) {
    const inst = input.instruments.get(tx.instrumentId);
    if (!inst) continue;
    const key = `${tx.accountId}:${tx.instrumentId}`;
    let p = byKey.get(key);
    if (!p) {
      p = {
        accountId: tx.accountId,
        instrumentId: tx.instrumentId,
        quantity: 0,
        costCur: 0,
        costPln: 0,
        avgPriceCur: null,
        realizedPln: 0,
        dividendsNetPln: 0,
        lastPrice: null,
        lastPriceDate: null,
        valuePln: null,
        unrealizedPln: null,
        valueEstimated: false,
        missingFx: false,
        oversold: false,
        lots: [],
        mixed: false,
      };
      byKey.set(key, p);
    }
    const fx = fxOf(tx, input.fxNow);
    if (tx.currency !== "PLN" && tx.fxRate === null) p.missingFx = true;
    const fxv = fx ?? 0;
    if (tx.currency !== inst.currency) p.mixed = true;

    if (tx.type === "BUY") {
      const gross = tx.quantity * tx.price + tx.fee;
      p.quantity += tx.quantity;
      p.costCur = (p.costCur ?? 0) + gross;
      p.costPln += gross * fxv;
      p.lots.push({ date: tx.date, quantity: tx.quantity, price: tx.price });
    } else if (tx.type === "SELL") {
      let q = tx.quantity;
      if (q > p.quantity + EPS) {
        p.oversold = true;
        q = p.quantity;
      }
      const share = p.quantity > EPS ? q / p.quantity : 0;
      const removedPln = p.costPln * share;
      const removedCur = (p.costCur ?? 0) * share;
      const proceeds = tx.quantity * tx.price - tx.fee;
      p.realizedPln += proceeds * fxv - removedPln;
      p.costPln -= removedPln;
      p.costCur = (p.costCur ?? 0) - removedCur;
      p.quantity -= q;
      // FIFO dla partii (ważne przy obligacjach)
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
        p.costCur = 0;
      }
    } else if (tx.type === "DIVIDEND") {
      const gross = tx.amount ?? tx.quantity * tx.price;
      p.dividendsNetPln += (gross - tx.tax) * fxv;
    }
  }

  const out: Position[] = [];
  for (const p of byKey.values()) {
    const inst = input.instruments.get(p.instrumentId)!;
    const { mixed, ...pos } = p;
    if (mixed) pos.costCur = null;
    pos.avgPriceCur = pos.costCur !== null && pos.quantity > EPS ? pos.costCur / pos.quantity : null;

    if (pos.quantity > EPS) {
      if (inst.kind === "BOND") {
        const bt = (inst.bondType as BondType | null) ?? detectBondType(inst.symbol);
        const rates = input.bondRates.get(inst.id) ?? {};
        const manual = input.lastPrices.get(inst.id);
        if (manual) {
          pos.lastPrice = manual.close;
          pos.lastPriceDate = manual.date;
          pos.valuePln = manual.close * pos.quantity;
        } else if (bt) {
          let total = 0;
          let ok = true;
          for (const lot of pos.lots) {
            const v = bondUnitValue({
              type: bt,
              nominal: inst.nominal ?? 100,
              purchaseDate: lot.date,
              asOf: input.asOf,
              rates,
            });
            if (v === null) {
              ok = false;
              break;
            }
            total += v * lot.quantity;
          }
          if (ok) {
            pos.valuePln = total;
            pos.lastPrice = total / pos.quantity;
            pos.lastPriceDate = input.asOf;
            pos.valueEstimated = true;
          }
        }
      } else {
        const lp = input.lastPrices.get(inst.id);
        const fxNow = inst.currency === "PLN" ? 1 : input.fxNow.get(inst.currency);
        if (lp) {
          pos.lastPrice = lp.close;
          pos.lastPriceDate = lp.date;
          if (fxNow !== undefined) pos.valuePln = lp.close * pos.quantity * fxNow;
          else pos.missingFx = true;
        }
      }
      if (pos.valuePln !== null) pos.unrealizedPln = pos.valuePln - pos.costPln;
    }
    out.push(pos);
  }
  return out;
}

export function summarize(positions: Position[]): Summary {
  let valuePln = 0,
    costPln = 0,
    unrealizedPln = 0,
    realizedPln = 0,
    dividendsNetPln = 0,
    positionsWithoutPrice = 0;
  for (const p of positions) {
    realizedPln += p.realizedPln;
    dividendsNetPln += p.dividendsNetPln;
    if (p.quantity <= EPS) continue;
    costPln += p.costPln;
    if (p.valuePln === null) {
      positionsWithoutPrice++;
      valuePln += p.costPln; // bez kursu liczymy po koszcie
    } else {
      valuePln += p.valuePln;
      unrealizedPln += p.unrealizedPln ?? 0;
    }
  }
  return {
    valuePln,
    costPln,
    unrealizedPln,
    realizedPln,
    dividendsNetPln,
    totalResultPln: unrealizedPln + realizedPln + dividendsNetPln,
    positionsWithoutPrice,
  };
}
