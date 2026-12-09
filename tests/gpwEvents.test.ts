import { describe, expect, it } from "vitest";
import { eventText, gpwTicker, parseDate, parseDividends, parseReports } from "@/lib/gpwEvents";

// zmyślone spółki, układ podobny do tabel na stronie
const reportsHtml = `
<div class="view"><table class="views-table">
<thead><tr><th><a href="?order=name">Nazwa skrócona</a></th><th>Ticker</th><th>Pełna nazwa</th><th>Data publikacji</th><th>Raport</th></tr></thead>
<tbody>
<tr><td><a href="/notowania/spolki/PLAAAAA00011">ALFA</a></td><td><a href="/notowania/spolki/PLAAAAA00011/wykres">ALF</a></td><td>Alfa SA</td><td>10-12-2026</td><td>Raport półroczny</td></tr>
<tr><td>BETA</td><td><a href="/notowania/spolki/PLBBBBB00012/wykres">BET</a></td><td>Beta &amp; Syn SA</td><td>11-12-2026</td><td>Raport kwartalny</td></tr>
<tr><td>bez tickera</td><td></td><td>X</td><td>11-12-2026</td><td>Raport</td></tr>
</tbody></table></div>`;

const divHtml = `
<table><thead><tr><th>Spółka</th><th>Ticker</th><th>Nazwa</th><th>Dzień dywidendy</th><th>Stopa dywidendy</th><th>Dywidenda na akcję</th><th>Dzień wypłaty dywidendy</th></tr></thead>
<tbody>
<tr><td><a href="/notowania/spolki/PLAAAAA00011/dywidendy">ALFA</a></td><td><a href="/notowania/spolki/PLAAAAA00011">ALF</a></td><td>Alfa SA</td><td>09.12.2026</td><td>6.94%</td><td>0.40 zł</td><td>16.12.2026*</td></tr>
<tr><td>GAMMA</td><td><a href="/notowania/spolki/PLCCCCC00013">GAM</a></td><td>Gamma SA</td><td>14.09.2026</td><td>2.64%</td><td>0.13 zł</td><td>27.10.2026 <br> 26.11.2026**</td></tr>
</tbody></table>`;

describe("raporty", () => {
  it("czyta ticker, ISIN z linku, datę i rodzaj", () => {
    expect(parseReports(reportsHtml)).toEqual([
      { ticker: "ALF", isin: "PLAAAAA00011", kind: "report", date: "2026-12-10", detail: "Raport półroczny" },
      { ticker: "BET", isin: "PLBBBBB00012", kind: "report", date: "2026-12-11", detail: "Raport kwartalny" },
    ]);
  });
  it("strona bez tabeli to pusta lista", () => {
    expect(parseReports("<html><body>brak</body></html>")).toEqual([]);
  });
});

describe("dywidendy", () => {
  it("dzień dywidendy i wypłaty, także w ratach", () => {
    expect(parseDividends(divHtml)).toEqual([
      { ticker: "ALF", isin: "PLAAAAA00011", kind: "dividend_day", date: "2026-12-09", detail: "0.40 zł" },
      { ticker: "ALF", isin: "PLAAAAA00011", kind: "dividend_pay", date: "2026-12-16", detail: "0.40 zł" },
      { ticker: "GAM", isin: "PLCCCCC00013", kind: "dividend_day", date: "2026-09-14", detail: "0.13 zł" },
      { ticker: "GAM", isin: "PLCCCCC00013", kind: "dividend_pay", date: "2026-10-27", detail: "0.13 zł" },
      { ticker: "GAM", isin: "PLCCCCC00013", kind: "dividend_pay", date: "2026-11-26", detail: "0.13 zł" },
    ]);
  });
});

describe("pomocnicze", () => {
  it("daty", () => {
    expect(parseDate("1.2.2026")).toBe("2026-02-01");
    expect(parseDate("2026-02-01")).toBe("2026-02-01");
    expect(parseDate("brak")).toBeNull();
  });
  it("ticker GPW z symboli", () => {
    expect(gpwTicker("PKN.PL", "PKN.WA", "PLN")).toBe("PKN");
    expect(gpwTicker("DADELO", "DAD.WA", "PLN")).toBe("DAD");
    expect(gpwTicker("CDR", null, "PLN")).toBe("CDR");
    expect(gpwTicker("NVDA.US", "NVDA", "USD")).toBeNull();
    expect(gpwTicker("VUSA.UK", "VUSA.L", "GBP")).toBeNull();
  });
  it("teksty", () => {
    expect(eventText({ kind: "report", detail: "Raport za III kwartał" })).toBe("Raport za III kwartał");
    expect(eventText({ kind: "dividend_pay", detail: "0.40 zł" })).toBe("wypłata dywidendy 0,40 zł/akcję");
  });
});

describe("link do Strefy Inwestorów", () => {
  it("tylko dla poprawnego polskiego ISIN", async () => {
    const { strefaLink } = await import("@/lib/symbols");
    expect(strefaLink("plpkn0000018")).toBe("https://strefainwestorow.pl/notowania/spolki/PLPKN0000018");
    expect(strefaLink("US0378331005")).toBeNull();
    expect(strefaLink("PKN")).toBeNull();
    expect(strefaLink(null)).toBeNull();
  });
});

describe("harmonogram pobierania terminów", () => {
  it("pierwsza niedziela miesiąca albo ponad miesiąc od ostatniego", async () => {
    const { gpwSyncDue } = await import("@/lib/gpwEventsSync");
    const st = (at: string) => ({ at, reports: 1, dividends: 1, errors: [] });
    expect(gpwSyncDue(new Date(2026, 11, 6, 19), null)).toBe(true); // pierwsze pobranie
    expect(gpwSyncDue(new Date(2026, 11, 6, 19), st("2026-11-01T18:00:00Z"))).toBe(true); // 6.12 to pierwsza niedziela
    expect(gpwSyncDue(new Date(2026, 11, 6, 19), st("2026-12-02T18:00:00Z"))).toBe(false); // pobrane kilka dni temu
    expect(gpwSyncDue(new Date(2026, 11, 13, 19), st("2026-11-20T18:00:00Z"))).toBe(false); // druga niedziela, 23 dni
    expect(gpwSyncDue(new Date(2026, 11, 9, 19), st("2026-11-01T18:00:00Z"))).toBe(true); // ponad 31 dni
  });
});
