// Import historii z XTB (xStation: Historia konta -> eksport do Excela).
// Każdy rachunek walutowy (PLN, USD, EUR) to osobny plik z arkuszami:
// "Cash Operations" (Type, Instrument, Ticker, Category, Time, Amount, ID, Comment, Product, Position ID),
// "Open Positions" (do sprawdzenia zgodności) i "Closed Positions".
import { currencyFromSymbol, toYahooSymbol } from "./symbols";

export type RawRow = {
  id: string;
  type: string;
  time: Date | null;
  comment: string;
  symbol: string;
  name: string;
  category: string;
  amount: number;
  positionId: string;
};

export type ImportItem = {
  externalId: string;
  type: "BUY" | "SELL" | "DIVIDEND";
  date: string;
  symbol: string;
  name: string | null;
  kind: "STOCK" | "ETF";
  quoteSymbol: string;
  instrumentCurrency: string;
  quantity: number;
  price: number;
  fee: number;
  amount: number | null;
  tax: number;
  currency: string;
  note: string;
  positionId?: string;
};

export type Skipped = { id: string; type: string; date: string; symbol: string; amount: number; reason: string };

export type OpenPosition = { symbol: string; quantity: number };
/** Pojedyncza otwarta pozycja (lot) z arkusza Open Positions: wolumen i cena otwarcia po ewentualnym splicie. */
export type OpenLot = { positionId: string; symbol: string; quantity: number; openPrice: number };

export type XtbFile = { rows: RawRow[]; accountCurrency: string | null; openPositions: OpenPosition[] | null; openLots: OpenLot[] };

