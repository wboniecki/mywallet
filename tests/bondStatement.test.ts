import { describe, expect, it } from "vitest";
import { purchaseDateFromMaturity } from "@/lib/bonds";
import { parseBondStatement, statementDate } from "@/lib/bondStatement";

describe("data zakupu z daty wykupu", () => {
  it("cofa o okres obligacji", () => {
    expect(purchaseDateFromMaturity("EDO", "2035-03-15")).toBe("2025-03-15");
    expect(purchaseDateFromMaturity("COI", "2028-11-02")).toBe("2024-11-02");
    expect(purchaseDateFromMaturity("OTS", "2026-01-10")).toBe("2025-10-10");
    expect(purchaseDateFromMaturity("ROR", "2026-12-01")).toBe("2025-12-01");
  });
});

describe("odczyt wyciągu", () => {
  it("czyta wiersze tabeli z różnymi formatami dat i kwotami", () => {
    // zmyślone dane w układzie podobnym do wyciągu banku
    const text = `
      Stan rachunku obligacji na dzień 01.12.2026
      Seria  Liczba obligacji  Wartość nominalna  Data wykupu
      EDO0335  50  5 000,00 zł  15.03.2035
      COI1128  1 200  120 000,00 zł  02.11.2028
      ROR1226	7	700,00	2026-12-01
    `;
    const { lots, errors } = parseBondStatement(text);
    expect(errors).toEqual([]);
    expect(lots).toEqual([
      { series: "EDO0335", type: "EDO", quantity: 50, maturity: "2035-03-15", purchaseDate: "2025-03-15", value: 5000 },
      { series: "COI1128", type: "COI", quantity: 1200, maturity: "2028-11-02", purchaseDate: "2024-11-02", value: 120000 },
      { series: "ROR1226", type: "ROR", quantity: 7, maturity: "2026-12-01", purchaseDate: "2025-12-01", value: 700 },
    ]);
  });

  it("radzi sobie z wartościami w osobnych liniach (tekst skopiowany z PDF)", () => {
    const text = "EDO0335\n50\n5 000,00\n15.03.2035\nTOS0628\n3\n300,00\n01.06.2028";
    const { lots } = parseBondStatement(text);
    expect(lots.map((l) => [l.series, l.quantity, l.purchaseDate])).toEqual([
      ["EDO0335", 50, "2025-03-15"],
      ["TOS0628", 3, "2025-06-01"],
    ]);
  });

  it("zgłasza braki i niezgodność daty z serią", () => {
    const { lots, errors } = parseBondStatement("EDO0335 50\nCOI1128 10 02.11.2029");
    expect(errors).toEqual([{ series: "EDO0335", text: "EDO0335 50", reason: "brak daty wykupu" }]);
    expect(lots[0].warning).toMatch(/nie pasuje/);
  });
});

describe("wyciąg z kodami ISIN (układ jak w biurze maklerskim banku)", () => {
  // zmyślone serie, liczby i kwoty; dwa warianty kolejności, zależnie od programu, z którego kopiowano tekst PDF
  const header = "WYCIĄG ZE STANU RACHUNKU NA DZIEŃ 01.12.2026 w walucie PLN\nWARTOŚĆ PORTFELA 1 873,40\nOBLIGACJE SKARBOWE\n";
  const footer = "\nSuma 1 873,40\nŚRODKI PIENIĘŻNE\nRachunek pieniężny 0,00\nSuma 0,00";
  const expected = [
    { series: "TOS0328", quantity: 3, maturity: "2028-03-10", purchaseDate: "2025-03-10", value: 331.5 },
    { series: "EDO0735", quantity: 15, maturity: "2035-07-21", purchaseDate: "2025-07-21", value: 1541.9 },
  ];

  it("seria w wierszu z liczbami", () => {
    const text = header + "PL0000000001\nTOS0328 3 0 0 331,50 10.03.2028 PLN\nPL0000000002\nEDO0735 15 0 0 1 541,90 21.07.2035 PLN" + footer;
    const { lots, errors } = parseBondStatement(text);
    expect(errors).toEqual([]);
    expect(lots).toMatchObject(expected);
    expect(statementDate(text)).toBe("2026-12-01");
  });

  it("seria pod wierszem z liczbami", () => {
    const text =
      header +
      "  PL0000000001\n      3     0     0     331,50   10.03.2028   PLN\n  TOS0328\n  PL0000000002\n     15     0     0   1 541,90   21.07.2035   PLN\n  EDO0735" +
      footer;
    const { lots, errors } = parseBondStatement(text);
    expect(errors).toEqual([]);
    expect(lots).toMatchObject(expected);
  });
});
