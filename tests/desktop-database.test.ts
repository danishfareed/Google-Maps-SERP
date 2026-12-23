import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applySchema, isDamagedDatabaseError, TABLES_SQL } from '../electron/db-schema';
import { backupDatabase, copyDatabase, findDamage, findGoodBackup, listBackups, restoreBackup } from '../electron/db-backup';
import type { SqliteConstructor, SqliteDatabase } from '../electron/sqlite-types';

const Database: SqliteConstructor = createRequire(import.meta.url)('better-sqlite3');
const root = path.resolve(import.meta.dirname, '..');

const migration = (name: string) => fs.readFileSync(path.join(root, 'prisma/migrations', name, 'migration.sql'), 'utf8');
const fixture = (name: string) => fs.readFileSync(path.join(root, 'tests/fixtures/desktop', name), 'utf8');

const INIT = migration('20260130235500_init');
const TO_STRING = migration('20260131000740_change_json_to_string');
const SCHEDULING = migration('20260131002235_add_scheduling');

const OLD_SCHEMAS: Record<string, string> = {
    'migration init (January 2026)': INIT,
    'migration json to string': INIT + TO_STRING,
    'migration scheduling': INIT + TO_STRING + SCHEDULING,
    'v1.2 from source': fixture('schema-v1.2.sql'),
    'v1.5 from source': fixture('schema-v1.5.sql'),
    'v1.8 from source': fixture('schema-v1.8.sql'),
    'v1.9.6 desktop': fixture('schema-desktop-v1.9.6.sql'),
};

let dir: string;
let dbPath: string;
const open: SqliteDatabase[] = [];

function openDb(file = dbPath): SqliteDatabase {
    const db = new Database(file);
    open.push(db);
    return db;
}

/** Rows that every version so far could hold. */
function addRows(db: SqliteDatabase): void {
    db.exec(`INSERT INTO "Scan" ("id", "keyword", "createdAt", "status", "centerLat", "centerLng", "radius", "gridSize")
        VALUES ('s1', 'plumber', 1700000000000, 'COMPLETED', 41.8, -87.6, 5, 3)`);
    for (let i = 0; i < 9; i++) {
        db.prepare(`INSERT INTO "Result" ("id", "scanId", "lat", "lng", "rank", "topResults", "capturedAt") VALUES (?, 's1', 41.8, -87.6, ?, '[]', ?)`)
            .run(`r${i}`, i === 0 ? null : i, 1700000000000 + i);
    }
}

const columns = (db: SqliteDatabase, table: string) =>
    db.prepare(`SELECT name, "notnull" FROM pragma_table_info(?) ORDER BY name`).all(table);

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-db-'));
    dbPath = path.join(dir, 'app.db');
});

