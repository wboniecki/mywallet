import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { authEnabled } from "@/lib/auth";
import { logout } from "./actions";
import NavMenu from "@/components/NavMenu";
import { evaluateAlertsIfStale, unreadAlertCount } from "@/lib/alertsSync";

export const dynamic = "force-dynamic";

/** Kontener testowy rozpoznajemy po ALLOW_DB_RESET=true (na LIVE tej zmiennej się nie ustawia). */
const isTest = () => process.env.ALLOW_DB_RESET === "true";

export function generateMetadata(): Metadata {
  return { title: isTest() ? "TEST · mywallet" : "mywallet", description: "Portfel akcji i obligacji" };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const test = isTest();
  let unread = 0;
  try {
    evaluateAlertsIfStale();
    unread = unreadAlertCount();
  } catch {
    // baza niedostępna: menu bez licznika
  }
  return (
    <html lang="pl">
      <body className={test ? "env-test" : undefined}>
        {test && <div className="test-banner">KONTENER TESTOWY · zmiany tutaj nie dotyczą prawdziwego portfela</div>}
        <header className="top">
          <div className="top-inner">
            <Link href="/" className="brand">
              my<span>wallet</span>
              {test && <span className="test-badge">TEST</span>}
            </Link>
            <nav className="nav">
              <Link href="/">Pulpit</Link>
              <Link href="/portfel">Portfel</Link>
              <Link href="/portfele">Portfele</Link>
              <Link href="/transakcje">Transakcje</Link>
              <Link href="/instrumenty">Instrumenty</Link>
              <Link href="/obserwowane">Obserwowane</Link>
              <Link href="/konta">Konta</Link>
              <NavMenu
                label="Import"
                items={[
                  { href: "/import", label: "XTB" },
                  { href: "/obligacje", label: "Obligacje Pekao" },
                ]}
              />
              <Link href="/alerty">
                Alerty{unread > 0 && <span className="nav-badge" aria-label={`nieprzeczytane: ${unread}`}>{unread}</span>}
              </Link>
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
