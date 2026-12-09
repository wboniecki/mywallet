import Link from "next/link";
import DataTable, { Column, Row } from "@/components/DataTable";
import { MAIN_TX_TYPES, TX_LABEL, money, price, qty } from "@/lib/format";
import { cashEffect } from "@/lib/portfolio";
import { AccountRow, InstrumentRow, TxRow, toTx } from "@/lib/repo";

/** Lista transakcji z filtrami i sortowaniem; `hide` ukrywa kolumny zbędne w danym widoku (np. konto na stronie konta). */
export default function TransactionsTable({
  txs,
  accounts,
  instruments,
  hide = [],
  empty = "Brak transakcji.",
}: {
  txs: TxRow[];
  accounts: AccountRow[];
  instruments: InstrumentRow[];
  hide?: ("instrument" | "konto")[];
  empty?: string;
}) {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const inst = new Map(instruments.map((i) => [i.id, i]));

  const all: (Column & { cell: (t: TxRow) => { cell: React.ReactNode; sort: string | number | null; filter?: string | null } })[] = [
    {
      key: "data",
      label: "Data",
      filter: "date",
      cell: (t) => ({ cell: <span className="num">{t.trade_date}</span>, sort: t.trade_date, filter: t.trade_date }),
    },
    {
      key: "rodzaj",
      label: "Rodzaj",
      filter: "select",
      cell: (t) => ({ cell: TX_LABEL[t.type], sort: TX_LABEL[t.type], filter: TX_LABEL[t.type] }),
    },
    {
      key: "instrument",
      label: "Instrument",
      filter: "text",
      cell: (t) => {
        const i = t.instrument_id !== null ? inst.get(t.instrument_id) : undefined;
        if (!i) return { cell: <span className="muted">gotówka</span>, sort: null, filter: "gotówka" };
        return {
          cell: (
            <Link className="sym" href={`/instrumenty/${i.id}`} title={i.name ?? undefined}>
              {i.symbol}
            </Link>
          ),
          sort: i.symbol,
          filter: `${i.symbol} ${i.name ?? ""}`,
        };
      },
    },
    {
      key: "konto",
      label: "Konto",
      filter: "select",
      cell: (t) => {
        const a = acc.get(t.account_id);
        return {
          cell: a ? <Link href={`/konta/${a.id}`}>{a.name}</Link> : null,
          sort: a?.name ?? null,
          filter: a?.name ?? null,
        };
      },
    },
    {
      key: "ilosc",
      label: "Ilość",
      numeric: true,
      cell: (t) => ({ cell: t.quantity ? qty(t.quantity) : "", sort: t.quantity || null }),
    },
    {
      key: "cena",
      label: "Cena",
      numeric: true,
      cell: (t) => {
        const show = t.instrument_id !== null && t.type !== "DIVIDEND";
        return { cell: show ? price(t.price) : "", sort: show ? t.price : null };
      },
    },
    {
      key: "prowizja",
      label: "Prowizja / podatek",
      numeric: true,
      cell: (t) => {
        const v = t.type === "DIVIDEND" ? t.tax : t.fee;
        return { cell: v ? money(v, t.currency) : "", sort: v || null };
      },
    },
    {
      key: "kwota",
      label: "Kwota",
      numeric: true,
      cell: (t) => {
        const trade = t.instrument_id !== null;
        const total = trade && t.type !== "DIVIDEND" ? t.quantity * t.price + (t.type === "BUY" ? t.fee : -t.fee) : cashEffect(toTx(t));
        return { cell: money(total, t.currency), sort: total };
      },
    },
    {
      key: "waluta",
      label: "Waluta",
      filter: "select",
      cell: (t) => ({ cell: <span className="muted">{t.currency}</span>, sort: t.currency, filter: t.currency }),
    },
    {
      key: "kurs",
      label: "Kurs NBP",
      numeric: true,
      cell: (t) => {
        const trade = t.instrument_id !== null;
        if (t.currency === "PLN" || !trade) return { cell: "", sort: null };
        return { cell: t.fx_rate ? <span className="muted">{price(t.fx_rate)}</span> : <span className="chip warn">brak</span>, sort: t.fx_rate };
      },
    },
    {
      key: "zrodlo",
      label: "Źródło",
      filter: "select",
      cell: (t) => {
        const s = t.source === "manual" ? "ręcznie" : t.source;
        return { cell: <span className="muted small">{s}</span>, sort: s, filter: s };
      },
    },
    {
      key: "edytuj",
      label: "",
      sortable: false,
      cell: (t) => ({ cell: <Link href={`/transakcje/${t.id}`}>Edytuj</Link>, sort: null }),
    },
  ];

  const defs = all.filter((c) => !hide.includes(c.key as "instrument" | "konto"));
  // kolumny bez funkcji (DataTable jest komponentem klienckim)
  const columns: Column[] = defs.map(({ cell: _cell, ...c }) => c);
  const rows: Row[] = txs.map((t) => {
    const cells = defs.map((c) => c.cell(t));
    return { key: String(t.id), cells: cells.map((c) => c.cell), sort: cells.map((c) => c.sort), filter: cells.map((c) => c.filter ?? null), minor: !MAIN_TX_TYPES.has(t.type) };
  });

  return (
    <DataTable
      columns={columns}
      rows={rows}
      defaultSort="-data"
      empty={empty}
      mainOnly={{ label: "Tylko główne operacje", hint: "Kupno, sprzedaż, dywidendy, wpłaty i wypłaty. Bez odsetek od gotówki, opłat i podatków." }}
    />
  );
}
