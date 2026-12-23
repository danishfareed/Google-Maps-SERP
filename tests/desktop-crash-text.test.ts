import { describe, expect, it } from 'vitest';
import { sanitizePaths, tailWithoutServerOutput } from '../electron/crash-text';

describe('sanitizePaths', () => {
    it('removes the user name on every platform', () => {
        expect(sanitizePaths('at /Users/jane/Library/x.js and /home/bob/.config', '/Users/jane')).toBe('at <home>/Library/x.js and <home>/.config');
        expect(sanitizePaths(String.raw`open "C:\Users\Jane Doe\AppData\Roaming\app"`, '')).toBe(String.raw`open "<home>\AppData\Roaming\app"`);
    });

    it('stops at the end of the path', () => {
        expect(sanitizePaths('C:\\Users\\jane\nnext line \\ rest', '')).toBe('<home>\nnext line \\ rest');
    });
});

describe('tailWithoutServerOutput', () => {
    const log = [
        '[2026-01-01T00:00:00.000Z] [INFO] App starting',
        '[2026-01-01T00:00:01.000Z] [INFO] [next] Scanning "plumber chicago"',
        'Target: Secret Plumbing LLC',
        '[2026-01-01T00:00:02.000Z] [ERROR] Uncaught exception: boom Error: boom',
        '    at foo (main.js:1:1)',
        '',
    ].join('\n');

    it('leaves out server entries together with their following lines', () => {
        const tail = tailWithoutServerOutput(log, 25);
        expect(tail).not.toMatch(/plumb/i);
        expect(tail).toContain('App starting');
        expect(tail).toContain('at foo (main.js:1:1)');
    });

    it('keeps the end when there is too much', () => {
        expect(tailWithoutServerOutput(log, 2).split('\n')).toHaveLength(2);
        expect(tailWithoutServerOutput(log, 2)).not.toContain('App starting');
    });
});
