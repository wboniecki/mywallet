// Import historii operacji gotówkowych z XTB (xStation: Historia konta -> eksport do Excela).
// Układ kolumn trzeba potwierdzić na prawdziwym pliku; parser szuka nagłówków po nazwach.

export type RawRow = {
  id: string;
  type: string;
  time: Date | null;
  comment: string;
  symbol: string;
  amount: number;
};

export type ImportItem = {
  externalId: string;
  type: "BUY" | "SELL" | "DIVIDEND";
  date: string;
  symbol: string;
  quoteSymbol: string;
  instrumentCurrency: string;
  quantity: number;
  price: number;
  fee: number;
  amount: number | null;
  tax: number;
  currency: string;
  note: string;
};

export type Skipped = { id: string; type: string; date: string; symbol: string; amount: number; reason: string };

const SUFFIX_CCY: Record<string, string> = {
  PL: "PLN",
  US: "USD",
  UK: "GBP",
  DE: "EUR",
  FR: "EUR",
  NL: "EUR",
  IT: "EUR",
  ES: "EUR",
  BE: "EUR",
  PT: "EUR",
  FI: "EUR",
  IE: "EUR",
  AT: "EUR",
  CH: "CHF",
  DK: "DKK",
  SE: "SEK",
  NO: "NOK",
  CZ: "CZK",
};

export function instrumentFromXtbSymbol(symbol: string): { symbol: string; quoteSymbol: string; currency: string } {
  const s = symbol.trim().toUpperCase();
  const m = s.match(/^(.+)\.([A-Z]{2})(?:_\d+)?$/);
  if (!m) return { symbol: s, quoteSymbol: s.toLowerCase(), currency: "PLN" };
  const [, base, suffix] = m;
  const currency = SUFFIX_CCY[suffix] ?? "PLN";
  // stooq: spółki z GPW bez sufiksu, zagraniczne z sufiksem rynku
  const quoteSymbol = suffix === "PL" ? base.toLowerCase() : `${base.toLowerCase()}.${suffix.toLowerCase()}`;
  return { symbol: `${base}.${suffix}`, quoteSymbol, currency };
}

function num(s: string): number {
  return Number(s.replace(/\s/g, "").replace(",", "."));
}

const TRADE_RE = /(OPEN|CLOSE)\s+(?:BUY|SELL)\s+([\d.,]+)(?:\s*\/\s*[\d.,]+)?\s*@\s*([\d.,]+)/i;

export function parseTradeComment(comment: string): { side: "OPEN" | "CLOSE"; quantity: number; price: number } | null {
  const m = comment.match(TRADE_RE);
  if (!m) return null;
  const quantity = num(m[2]);
  const price = num(m[3]);
  if (!(quantity > 0) || !(price > 0)) return null;
  return { side: m[1].toUpperCase() as "OPEN" | "CLOSE", quantity, price };
}

