// Kursy spółek i ETF-ów z USA z Tiingo (darmowy klucz API w TIINGO_API_KEY). Używane tylko do ręcznego, ponownego importu kursów.
import { PricePoint } from "./history";

const API = "https://api.tiingo.com/tiingo/daily";

const apiKey = () => process.env.TIINGO_API_KEY?.trim() || null;

/** Ticker w Tiingo z symbolu Yahoo (KO, BRK-B); null dla instrumentów spoza USA. */
export function tiingoTicker(quoteSymbol: string | null, currency: string): string | null {
  const s = quoteSymbol?.trim().toUpperCase() ?? "";
  return currency === "USD" && /^[A-Z][A-Z0-9-]*$/.test(s) ? s : null;
}

/** Źródło jest dostępne tylko dla instrumentów z USA i z ustawionym kluczem. */
export function tiingoAvailable(quoteSymbol: string | null, currency: string): boolean {
  return apiKey() !== null && tiingoTicker(quoteSymbol, currency) !== null;
}

/** Surowe zamknięcia (`close`, bez korekty o splity i dywidendy) z odpowiedzi Tiingo. */
export function parseTiingoPrices(json: unknown): PricePoint[] {
  if (!Array.isArray(json)) throw new Error("Tiingo: nieoczekiwana odpowiedź");
  return (json as { date?: unknown; close?: unknown }[])
    .map((r) => ({ date: String(r?.date ?? "").slice(0, 10), close: Number(r?.close) }))
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date) && p.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

async function get(path: string, key: string, ticker: string): Promise<unknown> {
  // klucz w nagłówku, nie w adresie, żeby nie trafił do logów
  const res = await fetch(`${API}/${path}`, {
    cache: "no-store",
    headers: { Authorization: `Token ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401 || res.status === 403) throw new Error("Tiingo odrzuciło klucz (sprawdź TIINGO_API_KEY)");
  if (res.status === 404) throw new Error(`Tiingo nie zna tickera ${ticker}`);
  if (res.status === 429) throw new Error("Tiingo: przekroczony limit zapytań, spróbuj później");
  if (!res.ok) throw new Error(`Tiingo: HTTP ${res.status}`);
  return res.json();
}

/** Nazwa spółki i surowe kursy z okresu. */
export async function fetchTiingoHistory(ticker: string, from: string, to: string): Promise<{ name: string; points: PricePoint[] }> {
  const key = apiKey();
  if (!key) throw new Error("brak klucza TIINGO_API_KEY");
  const t = encodeURIComponent(ticker);
  const meta = (await get(t, key, ticker)) as { name?: string } | null;
  const points = parseTiingoPrices(await get(`${t}/prices?startDate=${from}&endDate=${to}`, key, ticker));
  return { name: meta?.name ? `${ticker}, ${meta.name}` : ticker, points };
}
