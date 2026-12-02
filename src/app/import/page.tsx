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
          Excela. Aplikacja czyta arkusz z operacjami gotówkowymi: zakupy, sprzedaże, dywidendy i podatek u źródła.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Przed zapisem zobaczysz podgląd. Ponowny import tego samego pliku nie zdubluje transakcji. Wpłaty, wypłaty i odsetki od gotówki są
          pomijane. Nowe instrumenty dostają rodzaj „Akcja”; ETF-y możesz potem przestawić w zakładce Instrumenty.
        </p>
      </div>
      <ImportXtb accounts={listAccounts().map((a) => a.name)} />
    </>
  );
}