export function instrumentFromXtbSymbol(symbol: string): { symbol: string; quoteSymbol: string; currency: string } {
  const s = symbol.trim().toUpperCase().replace(/_\d+$/, "");
  return { symbol: s, quoteSymbol: toYahooSymbol(s), currency: currencyFromSymbol(s) ?? "PLN" };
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

// XTB podaje czas w UTC; transakcję księgujemy pod datą polską.
function warsawDate(d: Date | null): string {
  if (!d || isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

type Kind = "BUY" | "SELL" | "DIVIDEND" | "TAX" | "FEE" | "IGNORE";

function classify(type: string): Kind {
  const t = type.toLowerCase();
  if (/interest|odsetk/.test(t)) return "IGNORE"; // odsetki od wolnych środków i podatek od nich
  if (/withholding|podatek|\btax\b/.test(t)) return "TAX";
  if (/divid/.test(t)) return "DIVIDEND";
  if (/sec fee|fee|opłata|prowizja|commission/.test(t)) return "FEE";
  if (/purchase|zakup|kupno/.test(t)) return "BUY";
  if (/\bsell\b|sale|sprzeda/.test(t)) return "SELL";
  return "IGNORE";
}

function kindFromCategory(category: string): "STOCK" | "ETF" | null {
  const c = category.trim().toUpperCase();
  if (c === "" || c === "STOCK" || c === "AKCJE") return "STOCK";
  if (["ETF", "ETC", "ETN"].includes(c)) return "ETF";
  return null; // CFD, krypto itp.
}

const IGNORE_REASON = "operacja gotówkowa bez wpływu na pozycje (wpłata, przewalutowanie, odsetki od wolnych środków)";

export function mapCashOperations(
  rows: RawRow[],
  accountCurrency: string,
  openLots: OpenLot[] = [],
): { items: ImportItem[]; skipped: Skipped[] } {
  const items: ImportItem[] = [];
  const skipped: Skipped[] = [];
  const taxes: RawRow[] = [];
  const fees: RawRow[] = [];

  for (const r of rows) {
    const date = warsawDate(r.time);
    const skip = (reason: string) => skipped.push({ id: r.id, type: r.type, date, symbol: r.symbol, amount: r.amount, reason });
    const kind = classify(r.type);
    if (!date) {
      skip("brak daty");
      continue;
    }
    if (kind === "IGNORE") {
      skip(IGNORE_REASON);
      continue;
    }
    if (kind === "TAX") {
      taxes.push(r);
      continue;
    }
    if (kind === "FEE") {
      fees.push(r);
      continue;
    }
    if (!r.symbol) {
      skip("brak symbolu instrumentu");
      continue;
    }
    const instKind = kindFromCategory(r.category);
    if (!instKind) {
      skip(`instrument typu ${r.category} (CFD, kryptowaluty) nie jest śledzony`);
      continue;
    }
    const inst = instrumentFromXtbSymbol(r.symbol);
    const base = {
      externalId: `xtb:${r.id}`,
      date,
      symbol: inst.symbol,
      name: r.name || null,
      kind: instKind,
      quoteSymbol: inst.quoteSymbol,
      instrumentCurrency: inst.currency,
      currency: accountCurrency,
      note: `XTB: ${r.comment}`.trim(),
      positionId: r.positionId || undefined,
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
    const nominal = trade.quantity * trade.price;
    // Instrument notowany w walucie rachunku? (np. IUIT.UK w USD, V80A.DE w EUR): kwota ≈ ilość × cena
    const sameCcy = Math.abs(total - nominal) <= Math.max(0.02, nominal * 0.01);
    let price: number;
    let fee = 0;
    let instrumentCurrency = base.instrumentCurrency;
    if (sameCcy) {
      instrumentCurrency = accountCurrency;
      price = trade.price;
      const diff = kind === "BUY" ? total - nominal : nominal - total;
      fee = diff > 0.005 ? round2(diff) : 0;
    } else {
      // przewalutowanie przy zakupie: cena efektywna w walucie rachunku
      price = total / trade.quantity;
    }
    items.push({ ...base, instrumentCurrency, type: kind, quantity: trade.quantity, price, fee, amount: null, tax: 0 });
  }

  // podatek u źródła dopinamy do dywidendy z tego samego dnia i symbolu
  for (const t of taxes) {
    const date = warsawDate(t.time);
    const sym = t.symbol ? instrumentFromXtbSymbol(t.symbol).symbol : "";
    const div = items.find((i) => i.type === "DIVIDEND" && i.date === date && (!sym || i.symbol === sym));
    if (div) {
      div.tax = round2(div.tax + Math.abs(t.amount));
      div.note += ` | podatek: ${t.comment}`;
    } else {
      skipped.push({ id: t.id, type: t.type, date, symbol: t.symbol, amount: t.amount, reason: "podatek bez pasującej dywidendy" });
    }
  }

  // opłaty (np. SEC fee doliczane dzień po sprzedaży w USA) dopinamy do sprzedaży tej samej pozycji
  for (const f of fees) {
    const date = warsawDate(f.time);
    const sym = f.symbol ? instrumentFromXtbSymbol(f.symbol).symbol : "";
    const sameSymbol = items.filter((i) => i.type !== "DIVIDEND" && i.symbol === sym && i.date <= date);
    const tx =
      (f.positionId && [...sameSymbol].reverse().find((i) => i.type === "SELL" && i.positionId === f.positionId)) ||
      [...sameSymbol].reverse().find((i) => i.type === "SELL" && daysApart(i.date, date) <= 5) ||
      items.find((i) => i.type !== "DIVIDEND" && i.date === date && i.symbol === sym);
    if (tx) {
      tx.fee = round2(tx.fee + Math.abs(f.amount));
      tx.note += ` | ${f.comment}`;
    } else {
      skipped.push({ id: f.id, type: f.type, date, symbol: f.symbol, amount: f.amount, reason: "opłata bez pasującej transakcji" });
    }
  }

  applySplits(items, openLots);

  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { items, skipped };
}

function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(b) - Date.parse(a)) / 86_400_000;
}

/**
 * Historia gotówkowa XTB nie zawiera splitów (np. 1:10). Jeśli otwarta pozycja ma dziś
 * inny wolumen niż kupiony, a wartość zakupu się zgadza (wolumen × cena otwarcia), przeliczamy partię.
 */
function applySplits(items: ImportItem[], openLots: OpenLot[]) {
  for (const lot of openLots) {
    const buys = items.filter((i) => i.type === "BUY" && i.positionId === lot.positionId);
    if (!buys.length || items.some((i) => i.type === "SELL" && i.positionId === lot.positionId)) continue;
    const bought = buys.reduce((s, i) => s + i.quantity, 0);
    if (Math.abs(bought - lot.quantity) < 1e-6 || bought <= 0) continue;
    const ratio = lot.quantity / bought;
    const boughtValue = buys.reduce((s, i) => s + i.quantity * parseTradeComment(i.note)!.price, 0);
    // zgodność wartości: split nie zmienia wartości partii
    if (Math.abs(boughtValue - lot.quantity * lot.openPrice) > Math.max(0.05, boughtValue * 0.01)) continue;
    const label = ratio >= 1 ? `1:${round6(ratio)}` : `${round6(1 / ratio)}:1`;
    for (const b of buys) {
      b.quantity = round6(b.quantity * ratio);
      b.price = b.price / ratio;
      b.note += ` | skorygowano o split ${label}`;
    }
  }
}

/** Porównuje stan z importu (kupno − sprzedaż) z otwartymi pozycjami z raportu XTB. */
export function reconcile(items: ImportItem[], open: OpenPosition[]): { symbol: string; imported: number; xtb: number }[] {
  const qty = new Map<string, number>();
  for (const i of items) {
    if (i.type === "BUY") qty.set(i.symbol, (qty.get(i.symbol) ?? 0) + i.quantity);
    if (i.type === "SELL") qty.set(i.symbol, (qty.get(i.symbol) ?? 0) - i.quantity);
  }
  const xtb = new Map(open.map((o) => [instrumentFromXtbSymbol(o.symbol).symbol, o.quantity]));
  const out: { symbol: string; imported: number; xtb: number }[] = [];
  for (const s of new Set([...qty.keys(), ...xtb.keys()])) {
    const a = round6(qty.get(s) ?? 0);
    const b = round6(xtb.get(s) ?? 0);
    if (Math.abs(a - b) > 1e-6) out.push({ symbol: s, imported: a, xtb: b });
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

// ---- odczyt pliku ----

const HEADERS: Record<Exclude<keyof RawRow, never>, RegExp> = {
  id: /^(id|operation id)$/i,
  type: /^(type|typ)$/i,
  time: /^(time|czas|data|date)$/i,
  comment: /^(comment|komentarz|opis)$/i,
  symbol: /^(ticker|symbol)$/i,
  name: /^(instrument|nazwa)$/i,
  category: /^(category|kategoria)$/i,
  amount: /^(amount|kwota)$/i,
  positionId: /^(position id|id pozycji)$/i,
};

function parseTime(v: unknown): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 86400 * 1000)); // numer seryjny Excela
  if (typeof v === "string") {
    const s = v.trim();
    if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) return new Date(s); // ISO z UTC
    let m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  }
  return null;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if (o.text !== undefined) return String(o.text);
    if (o.result !== undefined) return String(o.result);
  }
  return String(v);
}

