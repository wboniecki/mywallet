import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { authEnabled } from "@/lib/auth";
import { logout } from "./actions";
import NavMenu from "@/components/NavMenu";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "mywallet", description: "Portfel akcji i obligacji" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pl">
      <body>
        <header className="top">
          <div className="top-inner">
            <Link href="/" className="brand">
              my<span>wallet</span>
            </Link>
            <nav className="nav">
              <Link href="/">Pulpit</Link>
              <Link href="/portfel">Portfel</Link>
              <Link href="/portfele">Portfele</Link>
              <Link href="/transakcje">Transakcje</Link>
              <Link href="/instrumenty">Instrumenty</Link>
              <Link href="/konta">Konta</Link>
              <NavMenu
                label="Import"
                items={[
                  { href: "/import", label: "XTB" },
                  { href: "/obligacje", label: "Obligacje Pekao" },
                ]}
              />
              <Link href="/dane">Kursy i kopie</Link>
            </nav>
            {authEnabled() && (
              <form action={logout}>
                <button className="link">Wyloguj</button>
              </form>
            )}
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