// Excel nie zna stref czasowych: exceljs zwraca czas „ścienny” jako UTC, więc czytamy pola UTC.
function isoDate(d: Date | null): string {
  if (!d || isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function classify(type: string): "BUY" | "SELL" | "DIVIDEND" | "TAX" | null {
  const t = type.toLowerCase();
  if (/withholding|podatek|tax/.test(t)) return "TAX";
  if (/divid/.test(t)) return "DIVIDEND";
  if (/purchase|zakup|kupno/.test(t)) return "BUY";
  if (/sale|sprzeda/.test(t)) return "SELL";
  return null;
}

export function mapCashOperations(rows: RawRow[], accountCurrency: string): { items: ImportItem[]; skipped: Skipped[] } {
  const items: ImportItem[] = [];
  const skipped: Skipped[] = [];
  const taxes: RawRow[] = [];

  for (const r of rows) {
    const date = isoDate(r.time);
    const skip = (reason: string) =>
      skipped.push({ id: r.id, type: r.type, date, symbol: r.symbol, amount: r.amount, reason });
    const kind = classify(r.type);
    if (!date) {
      skip("brak daty");
      continue;
    }
    if (!kind) {
      skip("operacja gotówkowa bez wpływu na pozycje (wpłata, wypłata, odsetki itp.)");
      continue;
    }
    if (kind === "TAX") {
      taxes.push(r);
      continue;
    }
    if (!r.symbol) {
      skip("brak symbolu instrumentu");
      continue;
    }
    const inst = instrumentFromXtbSymbol(r.symbol);
    const base = {
      externalId: `xtb:${r.id}`,
      date,
      symbol: inst.symbol,
      quoteSymbol: inst.quoteSymbol,
      instrumentCurrency: inst.currency,
      currency: accountCurrency,
      note: `XTB: ${r.comment}`.trim(),
    };

    if (kind === "DIVIDEND") {
      items.push({ ...base, type: "DIVIDEND", quantity: 0, price: 0, fee: 0, amount: round2(Math.abs(r.amount)), tax: 0 });
      continue;
    }

    const trade = parseTradeComment(r.comment);
    if (!trade) {
      skip("nie udało się odczytać ilości i ceny z komentarza");
      continue;
    }
    const total = Math.abs(r.amount);
    const sameCcy = inst.currency === accountCurrency;
    let price: number;
    let fee = 0;
    if (sameCcy) {
      price = trade.price;
      const diff = kind === "BUY" ? total - trade.quantity * price : trade.quantity * price - total;
      fee = diff > 0.005 ? round2(diff) : 0;
    } else {
      // konto w innej walucie niż instrument: cena efektywna w walucie konta (z przewalutowaniem)
      price = total / trade.quantity;
    }
    items.push({ ...base, type: kind, quantity: trade.quantity, price, fee, amount: null, tax: 0 });
  }

  // podatek u źródła dopinamy do dywidendy z tego samego dnia i symbolu
  for (const t of taxes) {
    const date = isoDate(t.time);
    const sym = t.symbol ? instrumentFromXtbSymbol(t.symbol).symbol : "";
    const div = items.find((i) => i.type === "DIVIDEND" && i.date === date && (!sym || i.symbol === sym));
    if (div) {
      div.tax = round2(div.tax + Math.abs(t.amount));
      div.note += ` | podatek: ${t.comment}`;
    } else {
      skipped.push({ id: t.id, type: t.type, date, symbol: t.symbol, amount: t.amount, reason: "podatek bez pasującej dywidendy" });
    }
  }

  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { items, skipped };
}

// ---- odczyt pliku ----

const HEADERS: Record<keyof RawRow, RegExp> = {
  id: /^(id|position|pozycja)$/i,
  type: /^(type|typ)$/i,
  time: /^(time|czas|data|date)$/i,
  comment: /^(comment|komentarz|opis)$/i,
  symbol: /^(symbol|instrument)$/i,
  amount: /^(amount|kwota)$/i,
};

function parseTime(v: unknown): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400 * 1000)); // numer seryjny Excela
  if (typeof v === "string") {
    const s = v.trim();
    let m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  }
  return null;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && v !== null) {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if (o.text !== undefined) return String(o.text);
    if (o.result !== undefined) return String(o.result);
  }
  return String(v);
}

/** Zamienia tabelę (wiersze komórek) na RawRow, szukając wiersza nagłówka. */
export function tableToRows(table: unknown[][]): RawRow[] {
  let headerIdx = -1;
  let cols: Partial<Record<keyof RawRow, number>> = {};
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    const found: Partial<Record<keyof RawRow, number>> = {};
    table[i].forEach((c, j) => {
      const t = cellText(c).trim();
      for (const [k, re] of Object.entries(HEADERS) as [keyof RawRow, RegExp][]) {
        if (found[k] === undefined && re.test(t)) found[k] = j;
      }
    });
    if (found.type !== undefined && found.amount !== undefined && found.time !== undefined) {
      headerIdx = i;
      cols = found;
      break;
    }
  }
  if (headerIdx < 0) throw new Error("Nie znaleziono nagłówka z kolumnami Type / Time / Amount (Typ / Czas / Kwota).");

  const rows: RawRow[] = [];
  for (let i = headerIdx + 1; i < table.length; i++) {
    const r = table[i];
    const get = (k: keyof RawRow) => (cols[k] === undefined ? undefined : r[cols[k]!]);
    const type = cellText(get("type")).trim();
    const amountRaw = get("amount");
    const amount = typeof amountRaw === "number" ? amountRaw : num(cellText(amountRaw));
    if (!type || !Number.isFinite(amount)) continue; // puste wiersze i podsumowania
    if (/^total|^suma/i.test(type)) continue;
    rows.push({
      id: cellText(get("id")).trim() || `row${i}`,
      type,
      time: parseTime(get("time")),
      comment: cellText(get("comment")).trim(),
      symbol: cellText(get("symbol")).trim(),
      amount,
    });
  }
  return rows;
}

export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const out: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      out.push(row);
      row = [];
      cur = "";
    } else cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    out.push(row);
  }
  return out;
}

export async function readXtbFile(name: string, data: ArrayBuffer): Promise<RawRow[]> {
  if (/\.csv$/i.test(name)) {
    return tableToRows(parseCsv(new TextDecoder("utf-8").decode(data)));
  }
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const sheets = wb.worksheets;
  const preferred = sheets.filter((s) => /cash|got[oó]wk/i.test(s.name));
  const ordered = [...preferred, ...sheets.filter((s) => !preferred.includes(s))];
  let lastErr: unknown = null;
  for (const ws of ordered) {
    const table: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      const vals = row.values as unknown[];
      table.push(Array.isArray(vals) ? vals.slice(1) : []);
    });
    try {
      return tableToRows(table);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error("Plik nie zawiera arkuszy.");
}
