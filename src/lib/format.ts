const cache = new Map<string, Intl.NumberFormat>();

function nf(key: string, opts: Intl.NumberFormatOptions) {
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat("pl-PL", opts);
    cache.set(key, f);
  }
  return f;
}

export function money(n: number | null | undefined, currency = "PLN"): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  try {
    return nf(`m:${currency}`, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${nf("n2", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${currency}`;
  }
}

export function price(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return nf("p", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
}

export function qty(n: number): string {
  return nf("q", { maximumFractionDigits: 6 }).format(n);
}

export function pct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return nf("pct", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" }).format(n);
}

export function signed(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return nf("s", { style: "currency", currency: "PLN", signDisplay: "exceptZero" }).format(n);
}

export function tone(n: number | null | undefined): string {
  if (!n || Math.abs(n) < 0.005) return "";
  return n > 0 ? "pos" : "neg";
}

export const TX_LABEL: Record<string, string> = {
  BUY: "Kupno",
  SELL: "Sprzedaż",
  DIVIDEND: "Dywidenda / odsetki",
  DEPOSIT: "Wpłata",
  WITHDRAWAL: "Wypłata",
  INTEREST: "Odsetki od gotówki",
  FEE: "Opłata",
  TAX: "Podatek",
  OTHER: "Inna operacja",
};
/** Operacje pokazywane domyślnie: kupno, sprzedaż, dywidendy, wpłaty i wypłaty (bez odsetek od gotówki, opłat, podatków). */
export const MAIN_TX_TYPES = new Set(["BUY", "SELL", "DIVIDEND", "DEPOSIT", "WITHDRAWAL"]);
export const KIND_LABEL: Record<string, string> = { STOCK: "Akcja", ETF: "ETF", BOND: "Obligacja" };
export const ACCOUNT_KIND_LABEL: Record<string, string> = {
  ZWYKLE: "Zwykłe",
  IKE: "IKE",
  IKZE: "IKZE",
  OBLIGACJE: "Rejestr obligacji",
  GOTOWKA: "Gotówka / oszczędności",
};
export const CURRENCIES = ["PLN", "USD", "EUR", "GBP", "CHF", "DKK", "SEK", "NOK", "CZK"];

export function parseNumber(v: FormDataEntryValue | null): number | null {
  if (v === null) return null;
  const s = String(v).replace(/\s/g, "").replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
