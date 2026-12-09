"use client";
import { useState } from "react";

export type MonthDiv = { label: string; full: string; cur: number; prev: number };

const GEN = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const zl = (v: number) => v.toLocaleString("pl-PL", { maximumFractionDigits: 0 }) + " zł";
const short = (v: number) =>
  v >= 1000 ? (v / 1000).toLocaleString("pl-PL", { maximumFractionDigits: v >= 10000 ? 0 : 1 }) + "k" : Math.round(v).toString();

/** Okrągła podziałka osi: 1, 2, 2,5 lub 5 × 10^n. */
function niceStep(max: number, ticks = 4): number {
  const raw = max / ticks;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function change(cur: number, prev: number) {
  if (!prev) return null;
  const d = cur / prev - 1;
  return (
    <span className={d >= 0 ? "pos" : "neg"}>
      {" "}
      ({d >= 0 ? "+" : ""}
      {(d * 100).toLocaleString("pl-PL", { maximumFractionDigits: 0 })}%)
    </span>
  );
}

export default function DividendBars({
  months,
  year,
  prevYear,
  currentMonth,
}: {
  months: MonthDiv[];
  year: string;
  prevYear: string;
  currentMonth: number; // 0–11
}) {
  const [sel, setSel] = useState<number | null>(null);
  const totalCur = months.reduce((s, m) => s + m.cur, 0);
  const totalPrev = months.reduce((s, m) => s + m.prev, 0);
  const prevToDate = months.slice(0, currentMonth + 1).reduce((s, m) => s + m.prev, 0);
  const max = Math.max(...months.map((m) => Math.max(m.cur, m.prev)), 0);
  const step = max > 0 ? niceStep(max) : 1;
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  const h = (v: number) => `${(v / top) * 100}%`;
  const m = sel != null ? months[sel] : null;

  return (
    <section className="panel">
      <div className="chart-head">
        <h2 style={{ margin: 0 }}>Dywidendy miesięcznie</h2>
        <span className="small">
          <span style={{ color: "var(--accent)" }}>■</span> {year}: <b>{zl(totalCur)}</b>
          <span style={{ color: "var(--muted)", marginLeft: 12 }}>■</span> {prevYear}: <b>{zl(totalPrev)}</b>
        </span>
      </div>
      <div className="small muted div-readout">
        {m ? (
          <>
            {m.full}: <b className="fg">{zl(m.cur)}</b> w {year}, {zl(m.prev)} w {prevYear}
            {change(m.cur, m.prev)}
          </>
        ) : (
          <>
            Od stycznia do {GEN[currentMonth]}: <b className="fg">{zl(totalCur)}</b>, rok wcześniej w tym samym
            okresie {zl(prevToDate)}
            {change(totalCur, prevToDate)}
          </>
        )}
      </div>
      <div className="divchart">
        <div className="divplot">
          {ticks.map((t) => (
            <div key={t} className="grid" style={{ bottom: h(t) }}>
              <span>{t === 0 ? "0" : short(t)}</span>
            </div>
          ))}
          <div className="bars" role="img" aria-label={`Dywidendy netto po miesiącach, ${year}: ${zl(totalCur)}, ${prevYear}: ${zl(totalPrev)}`}>
            {months.map((mm, i) => (
              <div
                key={mm.label}
                className={`m${sel === i ? " on" : ""}`}
                onMouseEnter={() => setSel(i)}
                onMouseLeave={() => setSel(null)}
                onClick={() => setSel(sel === i ? null : i)}
              >
                <span className="prev" style={{ height: h(mm.prev) }}>
                  {mm.prev > 0 && <i>{short(mm.prev)}</i>}
                </span>
                <span className="cur" style={{ height: h(mm.cur) }}>
                  {mm.cur > 0 && <i>{short(mm.cur)}</i>}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="bars-x">
          {months.map((mm, i) => (
            <span key={mm.label} className={i === currentMonth ? "now" : undefined}>
              {mm.label}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
