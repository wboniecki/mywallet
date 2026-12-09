"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { WatchState } from "@/app/actions";

const fmt = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 4 });

/** Dodawanie do obserwowanych: ticker z XTB / TradingView / Yahoo, „Sprawdź” pokazuje, co znalazł Yahoo. */
export default function WatchAddForm({ action }: { action: (s: WatchState, fd: FormData) => Promise<WatchState> }) {
  const [state, formAction, pending] = useActionState(action, {});
  const p = state.preview;
  return (
    <form action={formAction} className="alert-rule-form watch-form">
      <label>
        Ticker
        <input name="ticker" required placeholder="PKN.PL, AAPL.US, GPW:PKN" autoComplete="off" style={{ width: 200 }} />
      </label>
      <label>
        Symbol Yahoo (opcjonalnie)
        <input name="quote_symbol" placeholder="np. DAD.WA" autoComplete="off" style={{ width: 140 }} />
      </label>
      <div className="actions">
        <button name="intent" value="check" disabled={pending}>
          Sprawdź
        </button>
        <button name="intent" value="add" className="primary" disabled={pending}>
          {pending ? "Chwileczkę…" : "Dodaj do obserwowanych"}
        </button>
      </div>
      {(p || state.ok || state.error) && (
        <div className="span-all" style={{ flexBasis: "100%" }}>
          {p && !state.ok && !state.error && (
            <span className="note ok">
              Yahoo <b>{p.quoteSymbol}</b>: {p.name ?? "(bez nazwy)"} · {p.kind === "ETF" ? "ETF" : "akcja"} · ostatni kurs {fmt(p.close)} {p.currency} ({p.date}). Zapisany
              jako <b>{p.symbol}</b>.
            </span>
          )}
          {state.ok && <span className="note ok">{state.ok}</span>}
          {state.error && <span className="note err">{state.error}</span>}
          {state.addedId && (
            <>
              {" "}
              <Link href={`/instrumenty/${state.addedId}`}>Ustaw alerty →</Link>
            </>
          )}
        </div>
      )}
    </form>
  );
}
