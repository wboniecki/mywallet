import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate } from "@/lib/db";

describe("własne portfele (migracja 5)", () => {
  it("przypisania znikają razem z portfelem, kontem lub instrumentem", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    migrate(db);
    db.exec(`
      INSERT INTO accounts(id, name) VALUES (1, 'KONTO_A'), (2, 'KONTO_B');
      INSERT INTO instruments(id, symbol, kind, currency) VALUES (1, 'AAA.PL', 'STOCK', 'PLN'), (2, 'BBB.US', 'STOCK', 'USD');
      INSERT INTO portfolios(id, name) VALUES (1, 'Testowy'), (2, 'Drugi');
      INSERT INTO portfolio_items VALUES (1, 1, 1), (1, 2, 1), (1, 1, 2), (2, 1, 1);
    `);
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM portfolio_items").get() as { n: number }).n;
    expect(count()).toBe(4);
    db.prepare("DELETE FROM instruments WHERE id = 2").run();
    expect(count()).toBe(3);
    db.prepare("DELETE FROM accounts WHERE id = 2").run();
    expect(count()).toBe(2);
    db.prepare("DELETE FROM portfolios WHERE id = 1").run();
    expect(count()).toBe(1);
    expect(() => db.prepare("INSERT INTO portfolios(name) VALUES ('Drugi')").run()).toThrow();
  });
});

describe("gotówka w portfelach (migracja 6)", () => {
  it("przypisanie konta znika z portfelem lub kontem", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    migrate(db);
    db.exec(`
      INSERT INTO accounts(id, name, kind, track_cash) VALUES (1, 'OSZCZEDNOSCI', 'GOTOWKA', 1), (2, 'INNE', 'ZWYKLE', 1);
      INSERT INTO portfolios(id, name) VALUES (1, 'Poduszka');
      INSERT INTO portfolio_cash VALUES (1, 1), (1, 2);
    `);
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM portfolio_cash").get() as { n: number }).n;
    db.prepare("DELETE FROM accounts WHERE id = 2").run();
    expect(count()).toBe(1);
    db.prepare("DELETE FROM portfolios WHERE id = 1").run();
    expect(count()).toBe(0);
  });
});
