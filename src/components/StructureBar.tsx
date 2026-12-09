"use client";
import { useState } from "react";

export type Slice = { label: string; value: number };
type Mode = "rodzaj" | "waluta" | "konto";
const LABEL: Record<Mode, string> = { rodzaj: "Rodzaj", waluta: "Waluta", konto: "Konto" };
const COLORS = ["var(--accent)", "#2a9d8f", "#e9a23b", "#8e6bbf", "#d1495b", "#5b8c5a", "#7a8896", "#c97c5d"];

export default function StructureBar({ groups }: { groups: Record<Mode, Slice[]> }) {
  const [mode, setMode] = useState<Mode>("rodzaj");
  const slices = groups[mode].filter((s) => s.value > 0.005).sort((a, b) => b.value - a.value);
  const total = slices.reduce((s, x) => s + x.value, 0);
  const fmt = (v: number) => v.toLocaleString("pl-PL", { maximumFractionDigits: 0 }) + " zł";
  return (
    <section className="panel">
      <div className="chart-head">
        <h2 style={{ margin: 0 }}>Struktura</h2>
        <div className="tabs" aria-label="Podział">
          {(Object.keys(LABEL) as Mode[]).map((m) => (
            <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
              {LABEL[m]}
            </button>
          ))}
        </div>
      </div>
      <div className="stack" role="img" aria-label={slices.map((s) => `${s.label} ${Math.round((s.value / total) * 100)}%`).join(", ")}>
        {slices.map((s, i) => (
          <span key={s.label} style={{ width: `${(s.value / total) * 100}%`, background: COLORS[i % COLORS.length] }} title={`${s.label}: ${fmt(s.value)}`} />
        ))}
      </div>
      <ul className="legend">
        {slices.map((s, i) => (
          <li key={s.label}>
            <i style={{ background: COLORS[i % COLORS.length] }} />
            <span>{s.label}</span>
            <b>{((s.value / total) * 100).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%</b>
            <span className="muted">{fmt(s.value)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
