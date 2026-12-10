import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { closeDb, DB_PATH, getDb, SCHEMA_VERSION } from "./db";

export const BACKUP_DIR = process.env.BACKUP_DIR || path.join(process.cwd(), "backups");
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 30));

/** Spójna kopia bazy (API backup SQLite działa także w trakcie zapisu). Zwraca ścieżkę pliku. */
export async function backupNow(label?: string): Promise<string> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const file = path.join(BACKUP_DIR, `mywallet-${stamp}${label ? `-${label}` : ""}.db`);
  await getDb().backup(file);
  prune();
  return file;
}

function prune() {
  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => /^mywallet-.*\.db$/.test(f))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - KEEP))) fs.unlinkSync(path.join(BACKUP_DIR, f));
}

export function listBackups(): { name: string; size: number }[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => /^mywallet-.*\.db$/.test(f))
    .sort()
    .reverse()
    .map((name) => ({ name, size: fs.statSync(path.join(BACKUP_DIR, name)).size }));
}

const BACKUP_NAME_RE = /^mywallet-[\w.-]+\.db$/;

/** Sprawdza, czy plik kopii to poprawna baza tej aplikacji (nie nowsza niż ta wersja). */
export function checkBackupFile(file: string): string | null {
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const ok = db.pragma("quick_check", { simple: true });
    if (ok !== "ok") return `plik kopii jest uszkodzony (${ok})`;
    const version = db.pragma("user_version", { simple: true }) as number;
    if (version > SCHEMA_VERSION) return "kopia pochodzi z nowszej wersji aplikacji; najpierw zaktualizuj kontener";
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'transactions'").get()) return "to nie jest baza mywallet";
    return null;
  } catch (e) {
    return `nie da się otworzyć kopii: ${(e as Error).message}`;
  } finally {
    db?.close();
  }
}

/**
 * Przywraca bazę z kopii o podanej nazwie. Najpierw robi kopię bieżącego stanu („przed-przywroceniem”),
 * potem podmienia plik bazy; następne getDb() otwiera go i dociąga migracje (starsza kopia → aktualny schemat).
 * Zwraca nazwę kopii bezpieczeństwa.
 */
export async function restoreBackup(name: string): Promise<string> {
  if (!BACKUP_NAME_RE.test(name) || !listBackups().some((b) => b.name === name)) throw new Error("Nie ma takiej kopii.");
  const src = path.join(BACKUP_DIR, name);
  const problem = checkBackupFile(src);
  if (problem) throw new Error(`Nie przywrócono: ${problem}.`);
  // kopia robocza wybranego pliku, bo kopia bezpieczeństwa może usunąć najstarsze pliki
  const dbPath = DB_PATH;
  const tmp = `${dbPath}.restore-tmp`;
  fs.copyFileSync(src, tmp);
  let safety: string;
  try {
    safety = await backupNow("przed-przywroceniem");
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`Nie udało się zrobić kopii bieżącej bazy, nic nie zmieniono: ${(e as Error).message}`);
  }
  closeDb();
  for (const f of [`${dbPath}-wal`, `${dbPath}-shm`]) fs.rmSync(f, { force: true });
  fs.renameSync(tmp, dbPath);
  getDb(); // otwarcie od razu: migracje i błędy teraz, a nie przy następnym wejściu
  return path.basename(safety);
}
