import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// katalogi tymczasowe muszą być ustawione przed załadowaniem modułów bazy
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mywallet-restore-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.BACKUP_DIR = path.join(tmp, "backups");

afterAll(() => {
  void import("@/lib/db").then((m) => m.closeDb());
  fs.rmSync(tmp, { recursive: true, force: true });
});

const count = async () => {
  const { getDb } = await import("@/lib/db");
  return (getDb().prepare("SELECT COUNT(*) AS n FROM accounts").get() as { n: number }).n;
};

describe("przywracanie kopii", () => {
  it("przywraca stan z kopii, a bieżący zapisuje w kopii bezpieczeństwa", async () => {
    const { getDb } = await import("@/lib/db");
    const { backupNow, listBackups, restoreBackup } = await import("@/lib/backup");
    getDb().prepare("INSERT INTO accounts(name) VALUES('Przed testem')").run();
    const before = path.basename(await backupNow());
    getDb().prepare("INSERT INTO accounts(name) VALUES('Fikcyjne 1'), ('Fikcyjne 2')").run();
    expect(await count()).toBe(3);

    const safety = await restoreBackup(before);
    expect(await count()).toBe(1);
    expect(safety).toMatch(/przed-przywroceniem/);
    expect(listBackups().map((b) => b.name)).toContain(safety);

    // przywrócenie da się cofnąć
    await restoreBackup(safety);
    expect(await count()).toBe(3);
    // baza po przywróceniu działa normalnie (zapis)
    getDb().prepare("INSERT INTO accounts(name) VALUES('Po przywróceniu')").run();
    expect(await count()).toBe(4);
  });

  it("odrzuca nieznane nazwy, ścieżki spoza katalogu kopii i uszkodzone pliki", async () => {
    const { restoreBackup, BACKUP_DIR } = await import("@/lib/backup");
    await expect(restoreBackup("../data/mywallet.db")).rejects.toThrow("Nie ma takiej kopii");
    await expect(restoreBackup("mywallet-nie-ma.db")).rejects.toThrow("Nie ma takiej kopii");
    fs.writeFileSync(path.join(BACKUP_DIR, "mywallet-zepsuta.db"), "to nie jest baza");
    await expect(restoreBackup("mywallet-zepsuta.db")).rejects.toThrow("Nie przywrócono");
    expect(await count()).toBe(4);
  });
});
