"use client";

import { ReactNode, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { money, signed, tone } from "@/lib/format";

export type SortValue = string | number | null;

export type Column = {
  key: string;
  label: string;
  /** kolumna liczbowa (wyrównanie do prawej) */
  numeric?: boolean;
  /** rodzaj filtra w wierszu pod nagłówkiem */
  filter?: "text" | "select" | "date";
  /** false wyłącza sortowanie po tej kolumnie */
  sortable?: boolean;
  /** suma widocznych wierszy w stopce (wartości sortowania) */
  total?: "money" | "signed";
};

export type Row = {
  key: string;
  cells: ReactNode[];
  /** wartości do sortowania i sum, w kolejności kolumn */
  sort: SortValue[];
  /** wartości do filtrowania (tekst), w kolejności kolumn */
  filter?: (string | null)[];
  /** wiersz drugorzędny, ukryty, gdy włączony jest przełącznik `mainOnly` */
  minor?: boolean;
};

type Filters = Record<string, string>;

/**
 * Tabela z filtrami po kolumnach i sortowaniem po kliknięciu w nagłówek.
 * Stan trafia do adresu strony (np. ?rodzaj=Kupno&sort=-data), więc widok można zapisać w zakładkach.
 * `prefix` rozróżnia parametry, gdy na jednej stronie jest kilka tabel.
 */
export default function DataTable({
  columns,
  rows,
  prefix = "",
  defaultSort,
  empty = "Brak danych.",
  footerLabel = "Razem",
  mainOnly,
}: {
  columns: Column[];
  rows: Row[];
  prefix?: string;
  defaultSort?: string;
  empty?: string;
  footerLabel?: string;
  /** przełącznik domyślnie ukrywający wiersze `minor`; wyłączenie trafia do adresu jako ?wszystkie=1 */
  mainOnly?: { label: string; hint?: string };
}) {
  const params = useSearchParams();
  const p = (k: string) => (prefix ? `${prefix}_${k}` : k);

  const [filters, setFilters] = useState<Filters>(() => {
    const f: Filters = {};
    for (const c of columns) {
      if (c.filter === "date") {
        for (const s of ["od", "do"]) {
          const v = params.get(p(`${c.key}_${s}`));
          if (v) f[`${c.key}_${s}`] = v;
        }
      } else if (c.filter) {
        const v = params.get(p(c.key));
        if (v) f[c.key] = v;
      }
    }
    return f;
  });
  const [onlyMain, setOnlyMain] = useState(() => !!mainOnly && params.get(p("wszystkie")) !== "1");
  const [showFilters, setShowFilters] = useState(() => Object.keys(filters).length > 0);
  const [sort, setSort] = useState<string>(() => params.get(p("sort")) ?? defaultSort ?? "");

  function writeUrl(f: Filters, s: string, main = onlyMain) {
    const url = new URL(window.location.href);
    if (mainOnly && !main) url.searchParams.set(p("wszystkie"), "1");
    else url.searchParams.delete(p("wszystkie"));
    for (const c of columns) {
      for (const k of c.filter === "date" ? [`${c.key}_od`, `${c.key}_do`] : [c.key]) {
        if (f[k]) url.searchParams.set(p(k), f[k]);
        else url.searchParams.delete(p(k));
      }
    }
    if (s && s !== defaultSort) url.searchParams.set(p("sort"), s);
    else url.searchParams.delete(p("sort"));
    window.history.replaceState(window.history.state, "", url);
  }

  function setFilter(k: string, v: string) {
    const f = { ...filters, [k]: v };
    if (!v) delete f[k];
    setFilters(f);
    writeUrl(f, sort);
  }

  function clickSort(key: string) {
    const s = sort === key ? `-${key}` : sort === `-${key}` ? (defaultSort && defaultSort !== key && defaultSort !== `-${key}` ? defaultSort : key) : key;
    setSort(s);
    writeUrl(filters, s);
  }

  function toggleMain(v: boolean) {
    setOnlyMain(v);
    writeUrl(filters, sort, v);
  }

  function clear() {
    setFilters({});
    writeUrl({}, sort);
  }

  const options = useMemo(() => {
    const o: Record<string, string[]> = {};
    columns.forEach((c, i) => {
      if (c.filter !== "select") return;
      const set = new Set<string>();
      for (const r of rows) {
        const v = (r.filter ?? [])[i];
        if (v) set.add(v);
      }
      o[c.key] = [...set].sort((a, b) => a.localeCompare(b, "pl"));
    });
    return o;
  }, [columns, rows]);

  const visible = useMemo(() => {
    const active = columns.map((c, i) => ({ c, i })).filter(({ c }) => c.filter);
    let out = rows.filter((r) => !(onlyMain && r.minor)).filter((r) =>
      active.every(({ c, i }) => {
        const v = (r.filter ?? [])[i] ?? "";
        if (c.filter === "text") {
          const q = filters[c.key]?.trim().toLocaleLowerCase("pl");
          return !q || v.toLocaleLowerCase("pl").includes(q);
        }
        if (c.filter === "select") return !filters[c.key] || v === filters[c.key];
        const from = filters[`${c.key}_od`];
        const to = filters[`${c.key}_do`];
        return (!from || v >= from) && (!to || v <= to);
      }),
    );
    const desc = sort.startsWith("-");
    const idx = columns.findIndex((c) => c.key === (desc ? sort.slice(1) : sort));
    if (idx >= 0) {
      out = out
        .map((r, n) => ({ r, n }))
        .sort((a, b) => {
          const x = a.r.sort[idx];
          const y = b.r.sort[idx];
          if (x === null || x === undefined || x === "") return y === null || y === undefined || y === "" ? a.n - b.n : 1;
          if (y === null || y === undefined || y === "") return -1;
          const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pl", { numeric: true });
          return (desc ? -c : c) || a.n - b.n;
        })
        .map(({ r }) => r);
    }
    return out;
  }, [rows, columns, filters, sort, onlyMain]);

  const filtered = Object.keys(filters).length > 0;
  const hidden = onlyMain ? rows.filter((r) => r.minor).length : 0;
  const hasFilters = columns.some((c) => c.filter);
  const hasTotals = columns.some((c) => c.total);
  const firstTotal = columns.findIndex((c) => c.total);

  if (rows.length === 0) return <div className="empty">{empty}</div>;

  const active = Object.keys(filters).length;

  return (
    <>
      {(hasFilters || mainOnly) && (
        <div className="dt-bar small">
          {mainOnly && (
            <label className="check" title={mainOnly.hint}>
              <input type="checkbox" checked={onlyMain} onChange={(e) => toggleMain(e.target.checked)} /> {mainOnly.label}
              {hidden > 0 && <span className="muted"> (ukryto {hidden})</span>}
            </label>
          )}
          {hasFilters && (
          <button type="button" className={`btn small ${showFilters ? "on" : ""}`} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
            {showFilters ? "Ukryj filtry" : "Filtry"}
            {active > 0 && <span className="badge">{active}</span>}
          </button>
          )}
          {filtered && (
            <span className="muted">
              Pokazano {visible.length} z {rows.length}
              {" · "}
              <button type="button" className="link" onClick={clear}>
                Wyczyść filtry
              </button>
            </span>
          )}
        </div>
      )}
      <table className="dt">
        <thead>
          <tr>
            {columns.map((c) => {
              const on = sort === c.key ? "asc" : sort === `-${c.key}` ? "desc" : "";
              return (
                <th key={c.key} className={c.numeric ? "n" : ""} aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : undefined}>
                  {c.label && c.sortable !== false ? (
                    <button type="button" className={`sort ${on}`} onClick={() => clickSort(c.key)} title="Sortuj">
                      {c.label}
                      <span className="arrow" aria-hidden>
                        {on === "asc" ? "▲" : on === "desc" ? "▼" : "↕"}
                      </span>
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
          {hasFilters && showFilters && (
            <tr className="filters">
              {columns.map((c) => (
                <th key={c.key}>
                  {c.filter === "text" && (
                    <input
                      type="search"
                      aria-label={`Filtr: ${c.label}`}
                      placeholder="szukaj…"
                      value={filters[c.key] ?? ""}
                      onChange={(e) => setFilter(c.key, e.target.value)}
                    />
                  )}
                  {c.filter === "select" && (
                    <select aria-label={`Filtr: ${c.label}`} value={filters[c.key] ?? ""} onChange={(e) => setFilter(c.key, e.target.value)}>
                      <option value="">wszystkie</option>
                      {options[c.key].map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  )}
                  {c.filter === "date" && (
                    <div className="range">
                      <input
                        type="date"
                        aria-label={`${c.label} od`}
                        title="od"
                        value={filters[`${c.key}_od`] ?? ""}
                        onChange={(e) => setFilter(`${c.key}_od`, e.target.value)}
                      />
                      <input
                        type="date"
                        aria-label={`${c.label} do`}
                        title="do"
                        value={filters[`${c.key}_do`] ?? ""}
                        onChange={(e) => setFilter(`${c.key}_do`, e.target.value)}
                      />
                    </div>
                  )}
                </th>
              ))}
            </tr>
          )}
        </thead>
        <tbody>
          {visible.map((r) => (
            <tr key={r.key}>
              {r.cells.map((cell, i) => (
                <td key={columns[i].key} className={columns[i].numeric ? "n" : ""}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
          {visible.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="empty">
                Nic nie pasuje do filtrów.
              </td>
            </tr>
          )}
        </tbody>
        {hasTotals && visible.length > 0 && (
          <tfoot>
            <tr>
              <td colSpan={firstTotal}>{filtered ? `${footerLabel} (widoczne)` : footerLabel}</td>
              {columns.slice(firstTotal).map((c) => {
                if (!c.total) return <td key={c.key}></td>;
                const i = columns.indexOf(c);
                const sum = visible.reduce((s, r) => s + (typeof r.sort[i] === "number" ? (r.sort[i] as number) : 0), 0);
                return (
                  <td key={c.key} className={`n ${c.total === "signed" ? tone(sum) : ""}`}>
                    {c.total === "signed" ? signed(sum) : money(sum)}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </>
  );
}
