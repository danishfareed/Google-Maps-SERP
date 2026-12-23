import { randomUUID } from 'node:crypto';
import { prisma } from './prisma';

const DONE = 'oldFailedPinsMarked';
const REASON = 'No listings were stored for this pin. The search most likely failed.';

const state = globalThis as unknown as { gbpOldFailedPins?: Promise<number> | null };

/**
 * Give failed pins of older versions a reason, once per database. Returns how many there were.
 *
 * Up to version 1.9 a pin that could not be read was stored as an empty result list and nothing
 * else. Today a failed pin has an error, and an empty list means that Google has no results there.
 * So this has to happen before the first new pin is stored: the server does it when it starts and
 * the scanner waits for it.
 */
export function markOldFailedPins(): Promise<number> {
    state.gbpOldFailedPins ??= markOnce().catch(error => {
        state.gbpOldFailedPins = null; // allow another attempt, e.g. once the database is ready
        throw error;
    });
    return state.gbpOldFailedPins;
}

function markOnce(): Promise<number> {
    // Both or neither, so an interrupted attempt is simply repeated. Storing the flag first also
    // locks the database, so a second server on the same file waits and then finds the flag.
    return prisma.$transaction(async tx => {
        const first = await tx.$executeRaw`
            INSERT INTO GlobalSetting (id, key, value)
            SELECT ${randomUUID()}, ${DONE}, 'true' WHERE NOT EXISTS (SELECT 1 FROM GlobalSetting WHERE key = ${DONE})`;
        if (first === 0) return 0;
        // octet_length() does not have to read the text
        return tx.$executeRaw`
            UPDATE Result SET error = ${REASON}
            WHERE rank IS NULL AND octet_length(topResults) <= 2 AND error IS NULL`;
    }, { timeout: 120_000 });
}
