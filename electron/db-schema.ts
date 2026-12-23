/**
 * Creates and upgrades the SQLite database of the desktop app.
 *
 * The Prisma CLI (100 MB) is not shipped, so the schema is kept here as SQL. It
 * must describe the same tables as prisma/schema.prisma; scripts/verify-build.js
 * compares the two.
 *
 * This file has no Electron imports so that the upgrade paths can be tested.
 */
import type { SqliteConstructor, SqliteDatabase } from './sqlite-types';

export const TABLES_SQL = `
CREATE TABLE IF NOT EXISTS "Scan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "keyword" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "centerLat" REAL NOT NULL,
    "centerLng" REAL NOT NULL,
    "radius" REAL NOT NULL,
    "gridSize" INTEGER NOT NULL DEFAULT 3,
    "shape" TEXT NOT NULL DEFAULT 'SQUARE',
    "customPoints" TEXT,
    "frequency" TEXT NOT NULL DEFAULT 'ONCE',
    "nextRun" DATETIME,
    "businessName" TEXT,
    "placeId" TEXT,
    "currentRunId" TEXT
);

CREATE TABLE IF NOT EXISTS "Result" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "runId" TEXT,
    "runAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lat" REAL NOT NULL,
    "lng" REAL NOT NULL,
    "rank" INTEGER,
    "targetName" TEXT,
    "placeId" TEXT,
    "cid" TEXT,
    "topResults" TEXT NOT NULL,
    "error" TEXT,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Result_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Proxy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "username" TEXT,
    "password" TEXT,
    "type" TEXT NOT NULL DEFAULT 'RESIDENTIAL',
    "enabled" BOOLEAN NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'UNTESTED',
    "lastTestedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Alert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read" BOOLEAN NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "GlobalSetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "SystemLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "level" TEXT NOT NULL DEFAULT 'INFO',
    "message" TEXT NOT NULL,
    "source" TEXT,
    "details" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Webhook" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "url" TEXT NOT NULL,
    "events" TEXT NOT NULL,
    "secret" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "GridPreset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "centerLat" REAL NOT NULL,
    "centerLng" REAL NOT NULL,
    "radius" REAL NOT NULL,
    "gridSize" INTEGER NOT NULL DEFAULT 3,
    "shape" TEXT NOT NULL DEFAULT 'SQUARE',
    "customPoints" TEXT,
    "locationName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "SavedBusiness" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "placeId" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "website" TEXT,
    "category" TEXT,
    "googleUrl" TEXT,
    "lat" REAL,
    "lng" REAL,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "ReviewAnalysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "businessName" TEXT NOT NULL,
    "businessUrl" TEXT NOT NULL,
    "placeId" TEXT,
    "totalReviews" INTEGER NOT NULL DEFAULT 0,
    "averageRating" REAL NOT NULL DEFAULT 0,
    "analysisData" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "currentRunId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Review" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "runId" TEXT,
    "runAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewerName" TEXT NOT NULL,
    "reviewerUrl" TEXT,
    "reviewImage" TEXT,
    "reviewCount" INTEGER,
    "photoCount" INTEGER,
    "rating" INTEGER NOT NULL,
    "text" TEXT,
    "publishedDate" TEXT,
    "responseText" TEXT,
    "responseDate" TEXT,
    "sentimentScore" REAL,
    "sentimentLabel" TEXT,
    "isLikelyFake" BOOLEAN NOT NULL DEFAULT 0,
    "fakeScore" REAL,
    "analysisBlob" TEXT,
    CONSTRAINT "Review_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "ReviewAnalysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Prisma migrations table (so Prisma client doesn't complain)
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "checksum" TEXT NOT NULL,
    "finished_at" DATETIME,
    "migration_name" TEXT NOT NULL,
    "logs" TEXT,
    "rolled_back_at" DATETIME,
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);
`;

