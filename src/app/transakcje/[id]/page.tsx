import { notFound } from "next/navigation";
import ConfirmDelete from "@/components/ConfirmDelete";
import TxForm from "@/components/TxForm";
import { getDb } from "@/lib/db";
import { getTransaction, listAccounts, listInstruments, today } from "@/lib/repo";
import { deleteTransaction } from "../../actions";

export const dynamic = "force-dynamic";

export default async function EditTxPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const tx = getTransaction(Number(id));
  if (!tx) notFound();
  const db = getDb();
  const account = (db.prepare("SELECT name FROM accounts WHERE id = ?").get(tx.account_id) as { name: string }).name;
  const symbol = (db.prepare("SELECT symbol FROM instruments WHERE id = ?").get(tx.instrument_id) as { symbol: string }).symbol;
  return (
    <>
      <div className="head">
        <h1>Edycja transakcji</h1>
        <ConfirmDelete action={deleteTransaction} id={tx.id} label="Usuń transakcję" />
      </div>
      <TxForm
        accounts={listAccounts().map((a) => a.name)}
        instruments={listInstruments()}
        defaultDate={today()}
        tx={{ ...tx, account, symbol }}
      />
      {tx.fx_rate && tx.currency !== "PLN" && (
        <p className="muted small">
          Kurs NBP: {tx.fx_rate} PLN/{tx.currency} z {tx.fx_date}.
        </p>
      )}
    </>
  );
}
