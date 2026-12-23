/**
 * Prints the text of a GitHub release: a download table for the files that were
 * built, then the entry of this version from CHANGELOG.md.
 *
 * Usage: node scripts/release-notes.js <tag> <folder with the files>
 */

const fs = require('fs');
const path = require('path');

const REPO_URL = 'https://github.com/danishfareed/Google-Maps-SERP';

const DOWNLOADS = [
  { system: 'macOS 13 or later, Apple chip (M1 and newer)', file: (v) => `GBP-Rank-Tracker-${v}.dmg` },
  { system: 'macOS 13 or later, Intel chip', file: (v) => `GBP-Rank-Tracker-${v}-intel.dmg` },
  { system: 'Windows 10 or later', file: (v) => `GBP-Rank-Tracker-Setup-${v}.exe` },
  { system: 'Linux, any distribution', file: (v) => `GBP-Rank-Tracker-${v}.AppImage` },
  { system: 'Linux, Debian and Ubuntu', file: (v) => `GBP-Rank-Tracker-${v}.deb` },
];

/** The text between "## [version]" and the next version. */
function changelogEntry(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) return '';
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith('## ['));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join('\n').replace(/\n+-{3,}\s*$/, '').trim();
}

function releaseNotes({ tag, files, changelog }) {
  const version = tag.replace(/^v/, '');
  const rows = DOWNLOADS
    .map(({ system, file }) => ({ system, name: file(version) }))
    .filter(({ name }) => files.includes(name))
    .map(({ system, name }) => `| ${system} | [${name}](${REPO_URL}/releases/download/${tag}/${name}) |`);
  return [
    '## Download',
    '',
    '| System | File |',
    '|--------|------|',
    ...rows,
    '',
    'The app is not signed with a paid certificate, so the system warns at the first start. '
      + 'macOS: open System Settings > Privacy & Security and choose "Open Anyway". '
      + 'Windows: choose "More info", then "Run anyway".',
    '',
    changelogEntry(changelog, version),
  ].join('\n').trim() + '\n';
}

module.exports = { changelogEntry, releaseNotes };

if (require.main === module) {
  const [tag, folder] = process.argv.slice(2);
  if (!tag || !folder) {
    console.error('Usage: node scripts/release-notes.js <tag> <folder>');
    process.exit(1);
  }
  process.stdout.write(releaseNotes({
    tag,
    files: fs.readdirSync(folder),
    changelog: fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8'),
  }));
}
