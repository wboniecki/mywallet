import TxForm from "@/components/TxForm";
import { listAccounts, listInstruments, today } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default function NewTxPage() {
  const accounts = listAccounts();
  return (
    <>
      <h1>Nowa transakcja</h1>
      <TxForm
        accounts={accounts.map((a) => a.name)}
        cashAccounts={accounts.filter((a) => a.track_cash).map((a) => a.name)}
        instruments={listInstruments()}
        defaultDate={today()}
      />
    </>
  );
}
