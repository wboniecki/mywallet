// Dzienne zadania w tle: kursy NBP, notowania, kopia bazy.
import { backupNow } from "./backup";
import { benchCurrencies, benchHistoryStart, syncBenchmarks } from "./benchmarksSync";
import { getSetting, setSetting } from "./db";
import { syncBondRates } from "./bondAutoSync";
import { evaluateAlerts } from "./alertsSync";
import { gpwSyncDue, syncGpwEvents } from "./gpwEventsSync";
import { syncFxHistory, syncPriceHistory } from "./marketHistory";
import { fillMissingTransactionFx } from "./nbp";
import { refreshQuotes } from "./quotes";
import { currenciesInUse, today } from "./repo";

export type RefreshResult = { at: string; quotes: number; fxFilled: number; historyPoints?: number; errors: string[] };

export async function refreshMarketData(): Promise<RefreshResult> {
  const errors: string[] = [];
  // historia kursów walut (przy pierwszym uruchomieniu od najstarszej transakcji, potem tylko brakujące dni)
  const fxh = await syncFxHistory([...new Set([...currenciesInUse(), ...benchCurrencies()])], benchHistoryStart());
  errors.push(...fxh.errors);
  let fxFilled = 0;
  try {
    fxFilled = await fillMissingTransactionFx();
  } catch (e) {
    errors.push(`Kursy transakcji: ${(e as Error).message}`);
  }
  // historia notowań do wykresów, potem bieżący kurs
  const ph = await syncPriceHistory();
  errors.push(...ph.errors);
  const q = await refreshQuotes();
  errors.push(...q.errors);
  // benchmarki (WIG20, S&P 500); inflacja liczy się z danych GUS pobieranych niżej
  const bh = await syncBenchmarks();
  errors.push(...bh.errors);
  // oprocentowanie obligacji z inflacji GUS i stopy NBP
  const br = await syncBondRates();
  errors.push(...br.errors);
  // alerty na świeżych kursach
  try {
    evaluateAlerts(today());
  } catch (e) {
    errors.push(`Alerty: ${(e as Error).message}`);
  }
  const result = { at: new Date().toISOString(), quotes: q.updated, fxFilled, historyPoints: ph.points + fxh.points + bh.points, errors };
  setSetting("last_refresh", JSON.stringify(result));
  return result;
}

async function dailyTick() {
  const hour = Number(process.env.DAILY_JOB_HOUR || 18);
  const day = today();
  if (new Date().getHours() < hour || getSetting("last_daily_job") === day) return;
  setSetting("last_daily_job", day);
  try {
    await refreshMarketData();
  } catch (e) {
    console.error("[mywallet] odświeżenie kursów nie powiodło się", e);
  }
  // terminy raportów i dywidend GPW: raz w miesiącu (pierwsza niedziela), razem z kursami
  if (gpwSyncDue()) {
    try {
      await syncGpwEvents();
    } catch (e) {
      console.error("[mywallet] terminy GPW nie powiodły się", e);
    }
  }
  try {
    const f = await backupNow();
    console.log(`[mywallet] kopia bazy: ${f}`);
  } catch (e) {
    console.error("[mywallet] kopia bazy nie powiodła się", e);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __mywalletJobs: NodeJS.Timeout | undefined;
}

export function startJobs() {
  if (globalThis.__mywalletJobs) return;
  globalThis.__mywalletJobs = setInterval(() => void dailyTick(), 10 * 60 * 1000);
  setTimeout(() => void dailyTick(), 15_000);
}
