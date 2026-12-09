import { describe, expect, it } from "vitest";
import { autoRates, businessDaysBefore, findGusCsvLink, parseGusCpiCsv, parseNbpRates } from "@/lib/bondAuto";

// zmyślone wskaźniki, tylko do testów
const cpi = new Map([
  ["2025-03", 4.9],
  ["2026-03", 2.5],
  ["2026-09", -0.4],
]);

describe("stawki EDO/COI z inflacji", () => {
  it("okres od maja: inflacja za marzec (ogłoszona w kwietniu) + marża", () => {
    const r = autoRates({ type: "EDO", purchaseDate: "2024-05-15", asOf: "2026-06-01", margin: 2, cpi, refRates: [] });
    expect(r).toEqual([
      { period: 2, rate: 6.9, note: "inflacja 03.2025 4,9% + marża 2%" },
      { period: 3, rate: 4.5, note: "inflacja 03.2026 2,5% + marża 2%" },
    ]);
  });

  it("inflacja ujemna liczy się jako zero", () => {
    const r = autoRates({ type: "COI", purchaseDate: "2025-11-03", asOf: "2026-11-20", margin: 1.5, cpi, refRates: [] });
    expect(r).toEqual([{ period: 2, rate: 1.5, note: "inflacja 09.2026 -0,4% + marża 1,5%" }]);
  });

  it("bez marży i dla TOS nic nie wylicza", () => {
    expect(autoRates({ type: "EDO", purchaseDate: "2024-05-15", asOf: "2026-06-01", margin: null, cpi, refRates: [] })).toEqual([]);
    expect(autoRates({ type: "TOS", purchaseDate: "2024-05-15", asOf: "2026-06-01", margin: 1, cpi, refRates: [] })).toEqual([]);
  });
});

describe("stawki ROR/DOR ze stopy NBP", () => {
  const refRates = [
    { date: "2025-12-04", rate: 4 },
    { date: "2026-03-05", rate: 3.75 },
  ];
  it("stopa z 10. dnia roboczego przed początkiem miesiąca", () => {
    expect(businessDaysBefore("2026-04-01", 10)).toBe("2026-03-18");
    const r = autoRates({ type: "ROR", purchaseDate: "2026-02-10", asOf: "2026-04-15", margin: null, cpi, refRates });
    expect(r.map((x) => [x.period, x.rate])).toEqual([
      [2, 4],
      [3, 3.75],
    ]);
  });
  it("DOR dolicza marżę", () => {
    const r = autoRates({ type: "DOR", purchaseDate: "2026-02-10", asOf: "2026-03-20", margin: 0.15, cpi, refRates });
    expect(r.map((x) => x.rate)).toEqual([4.15, 3.9]); // stawka na kwiecień jest już ustalona 18.03
  });
});

describe("odczyt plików", () => {
  it("CSV GUS w układzie szerokim (miesiące w kolumnach)", () => {
    const csv = [
      "Wyszczególnienie;Rok;01;02;03;04;05;06;07;08;09;10;11;12",
      "Poprzedni miesiąc = 100;2026;100,5;100,2;;;;;;;;;;",
      "Analogiczny miesiąc poprzedniego roku = 100;2026;103,1;102,9;102,5;;;;;;;;;",
      "Analogiczny miesiąc poprzedniego roku = 100;2025;104,9;104,8;104,9;104,3;104,0;104,1;103,1;102,9;102,9;102,8;102,6;102,4",
    ].join("\r\n");
    const m = parseGusCpiCsv(csv);
    expect(m.get("2026-03")).toBe(2.5);
    expect(m.get("2025-12")).toBe(2.4);
    expect(m.has("2026-04")).toBe(false);
    expect(m.size).toBe(15);
  });

  it("CSV GUS w układzie długim (rok, miesiąc, wartość)", () => {
    const csv = ['"Sposób prezentacji","Rok","Miesiąc","Wartość"', '"Analogiczny miesiąc poprzedniego roku = 100","2026","3","102.5"'].join("\n");
    expect(parseGusCpiCsv(csv).get("2026-03")).toBe(2.5);
  });

  it("archiwum stóp NBP", () => {
    const xml = `<stopy_procentowe_archiwum data_publikacji="2015-03-04">
      <pozycje
        obowiazuje_od="2025-12-04">
        <pozycja
            id="ref"
            oprocentowanie="4,00" />
        <pozycja id="lom" oprocentowanie="4,50" />
      </pozycje>
      <pozycje obowiazuje_od="2026-03-05"><pozycja id="lom" oprocentowanie="4,25" /><pozycja id="ref" oprocentowanie="3,75" /></pozycje>
    </stopy_procentowe_archiwum>`;
    expect(parseNbpRates(xml)).toEqual([
      { date: "2025-12-04", rate: 4 },
      { date: "2026-03-05", rate: 3.75 },
    ]);
  });

  it("link do CSV na stronie GUS", () => {
    const html = '<a href="/download/gfx/x/miesieczne_wskazniki_od_1982_roku__102026_2.xlsx">XLSX</a><a href="/download/gfx/x/miesieczne_wskazniki_od_1982_roku__102026_2.csv">CSV</a>';
    expect(findGusCsvLink(html, "https://stat.gov.pl/a/b")).toBe("https://stat.gov.pl/download/gfx/x/miesieczne_wskazniki_od_1982_roku__102026_2.csv");
  });
});
