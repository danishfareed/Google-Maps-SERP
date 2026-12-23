#!/usr/bin/env node
/**
 * Builds the offline postal code database from GeoNames.
 *
 * Output: data/postal/<COUNTRY_CODE>.br  (compact columns, brotli)
 *         data/postal/_index.json        (country -> number of entries)
 *
 * Usage:
 *   node scripts/build-postal-data.js              use data/allCountries.zip or .txt
 *   node scripts/build-postal-data.js --download   fetch allCountries.zip first when it is missing
 *   node scripts/build-postal-data.js --check      only verify an existing data/postal
 *
 * File layout, after decompression: four blocks separated by \f, one line per
 * entry in each block: postal codes, place names, latitudes, longitudes.
 * Coordinates are in 1/10000 degree (GeoNames' own precision, ~11 m) and stored
 * as the difference to the previous line. src/lib/postalLookup.ts reads this.
 *
 * Data: GeoNames (https://www.geonames.org), CC BY 4.0.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SOURCE_URL = 'https://download.geonames.org/export/zip/allCountries.zip';
const DATA_DIR = path.join(__dirname, '..', 'data');
const ZIP_FILE = path.join(DATA_DIR, 'allCountries.zip');
const TXT_FILE = path.join(DATA_DIR, 'allCountries.txt');
const OUTPUT_DIR = path.join(DATA_DIR, 'postal');

// A truncated or replaced download must fail the build instead of shipping an
// app without postal codes. Real values (2026): 20 MB, 121 countries, 1.8M rows.
const MIN_ZIP_BYTES = 12 * 1024 * 1024;
const MIN_COUNTRIES = 100;
const MIN_ENTRIES = 1_500_000;
const MIN_US_ENTRIES = 38_000;

const COORD_SCALE = 1e4;

async function download() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    let lastError;
    for (let attempt = 1; attempt <= 4; attempt++) {
        try {
            console.log(`Downloading ${SOURCE_URL} (attempt ${attempt})...`);
            const res = await fetch(SOURCE_URL, {
                headers: { 'User-Agent': 'gbp-rank-tracker-build' },
                signal: AbortSignal.timeout(180_000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const body = Buffer.from(await res.arrayBuffer());
            if (body.length < MIN_ZIP_BYTES) throw new Error(`only ${body.length} bytes received`);
            readZipEntry(body, 'allCountries.txt');
            fs.writeFileSync(ZIP_FILE, body);
            console.log(`Saved ${(body.length / 1024 / 1024).toFixed(1)} MB`);
            return;
        } catch (err) {
            lastError = err;
            console.warn(`Attempt ${attempt} failed: ${err.message}`);
            if (attempt < 4) await new Promise((r) => setTimeout(r, attempt * 5000));
        }
    }
    throw new Error(`Could not download postal data: ${lastError.message}`);
}

/** Extract one file from a zip archive held in memory. Throws when it is damaged. */
function readZipEntry(zip, wanted) {
    let eocd = -1;
    for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
        if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('not a complete zip archive');

    let pos = zip.readUInt32LE(eocd + 16);
    for (let n = zip.readUInt16LE(eocd + 10); n > 0; n--) {
        if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('damaged zip directory');
        const method = zip.readUInt16LE(pos + 10);
        const crc = zip.readUInt32LE(pos + 16);
        const compressedSize = zip.readUInt32LE(pos + 20);
        const nameLength = zip.readUInt16LE(pos + 28);
        const skip = zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
        const local = zip.readUInt32LE(pos + 42);
        const name = zip.toString('utf8', pos + 46, pos + 46 + nameLength);
        if (name === wanted) {
            const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
            const raw = zip.subarray(start, start + compressedSize);
            const content = method === 0 ? raw : zlib.inflateRawSync(raw);
            if (zlib.crc32 && zlib.crc32(content) !== crc) throw new Error('zip checksum mismatch');
            return content;
        }
        pos += 46 + nameLength + skip;
    }
    throw new Error(`${wanted} not found in the zip archive`);
}

function readSource() {
    if (fs.existsSync(ZIP_FILE)) return readZipEntry(fs.readFileSync(ZIP_FILE), 'allCountries.txt').toString('utf8');
    if (fs.existsSync(TXT_FILE)) return fs.readFileSync(TXT_FILE, 'utf8');
    throw new Error(`Missing ${path.relative(process.cwd(), ZIP_FILE)}. Run with --download, or get it from ${SOURCE_URL}`);
}

