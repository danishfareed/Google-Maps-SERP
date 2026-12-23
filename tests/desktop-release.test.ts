import { describe, expect, it } from 'vitest';
import { isNewerVersion } from '../src/lib/version';

const { changelogEntry, releaseNotes } = require('../scripts/release-notes.js');

describe('isNewerVersion', () => {
    it.each([
        ['1.10.0', '1.9.6', true],
        ['v2.0.0', '1.99.99', true],
        ['1.9.7', '1.9.6', true],
        ['1.9.6', '1.9.6', false],
        ['1.9.6', '1.10.0', false],
        ['1.8.9', '1.9.0', false],
        ['latest', '1.9.6', false],
        ['', '1.9.6', false],
    ])('%s after %s: %s', (candidate, current, expected) => {
        expect(isNewerVersion(candidate, current)).toBe(expected);
    });
});

const CHANGELOG = `# Changelog

---

## [1.10.0] - 2026-12-22

### Added
- Linux

---

## [1.9.6] - 2026-09-30

- Maps
`;

describe('release notes', () => {
    it('takes exactly one version out of the changelog', () => {
        expect(changelogEntry(CHANGELOG, '1.10.0')).toBe('### Added\n- Linux');
        expect(changelogEntry(CHANGELOG, '1.9.6')).toBe('- Maps');
        expect(changelogEntry(CHANGELOG, '1.1')).toBe('');
        expect(changelogEntry(CHANGELOG.replace(/\n/g, '\r\n'), '1.10.0')).toBe('### Added\n- Linux');
    });

    it('offers only the files that were built', () => {
        const files = ['GBP-Rank-Tracker-1.10.0.dmg', 'GBP-Rank-Tracker-Setup-1.10.0.exe', 'GBP-Rank-Tracker-1.10.0.AppImage', 'GBP-Rank-Tracker-1.10.0.deb', 'latest.yml'];
        const notes = releaseNotes({ tag: 'v1.10.0', files, changelog: CHANGELOG });
        expect(notes.match(/releases\/download\/v1\.10\.0\//g)).toHaveLength(4);
        expect(notes).not.toContain('intel');
        expect(notes).not.toContain('latest.yml');
        expect(notes).toContain('- Linux');
        expect(releaseNotes({ tag: 'v1.10.0', files: [...files, 'GBP-Rank-Tracker-1.10.0-intel.dmg'], changelog: CHANGELOG })).toContain('GBP-Rank-Tracker-1.10.0-intel.dmg');
    });
});
