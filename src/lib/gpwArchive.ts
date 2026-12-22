// Archiwum notowań GPW (gpw.pl/archiwum-notowan): pliki .xls bez klucza. Używane tylko do ręcznego, ponownego importu kursów.
// Archiwum wybiera instrument po nazwie giełdowej (np. DINOPL), więc nazwę znajdujemy po ISIN w pliku z jednej sesji.
import * as XLSX from "@e965/xlsx";
import { addDays, PricePoint } from "./history";

const URL_BASE = "https://www.gpw.pl/archiwum-notowan";

/** Rodzaje instrumentów w archiwum, w których szukamy (akcje; ETF, ETC, ETN). */
const TYPES: Record<string, number[]> = { STOCK: [10], ETF: [241, 560, 561] };

export type GpwRow = { date: string; name: string; isin: string; currency: string; close: number };

/** Wiersze arkusza z archiwum; kolumny rozpoznawane po nagłówkach. */
export function parseGpwArchive(data: Uint8Array): GpwRow[] {
  const wb = XLSX.read(data, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true }) : [];
  const head = Array.from(rows[0] ?? [], (h) => String(h ?? "").trim().toLowerCase());
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`archiwum GPW ma inny układ niż oczekiwany (brak kolumny „${name}”)`);
    return i;
  };
  const [iDate, iName, iIsin, iCur, iClose] = ["data", "nazwa", "isin", "waluta", "kurs zamknięcia"].map(col);
  const out: GpwRow[] = [];
  for (const r of rows.slice(1)) {
    const date = String(r[iDate] ?? "").trim();
    const close = Number(r[iClose]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(close > 0)) continue;
    out.push({ date, name: String(r[iName] ?? "").trim(), isin: String(r[iIsin] ?? "").trim(), currency: String(r[iCur] ?? "").trim(), close });
  }
  return out;
}

/** Nazwa giełdowa po ISIN; bez ISIN-u tylko przy nazwie identycznej z tickerem (np. PZU, ETFBW20TR). */
export function findGpwName(rows: GpwRow[], isin: string | null, ticker: string | null): GpwRow | null {
  if (isin) return rows.find((r) => r.isin === isin) ?? null;
  return (ticker && rows.find((r) => r.name === ticker)) || null;
}

/** Plik z archiwum albo null, gdy GPW nie ma danych (wtedy zamiast .xls oddaje stronę HTML). */
async function fetchArchive(type: number, instrument: string, date: string): Promise<GpwRow[] | null> {
  const q = new URLSearchParams({ fetch: "1", type: String(type), instrument, date });
  const res = await fetch(`${URL_BASE}?${q}`, {
    cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) mywallet" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`gpw.pl: HTTP ${res.status}`);
  if (!(res.headers.get("content-type") ?? "").includes("excel")) {
    await res.body?.cancel();
    return null;
  }
  return parseGpwArchive(new Uint8Array(await res.arrayBuffer()));
}

/** Cała historia zamknięć instrumentu, bez korekty o splity. `near`: dzień, w którym instrument był notowany (szukamy do 7 dni wstecz). */
export async function fetchGpwHistory(opts: {
  kind: string;
  isin: string | null;
  ticker: string | null;
  near: string;
}): Promise<{ name: string; isin: string; currency: string; points: PricePoint[] }> {
  for (const type of TYPES[opts.kind] ?? TYPES.STOCK) {
    let session: GpwRow[] | null = null;
    for (let i = 0; i <= 7 && !session?.length; i++) {
      const day = addDays(opts.near, -i);
      const wd = new Date(day + "T00:00:00Z").getUTCDay();
      if (wd === 0 || wd === 6) continue;
      session = await fetchArchive(type, "", day.split("-").reverse().join("-"));
    }
    const hit = session && findGpwName(session, opts.isin, opts.ticker);
    if (!hit) continue;
    const rows = await fetchArchive(type, hit.name, "");
    if (!rows?.length) throw new Error(`gpw.pl nie oddał historii dla ${hit.name}`);
    return {
      name: hit.name,
      isin: hit.isin,
      currency: hit.currency,
      points: rows.map((r) => ({ date: r.date, close: r.close })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    };
  }
  throw new Error(
    opts.isin
      ? `w archiwum GPW nie ma instrumentu z ISIN ${opts.isin} w dniach do ${opts.near}`
      : "nie znalazłem spółki w archiwum GPW po tickerze. Wpisz ISIN w „Dane instrumentu” i spróbuj ponownie",
  );
}
