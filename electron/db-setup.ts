import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabasePath } from './paths';
import { usesSeparateData } from './bootstrap';
import { applySchema } from './db-schema';
import { copyDatabase } from './db-backup';
import { log } from './log';
import type { SqliteConstructor } from './sqlite-types';

/** Databases of earlier versions that ran from a source checkout. */
function findLegacyDatabase(): string | undefined {
  return [
    path.join(process.cwd(), 'prisma', 'dev.db'),
    path.join(os.homedir(), 'Google-Maps-SERP', 'prisma', 'dev.db'),
  ].find((candidate) => fs.existsSync(candidate));
}

/** Create the database on first launch, or upgrade the existing one. */
export async function setupDatabase(): Promise<void> {
  const dbPath = getDatabasePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  if (!fs.existsSync(dbPath) && !usesSeparateData) {
    const legacy = findLegacyDatabase();
    if (legacy) {
      await copyDatabase(legacy, dbPath);
      log('INFO', 'Imported the database of an earlier version from', legacy);
    }
  }

  const DatabaseClass: SqliteConstructor = require('better-sqlite3');
  const db = new DatabaseClass(dbPath);
  try {
    // Lets the server read while a scan writes.
    db.pragma('journal_mode = WAL');
    const changes = applySchema(db);
    log('INFO', 'Database ready', changes.length ? `(${changes.join('; ')})` : '');
  } finally {
    db.close();
  }
}
