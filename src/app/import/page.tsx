import ImportXtb from "@/components/ImportXtb";
import { listAccounts } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default function ImportPage() {
  return (
    <>
      <h1>Import z XTB</h1>
      <div className="panel">
        <p style={{ marginTop: 0 }}>
          W xStation otwórz <strong>Moje konto → Historia konta</strong>, wybierz zakres dat od założenia rachunku i wyeksportuj raport do
          Excela, osobno dla każdego rachunku walutowego (PLN, USD, EUR). Aplikacja czyta arkusz Cash Operations (zakupy, sprzedaże,
          dywidendy, podatek u źródła, opłaty SEC) i porównuje wynik z arkuszem Open Positions. Splity akcji (np. 1:10) są
          rozpoznawane po otwartych pozycjach.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Przed zapisem zobaczysz podgląd. Ponowny import tego samego pliku nie zdubluje transakcji. Wpłaty, przewalutowania, odsetki od wolnych
          środków i CFD są pomijane.
        </p>
      </div>
      <ImportXtb accounts={listAccounts().map((a) => a.name)} />
    </>
  );
}
