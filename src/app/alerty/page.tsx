import Link from "next/link";
import StatusForm from "@/components/StatusForm";
import { ALERT_DAYS, activeAlerts, evaluateAlertsIfStale, loadAlertSettings, recentAlertEvents } from "@/lib/alertsSync";
import { markAlertsReadAction, saveAlertSettingsAction } from "../actions";

export const dynamic = "force-dynamic";

const fmtDate = (d: string) => d.split("-").reverse().join(".");
const KIND: Record<string, string> = { drawdown: "Długi dołek", below_avg: "Pod średnią ceną", frozen: "Kurs bez zmian", custom: "Własny" };

export default function AlertsPage() {
  evaluateAlertsIfStale();
  const s = loadAlertSettings();
  const active = activeAlerts();
  const events = recentAlertEvents();
  const unread = events.filter((e) => !e.read).length;
  return (
    <>
      <div className="head">
        <h1>Alerty</h1>
        {unread > 0 && (
          <form action={markAlertsReadAction}>
            <button className="btn">Oznacz wszystkie jako przeczytane</button>
          </form>
        )}
      </div>

      <section className="panel">
        <h2>Spełnione teraz</h2>
        {active.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            Żaden warunek nie jest teraz spełniony.
          </p>
        ) : (
          <ul className="list">
            {active.map((a) => (
              <li key={a.key}>
                <span>
                  <Link href={`/instrumenty/${a.instrumentId}`}>{a.symbol}</Link> {a.message}
                </span>
                {a.since && <span className="muted small">od {fmtDate(a.since)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <h2>Zdarzenia z ostatnich {ALERT_DAYS} dni</h2>
        {events.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            Brak zdarzeń.
          </p>
        ) : (
          <ul className="list alerts">
            {events.map((e) => (
              <li key={e.id} className={e.read ? "" : "unread"}>
                <span>
                  <span className="muted">{fmtDate(e.date)}</span> <span className="chip">{KIND[e.kind] ?? e.kind}</span>{" "}
                  {e.instrumentId ? <Link href={`/instrumenty/${e.instrumentId}`}>{e.symbol}</Link> : null} {e.message}
                </span>
                {!e.read && (
                  <form action={markAlertsReadAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <button className="link small">przeczytane</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          Zdarzenie powstaje, gdy warunek zaczyna być spełniony. Ten sam alert odpali się ponownie dopiero, gdy warunek przestanie być spełniony
          i wróci. Warunki są sprawdzane po każdym odświeżeniu kursów.
        </p>
      </section>

      <section className="panel">
        <h2>Alerty wbudowane</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Dotyczą wszystkich otwartych pozycji w akcjach i ETF-ach (bez obligacji), a długi dołek i kurs bez zmian także obserwowanych instrumentów. Własne alerty (kurs, zmiana, średnia z N sesji i inne)
          dodajesz na stronie instrumentu.
        </p>
        <StatusForm action={saveAlertSettingsAction} submit="Zapisz" className="alert-settings">
          <label className="check">
            <input type="checkbox" name="drawdownOn" defaultChecked={s.drawdownOn} />
            <span>
              <b>Długi dołek</b>: kurs co najmniej{" "}
              <input name="drawdownPct" inputMode="decimal" defaultValue={String(s.drawdownPct).replace(".", ",")} className="tiny" />% poniżej
              szczytu z 52 tygodni przez co najmniej <input name="drawdownSessions" inputMode="numeric" defaultValue={s.drawdownSessions} className="tiny" />{" "}
              sesji z rzędu
            </span>
          </label>
          <label className="check">
            <input type="checkbox" name="belowAvgOn" defaultChecked={s.belowAvgOn} />
            <span>
              <b>Pod średnią ceną</b>: kurs poniżej Twojej średniej ceny zakupu dłużej niż{" "}
              <input name="belowAvgDays" inputMode="numeric" defaultValue={s.belowAvgDays} className="tiny" /> dni
            </span>
          </label>
          <label className="check">
            <input type="checkbox" name="frozenOn" defaultChecked={s.frozenOn} />
            <span>
              <b>Kurs bez zmian</b>: kurs nie zmienił się od ponad{" "}
              <input name="frozenDays" inputMode="numeric" defaultValue={s.frozenDays} className="tiny" /> dni kalendarzowych (powtarza się albo nie ma
              nowych notowań)
            </span>
          </label>
        </StatusForm>
      </section>
    </>
  );
}
