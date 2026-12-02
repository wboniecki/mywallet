"use client";

import { useState } from "react";

/** Przycisk usuwania z potwierdzeniem w miejscu (bez okienek przeglądarki). */
export default function ConfirmDelete({
  action,
  id,
  extra,
  label = "Usuń",
}: {
  action: (fd: FormData) => Promise<void>;
  id: number;
  extra?: Record<string, string>;
  label?: string;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed)
    return (
      <button type="button" className="link danger" onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  return (
    <form action={action} style={{ display: "inline-flex", gap: 8 }}>
      <input type="hidden" name="id" value={id} />
      {extra && Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <button className="link danger">Na pewno?</button>
      <button type="button" className="link" onClick={() => setArmed(false)}>
        Anuluj
      </button>
    </form>
  );
}
