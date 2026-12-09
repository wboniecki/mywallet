// Wybór oglądanego zbioru (cały portfel / własny portfel / konto) z parametrów adresu.
import { AccountRow, PortfolioRow, listAccounts, listPortfolios, portfolioCash, portfolioItems, positionKey } from "./repo";

export type Scope = {
  portfolios: PortfolioRow[];
  custom: PortfolioRow | null;
  accountFilter: number | null;
  /** konta należące do zbioru (do przełącznika kont) */
  accounts: AccountRow[];
  allAccounts: AccountRow[];
  position: (accountId: number, instrumentId: number) => boolean;
  cash: (accountId: number) => boolean;
  href: (base: string, q: { konto?: number | null; portfel?: number | null }) => string;
};

export function resolveScope(params: { konto?: string; portfel?: string }): Scope {
  const accountFilter = params.konto ? Number(params.konto) : null;
  const portfolios = listPortfolios();
  const custom = params.portfel ? portfolios.find((p) => p.id === Number(params.portfel)) ?? null : null;
  const members = custom ? portfolioItems().get(custom.id) ?? new Set<string>() : null;
  const cashMembers = custom ? portfolioCash().get(custom.id) ?? new Set<number>() : null;
  const allAccounts = listAccounts();
  const accounts =
    members === null ? allAccounts : allAccounts.filter((a) => cashMembers!.has(a.id) || [...members].some((k) => k.startsWith(`${a.id}:`)));
  return {
    portfolios,
    custom,
    accountFilter,
    accounts,
    allAccounts,
    position: (a, i) => (accountFilter === null || a === accountFilter) && (members === null || members.has(positionKey(a, i))),
    cash: (a) => (accountFilter === null || a === accountFilter) && (cashMembers === null || cashMembers.has(a)),
    href: (base, q) => {
      const sp = new URLSearchParams();
      if (q.portfel) sp.set("portfel", String(q.portfel));
      if (q.konto) sp.set("konto", String(q.konto));
      const s = sp.toString();
      return s ? `${base}?${s}` : base;
    },
  };
}
