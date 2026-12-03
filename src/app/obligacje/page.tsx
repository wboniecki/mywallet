import Link from "next/link";
import ImportBonds from "@/components/ImportBonds";
import { listAccounts } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default function BondsImportPage() {
  return (
    <>
      <h1>Obligacje z wyciągu</h1>
      <div className="panel">
        <p style={{ marginTop: 0 }}>
          Dodaje obligacje skarbowe, które masz teraz, na podstawie wyciągu z banku (np. „Wyciąg ze stanu rachunku” w PDF z Pekao). Wystarczy
          seria, liczba obligacji i data wykupu. Datę zakupu aplikacja wylicza z daty wykupu, bo obligacja detaliczna jest wykupywana dokładnie po swoim okresie (EDO po 10
          latach, COI po 4 itd.). Każda partia trafia jako zakup po 100 zł razem z wpłatą w tej samej kwocie, więc saldo gotówki konta obligacji się zgadza.
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Ponowne wczytanie tego samego wyciągu nie doda duplikatów, tylko uzupełni brakujące wpłaty, a nowszy wyciąg może posłużyć tylko do aktualizacji wyceny. Oprocentowanie kolejnych okresów wpisz na stronie serii w zakładce{" "}
          <Link href="/instrumenty">Instrumenty</Link>, a bez niego obligacje są wyceniane po koszcie. Nowe zakupy dodawaj później ręcznie jako
          transakcje.
        </p>
      </div>
      <ImportBonds accounts={listAccounts().map((a) => a.name)} />
    </>
  );
}