export const INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS "Scan_status_idx" ON "Scan"("status");
CREATE INDEX IF NOT EXISTS "Scan_createdAt_idx" ON "Scan"("createdAt");
CREATE INDEX IF NOT EXISTS "Scan_nextRun_idx" ON "Scan"("nextRun");
CREATE INDEX IF NOT EXISTS "Result_scanId_idx" ON "Result"("scanId");
CREATE INDEX IF NOT EXISTS "Result_scanId_runId_idx" ON "Result"("scanId", "runId");
CREATE UNIQUE INDEX IF NOT EXISTS "Proxy_host_port_key" ON "Proxy"("host", "port");
CREATE INDEX IF NOT EXISTS "Alert_read_idx" ON "Alert"("read");
CREATE INDEX IF NOT EXISTS "Alert_scanId_idx" ON "Alert"("scanId");
CREATE UNIQUE INDEX IF NOT EXISTS "GlobalSetting_key_key" ON "GlobalSetting"("key");
CREATE INDEX IF NOT EXISTS "SystemLog_createdAt_idx" ON "SystemLog"("createdAt");
CREATE INDEX IF NOT EXISTS "Webhook_enabled_idx" ON "Webhook"("enabled");
CREATE INDEX IF NOT EXISTS "GridPreset_name_idx" ON "GridPreset"("name");
CREATE INDEX IF NOT EXISTS "SavedBusiness_name_idx" ON "SavedBusiness"("name");
CREATE INDEX IF NOT EXISTS "ReviewAnalysis_status_idx" ON "ReviewAnalysis"("status");
CREATE INDEX IF NOT EXISTS "ReviewAnalysis_createdAt_idx" ON "ReviewAnalysis"("createdAt");
CREATE INDEX IF NOT EXISTS "Review_analysisId_idx" ON "Review"("analysisId");
CREATE INDEX IF NOT EXISTS "Review_analysisId_runId_idx" ON "Review"("analysisId", "runId");
`;

interface Column {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface ForeignKey {
  table: string;
  from: string;
  to: string;
  on_update: string;
  on_delete: string;
}

/**
 * Values for columns whose schema default would be wrong for existing rows.
 * Anything not listed gets the default from TABLES_SQL.
 */
const BACKFILL: Record<string, string> = {
  'Result.runAt': '"capturedAt"',
  'Review.runAt': '(SELECT a."createdAt" FROM "ReviewAnalysis" a WHERE a."id" = "Review"."analysisId")',
  'SavedBusiness.updatedAt': '"createdAt"',
};

function columnsOf(db: SqliteDatabase, table: string): Column[] {
  return db.prepare(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(?)`).all(table) as Column[];
}

function foreignKeysOf(db: SqliteDatabase, table: string): string {
  const rows = db.prepare(`SELECT "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?)`).all(table) as ForeignKey[];
  return JSON.stringify(rows.map((r) => [r.table, r.from, r.to, r.on_update, r.on_delete]).sort());
}

