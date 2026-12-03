"use client";

import { useState } from "react";

export type PickItem = { key: string; symbol: string; name: string; account: string; qty: string; open: boolean; checked: boolean };

/** Lista pozycji (instrument na koncie) z wyszukiwarką i polami do zaznaczenia; wysyła zaznaczone jako `item`. */
export default function PositionPicker({ items }: { items: PickItem[] }) {
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState(false);
  const [checked, setChecked] = useState(() => new Set(items.filter((i) => i.checked).map((i) => i.key)));
  const needle = q.trim().toLocaleLowerCase("pl");
  const visible = items.filter(
    (i) => (closed || i.open || checked.has(i.key)) && (!needle || `${i.symbol} ${i.name} ${i.account}`.toLocaleLowerCase("pl").includes(needle)),
  );
  const toggle = (k: string) => {
    const s = new Set(checked);
    if (s.has(k)) s.delete(k);
    else s.add(k);
    setChecked(s);
  };
  return (
    <div className="span-all" style={{ display: "grid", gap: 10 }}>
      <div className="actions">
        <input type="search" placeholder="Szukaj instrumentu lub konta…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
        <label className="check" style={{ color: "var(--fg)" }}>
          <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> pokaż zamknięte pozycje
        </label>
        <span className="muted small">Zaznaczono: {checked.size}</span>
      </div>
      {/* zaznaczone, ale ukryte filtrem, też muszą trafić do formularza */}
      {[...checked]
        .filter((k) => !visible.some((i) => i.key === k))
        .map((k) => (
          <input key={k} type="hidden" name="item" value={k} />
        ))}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th style={{ width: 36 }}></th>
              <th>Instrument</th>
              <th>Konto</th>
              <th className="n">Ilość</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((i) => (
              <tr key={i.key} onClick={() => toggle(i.key)} style={{ cursor: "pointer" }}>
                <td>
                  <input
                    type="checkbox"
                    name="item"
                    value={i.key}
                    checked={checked.has(i.key)}
                    onChange={() => toggle(i.key)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`${i.symbol} na ${i.account}`}
                  />
                </td>
                <td>
                  <span className="sym">{i.symbol}</span> <span className="muted small">{i.name}</span>
                </td>
                <td className="muted">{i.account}</td>
                <td className="n">{i.open ? i.qty : <span className="muted small">zamknięta</span>}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={4} className="empty">
                  Brak pozycji.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
