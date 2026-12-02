// Symbole notowań (czyste funkcje, bez bazy danych).

// końcówki rynków: styl stooq/XTB (.us, .de, .uk …) -> Yahoo
const SUFFIX_TO_YAHOO: Record<string, string> = {
  PL: ".WA",
  US: "",
  UK: ".L",
  DE: ".DE",
  FR: ".PA",
  NL: ".AS",
  IT: ".MI",
  ES: ".MC",
  BE: ".BR",
  PT: ".LS",
  FI: ".HE",
  IE: ".IR",
  AT: ".VI",
  CH: ".SW",
  DK: ".CO",
  SE: ".ST",
  NO: ".OL",
  CZ: ".PR",
};
/**
 * Symbol notowań wpisany ręcznie: traktowany jako symbol Yahoo (NVDA, PKN.WA, VUSA.L).
 * Przeliczamy tylko końcówki w stylu XTB/stooq (.US, .PL, .UK …); bez końcówki zostaje bez zmian.
 */
export function normalizeQuoteSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  const m = s.match(/^(.+)\.([A-Z]{2})$/);
  if (m && m[2] in SUFFIX_TO_YAHOO) return `${m[1]}${SUFFIX_TO_YAHOO[m[2]]}`;
  return s;
}

const YAHOO_SUFFIXES = new Set(["WA", "L", "DE", "F", "PA", "AS", "MI", "MC", "BR", "LS", "HE", "IR", "VI", "SW", "CO", "ST", "OL", "PR", "TO", "HK", "T", "AX"]);

/**
 * Zamienia symbol na symbol Yahoo:
 *  "pkn" / "PKN" / "PKN.PL" -> "PKN.WA", "aapl.us" -> "AAPL", "vwce.de" -> "VWCE.DE", "VUSA.UK" -> "VUSA.L".
 * Symbol już w formacie Yahoo (np. "PKN.WA", "VUSA.L") zostaje bez zmian.
 */
export function toYahooSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (!s) return s;
  if (s.startsWith("^")) return s; // indeksy
  const m = s.match(/^(.+)\.([A-Z]{1,2})$/);
  if (!m) return `${s}.WA`; // bez końcówki = GPW
  const [, base, suffix] = m;
  if (suffix in SUFFIX_TO_YAHOO) return `${base}${SUFFIX_TO_YAHOO[suffix]}`;
  if (YAHOO_SUFFIXES.has(suffix)) return s;
  return s;
}

const SUFFIX_CCY: Record<string, string> = {
  PL: "PLN", WA: "PLN",
  US: "USD",
  UK: "GBP", L: "GBP",
  DE: "EUR", F: "EUR", FR: "EUR", PA: "EUR", NL: "EUR", AS: "EUR", IT: "EUR", MI: "EUR", ES: "EUR", MC: "EUR",
  BE: "EUR", BR: "EUR", PT: "EUR", LS: "EUR", FI: "EUR", HE: "EUR", IE: "EUR", IR: "EUR", AT: "EUR", VI: "EUR",
  CH: "CHF", SW: "CHF",
  DK: "DKK", CO: "DKK",
  SE: "SEK", ST: "SEK",
  NO: "NOK", OL: "NOK",
  CZ: "CZK", PR: "CZK",
};

/** Waluta notowań zgadnięta z końcówki symbolu (NVDA.US -> USD, VWCE.DE -> EUR). Bez końcówki: null. */
export function currencyFromSymbol(symbol: string): string | null {
  const m = symbol.trim().toUpperCase().match(/\.([A-Z]{1,2})$/);
  return m ? SUFFIX_CCY[m[1]] ?? null : null;
}
