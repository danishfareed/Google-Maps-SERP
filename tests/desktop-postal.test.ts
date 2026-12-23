import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
    dropOverlappingPoints, findPostalCodesByCity, findPostalCodesByPrefix, findPostalCodesInBbox, findPostalCodesInRadius, hasPostalData, haversineKm, spreadPoints
} from '../src/lib/postalLookup';

const { encodeCountry, parseSource, readZipEntry } = require('../scripts/build-postal-data.js');

const row = (country: string, code: string, place: string, lat: number | string, lng: number | string) =>
    [country, code, place, 'State', 'ST', '', '', '', '', lat, lng, '4'].join('\t');

const SOURCE = [
    row('US', '60601', 'Chicago', 41.8858, -87.6181),
    row('US', '60602', 'Chicago', 41.8829, -87.6321),
    row('US', '95712', 'Chicago Park', 39.1457, -120.9666),
    row('GB', 'SW1A 1AA', 'London', 51.501, -0.1416),
    row('GB', 'SW1A 1AA', 'Westminster', 51.503, -0.1436),
    row('FJ', 'A1', 'West', -17, 179.5),
    row('FJ', 'A2', 'East', -17, -179.5),
    row('US', '00000', 'Without a position', '', ''),
    'a broken line',
].join('\n');

/** A zip archive with one compressed file, as GeoNames serves it. */
function zipOf(name: string, content: string): Buffer {
    const data = Buffer.from(content);
    const packed = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(zlib.crc32(data), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(30 + name.length + packed.length, 16);
    return Buffer.concat([local, Buffer.from(name), packed, entry, Buffer.from(name), end]);
}

describe('reading the GeoNames download', () => {
    const zip = zipOf('allCountries.txt', SOURCE);

    it('extracts the data', () => {
        expect(readZipEntry(zip, 'allCountries.txt').toString()).toBe(SOURCE);
    });

    it('refuses an incomplete or damaged file', () => {
        expect(() => readZipEntry(zip.subarray(0, zip.length - 30), 'allCountries.txt')).toThrow('not a complete zip archive');
        expect(() => readZipEntry(zip, 'other.txt')).toThrow('not found');
        const damaged = Buffer.from(zip);
        damaged[60] ^= 0xff;
        expect(() => readZipEntry(damaged, 'allCountries.txt')).toThrow();
    });

    it('leaves out lines without a position', () => {
        const countries = parseSource(SOURCE);
        expect([...countries.keys()]).toEqual(['US', 'GB', 'FJ']);
        expect(countries.get('US').map((e: { pc: string }) => e.pc)).toEqual(['60601', '60602', '95712']);
    });
});

describe('looking up postal codes', () => {
    let dir: string;
    const before = process.env.GEORANKER_DATA_DIR;

    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'postal-'));
        fs.mkdirSync(path.join(dir, 'postal'));
        for (const [cc, entries] of parseSource(SOURCE)) fs.writeFileSync(path.join(dir, 'postal', `${cc}.br`), encodeCountry(entries));
        process.env.GEORANKER_DATA_DIR = dir;
    });

    afterAll(() => {
        if (before === undefined) delete process.env.GEORANKER_DATA_DIR;
        else process.env.GEORANKER_DATA_DIR = before;
        fs.rmSync(dir, { recursive: true });
    });

    it('returns exactly what was written', () => {
        expect(findPostalCodesByPrefix('us', '60601')).toEqual([{ postalCode: '60601', placeName: 'Chicago', lat: 41.8858, lng: -87.6181 }]);
    });

    it('matches the whole city name only', () => {
        expect(findPostalCodesByCity('US', ' chicago ').map(p => p.postalCode)).toEqual(['60601', '60602']);
    });

    it('ignores spaces and case in codes and joins places that share one', () => {
        const found = findPostalCodesByPrefix('GB', 'sw1a1');
        expect(found).toHaveLength(1);
        expect(found[0].lat).toBeCloseTo(51.502, 5);
    });

    it('finds codes in an area, also across the date line', () => {
        expect(findPostalCodesInRadius('US', 41.88, -87.63, 5)).toHaveLength(2);
        expect(findPostalCodesInBbox('US', 41.884, 42, -88, -87)).toHaveLength(1);
        expect(findPostalCodesInBbox('FJ', -20, -10, 179, -179)).toHaveLength(2);
    });

    it('knows which countries it has and never leaves its folder', () => {
        expect(hasPostalData('us')).toBe(true);
        expect(hasPostalData('ZZ')).toBe(false);
        expect(hasPostalData('../US')).toBe(false);
        expect(findPostalCodesByCity('ZZ', 'Nowhere')).toEqual([]);
    });
});

describe('choosing grid points', () => {
    const center = { lat: 41.88, lng: -87.63 };
    const grid = Array.from({ length: 100 }, (_, i) => ({ id: i, lat: 41.8 + Math.floor(i / 10) * 0.02, lng: -87.7 + (i % 10) * 0.02 }));

    it('scans a spot only once', () => {
        const points = [center, { ...center }, { lat: 41.8801, lng: -87.6301 }, { lat: 41.9, lng: -87.63 }];
        expect(dropOverlappingPoints(points, 0.25)).toEqual([points[0], points[3]]);
        expect(dropOverlappingPoints(grid, 0.25)).toHaveLength(100);
    });

    it('keeps the outline of the area when there are too many points', () => {
        const chosen = spreadPoints(grid, 20, center);
        expect(new Set(chosen.map(p => p.id)).size).toBe(20);
        for (const corner of [0, 9, 90, 99]) expect(chosen.map(p => p.id)).toContain(corner);
        const farthest = Math.max(...grid.map(p => Math.min(...chosen.map(c => haversineKm(p.lat, p.lng, c.lat, c.lng)))));
        expect(farthest).toBeLessThan(5);
        expect(spreadPoints(grid.slice(0, 5), 20, center)).toHaveLength(5);
    });
});
