import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Prisma, type PrismaClient } from '@prisma/client';

/** Point Prisma at a new empty database. Call before anything imports '@/lib/prisma'. */
export function useTemporaryDatabase(): () => void {
    const dir = mkdtempSync(path.join(tmpdir(), 'gbp-engine-'));
    process.env.DATABASE_URL = `file:${path.join(dir, 'test.db')}`;
    process.env.GBP_DISABLE_SCHEDULER = '1';
    return () => rmSync(dir, { recursive: true, force: true });
}

const SQL_TYPES: Record<string, string> = { String: 'TEXT', Int: 'INTEGER', Float: 'REAL', Boolean: 'BOOLEAN', DateTime: 'DATETIME' };

/** Create the tables from the generated client, so the tests always run against the current schema. */
export async function createTables(prisma: PrismaClient): Promise<void> {
    for (const model of Prisma.dmmf.datamodel.models) {
        const columns = model.fields.filter(f => f.kind === 'scalar').map(f =>
            `"${f.name}" ${SQL_TYPES[f.type]}${f.isRequired ? ' NOT NULL' : ''}${f.isId ? ' PRIMARY KEY' : ''}${f.isUnique ? ' UNIQUE' : ''}`);
        const relations = model.fields.filter(f => f.relationFromFields?.length).map(f =>
            `FOREIGN KEY ("${f.relationFromFields![0]}") REFERENCES "${f.type}" ("${f.relationToFields![0]}") ON DELETE CASCADE`);
        const unique = model.uniqueFields.map(fields => `UNIQUE (${fields.map(f => `"${f}"`).join(', ')})`);
        await prisma.$executeRawUnsafe(`CREATE TABLE "${model.name}" (${[...columns, ...relations, ...unique].join(', ')})`);
    }
}
