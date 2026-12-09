// Pobieranie inflacji (GUS) i stopy referencyjnej (NBP) oraz zapis wyliczonych stawek obligacji.
import { BondType, detectBondType } from "./bonds";
import { autoRates, findGusCsvLink, parseGusCpiCsv, parseNbpRates } from "./bondAuto";
import { getDb } from "./db";
import { today } from "./repo";

export const GUS_CPI_PAGE =
  "https://stat.gov.pl/obszary-tematyczne/ceny-handel/wskazniki-cen/wskazniki-cen-towarow-i-uslug-konsumpcyjnych-pot-inflacja-/miesieczne-wskazniki-cen-towarow-i-uslug-konsumpcyjnych-od-1982-roku";
export const NBP_RATES_XML = "https://static.nbp.pl/dane/stopy/stopy_procentowe_archiwum.xml";

const HEADERS = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) mywallet" };

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { cache: "no-store", headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const utf8 = new TextDecoder("utf-8").decode(buf);
  // pliki GUS bywają w Windows-1250
  return utf8.includes("�") ? new TextDecoder("windows-1250").decode(buf) : utf8;
}

export function loadCpi(): Map<string, number> {
  const rows = getDb().prepare("SELECT month, yoy FROM cpi").all() as { month: string; yoy: number }[];
  return new Map(rows.map((r) => [r.month, r.yoy]));
}

export function loadRefRates(): { date: string; rate: number }[] {
  return getDb().prepare("SELECT date, rate FROM nbp_ref ORDER BY date").all() as { date: string; rate: number }[];
}

/** Ostatni znany miesiąc inflacji i ostatnia zmiana stopy (do strony Kursy i kopie). */
export function autoSourcesStatus(): { cpi: { month: string; yoy: number } | null; ref: { date: string; rate: number } | null } {
  const db = getDb();
  return {
    cpi: (db.prepare("SELECT month, yoy FROM cpi ORDER BY month DESC LIMIT 1").get() as { month: string; yoy: number } | undefined) ?? null,
    ref: (db.prepare("SELECT date, rate FROM nbp_ref ORDER BY date DESC LIMIT 1").get() as { date: string; rate: number } | undefined) ?? null,
  };
}

/** Zapisuje stawki wyliczone z inflacji / stopy NBP. Stawek wpisanych ręcznie nie zmienia. */
export function applyAutoRates(asOf: string = today()): number {
  const db = getDb();
  const cpi = loadCpi();
  const refRates = loadRefRates();
  const bonds = db
    .prepare(
      `SELECT i.id, i.symbol, i.bond_type, i.bond_margin, MIN(t.trade_date) AS first_buy
       FROM instruments i JOIN transactions t ON t.instrument_id = i.id AND t.type = 'BUY'
       WHERE i.kind = 'BOND' GROUP BY i.id`,
    )
    .all() as { id: number; symbol: string; bond_type: string | null; bond_margin: number | null; first_buy: string }[];
  const upsert = db.prepare(
    `INSERT INTO bond_rates(instrument_id, period_no, rate, source, note) VALUES(?, ?, ?, 'auto', ?)
     ON CONFLICT(instrument_id, period_no) DO UPDATE SET rate = excluded.rate, note = excluded.note WHERE bond_rates.source = 'auto'`,
  );
  let n = 0;
  db.transaction(() => {
    for (const b of bonds) {
      const type = (b.bond_type as BondType | null) ?? detectBondType(b.symbol);
      if (!type) continue;
      // okresy liczą się od miesiąca zakupu; seria = miesiąc sprzedaży, więc wystarcza najstarszy zakup
      for (const r of autoRates({ type, purchaseDate: b.first_buy, asOf, margin: b.bond_margin, cpi, refRates }))
        n += upsert.run(b.id, r.period, r.rate, r.note).changes;
    }
  })();
  return n;
}

/** Pobiera inflację GUS i stopy NBP, potem przelicza stawki. Błędy zwraca jako komunikaty. */
export async function syncBondRates(): Promise<{ rates: number; errors: string[] }> {
  const db = getDb();
  const errors: string[] = [];
  const hasIndexed = (db.prepare("SELECT COUNT(*) AS n FROM instruments WHERE kind = 'BOND'").get() as { n: number }).n > 0;
  if (!hasIndexed) return { rates: 0, errors };
  try {
    const html = await fetchText(GUS_CPI_PAGE);
    const link = findGusCsvLink(html, GUS_CPI_PAGE);
    if (!link) throw new Error("nie znalazłem pliku CSV na stronie GUS");
    const cpi = parseGusCpiCsv(await fetchText(link));
    if (cpi.size === 0) throw new Error("plik GUS ma nieznany układ (brak wierszy „Analogiczny miesiąc poprzedniego roku = 100”)");
    const ins = db.prepare("INSERT INTO cpi(month, yoy) VALUES(?, ?) ON CONFLICT(month) DO UPDATE SET yoy = excluded.yoy");
    db.transaction(() => {
      for (const [m, v] of cpi) if (m >= "2010-01") ins.run(m, v);
    })();
  } catch (e) {
    errors.push(`Inflacja GUS: ${(e as Error).message}`);
  }
  try {
    const refs = parseNbpRates(await fetchText(NBP_RATES_XML));
    if (refs.length === 0) throw new Error("nie odczytałem stóp z pliku NBP");
    const ins = db.prepare("INSERT INTO nbp_ref(date, rate) VALUES(?, ?) ON CONFLICT(date) DO UPDATE SET rate = excluded.rate");
    db.transaction(() => {
      for (const r of refs) ins.run(r.date, r.rate);
    })();
  } catch (e) {
    errors.push(`Stopy NBP: ${(e as Error).message}`);
  }
  return { rates: applyAutoRates(), errors };
}
