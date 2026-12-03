// Wycena detalicznych obligacji skarbowych (wartość brutto, przed podatkiem
// i przed ewentualną opłatą za przedterminowy wykup).

export type BondType = "OTS" | "ROR" | "DOR" | "TOS" | "COI" | "EDO" | "ROS" | "ROD";

type BondSpec = {
  label: string;
  termMonths: number;
  periodMonths: number; // długość okresu odsetkowego
  capitalized: boolean; // czy odsetki są doliczane do wartości (kapitalizacja)
};

export const BOND_TYPES: Record<BondType, BondSpec> = {
  OTS: { label: "3-miesięczne (OTS)", termMonths: 3, periodMonths: 3, capitalized: false },
  ROR: { label: "Roczne (ROR)", termMonths: 12, periodMonths: 1, capitalized: false },
  DOR: { label: "2-letnie (DOR)", termMonths: 24, periodMonths: 1, capitalized: false },
  TOS: { label: "3-letnie (TOS)", termMonths: 36, periodMonths: 12, capitalized: true },
  COI: { label: "4-letnie (COI)", termMonths: 48, periodMonths: 12, capitalized: false },
  EDO: { label: "10-letnie (EDO)", termMonths: 120, periodMonths: 12, capitalized: true },
  ROS: { label: "6-letnie rodzinne (ROS)", termMonths: 72, periodMonths: 12, capitalized: true },
  ROD: { label: "12-letnie rodzinne (ROD)", termMonths: 144, periodMonths: 12, capitalized: true },
};

/** Rozpoznaje typ obligacji po serii, np. "EDO0935" -> EDO. */
export function detectBondType(symbol: string): BondType | null {
  const prefix = symbol.trim().toUpperCase().slice(0, 3);
  return prefix in BOND_TYPES ? (prefix as BondType) : null;
}

/** Data wykupu z serii (MMRR), np. EDO0935 -> 2035-09. Zwraca null, gdy nie da się odczytać. */
export function maturityFromSeries(symbol: string): string | null {
  const m = symbol.trim().toUpperCase().match(/^[A-Z]{3}(\d{2})(\d{2})$/);
  if (!m) return null;
  return `20${m[2]}-${m[1]}`;
}

function parseDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last)));
}

const DAY = 86_400_000;

/**
 * Oprocentowanie dla okresu `periodNo` (od 1). Brakujące okresy przyjmują ostatnią znaną stawkę.
 * Stawki w procentach, np. 6.8.
 */
export function rateForPeriod(rates: Record<number, number>, periodNo: number): number | null {
  let best: number | null = null;
  for (let p = 1; p <= periodNo; p++) if (rates[p] !== undefined) best = rates[p];
  if (best === null) {
    const known = Object.keys(rates).map(Number).sort((a, b) => a - b);
    if (known.length) best = rates[known[0]];
  }
  return best;
}

/**
 * Szacunkowa wartość jednej obligacji kupionej `purchaseDate` na dzień `asOf`.
 * Zwraca null, gdy nie znamy żadnej stawki.
 */
export function bondUnitValue(opts: {
  type: BondType;
  nominal: number;
  purchaseDate: string;
  asOf: string;
  rates: Record<number, number>;
}): number | null {
  const spec = BOND_TYPES[opts.type];
  const start = parseDate(opts.purchaseDate);
  const maturity = addMonths(start, spec.termMonths);
  let asOf = parseDate(opts.asOf);
  if (asOf < start) return opts.nominal;
  if (asOf > maturity) asOf = maturity;

  let value = opts.nominal;
  let periodNo = 1;
  let periodStart = start;
  for (;;) {
    const periodEnd = addMonths(start, spec.periodMonths * periodNo);
    const r = rateForPeriod(opts.rates, periodNo);
    if (r === null) return null;
    const rate = (r / 100) * (spec.periodMonths / 12);
    if (asOf >= periodEnd && periodEnd <= maturity) {
      // pełny okres
      if (spec.capitalized) value *= 1 + rate;
      // przy odsetkach wypłacanych (COI, ROR, DOR) wartość wraca do nominału
      if (periodEnd.getTime() === maturity.getTime() && asOf >= maturity) {
        return spec.capitalized ? value : opts.nominal * (1 + rate);
      }
      periodStart = periodEnd;
      periodNo++;
      continue;
    }
    const frac = (asOf.getTime() - periodStart.getTime()) / (periodEnd.getTime() - periodStart.getTime());
    return value * (1 + rate * Math.max(0, frac));
  }
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / DAY);
}

/**
 * Data zakupu z daty wykupu: obligacja detaliczna jest wykupywana dokładnie po okresie liczonym od dnia zakupu,
 * więc cofamy datę wykupu o długość okresu (np. EDO wykup 2035-03-15 -> zakup 2025-03-15).
 */
export function purchaseDateFromMaturity(type: BondType, maturity: string): string {
  return addMonths(parseDate(maturity), -BOND_TYPES[type].termMonths).toISOString().slice(0, 10);
}