function parseSource(text) {
    const countries = new Map();
    for (const line of text.split('\n')) {
        const parts = line.split('\t');
        if (parts.length < 11) continue;
        const [countryCode, postalCode, placeName] = parts;
        const lat = parseFloat(parts[9]);
        const lng = parseFloat(parts[10]);
        if (!countryCode || !postalCode || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        if (!countries.has(countryCode)) countries.set(countryCode, []);
        countries.get(countryCode).push({
            pc: postalCode.trim(),
            pn: placeName.trim(),
            lat: Math.round(lat * COORD_SCALE),
            lng: Math.round(lng * COORD_SCALE),
        });
    }
    return countries;
}

function encodeCountry(entries) {
    entries.sort((a, b) => (a.pc < b.pc ? -1 : a.pc > b.pc ? 1 : 0));
    const deltas = (key) => {
        let previous = 0;
        return entries.map((e) => {
            const d = e[key] - previous;
            previous = e[key];
            return d;
        }).join('\n');
    };
    const text = [
        entries.map((e) => e.pc).join('\n'),
        entries.map((e) => e.pn).join('\n'),
        deltas('lat'),
        deltas('lng'),
    ].join('\f');
    const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT, BROTLI_PARAM_LGWIN } = zlib.constants;
    const input = Buffer.from(text, 'utf8');
    return zlib.brotliCompressSync(input, {
        params: { [BROTLI_PARAM_QUALITY]: 11, [BROTLI_PARAM_LGWIN]: 24, [BROTLI_PARAM_SIZE_HINT]: input.length },
    });
}

/** Throws unless data/postal holds a plausible, complete database. */
function checkOutput() {
    const indexFile = path.join(OUTPUT_DIR, '_index.json');
    if (!fs.existsSync(indexFile)) throw new Error('data/postal/_index.json is missing - run scripts/build-postal-data.js');
    const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    const codes = Object.keys(index);
    const total = codes.reduce((sum, cc) => sum + index[cc], 0);

    if (codes.length < MIN_COUNTRIES) throw new Error(`postal data covers only ${codes.length} countries (expected ${MIN_COUNTRIES}+)`);
    if (total < MIN_ENTRIES) throw new Error(`postal data has only ${total} entries (expected ${MIN_ENTRIES}+)`);
    if (!(index.US >= MIN_US_ENTRIES)) throw new Error(`postal data has only ${index.US || 0} US entries`);

    let bytes = 0;
    for (const cc of codes) {
        const file = path.join(OUTPUT_DIR, `${cc}.br`);
        if (!fs.existsSync(file)) throw new Error(`data/postal/${cc}.br is missing`);
        const blocks = zlib.brotliDecompressSync(fs.readFileSync(file)).toString('utf8').split('\f');
        if (blocks.length !== 4 || blocks.some((b) => b.split('\n').length !== index[cc])) {
            throw new Error(`data/postal/${cc}.br is damaged`);
        }
        bytes += fs.statSync(file).size;
    }
    return `${total} postal codes, ${codes.length} countries, ${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function main() {
    const flags = new Set(process.argv.slice(2));
    if (flags.has('--check')) {
        console.log(`Postal data OK: ${checkOutput()}`);
        return;
    }
    if (flags.has('--download') && !fs.existsSync(ZIP_FILE)) await download();

    const countries = parseSource(readSource());
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    const index = {};
    for (const [cc, entries] of [...countries].sort(([a], [b]) => (a < b ? -1 : 1))) {
        fs.writeFileSync(path.join(OUTPUT_DIR, `${cc}.br`), encodeCountry(entries));
        index[cc] = entries.length;
    }
    fs.writeFileSync(path.join(OUTPUT_DIR, '_index.json'), JSON.stringify(index, null, 2));
    console.log(`Wrote data/postal: ${checkOutput()}`);
}

module.exports = { checkOutput, readZipEntry, parseSource, encodeCountry };

if (require.main === module) {
    main().catch((err) => {
        console.error(`[build-postal-data] ${err.message}`);
        process.exit(1);
    });
}