function isConstantDefault(value: string | null): boolean {
  return value === null || !/^\(|CURRENT_|\(/i.test(value);
}

/** SQLite rejects ADD COLUMN for expression defaults and for NOT NULL without a default. */
function canAddColumn(column: Column): boolean {
  return column.pk === 0
    && isConstantDefault(column.dflt_value)
    && (column.notnull === 0 || column.dflt_value !== null);
}

/**
 * Bring an existing table in line with the wanted definition. Returns what was
 * done, or null when the table was already current.
 */
function upgradeTable(db: SqliteDatabase, wantedDb: SqliteDatabase, table: string): string | null {
  const wanted = columnsOf(wantedDb, table);
  const actual = columnsOf(db, table);
  const actualByName = new Map(actual.map((c) => [c.name, c]));

  const missing = wanted.filter((c) => !actualByName.has(c.name));
  const loosened = wanted.filter((c) => {
    const current = actualByName.get(c.name);
    return current && c.pk === 0 && c.notnull !== current.notnull;
  });
  const sameKeys = foreignKeysOf(db, table) === foreignKeysOf(wantedDb, table);

  if (missing.length === 0 && loosened.length === 0 && sameKeys) return null;

  if (loosened.length === 0 && sameKeys && missing.every(canAddColumn)) {
    for (const c of missing) {
      const constraint = (c.notnull ? ' NOT NULL' : '') + (c.dflt_value !== null ? ` DEFAULT ${c.dflt_value}` : '');
      db.exec(`ALTER TABLE "${table}" ADD COLUMN "${c.name}" ${c.type}${constraint}`);
    }
    return `${table}: added ${missing.map((c) => c.name).join(', ')}`;
  }

  rebuildTable(db, wantedDb, table, wanted, actual);
  return `${table}: rebuilt${missing.length ? ` with ${missing.map((c) => c.name).join(', ')}` : ''}`;
}

/** The procedure from https://www.sqlite.org/lang_altertable.html#otheralter */
function rebuildTable(db: SqliteDatabase, wantedDb: SqliteDatabase, table: string, wanted: Column[], actual: Column[]): void {
  const actualByName = new Map(actual.map((c) => [c.name, c]));
  const { sql } = wantedDb.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) as { sql: string };
  const temporary = `_upgrade_${table}`;

  db.exec(`DROP TABLE IF EXISTS "${temporary}"`);
  db.exec(sql.replace(`"${table}"`, `"${temporary}"`));

  const targets: string[] = [];
  const sources: string[] = [];
  for (const c of wanted) {
    const current = actualByName.get(c.name);
    const backfill = BACKFILL[`${table}.${c.name}`];
    const fallback = c.dflt_value ?? (/INT|REAL|BOOL/i.test(c.type) ? '0' : "''");
    if (current) {
      targets.push(`"${c.name}"`);
      sources.push(c.notnull && !current.notnull ? `COALESCE("${c.name}", ${backfill ? `${backfill}, ` : ''}${fallback})` : `"${c.name}"`);
    } else if (backfill) {
      targets.push(`"${c.name}"`);
      sources.push(`COALESCE(${backfill}, ${fallback})`);
    }
  }
  // Columns this version does not know (the user went back from a newer one).
  for (const c of actual) {
    if (wanted.some((w) => w.name === c.name)) continue;
    db.exec(`ALTER TABLE "${temporary}" ADD COLUMN "${c.name}" ${c.type}`);
    targets.push(`"${c.name}"`);
    sources.push(`"${c.name}"`);
  }

  db.exec(`INSERT INTO "${temporary}" (${targets.join(', ')}) SELECT ${sources.join(', ')} FROM "${table}"`);
  db.exec(`DROP TABLE "${table}"`);
  db.exec(`ALTER TABLE "${temporary}" RENAME TO "${table}"`);
}

/** Unique indexes cannot be created while duplicates from older versions remain. */
function removeDuplicates(db: SqliteDatabase): void {
  for (const { table, columns, index } of [
    { table: 'Proxy', columns: '"host", "port"', index: 'Proxy_host_port_key' },
    { table: 'GlobalSetting', columns: '"key"', index: 'GlobalSetting_key_key' },
  ]) {
    const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?`).get(index);
    if (!exists) {
      db.exec(`DELETE FROM "${table}" WHERE rowid NOT IN (SELECT MAX(rowid) FROM "${table}" GROUP BY ${columns})`);
    }
  }
}

/**
 * Create missing tables, columns and indexes. Existing rows are kept. Either
 * everything is applied or, on an error, nothing.
 */
export function applySchema(db: SqliteDatabase): string[] {
  const DatabaseClass = db.constructor as SqliteConstructor;
  const wantedDb = new DatabaseClass(':memory:');
  const changes: string[] = [];

  // Has no effect inside a transaction, and dropping a table while it is on
  // would delete the rows that refer to it.
  db.pragma('foreign_keys = OFF');
  try {
    wantedDb.exec(TABLES_SQL);
    const tables = (wantedDb.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[])
      .map((t) => t.name);

    db.transaction(() => {
      db.exec(TABLES_SQL);
      for (const table of tables) {
        const change = upgradeTable(db, wantedDb, table);
        if (change) changes.push(change);
      }
      removeDuplicates(db);
      db.exec(INDEXES_SQL);
    }).immediate();
  } finally {
    wantedDb.close();
    db.pragma('foreign_keys = ON');
  }
  return changes;
}

/** True for errors that mean the file itself is unusable. */
export function isDamagedDatabaseError(err: unknown): boolean {
  const { code, message } = (err || {}) as { code?: string; message?: string };
  return code === 'SQLITE_NOTADB' || Boolean(code?.startsWith('SQLITE_CORRUPT'))
    || /malformed|file is not a database/i.test(message || '');
}
