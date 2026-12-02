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
          dywidendy, podatek u źródła, opłaty SEC, wpłaty, wypłaty, odsetki od wolnych środków) i porównuje liczbę sztuk z arkuszem Open
          Positions, a saldo gotówki z sumą operacji w pliku. Każdy rachunek walutowy trafia na osobne konto (np. XTB_PLN, XTB_USD). Splity
          akcji (np. 1:10) są rozpoznawane po otwartych pozycjach.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Przed zapisem zobaczysz podgląd. Import jest przyrostowy: z kolejnego pliku dochodzą tylko nowe operacje, a zapisane instrumenty (np.
          poprawiony ręcznie symbol Yahoo) zostają bez zmian. Pozycji CFD nie śledzimy, ale ich wynik wlicza się do gotówki.
        </p>
      </div>
      <ImportXtb accounts={listAccounts().map((a) => a.name)} />
    </>
  );
}