function findHeader(table: unknown[][], required: (keyof RawRow)[]): { idx: number; cols: Partial<Record<keyof RawRow, number>> } | null {
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    const found: Partial<Record<keyof RawRow, number>> = {};
    (table[i] ?? []).forEach((c, j) => {
      const t = cellText(c).trim();
      for (const [k, re] of Object.entries(HEADERS) as [keyof RawRow, RegExp][]) {
        if (found[k] === undefined && re.test(t)) found[k] = j;
      }
    });
    if (required.every((k) => found[k] !== undefined)) return { idx: i, cols: found };
  }
  return null;
}

/** Zamienia tabelę (wiersze komórek) na RawRow, szukając wiersza nagłówka. */
export function tableToRows(table: unknown[][]): RawRow[] {
  const h = findHeader(table, ["type", "time", "amount"]);
  if (!h) throw new Error("Nie znaleziono nagłówka z kolumnami Type / Time / Amount (Typ / Czas / Kwota).");
  const { idx, cols } = h;
  const rows: RawRow[] = [];
  for (let i = idx + 1; i < table.length; i++) {
    const r = table[i] ?? [];
    const get = (k: keyof RawRow) => (cols[k] === undefined ? undefined : r[cols[k]!]);
    const type = cellText(get("type")).trim();
    const amountRaw = get("amount");
    const amount = typeof amountRaw === "number" ? amountRaw : num(cellText(amountRaw));
    if (!type || !Number.isFinite(amount)) continue; // puste wiersze
    if (/^total|^suma/i.test(type)) continue;
    rows.push({
      id: cellText(get("id")).trim() || `row${i}`,
      type,
      time: parseTime(get("time")),
      comment: cellText(get("comment")).trim(),
      symbol: cellText(get("symbol")).trim(),
      name: cellText(get("name")).trim(),
      category: cellText(get("category")).trim(),
      amount,
      positionId: cellText(get("positionId")).trim(),
    });
  }
  return rows;
}