afterEach(() => {
    for (const db of open.splice(0)) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('applySchema', () => {
    for (const [name, sql] of Object.entries(OLD_SCHEMAS)) {
        it(`upgrades a database of ${name} and keeps its rows`, () => {
            const db = openDb();
            db.exec(sql);
            db.exec('PRAGMA foreign_keys = ON');
            addRows(db);

            applySchema(db);

            const wanted = openDb(':memory:');
            wanted.exec(TABLES_SQL);
            for (const table of ['Scan', 'Result', 'Proxy', 'Review', 'ReviewAnalysis', 'SavedBusiness', 'Webhook', 'GridPreset']) {
                expect(columns(db, table), table).toEqual(columns(wanted, table));
            }
            const results = db.prepare('SELECT * FROM "Result" ORDER BY id').all() as any[];
            expect(results).toHaveLength(9);
            expect(results[3]).toMatchObject({ id: 'r3', scanId: 's1', rank: 3, error: null, capturedAt: 1700000000003 });
            expect(results[3].runAt).toBeTruthy();
            expect(db.prepare('SELECT keyword, frequency, shape FROM "Scan"').get()).toEqual({ keyword: 'plumber', frequency: 'ONCE', shape: 'SQUARE' });
            expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
            expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });

            // Deleting a scan must take its results along, which older versions forbade.
            db.exec(`DELETE FROM "Scan" WHERE id = 's1'`);
            expect(db.prepare('SELECT COUNT(*) AS n FROM "Result"').get()).toEqual({ n: 0 });

            expect(applySchema(db)).toEqual([]);
        });
    }

    it('dates results from before run history by when they were captured', () => {
        const db = openDb();
        db.exec(INIT);
        addRows(db);
        applySchema(db);
        expect(db.prepare(`SELECT "runAt" FROM "Result" WHERE id = 'r5'`).get()).toEqual({ runAt: 1700000000005 });
    });

    it('keeps the newest of duplicate proxies and settings from versions without unique indexes', () => {
        const db = openDb();
        db.exec(fixture('schema-v1.2.sql').replace(/CREATE UNIQUE INDEX[^;]*;/g, ''));
        for (const [id, status] of [['p1', 'DEAD'], ['p2', 'ACTIVE']]) {
            db.prepare(`INSERT INTO "Proxy" ("id", "host", "port", "status") VALUES (?, '1.2.3.4', 80, ?)`).run(id, status);
        }
        applySchema(db);
        expect(db.prepare('SELECT id FROM "Proxy"').all()).toEqual([{ id: 'p2' }]);
    });

    it('keeps columns of a newer version after going back', () => {
        const db = openDb();
        db.exec(INIT.replace('"targetName" TEXT,', '"targetName" TEXT, "future" TEXT,'));
        addRows(db);
        db.exec(`UPDATE "Result" SET "future" = 'x'`);
        applySchema(db);
        expect(db.prepare(`SELECT "future" FROM "Result" WHERE id = 'r1'`).get()).toEqual({ future: 'x' });
    });

    it('changes nothing when an upgrade fails half way', () => {
        const db = openDb();
        db.exec(INIT);
        addRows(db);
        // A view with the name of a table to be created makes a later step fail.
        db.exec('CREATE VIEW "SavedBusiness" AS SELECT 1 AS x');
        const before = db.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all();
        expect(() => applySchema(db)).toThrow();
        expect(db.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all()).toEqual(before);
    });

    it('upgrades a WAL database whose rows are still in the log', () => {
        const writer = openDb();
        writer.pragma('journal_mode = WAL');
        writer.pragma('wal_autocheckpoint = 0');
        writer.exec(INIT);
        addRows(writer);
        // As after a crash: both files as they are, no checkpoint.
        const copy = path.join(dir, 'crashed.db');
        fs.copyFileSync(dbPath, copy);
        fs.copyFileSync(`${dbPath}-wal`, `${copy}-wal`);

        const db = openDb(copy);
        applySchema(db);
        expect(db.prepare('SELECT COUNT(*) AS n FROM "Result"').get()).toEqual({ n: 9 });
    });
});

