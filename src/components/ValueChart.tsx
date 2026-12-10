"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AreaSeries, BaselineSeries, ColorType, createChart, LineSeries, LineType, Time } from "lightweight-charts";
import type { SeriesRow } from "@/lib/series";

/** Benchmark do wykresu „Zwrot %”: punkty [data, wartość] w PLN i (dla indeksów zagranicznych) w walucie indeksu. */
export type ChartBench = { key: string; name: string; currency: string; pln: [string, number][]; local: [string, number][] | null };

const BENCH_COLORS: Record<string, string> = { wig20: "#d97706", sp500: "#7c3aed", cpi_pl: "#64748b" };
const BENCH_FALLBACK = ["#0891b2", "#db2777", "#65a30d"];

function valueOn(pts: [string, number][], date: string): number | null {
  let lo = 0;
  let hi = pts.length - 1;
  let found: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid][0] <= date) {
      found = pts[mid][1];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}
import { chartTheme, onThemeChange, plMoney, plPct, RANGES, RangeKey, rangeStart } from "./chartUtils";

type Mode = "value" | "pct";

export default function ValueChart({ rows, note, benches = [] }: { rows: SeriesRow[]; note?: string; benches?: ChartBench[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("value");
  const [range, setRange] = useState<RangeKey>("MAX");
  const [hover, setHover] = useState<SeriesRow | null>(null);
  const [themeTick, setThemeTick] = useState(0);

  const shown = useMemo(() => {
    if (!rows.length) return rows;
    const from = rangeStart(range, rows[rows.length - 1][0]);
    const out = from ? rows.filter((r) => r[0] >= from) : rows;
    return out.length ? out : rows.slice(-1);
  }, [rows, range]);

  const [onBench, setOnBench] = useState<Set<string>>(() => new Set(benches.some((b) => b.key === "wig20") ? ["wig20"] : []));
  const [localCcy, setLocalCcy] = useState(false);
  const benchColor = (key: string, i: number) => BENCH_COLORS[key] ?? BENCH_FALLBACK[i % BENCH_FALLBACK.length];
  /** benchmarki włączone, przeskalowane do 0% na początku zakresu: [klucz, nazwa, kolor, punkty %] */
  const benchLines = useMemo(() => {
    if (mode !== "pct" || !shown.length) return [];
    const from = shown[0][0];
    const to = shown[shown.length - 1][0];
    return benches
      .map((b, i) => ({ b, color: benchColor(b.key, i) }))
      .filter(({ b }) => onBench.has(b.key))
      .map(({ b, color }) => {
        const pts = localCcy && b.local ? b.local : b.pln;
        const base = valueOn(pts, from) ?? pts.find((p) => p[0] >= from)?.[1] ?? null;
        const line: [string, number][] = base ? pts.filter((p) => p[0] >= from && p[0] <= to).map((p) => [p[0], (p[1] / base - 1) * 100]) : [];
        return { key: b.key, name: b.name + (localCcy && b.local ? ` (${b.currency})` : ""), color, line };
      })
      .filter((l) => l.line.length > 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benches, onBench, localCcy, shown, mode]);

  useEffect(() => onThemeChange(() => setThemeTick((n) => n + 1)), []);

  useEffect(() => {
    const el = box.current;
    if (!el || !shown.length) return;
    const t = chartTheme();
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: t.muted, fontFamily: t.font, attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: t.line } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      crosshair: { horzLine: { labelBackgroundColor: t.accent }, vertLine: { labelBackgroundColor: t.accent } },
      localization: {
        locale: "pl-PL",
        priceFormatter: mode === "pct" ? (v: number) => `${v.toFixed(1)}%` : (v: number) => Math.round(v).toLocaleString("pl-PL"),
      },
      handleScroll: false,
      handleScale: false,
    });
    const base = shown[0][3] || 1;
    if (mode === "value") {
      const value = chart.addSeries(AreaSeries, {
        lineColor: t.accent,
        topColor: t.accentSoft,
        bottomColor: "transparent",
        lineWidth: 2,
        priceLineVisible: false,
      });
      value.setData(shown.map((r) => ({ time: r[0] as Time, value: r[1] })));
      const invested = chart.addSeries(LineSeries, {
        color: t.muted,
        lineWidth: 1,
        lineType: LineType.WithSteps,
        lineStyle: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      invested.setData(shown.map((r) => ({ time: r[0] as Time, value: r[2] })));
    } else {
      const pct = chart.addSeries(BaselineSeries, {
        baseValue: { type: "price", price: 0 },
        topLineColor: t.pos,
        topFillColor1: t.posSoft,
        topFillColor2: "transparent",
        bottomLineColor: t.neg,
        bottomFillColor1: "transparent",
        bottomFillColor2: t.negSoft,
        lineWidth: 2,
        priceLineVisible: false,
      });
      pct.setData(shown.map((r) => ({ time: r[0] as Time, value: ((r[3] || base) / base - 1) * 100 })));
      for (const l of benchLines) {
        const line = chart.addSeries(LineSeries, {
          color: l.color,
          lineWidth: 2,
          lineStyle: l.key === "cpi_pl" ? 2 : 0,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: false,
        });
        line.setData(l.line.map((p) => ({ time: p[0] as Time, value: p[1] })));
      }
    }
    chart.timeScale().fitContent();
    const byDate = new Map(shown.map((r) => [r[0], r]));
    chart.subscribeCrosshairMove((p) => {
      const key = typeof p.time === "string" ? p.time : null;
      setHover(key ? byDate.get(key) ?? null : null);
    });
    return () => chart.remove();
  }, [shown, mode, themeTick, benchLines]);

  if (!rows.length) return null;
  const first = shown[0];
  const last = shown[shown.length - 1];
  const profit = last[1] - first[1] - (last[2] - first[2]);
  const ret = first[3] ? last[3] / first[3] - 1 : null;
  const cur = hover ?? last;

  return (
    <section className="panel chart-panel">
      <div className="chart-head">
        <div>
          <h2 style={{ marginBottom: 2 }}>Wartość w czasie</h2>
          <div className="small muted">
            {range === "MAX" ? "Od początku" : RANGES.find((r) => r.key === range)?.long}:{" "}
            <span className={profit > 0 ? "pos" : profit < 0 ? "neg" : ""}>
              {profit > 0 ? "+" : ""}
              {plMoney(profit)}
            </span>{" "}
            · <span className={ret && ret > 0 ? "pos" : ret && ret < 0 ? "neg" : ""}>{plPct(ret)}</span>
            <span title="Zwrot ważony czasem (TWR): pomija wpływ wpłat i wypłat"> (TWR)</span>
          </div>
        </div>
        <div className="chart-controls">
          <div className="tabs" role="tablist" aria-label="Rodzaj wykresu">
            <button role="tab" aria-selected={mode === "value"} className={mode === "value" ? "on" : ""} onClick={() => setMode("value")}>
              Wartość
            </button>
            <button role="tab" aria-selected={mode === "pct"} className={mode === "pct" ? "on" : ""} onClick={() => setMode("pct")}>
              Zwrot %
            </button>
          </div>
          <div className="tabs" aria-label="Zakres">
            {RANGES.map((r) => (
              <button key={r.key} className={range === r.key ? "on" : ""} onClick={() => setRange(r.key)} title={r.long}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="chart-legend small">
        <span className="muted">{new Date(cur[0] + "T12:00:00Z").toLocaleDateString("pl-PL")}</span>
        {mode === "value" ? (
          <>
            <span>
              <i className="sw accent" /> wartość <b>{plMoney(cur[1])}</b>
            </span>
            <span>
              <i className="sw dash" /> wkład własny <b>{plMoney(cur[2])}</b>
            </span>
            <span>
              zysk{" "}
              <b className={cur[1] - cur[2] >= 0 ? "pos" : "neg"}>
                {cur[1] - cur[2] > 0 ? "+" : ""}
                {plMoney(cur[1] - cur[2])}
              </b>
            </span>
          </>
        ) : (
          <>
            <span>
              portfel <b>{plPct(first[3] ? cur[3] / first[3] - 1 : null)}</b>
            </span>
            {benchLines.map((l) => {
              const v = valueOn(l.line, cur[0]);
              return (
                <span key={l.key}>
                  <i className="sw" style={{ borderTopColor: l.color }} /> {l.name} <b>{plPct(v === null ? null : v / 100)}</b>
                </span>
              );
            })}
          </>
        )}
      </div>
      {mode === "pct" && benches.length > 0 && (
        <div className="chart-bench small">
          <span className="muted">Porównaj z:</span>
          {benches.map((b, i) => (
            <label key={b.key} className="check">
              <input
                type="checkbox"
                checked={onBench.has(b.key)}
                onChange={(e) =>
                  setOnBench((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(b.key);
                    else next.delete(b.key);
                    return next;
                  })
                }
              />{" "}
              <i className="sw" style={{ borderTopColor: benchColor(b.key, i) }} /> {b.name}
            </label>
          ))}
          {benches.some((b) => b.local && onBench.has(b.key)) && (
            <label className="check" title="Indeksy zagraniczne domyślnie są przeliczone na PLN kursem NBP, tak jak Twój portfel">
              <input type="checkbox" checked={localCcy} onChange={(e) => setLocalCcy(e.target.checked)} /> w walucie indeksu
            </label>
          )}
          {onBench.has("cpi_pl") && (
            <span className="muted" title="Wartość rośnie każdego dnia w tempie inflacji r/r GUS z danego miesiąca; za ostatnie miesiące bez odczytu – ostatni znany odczyt">
              inflacja: tempo r/r z GUS ⓘ
            </span>
          )}
        </div>
      )}
      <div ref={box} className="chart-box" />
      {note && <p className="muted small" style={{ margin: "8px 0 0" }}>{note}</p>}
    </section>
  );
}
