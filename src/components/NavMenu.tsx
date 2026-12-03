"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Rozwijana grupa w menu (np. Import ▸ XTB, Obligacje Pekao); zamyka się po przejściu na stronę i po kliknięciu obok. */
export default function NavMenu({ label, items }: { label: string; items: { href: string; label: string }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  const active = items.some((i) => path === i.href || path.startsWith(`${i.href}/`));
  useEffect(() => {
    ref.current?.removeAttribute("open");
  }, [path]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) ref.current.removeAttribute("open");
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  return (
    <details ref={ref} className={`menu ${active ? "on" : ""}`}>
      <summary>{label}</summary>
      <div className="menu-items">
        {items.map((i) => (
          <Link key={i.href} href={i.href} onClick={() => ref.current?.removeAttribute("open")}>
            {i.label}
          </Link>
        ))}
      </div>
    </details>
  );
}
