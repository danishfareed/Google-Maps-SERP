/** Backups of the user's database. No Electron imports, so it can be tested. */
import fs from 'fs';
import path from 'path';
import type { SqliteConstructor, SqliteDatabase } from './sqlite-types';

const KEEP_BACKUPS = 5;
const MIN_AGE_MS = 20 * 60 * 60 * 1000;

/**
 * What is wrong with a database file, or null when it is undamaged. The message
 * is recognized by isDamagedDatabaseError.
 */
export function findDamage(file: string): string | null {
  const DatabaseClass: SqliteConstructor = require('better-sqlite3');
  let db: SqliteDatabase | undefined;
  try {
    db = new DatabaseClass(file, { fileMustExist: true });
    const problems = (db.prepare('PRAGMA quick_check').all() as { quick_check: string }[])
      .map((row) => row.quick_check)
      // Unexpected values are no damage: the file can be read completely.
      .filter((problem) => problem !== 'ok' && !/ value in |^CHECK constraint/.test(problem));
    return problems.length ? `The database is malformed: ${problems[0]}` : null;
  } catch (err: any) {
    return err?.message || String(err);
  } finally {
    db?.close();
  }
}

/**
 * Copy a database through SQLite's backup API. A plain file copy misses the
 * changes that are still in the -wal file next to it. Throws when the copy is
 * damaged, so that a damaged database never takes the place of a good backup.
 */
export async function copyDatabase(source: string, target: string): Promise<void> {
  const DatabaseClass: SqliteConstructor = require('better-sqlite3');
  const partial = `${target}.partial`;
  fs.rmSync(partial, { force: true });
  const db = new DatabaseClass(source, { fileMustExist: true });
  try {
    await db.backup(partial);
  } finally {
    db.close();
  }
  const damage = findDamage(partial);
  if (damage) {
    fs.rmSync(partial, { force: true });
    throw new Error(damage);
  }
  fs.renameSync(partial, target);
}

/** Backups, newest first. File names start with an ISO date, so they sort by age. */
export function listBackups(backupDir: string): string[] {
  if (!fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir)
    .filter((f) => f.startsWith('backup-') && f.endsWith('.db'))
    .sort()
    .reverse()
    .map((f) => path.join(backupDir, f));
}

/** The newest backup that can be read completely. Older versions also kept damaged ones. */
export function findGoodBackup(backupDir: string): string | undefined {
  return listBackups(backupDir).find((file) => findDamage(file) === null);
}

/**
 * Back up the database once a day, and always on the first start of a new app
 * version, before its schema changes are applied. Returns the new file, or null
 * when the latest backup is recent enough.
 */
export async function backupDatabase(dbPath: string, backupDir: string, appVersion: string): Promise<string | null> {
  if (!fs.existsSync(dbPath)) return null;

  const [latest] = listBackups(backupDir);
  if (latest && latest.endsWith(`-v${appVersion}.db`) && Date.now() - fs.statSync(latest).mtimeMs < MIN_AGE_MS) {
    return null;
  }

  fs.mkdirSync(backupDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(backupDir, `backup-${timestamp}-v${appVersion}.db`);
  await copyDatabase(dbPath, target);

  // Only after the new one is complete, so a failure never costs an old backup.
  for (const old of listBackups(backupDir).slice(KEEP_BACKUPS)) fs.rmSync(old, { force: true });
  return target;
}

/**
 * Put a backup in place of a damaged database. The damaged file is kept next to
 * it in case something can still be recovered from it.
 */
export function restoreBackup(backupFile: string, dbPath: string): string {
  const kept = dbPath.replace(/\.db$/, '') + `-damaged-${Date.now()}.db`;
  if (fs.existsSync(dbPath)) fs.renameSync(dbPath, kept);
  // A leftover journal of the damaged file would be applied to the restored one.
  for (const suffix of ['-wal', '-shm', '-journal']) fs.rmSync(dbPath + suffix, { force: true });
  fs.copyFileSync(backupFile, dbPath);
  return kept;
}