/** Arkusz "Open Positions": wiersze podsumowania instrumentu (bez typu BUY/SELL) z łącznym wolumenem i walutą rachunku. */
export function readOpenPositions(table: unknown[][]): { positions: OpenPosition[]; lots: OpenLot[]; currency: string | null } {
  let currency: string | null = null;
  const positions: OpenPosition[] = [];
  const lots: OpenLot[] = [];
  let header: Record<string, number> | null = null;
  for (const row of table) {
    const cells = (row ?? []).map((c) => cellText(c).trim());
    if (!header) {
      // wiersz z podsumowaniem: Product | Metric | Amount | Currency
      if (cells[1] === "Open position value" && /^[A-Z]{3}$/.test(cells[3] ?? "")) currency = cells[3];
      if (cells.includes("Ticker") && cells.includes("Volume")) {
        header = Object.fromEntries(cells.map((c, i) => [c, i]));
      }
      continue;
    }
    const ticker = cells[header["Ticker"]];
    const type = cells[header["Type"]];
    const vol = Number(cells[header["Volume"]]);
    // wiersz zbiorczy instrumentu ma pustą kolumnę Type; wiersze BUY to pojedyncze pozycje
    if (ticker && !type && Number.isFinite(vol)) positions.push({ symbol: ticker, quantity: vol });
    const posId = cells[header["Instrument/Position"]];
    const openPrice = Number(cells[header["Open price"]]);
    if (ticker && type && posId && Number.isFinite(vol) && Number.isFinite(openPrice))
      lots.push({ positionId: posId, symbol: ticker, quantity: vol, openPrice });
  }
  return { positions, lots, currency };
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

function currencyFromFileName(name: string): string | null {
  const m = name.match(/^([A-Z]{3})_\d{4}-\d{2}-\d{2}/);
  return m ? m[1] : null;
}

export async function readXtbFile(name: string, data: ArrayBuffer): Promise<XtbFile> {
  if (/\.csv$/i.test(name)) {
    return {
      rows: tableToRows(parseCsv(new TextDecoder("utf-8").decode(data))),
      accountCurrency: currencyFromFileName(name),
      openPositions: null,
      openLots: [],
    };
  }
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const toTable = (ws: (typeof wb.worksheets)[number]) => {
    const table: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals = row.values as unknown[];
      table[n - 1] = Array.isArray(vals) ? vals.slice(1) : [];
    });
    return Array.from(table, (r) => r ?? []);
  };

  let accountCurrency = currencyFromFileName(name);
  let openPositions: OpenPosition[] | null = null;
  let openLots: OpenLot[] = [];
  const openSheet = wb.worksheets.find((s) => /open position|otwarte/i.test(s.name));
  if (openSheet) {
    const op = readOpenPositions(toTable(openSheet));
    openPositions = op.positions;
    openLots = op.lots;
    accountCurrency = op.currency ?? accountCurrency;
  }

  const sheets = wb.worksheets;
  const preferred = sheets.filter((s) => /cash|got[oó]wk/i.test(s.name));
  const ordered = [...preferred, ...sheets.filter((s) => !preferred.includes(s))];
  let lastErr: unknown = null;
  for (const ws of ordered) {
    try {
      return { rows: tableToRows(toTable(ws)), accountCurrency, openPositions, openLots };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error("Plik nie zawiera arkuszy.");
}
