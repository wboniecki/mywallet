import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const COLS = ["data", "rodzaj", "konto", "symbol", "ilosc", "cena", "prowizja", "kwota_dywidendy", "podatek", "waluta", "kurs_nbp", "data_kursu", "notatka", "zrodlo", "gotowka"];

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v).replace(".", ",");
  const s = String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function GET() {
  const rows = getDb()
    .prepare(
      `SELECT t.trade_date, t.type, a.name, i.symbol, t.quantity, t.price, t.fee, t.amount, t.tax, t.currency, t.fx_rate, t.fx_date, t.note, t.source, t.cash
       FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN instruments i ON i.id = t.instrument_id
       ORDER BY t.trade_date, t.id`,
    )
    .raw()
    .all() as unknown[][];
  const csv = "﻿" + [COLS.join(";"), ...rows.map((r) => r.map(cell).join(";"))].join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="transakcje-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
