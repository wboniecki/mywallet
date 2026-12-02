import StatusForm from "@/components/StatusForm";
import { saveCashOperation } from "@/app/actions";
import { TX_LABEL } from "@/lib/format";
import { CASH_TYPES } from "@/lib/portfolio";

type Acc = { id: number; name: string; currency: string };
type Op = { id: number; account_id: number; type: string; trade_date: string; amount: number | null; note: string | null };

/** Wpłata, wypłata, odsetki, opłata lub podatek na koncie z gotówką (bez instrumentu). */
export default function CashOpForm({ accounts, op, defaultDate, accountId }: { accounts: Acc[]; op?: Op; defaultDate: string; accountId?: number }) {
  const sfx = op ? `-${op.id}` : accountId ? `-a${accountId}` : "";
  return (
    <StatusForm action={saveCashOperation} className="grid" submit={op ? "Zapisz" : "Dodaj operację"} primary={!op}>
      {op && <input type="hidden" name="id" value={op.id} />}
      {accountId && !op ? (
        <input type="hidden" name="account_id" value={accountId} />
      ) : (
        <label>
          Konto
          <select id={`cash-account${sfx}`} name="account_id" defaultValue={op?.account_id ?? accountId}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.currency})
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Rodzaj
        <select id={`cash-type${sfx}`} name="type" defaultValue={op?.type ?? "DEPOSIT"}>
          {CASH_TYPES.map((t) => (
            <option key={t} value={t}>
              {TX_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Data
        <input id={`cash-date${sfx}`} name="trade_date" type="date" defaultValue={op?.trade_date ?? defaultDate} required />
      </label>
      <label>
        Kwota (bez minusa; „Inna operacja” ze znakiem)
        <input id={`cash-amount${sfx}`} name="amount" inputMode="decimal" defaultValue={op?.amount != null ? String(op.amount).replace(".", ",") : ""} required />
      </label>
      <label className="span-all">
        Notatka
        <input id={`cash-note${sfx}`} name="note" defaultValue={op?.note ?? ""} />
      </label>
    </StatusForm>
  );
}
