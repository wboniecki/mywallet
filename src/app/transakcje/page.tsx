import Link from "next/link";
import TransactionsTable from "@/components/TransactionsTable";
import { listAccounts, listInstruments, listTransactions } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default function TransactionsPage() {
  const txs = listTransactions();
  return (
    <>
      <div className="head">
        <h1>Transakcje</h1>
        <div className="actions">
          <a className="btn" href="/api/export">
            Eksport CSV
          </a>
          <Link className="btn primary" href="/transakcje/nowa">
            Dodaj transakcję
          </Link>
        </div>
      </div>
      <section className="panel scroll">
        <TransactionsTable
          txs={txs}
          accounts={listAccounts()}
          instruments={listInstruments()}
          empty="Brak transakcji. Dodaj pierwszą albo zaimportuj historię z XTB."
        />
      </section>
    </>
  );
}
