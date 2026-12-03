"use client";

import { useActionState, useMemo, useState } from "react";
import { saveTransaction, type FormState } from "@/app/actions";
import { BOND_TYPES, BondType, detectBondType, maturityFromSeries } from "@/lib/bonds";
import { currencyFromSymbol } from "@/lib/symbols";

type Inst = { symbol: string; name: string | null; kind: string; currency: string; quote_symbol: string | null };
type Tx = {
  id: number;
  type: string;
  account: string;
  symbol: string;
  trade_date: string;
  quantity: number;
  price: number;
  fee: number;
  amount: number | null;
  tax: number;
  currency: string;
  note: string | null;
};

const CURRENCIES = ["PLN", "USD", "EUR", "GBP", "CHF", "DKK", "SEK", "NOK", "CZK"];
const n = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? "" : String(v).replace(".", ","));
const parse = (s: string) => Number(s.replace(/\s/g, "").replace(",", ".")) || 0;

export default function TxForm({
  accounts,
  instruments,
  tx,
  defaultDate,
  cashAccounts = [],
}: {
  accounts: string[];
  instruments: Inst[];
  tx?: Tx;
  defaultDate: string;
  /** konta, które śledzą wolne środki (przy kupnie sprawdzamy saldo i można dodać wpłatę) */
  cashAccounts?: string[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveTransaction, {});
  const [type, setType] = useState(tx?.type ?? "BUY");
  const [symbol, setSymbol] = useState(tx?.symbol ?? "");
  const [quantity, setQuantity] = useState(n(tx?.quantity));
  const [priceS, setPrice] = useState(n(tx?.price));
  const [fee, setFee] = useState(n(tx?.fee));
  const [account, setAccount] = useState(tx?.account ?? accounts[0] ?? "");
  const known = useMemo(() => new Map(instruments.map((i) => [i.symbol, i])), [instruments]);
  const sym = symbol.trim().toUpperCase();
  const existing = known.get(sym);
  const bondType = detectBondType(sym);
  const [newKind, setNewKind] = useState(bondType ? "BOND" : "STOCK");
  const kind = existing?.kind ?? newKind;
  const [currency, setCurrency] = useState(tx?.currency ?? "PLN");
  const [instCurrency, setInstCurrency] = useState("PLN");
  const effectiveCurrency = existing && !tx ? existing.currency : currency;
  const total = parse(quantity) * parse(priceS) + (type === "SELL" ? -1 : 1) * parse(fee);

  return (
    <form action={action} className="grid panel" key={state.ok ?? "form"}>
      {tx && <input type="hidden" name="id" value={tx.id} />}
      <div className="span-all seg" role="radiogroup" aria-label="Rodzaj transakcji">
        {[
          ["BUY", "Kupno"],
          ["SELL", "Sprzedaż"],
          ["DIVIDEND", "Dywidenda / odsetki"],
        ].map(([v, l]) => (
          <label key={v}>
            <input type="radio" name="type" value={v} checked={type === v} onChange={() => setType(v)} />
            <span>{l}</span>
          </label>
        ))}
      </div>

      <label>
        Data
        <input id="trade_date" name="trade_date" type="date" defaultValue={tx?.trade_date ?? defaultDate} required />
      </label>
      <label>
        Konto
        <input id="account" name="account" list="accounts" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="np. XTB, IKE mBank" required />
        <datalist id="accounts">
          {accounts.map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
      </label>
      <label>
        Symbol
        <input
          id="symbol"
          name="symbol"
          list="symbols"
          value={symbol}
          onChange={(e) => {
            setSymbol(e.target.value);
            const i = known.get(e.target.value.trim().toUpperCase());
            if (i) setCurrency(i.currency);
            else if (detectBondType(e.target.value)) {
              setNewKind("BOND");
              setCurrency("PLN");
            } else {
              const c = currencyFromSymbol(e.target.value);
              if (c) {
                setCurrency(c);
                setInstCurrency(c);
              }
            }
          }}
          placeholder="PKN, AAPL.US, EDO0935"
          autoComplete="off"
          required
        />
        <datalist id="symbols">
          {instruments.map((i) => (
            <option key={i.symbol} value={i.symbol}>
              {i.name ?? ""}
            </option>
          ))}
        </datalist>
      </label>
      <label>
        Waluta transakcji
        <select id="currency" name="currency" value={effectiveCurrency} onChange={(e) => setCurrency(e.target.value)}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>

      {sym && !existing && (
        <fieldset className="span-all grid" style={{ border: "1px dashed var(--line)", borderRadius: 8, padding: 12, margin: 0 }}>
          <legend className="small muted">Nowy instrument: {sym}</legend>
          <label>
            Rodzaj
            <select id="inst_kind" name="inst_kind" value={kind} onChange={(e) => setNewKind(e.target.value)}>
              <option value="STOCK">Akcja</option>
              <option value="ETF">ETF</option>
              <option value="BOND">Obligacja skarbowa</option>
            </select>
          </label>
          <label>
            Nazwa (opcjonalnie)
            <input id="inst_name" name="inst_name" placeholder={bondType ? BOND_TYPES[bondType].label : "np. Orlen"} />
          </label>
          {kind !== "BOND" ? (
            <>
              <label>
                Waluta notowań instrumentu
                <select id="inst_currency" name="inst_currency" value={instCurrency} onChange={(e) => setInstCurrency(e.target.value)}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Symbol notowań (Yahoo)
                <input id="inst_quote" name="inst_quote" placeholder={sym.includes(".") ? sym : `${sym}.WA`} />
              </label>
              <p className="span-all small muted" style={{ margin: 0 }}>
                Symbol notowań jak na finance.yahoo.com: GPW z końcówką .WA (PKN.WA), USA bez końcówki (NVDA), Xetra .DE (VWCE.DE), Londyn .L. Można też wpisać styl XTB (NVDA.US, PKN.PL). Puste = symbol instrumentu.
              </p>
            </>
          ) : (
            <>
              <label>
                Wartość nominalna
                <input id="inst_nominal" name="inst_nominal" defaultValue="100" inputMode="decimal" />
              </label>
              <p className="span-all small muted" style={{ margin: 0 }}>
                {bondType
                  ? `${BOND_TYPES[bondType as BondType].label}, wykup ${maturityFromSeries(sym) ?? "?"}. `
                  : "Seria nie wygląda na obligację skarbową (np. EDO0935). "}
                Oprocentowanie kolejnych lat uzupełnisz w karcie instrumentu.
              </p>
            </>
          )}
        </fieldset>
      )}

      {type !== "DIVIDEND" ? (
        <>
          <label>
            Ilość {kind === "BOND" ? "(sztuk)" : ""}
            <input id="quantity" name="quantity" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          </label>
          <label>
            Cena za sztukę
            <input id="price" name="price" inputMode="decimal" value={priceS} onChange={(e) => setPrice(e.target.value)} placeholder={kind === "BOND" ? "100 lub 99,90" : ""} required />
          </label>
          <label>
            Prowizja
            <input id="fee" name="fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0" />
          </label>
          {kind === "BOND" && type === "BUY" && (
            <label>
              Oprocentowanie 1. okresu (%)
              <input id="bond_rate" name="bond_rate" inputMode="decimal" placeholder="np. 6,55" />
            </label>
          )}
          {type === "BUY" && !tx && cashAccounts.includes(account.trim()) && (
            <label className="check span-all" style={{ color: "var(--fg)" }}>
              <input id="add_deposit" type="checkbox" name="add_deposit" value="1" /> Dodaj wpłatę na ten zakup (ta sama kwota i data)
              <span className="muted small"> konto „{account.trim()}” śledzi gotówkę, więc zakup musi mieć pokrycie w saldzie</span>
            </label>
          )}
          <p className="span-all muted small" style={{ margin: 0 }}>
            {type === "BUY" ? "Do zapłaty" : "Do otrzymania"}:{" "}
            <strong className="num">
              {total.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {effectiveCurrency}
            </strong>
          </p>
        </>
      ) : (
        <>
          <label>
            Kwota brutto
            <input id="amount" name="amount" inputMode="decimal" defaultValue={n(tx?.amount)} required />
          </label>
          <label>
            Podatek pobrany
            <input id="tax" name="tax" inputMode="decimal" defaultValue={n(tx?.tax)} placeholder="0" />
          </label>
          <label>
            Liczba akcji (opcjonalnie)
            <input id="quantity" name="quantity" inputMode="decimal" defaultValue={n(tx?.quantity)} />
          </label>
        </>
      )}

      <label className="span-all">
        Notatka
        <input id="note" name="note" defaultValue={tx?.note ?? ""} />
      </label>

      <div className="actions span-all">
        <button className="primary" disabled={pending}>
          {pending ? "Zapisuję…" : tx ? "Zapisz zmiany" : "Zapisz"}
        </button>
        {!tx && (
          <button name="next" value="again" disabled={pending}>
            Zapisz i dodaj kolejną
          </button>
        )}
        {state.ok && <span className="note ok">{state.ok}</span>}
        {state.error && <span className="note err">{state.error}</span>}
      </div>
      <p className="span-all muted small" style={{ margin: 0 }}>
        Dla walut obcych kurs NBP z dnia roboczego poprzedzającego transakcję zostanie pobrany automatycznie.
      </p>
    </form>
  );
}
