import { describe, expect, it } from 'vitest';
import { runNotice } from '@/app/scans/[id]/runNotice';
import {
    gridLabel, hasTarget, latestPerLocation, noDataReason, parseListings, pinState, plannedPoints, pointTitle,
} from '@/components/scans/reportData';
import { matchesSearch, toListItem } from '@/components/scans/scanList';

const listed = JSON.stringify([{ name: 'Joe Plumbing', rank: 1 }]);

describe('what a pin stands for', () => {
    it.each([
        ['a rank', { rank: 4, topResults: listed, error: null }, true, 'ranked'],
        ['listings without the target', { rank: null, topResults: listed, error: null }, true, 'not_found'],
        ['listings in a scan without a target', { rank: null, topResults: listed, error: null }, false, 'no_target'],
        ['a failed search', { rank: null, topResults: '[]', error: 'Timed out' }, true, 'no_data'],
        ['a failed search without a target', { rank: null, topResults: '[]', error: 'Timed out' }, false, 'no_data'],
        ['a search without any results', { rank: null, topResults: '[]', error: null }, true, 'not_found'],
    ] as const)('%s', (_name, point, targetSet, expected) => {
        expect(pinState(point, targetSet)).toBe(expected);
    });

    it('is named differently for every state', () => {
        const titles = (['ranked', 'not_found', 'no_target', 'no_data', 'pending'] as const)
            .map(state => pointTitle({ state, rank: state === 'ranked' ? 4 : null }));
        expect(titles).toEqual(['Rank #4', 'Not found', 'No target set', 'No data', 'Not scanned']);
    });

    it('gives the stored reason, or says that there is none', () => {
        expect(noDataReason({ error: 'Google asked for a captcha' })).toBe('Google asked for a captcha');
        expect(noDataReason({ error: null })).toMatch(/most likely failed/);
    });
});

describe('stored scans', () => {
    it('has a target when a name or an id is set', () => {
        expect(hasTarget({ businessName: ' ', placeId: null })).toBe(false);
        expect(hasTarget({ businessName: null, placeId: 'ChIJ123' })).toBe(true);
    });

    it('reads listings and survives damaged ones', () => {
        expect(parseListings(listed)).toHaveLength(1);
        expect(parseListings('{oops')).toEqual([]);
        expect(parseListings('{"a":1}')).toEqual([]);
        expect(parseListings('[null,{"rank":2}]')).toEqual([]);
    });

    it('keeps the latest result of a location', () => {
        const points = [
            { id: 'old', lat: 1, lng: 1, capturedAt: '2026-01-01T00:00:00Z' },
            { id: 'new', lat: 1, lng: 1, capturedAt: '2026-01-02T00:00:00Z' },
            { id: 'other', lat: 2, lng: 1, capturedAt: '2026-01-01T00:00:00Z' },
        ];
        expect(latestPerLocation(points).map(p => p.id)).toEqual(['new', 'other']);
        expect(latestPerLocation([...points].reverse()).map(p => p.id).sort()).toEqual(['new', 'other']);
    });

    const grid = { centerLat: 32, centerLng: -96, radius: 5, gridSize: 3, shape: 'SQUARE' };

    it('visits the stored pins, so removed pins stay removed', () => {
        const customPoints = JSON.stringify([{ lat: 32, lng: -96 }, { lat: 32.1, lng: -96 }]);
        expect(plannedPoints({ ...grid, customPoints })).toHaveLength(2);
        expect(plannedPoints({ ...grid, customPoints: null })).toHaveLength(9);
        expect(plannedPoints({ ...grid, customPoints: 'broken' })).toHaveLength(9);
    });

    it('names the grid', () => {
        expect(['SQUARE', 'CIRCLE', 'ZIP', 'SMART', null].map(shape => gridLabel({ shape, gridSize: 7 })))
            .toEqual(['7x7', 'Circle', 'Postal codes', 'Smart city', '7x7']);
    });

    it('is reduced to a list row with its pin count', () => {
        const row = toListItem({
            ...grid, id: 'a', keyword: 'plumber', status: 'COMPLETED', frequency: 'DAILY', businessName: null, placeId: null,
            createdAt: new Date('2026-01-01T00:00:00Z'), nextRun: null, customPoints: JSON.stringify([{ lat: 1, lng: 1 }]),
        });
        expect(row).toMatchObject({ pinCount: 1, createdAt: '2026-01-01T00:00:00.000Z', nextRun: null });
        expect(row).not.toHaveProperty('customPoints');
    });
});

describe('a run that was cut short', () => {
    const runs = [
        { runId: 'r1', runAt: '2026-01-05T12:00:00Z', resultCount: 9 },
        { runId: 'r2', runAt: '2026-01-06T12:00:00Z', resultCount: 4 },
    ];
    const notice = (status: string, currentRunId: string, activeRunId: string | null, captured = 9, stored = runs) =>
        runNotice({ status, currentRunId }, stored, activeRunId, captured);

    it('is named when an older run is shown in its place', () => {
        expect(notice('FAILED', 'r3', 'r2')).toEqual({
            tone: 'error', text: expect.stringMatching(/^The latest run failed before any pin was captured\. You are looking at the run of Jan 6, 2026/),
        });
        expect(notice('STOPPED', 'r3', 'r2')).toEqual({ tone: 'info', text: expect.stringMatching(/^The latest run was stopped before any pin/) });
        // Also when one of the older runs was picked by hand
        expect(notice('FAILED', 'r3', 'r1')!.text).toMatch(/run of Jan 5, 2026/);
    });

    it('says how far it came', () => {
        expect(notice('FAILED', 'r2', 'r2', 4)!.text).toBe('This run failed. 4 pins were captured before that.');
        expect(notice('FAILED', 'r2', 'r2', 1)!.text).toBe('This run failed. 1 pin was captured before that.');
        expect(notice('FAILED', 'r1', null, 0, [])!.text).toBe('This run failed before any pin was captured.');
    });

    it('is not mentioned beside figures it does not concern', () => {
        expect(notice('FAILED', 'r2', 'r1')).toBeNull();
        expect(notice('STOPPED', 'r2', 'r2', 4)).toBeNull();
        for (const status of ['COMPLETED', 'RUNNING', 'PENDING']) expect(notice(status, 'r3', 'r2')).toBeNull();
    });
});

describe('list search', () => {
    it('needs every word, in any field and any case', () => {
        const texts = ['Cash for junk cars', null, 'COMPLETED'];
        expect(matchesSearch('', texts)).toBe(true);
        expect(matchesSearch('completed JUNK', texts)).toBe(true);
        expect(matchesSearch('junk boats', texts)).toBe(false);
    });
});
