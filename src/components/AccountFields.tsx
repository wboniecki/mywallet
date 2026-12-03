import { ACCOUNT_KIND_LABEL, CURRENCIES } from "@/lib/format";

function KindSelect({ id, value }: { id: string; value?: string }) {
  return (
    <select id={id} name="kind" defaultValue={value ?? "ZWYKLE"}>
      {Object.entries(ACCOUNT_KIND_LABEL).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}

export default function AccountFields({ sfx, a }: { sfx: string; a?: { name: string; broker: string | null; kind: string; currency: string; track_cash: number } }) {
  return (
    <>
      <label>
        Nazwa
        <input id={`name-${sfx}`} name="name" defaultValue={a?.name} placeholder="np. XTB_PLN, IKE XTB, Obligacje PKO" required />
      </label>
      <label>
        Broker / bank
        <input id={`broker-${sfx}`} name="broker" defaultValue={a?.broker ?? ""} />
      </label>
      <label>
        Typ
        <KindSelect id={`kind-${sfx}`} value={a?.kind} />
      </label>
      <label>
        Waluta konta
        <select id={`currency-${sfx}`} name="currency" defaultValue={a?.currency ?? "PLN"}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="check span-all">
        <input id={`track-${sfx}`} type="checkbox" name="track_cash" defaultChecked={Boolean(a?.track_cash)} /> Śledź wolne środki (przy koncie „Gotówka / oszczędności” zawsze; saldo gotówki
        z wpłat, wypłat, kupna, sprzedaży i dywidend wliczane do wartości portfela)
      </label>
      {sfx === "new" && (
        <label>
          Saldo początkowe (opcjonalnie)
          <input id="opening-new" name="opening_balance" inputMode="decimal" placeholder="np. 25 000,00" />
        </label>
      )}
    </>
  );
}
