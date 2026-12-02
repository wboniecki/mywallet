import TxForm from "@/components/TxForm";
import { listAccounts, listInstruments, today } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default function NewTxPage() {
  return (
    <>
      <h1>Nowa transakcja</h1>
      <TxForm accounts={listAccounts().map((a) => a.name)} instruments={listInstruments()} defaultDate={today()} />
    </>
  );
}
