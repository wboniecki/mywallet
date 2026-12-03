// Odczyt stanu obligacji skarbowych z tekstu wyciągu (skopiowanego z PDF banku, np. Pekao).
// Wyciąg pokazuje serię, liczbę obligacji i datę wykupu; datę zakupu wyliczamy z daty wykupu.

import { BOND_TYPES, BondType, maturityFromSeries, purchaseDateFromMaturity } from "./bonds";

export type StatementLot = {
  series: string;
  type: BondType;
  quantity: number;
  maturity: string;
  purchaseDate: string;
  /** wartość całej pozycji na dzień wyciągu, jeśli bank ją podaje (PLN) */
  value?: number;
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

/** Pierwsza kwota z groszami (np. "1 148,40"), po usunięciu dat. */
function findAmount(s: string): number | null {
  const cleaned = s.replace(new RegExp(DATE.source, "g"), " ");
  const m = /(?<![\d,.])(\d{1,3}(?:[ \u00a0]\d{3})+|\d+),(\d{2})(?![\d,.])/.exec(cleaned);
  return m ? Number(`${m[1].replace(/[ \u00a0]/g, "")}.${m[2]}`) : null;
}

const ISIN = /\bPL\d{10}\b/g;

/** Data wyciągu ("... na dzień 03.12.2026"), jako RRRR-MM-DD. */
export function statementDate(text: string): string | null {
  const m = /na\s+dzie[ńn]\s+(\d{1,2})\.(\d{1,2})\.(\d{4})/i.exec(text);
  return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : null;
}

/**
 * Dzieli tekst na fragmenty, z których każdy dotyczy jednej pozycji.
 * Gdy wyciąg ma kody ISIN (np. Pekao), fragment to tekst od ISIN do następnego ISIN; wtedy nie ma znaczenia,
 * czy seria stoi przed liczbami czy po nich (zależy to od programu, z którego kopiowano tekst PDF).
 * Bez ISIN fragment zaczyna się od serii i trwa do następnej serii.
 */
function records(text: string): { series: string; type: BondType; chunk: string }[] {
  const isins = [...text.matchAll(ISIN)];
  const out: { series: string; type: BondType; chunk: string }[] = [];
  if (isins.length) {
    isins.forEach((m, i) => {
      const end = i + 1 < isins.length ? isins[i + 1].index! : text.length;
      const part = text.slice(m.index! + m[0].length, end);
      const sm = [...part.matchAll(SERIES)][0];
      if (!sm) return;
      // po ostatniej pozycji ucinamy stopkę (np. „Suma”)
      const cut = i + 1 < isins.length ? part : part.split(/\n\s*Suma\b/i)[0];
      out.push({ series: sm[0], type: sm[1] as BondType, chunk: cut.replace(sm[0], " ") });
    });
    return out;
  }
  const matches = [...text.matchAll(SERIES)];
  matches.forEach((m, i) => {
    const end = i + 1 < matches.length ? matches[i + 1].index! : text.length;
    out.push({ series: m[0], type: m[1] as BondType, chunk: text.slice(m.index! + m[0].length, end) });
  });
  return out;
}

/** Wyszukuje w tekście wyciągu kolejne pozycje: seria, a po niej (do następnej serii) liczba sztuk i data wykupu. */
export function parseBondStatement(text: string): { lots: StatementLot[]; errors: StatementError[] } {
  const lots: StatementLot[] = [];
  const errors: StatementError[] = [];
  for (const { series, type, chunk } of records(text)) {
    const snippet = `${series} ${chunk}`.replace(/\s+/g, " ").trim().slice(0, 120);
    const date = findDate(chunk);
    if (!date) {
      errors.push({ series, text: snippet, reason: "brak daty wykupu" });
      continue;
    }
    const rest = chunk.slice(0, date.index) + " " + chunk.slice(date.index + date.length);
    const quantity = findQuantity(rest);
    if (!quantity) {
      errors.push({ series, text: snippet, reason: "brak liczby obligacji" });
      continue;
    }
    const lot: StatementLot = { series, type, quantity, maturity: date.iso, purchaseDate: purchaseDateFromMaturity(type, date.iso) };
    const value = findAmount(rest);
    if (value !== null) lot.value = value;
    const expected = maturityFromSeries(series);
    if (expected && !date.iso.startsWith(expected)) lot.warning = `data wykupu ${date.iso} nie pasuje do serii (${expected})`;
    lots.push(lot);
  }
  return { lots, errors };
}
