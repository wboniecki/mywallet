import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";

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
