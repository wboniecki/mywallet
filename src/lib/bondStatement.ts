// Odczyt stanu obligacji skarbowych z tekstu wyciągu (skopiowanego z PDF banku, np. Pekao).
// Wyciąg pokazuje serię, liczbę obligacji i datę wykupu; datę zakupu wyliczamy z daty wykupu.

import { BOND_TYPES, BondType, maturityFromSeries, purchaseDateFromMaturity } from "./bonds";

export type StatementLot = {
  series: string;
  type: BondType;
  quantity: number;
  maturity: string;
  purchaseDate: string;
  /** ostrzeżenie do pokazania w podglądzie (np. data wykupu nie pasuje do serii) */
  warning?: string;
};

export type StatementError = { series: string; text: string; reason: string };

const SERIES = new RegExp(`\\b(${Object.keys(BOND_TYPES).join("|")})(\\d{4})\\b`, "g");
const DATE = /\b(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b/;
const pad = (n: string) => n.padStart(2, "0");

/** Pierwsza data w tekście jako RRRR-MM-DD. */
function findDate(s: string): { iso: string; index: number; length: number } | null {
  const m = DATE.exec(s);
  if (!m) return null;
  const iso = m[4] ? `${m[4]}-${m[5]}-${m[6]}` : `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return { iso, index: m.index, length: m[0].length };
}

/**
 * Liczba sztuk: pierwsza liczba całkowita bez części dziesiętnej, po usunięciu dat.
 * Kwoty z groszami (np. "5 000,00 zł") pomijamy, bo to wartość, nie liczba obligacji.
 */
function findQuantity(s: string): number | null {
  const cleaned = s.replace(new RegExp(DATE.source, "g"), " ");
  // liczby z separatorem tysięcy (spacja) i opcjonalną częścią dziesiętną
  const re = /(?<![\d,.])(\d{1,3}(?:[  ]\d{3})+|\d+)([,.]\d+)?(?![\d,.])/g;
  for (const m of cleaned.matchAll(re)) {
    if (m[2]) continue; // kwota z groszami
    const n = Number(m[1].replace(/[  ]/g, ""));
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

/** Wyszukuje w tekście wyciągu kolejne pozycje: seria, a po niej (do następnej serii) liczba sztuk i data wykupu. */
export function parseBondStatement(text: string): { lots: StatementLot[]; errors: StatementError[] } {
  const lots: StatementLot[] = [];
  const errors: StatementError[] = [];
  const matches = [...text.matchAll(SERIES)];
  matches.forEach((m, i) => {
    const series = m[0];
    const type = m[1] as BondType;
    const end = i + 1 < matches.length ? matches[i + 1].index! : text.length;
    const chunk = text.slice(m.index! + series.length, end);
    const snippet = (series + chunk).replace(/\s+/g, " ").trim().slice(0, 120);
    const date = findDate(chunk);
    if (!date) return errors.push({ series, text: snippet, reason: "brak daty wykupu" });
    const quantity = findQuantity(chunk.slice(0, date.index) + " " + chunk.slice(date.index + date.length));
    if (!quantity) return errors.push({ series, text: snippet, reason: "brak liczby obligacji" });
    const lot: StatementLot = { series, type, quantity, maturity: date.iso, purchaseDate: purchaseDateFromMaturity(type, date.iso) };
    const expected = maturityFromSeries(series);
    if (expected && !date.iso.startsWith(expected)) lot.warning = `data wykupu ${date.iso} nie pasuje do serii (${expected})`;
    lots.push(lot);
  });
  return { lots, errors };
}