describe('backups', () => {
    it('contain rows that are only in the WAL file', async () => {
        const db = openDb();
        db.pragma('journal_mode = WAL');
        db.pragma('wal_autocheckpoint = 0');
        db.exec(INIT);
        addRows(db);

        const target = path.join(dir, 'copy.db');
        await copyDatabase(dbPath, target);
        expect(openDb(target).prepare('SELECT COUNT(*) AS n FROM "Result"').get()).toEqual({ n: 9 });
        expect(fs.existsSync(`${target}.partial`)).toBe(false);
    });

    it('are made once a day and on a new version, and the oldest are removed', async () => {
        const db = openDb();
        db.exec(INIT);
        const backups = path.join(dir, 'backups');

        const first = await backupDatabase(dbPath, backups, '2.0.0');
        expect(first).toBeTruthy();
        expect(await backupDatabase(dbPath, backups, '2.0.0')).toBeNull();
        expect(await backupDatabase(dbPath, backups, '2.0.1')).toBeTruthy();

        for (let day = 1; day <= 6; day++) {
            const [latest] = listBackups(backups);
            const yesterday = new Date(Date.now() - 24 * 3600_000);
            fs.utimesSync(latest, yesterday, yesterday);
            expect(await backupDatabase(dbPath, backups, '2.0.1')).toBeTruthy();
        }
        expect(listBackups(backups)).toHaveLength(5);
        expect(fs.existsSync(first!)).toBe(false);
    });

    it('do nothing on the first start', async () => {
        expect(await backupDatabase(dbPath, path.join(dir, 'backups'), '2.0.0')).toBeNull();
    });

    it('replace a damaged database, which is kept', async () => {
        const db = openDb();
        db.exec(INIT);
        addRows(db);
        const backup = (await backupDatabase(dbPath, path.join(dir, 'backups'), '2.0.0'))!;
        open.splice(0).forEach((d) => d.close());

        fs.writeFileSync(dbPath, 'this is not a database, it was overwritten'.repeat(100));
        fs.writeFileSync(`${dbPath}-wal`, 'leftover');
        let error: unknown;
        try {
            const damaged = openDb();
            damaged.pragma('journal_mode = WAL');
            applySchema(damaged);
        } catch (err) {
            error = err;
        }
        expect(isDamagedDatabaseError(error)).toBe(true);
        open.splice(0).forEach((d) => d.close());

        const kept = restoreBackup(backup, dbPath);
        const restored = openDb();
        applySchema(restored);
        expect(restored.prepare('SELECT COUNT(*) AS n FROM "Result"').get()).toEqual({ n: 9 });
        expect(fs.readFileSync(kept, 'utf8')).toContain('not a database');
    });

    describe('of a damaged database', () => {
        const PAGE = 4096;
        let backups: string;
        let good: string;

        /** A database of many pages with one good backup, then damage at the given places. */
        async function damage(...offsets: number[]) {
            const db = openDb();
            db.exec(INIT);
            addRows(db);
            const insert = db.prepare(`INSERT INTO "Result" ("id", "scanId", "lat", "lng", "topResults") VALUES (?, 's1', 1, 1, ?)`);
            db.exec('BEGIN');
            for (let i = 0; i < 300; i++) insert.run(`many${i}`, 'x'.repeat(2000));
            db.exec('COMMIT');
            backups = path.join(dir, 'backups');
            good = (await backupDatabase(dbPath, backups, '1.0.0'))!;
            open.splice(0).forEach((d) => d.close());

            const file = fs.openSync(dbPath, 'r+');
            for (const offset of offsets) fs.writeSync(file, Buffer.alloc(PAGE, 0xa5), 0, PAGE, offset);
            fs.closeSync(file);
        }

        it.each([
            ['the first page', [100]],
            ['pages with rows', [40 * PAGE, 60 * PAGE, 80 * PAGE]],
        ])('are refused and cost no good backup (%s)', async (_, offsets) => {
            await damage(...offsets);
            for (let start = 0; start < 7; start++) {
                const error = await backupDatabase(dbPath, backups, '2.0.0').catch((err) => err);
                expect(isDamagedDatabaseError(error)).toBe(true);
            }
            expect(fs.readdirSync(backups)).toEqual([path.basename(good)]);
        });

        it('are skipped when a backup is needed', async () => {
            await damage(100);
            // Kept by a version that did not check its backups
            fs.copyFileSync(dbPath, path.join(backups, 'backup-9999-01-01T00-00-00-000Z-v1.9.6.db'));
            expect(findGoodBackup(backups)).toBe(good);

            restoreBackup(findGoodBackup(backups)!, dbPath);
            expect(findDamage(dbPath)).toBeNull();
            expect(openDb().prepare('SELECT COUNT(*) AS n FROM "Result"').get()).toEqual({ n: 309 });

            fs.writeFileSync(good, 'not a database at all, really not'.repeat(200));
            expect(findGoodBackup(backups)).toBeUndefined();
        });
    });

    it('do not mistake an unexpected value for damage', () => {
        const db = openDb();
        db.exec('CREATE TABLE t (a INTEGER CHECK (a > 0)); PRAGMA ignore_check_constraints = ON; INSERT INTO t VALUES (-1)');
        expect(JSON.stringify(openDb().prepare('PRAGMA quick_check').all())).toContain('CHECK constraint failed');
        expect(findDamage(dbPath)).toBeNull();
    });
});
