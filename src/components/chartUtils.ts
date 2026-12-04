// Wspólne pomocniki wykresów (strona przeglądarki).

export type RangeKey = "1M" | "3M" | "YTD" | "1R" | "3L" | "MAX";
export const RANGES: { key: RangeKey; label: string; long: string }[] = [
  { key: "1M", label: "1M", long: "Ostatni miesiąc" },
  { key: "3M", label: "3M", long: "Ostatnie 3 miesiące" },
  { key: "YTD", label: "Od 1.01", long: "Od początku roku" },
  { key: "1R", label: "1R", long: "Ostatni rok" },
  { key: "3L", label: "3L", long: "Ostatnie 3 lata" },
  { key: "MAX", label: "Max", long: "Od początku" },
];

/** Pierwszy dzień zakresu względem ostatniej daty wykresu; null = cała historia. */
export function rangeStart(range: RangeKey, last: string): string | null {
  const d = new Date(last + "T00:00:00Z");
  switch (range) {
    case "1M":
      d.setUTCMonth(d.getUTCMonth() - 1);
      break;
    case "3M":
      d.setUTCMonth(d.getUTCMonth() - 3);
      break;
    case "YTD":
      return `${last.slice(0, 4)}-01-01`;
    case "1R":
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      break;
    case "3L":
      d.setUTCFullYear(d.getUTCFullYear() - 3);
      break;
    default:
      return null;
  }
  return d.toISOString().slice(0, 10);
}

export const plMoney = (v: number, currency = "zł") =>
  `${v.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
export const plPct = (v: number | null) =>
  v === null || !Number.isFinite(v) ? "–" : `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

/** Kolory z motywu strony (zmienne CSS), żeby wykres pasował do trybu jasnego i ciemnego. */
export function chartTheme() {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  const accent = v("--accent", "#1f5f8b");
  const pos = v("--pos", "#12794a");
  const neg = v("--neg", "#b42318");
  return {
    accent,
    accentSoft: withAlpha(accent, 0.22),
    pos,
    posSoft: withAlpha(pos, 0.2),
    neg,
    negSoft: withAlpha(neg, 0.2),
    muted: v("--muted", "#5b6876"),
    line: v("--line", "#dde3e9"),
    fg: v("--fg", "#16202b"),
    font: v("--font", "system-ui, sans-serif"),
  };
}

function withAlpha(hex: string, a: number): string {
  const m = hex.match(/^#([0-9a-f]{6})$/i);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function onThemeChange(cb: () => void): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
