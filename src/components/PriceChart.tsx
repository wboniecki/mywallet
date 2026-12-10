"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AreaSeries, ColorType, createChart, createSeriesMarkers, LineSeries, SeriesMarker, Time } from "lightweight-charts";
import { chartTheme, onThemeChange, RANGES, RangeKey, rangeStart } from "./chartUtils";

export type TradeMark = { date: string; type: "BUY" | "SELL"; quantity: number; price: number };

export default function PriceChart({
  points,
  trades,
  avgPrice,
  currency,
  bench,
}: {
  points: [string, number][];
  trades: TradeMark[];
  avgPrice: number | null;
  currency: string;
  /** indeks do porównania (w walucie instrumentu), rysowany przeskalowany do kursu z początku zakresu */
  bench?: { name: string; points: [string, number][] } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<RangeKey>("MAX");
  const [themeTick, setThemeTick] = useState(0);
  const [hover, setHover] = useState<[string, number] | null>(null);
  const [showBench, setShowBench] = useState(false);

  const shown = useMemo(() => {
    if (!points.length) return points;
    const from = rangeStart(range, points[points.length - 1][0]);
    const out = from ? points.filter((p) => p[0] >= from) : points;
    return out.length ? out : points.slice(-1);
  }, [points, range]);

  /** linia indeksu: indeks(d) / indeks(start) × kurs(start) */
  const benchLine = useMemo(() => {
    if (!showBench || !bench || !shown.length) return [];
    const from = shown[0][0];
    const to = shown[shown.length - 1][0];
    let base: number | null = null;
    for (const p of bench.points) if (p[0] <= from) base = p[1];
    base ??= bench.points.find((p) => p[0] >= from)?.[1] ?? null;
    if (!base) return [];
    const k = shown[0][1] / base;
    return bench.points.filter((p) => p[0] >= from && p[0] <= to).map((p): [string, number] => [p[0], p[1] * k]);
  }, [bench, showBench, shown]);

  useEffect(() => onThemeChange(() => setThemeTick((n) => n + 1)), []);

  useEffect(() => {
    const el = box.current;
    if (!el || !shown.length) return;
    const t = chartTheme();
    const fmt = (v: number) => v.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: v < 10 ? 4 : 2 });
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: t.muted, fontFamily: t.font, attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: t.line } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      crosshair: { horzLine: { labelBackgroundColor: t.accent }, vertLine: { labelBackgroundColor: t.accent } },
      localization: { locale: "pl-PL", priceFormatter: fmt },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: t.accent,
      topColor: t.accentSoft,
      bottomColor: "transparent",
      lineWidth: 2,
      priceLineVisible: false,
    });
    series.setData(shown.map((p) => ({ time: p[0] as Time, value: p[1] })));
    if (benchLine.length > 1) {
      const b = chart.addSeries(LineSeries, { color: "#d97706", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      b.setData(benchLine.map((p) => ({ time: p[0] as Time, value: p[1] })));
    }
    if (avgPrice) {
      series.createPriceLine({ price: avgPrice, color: t.muted, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "śr. cena" });
    }
    // znaczniki transakcji: na najbliższym dniu notowań (zakupy pod wykresem, sprzedaże nad)
    const dates = shown.map((p) => p[0]);
    const snap = (d: string) => dates.find((x) => x >= d) ?? null;
    const marks = new Map<string, { buy: number; sell: number }>();
    for (const tr of trades) {
      const d = snap(tr.date);
      if (!d) continue;
      const m = marks.get(d) ?? { buy: 0, sell: 0 };
      if (tr.type === "BUY") m.buy += tr.quantity;
      else m.sell += tr.quantity;
      marks.set(d, m);
    }
    const q = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 4 });
    const markers: SeriesMarker<Time>[] = [];
    for (const [d, m] of [...marks].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (m.buy) markers.push({ time: d as Time, position: "belowBar", color: t.pos, shape: "arrowUp", text: `K ${q(m.buy)}` });
      if (m.sell) markers.push({ time: d as Time, position: "aboveBar", color: t.neg, shape: "arrowDown", text: `S ${q(m.sell)}` });
    }
    createSeriesMarkers(series, markers);
    chart.timeScale().fitContent();
    const byDate = new Map(shown.map((p) => [p[0], p]));
    chart.subscribeCrosshairMove((p) => setHover(typeof p.time === "string" ? byDate.get(p.time) ?? null : null));
    return () => chart.remove();
  }, [shown, trades, avgPrice, themeTick, benchLine]);

  if (!points.length) return null;
  const first = shown[0];
  const cur = hover ?? shown[shown.length - 1];
  const change = first[1] ? cur[1] / first[1] - 1 : null;
  let benchAt: number | null = null;
  for (const p of benchLine) if (p[0] <= cur[0]) benchAt = p[1];
  const benchChange = benchAt !== null && first[1] ? benchAt / first[1] - 1 : null;

  return (
    <section className="panel chart-panel">
      <div className="chart-head">
        <h2 style={{ margin: 0 }}>Kurs</h2>
        <div className="tabs" aria-label="Zakres">
          {RANGES.map((r) => (
            <button key={r.key} className={range === r.key ? "on" : ""} onClick={() => setRange(r.key)} title={r.long}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-legend small">
        <span className="muted">{new Date(cur[0] + "T12:00:00Z").toLocaleDateString("pl-PL")}</span>
        <span>
          <b>
            {cur[1].toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} {currency}
          </b>
        </span>
        {change !== null && (
          <span className={change > 0 ? "pos" : change < 0 ? "neg" : ""}>
            {change > 0 ? "+" : ""}
            {(change * 100).toLocaleString("pl-PL", { maximumFractionDigits: 2 })}% w zakresie
          </span>
        )}
        {bench && (
          <label className="check" style={{ display: "inline-flex", gap: 4, alignItems: "center", cursor: "pointer" }}>
            <input type="checkbox" checked={showBench} onChange={(e) => setShowBench(e.target.checked)} />
            <i className="sw" style={{ borderTopColor: "#d97706" }} /> {bench.name}
            {benchChange !== null && (
              <b className={benchChange > 0 ? "pos" : benchChange < 0 ? "neg" : ""}>
                {benchChange > 0 ? "+" : ""}
                {(benchChange * 100).toLocaleString("pl-PL", { maximumFractionDigits: 2 })}%
              </b>
            )}
          </label>
        )}
        <span className="muted">K = kupno, S = sprzedaż{avgPrice ? ", przerywana linia = Twoja średnia cena" : ""}</span>
      </div>
      <div ref={box} className="chart-box" />
    </section>
  );
}
