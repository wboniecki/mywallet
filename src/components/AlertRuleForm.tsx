"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/app/actions";
import { RULE_TYPES, RuleType } from "@/lib/alerts";

/** Formularz dodawania własnego alertu; pokazuje tylko pola potrzebne dla wybranego rodzaju. */
export default function AlertRuleForm({
  action,
  instrumentId,
  currency,
  hasAvg,
  benches = [],
  defaultBench,
}: {
  action: (s: FormState, fd: FormData) => Promise<FormState>;
  instrumentId: number;
  currency: string;
  hasAvg: boolean;
  /** benchmarki do reguły „względem benchmarku” */
  benches?: { key: string; name: string }[];
  defaultBench?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [type, setType] = useState<RuleType>("price");
  const spec = RULE_TYPES[type];
  const dirLabels: [string, string] =
    type === "price" ? ["≤ (spadnie do)", "≥ (wzrośnie do)"] :
    type === "vs_avg" ? ["poniżej średniej o", "powyżej średniej o"] :
    type === "sma_cross" ? ["poniżej średniej", "powyżej średniej"] :
    type === "vs_bench" ? ["gorszy o co najmniej", "lepszy o co najmniej"] :
    ["spadek o co najmniej", "wzrost o co najmniej"];
  return (
    <form action={formAction} className="alert-rule-form">
      <input type="hidden" name="instrumentId" value={instrumentId} />
      <label>
        Rodzaj
        <select name="type" value={type} onChange={(e) => setType(e.target.value as RuleType)}>
          {(Object.keys(RULE_TYPES) as RuleType[])
            .filter((t) => (t !== "vs_avg" || hasAvg) && (t !== "vs_bench" || benches.length > 0))
            .map((t) => (
              <option key={t} value={t}>
                {RULE_TYPES[t].label}
              </option>
            ))}
        </select>
      </label>
      {type !== "drawdown" && (
        <label>
          Kierunek
          <select name="dir" defaultValue="below" key={type}>
            <option value="below">{dirLabels[0]}</option>
            <option value="above">{dirLabels[1]}</option>
          </select>
        </label>
      )}
      {type === "vs_bench" && (
        <label>
          Benchmark
          <select name="bench" defaultValue={defaultBench}>
            {benches.map((b) => (
              <option key={b.key} value={b.key}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {type !== "sma_cross" && (
        <label>
          {type === "price" ? `Kurs (${currency})` : type === "vs_bench" ? "Próg (pp)" : "Próg (%)"}
          <input
            name="value"
            inputMode="decimal"
            required
            placeholder={type === "price" ? "np. 45,50" : "np. 15"}
            key={type}
            defaultValue={type === "vs_bench" ? 15 : undefined}
          />
        </label>
      )}
      {spec.needsN && (
        <label>
          {type === "sma_cross" ? "N sesji" : type === "vs_bench" ? "N miesięcy" : "N dni"}
          <input name="n" inputMode="numeric" required defaultValue={type === "sma_cross" ? 200 : type === "vs_bench" ? 3 : 30} key={type} />
        </label>
      )}
      <label className="check">
        <input type="checkbox" name="once" /> jednorazowy
      </label>
      <div className="actions">
        <button className="primary" disabled={pending}>
          {pending ? "Chwileczkę…" : "Dodaj alert"}
        </button>
        {state.ok && <span className="note ok">{state.ok}</span>}
        {state.error && <span className="note err">{state.error}</span>}
      </div>
    </form>
  );
}
