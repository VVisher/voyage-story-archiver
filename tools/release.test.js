// Release checks: every place that names the version agrees, the notes are the newest CHANGELOG section,
// and the zip's file list is the extension without its tests.
// Run: node tools/release.test.js
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const release = require('./release.js');

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8'));
const version = manifest.version;

// 1. README, package.json, CHANGELOG and the manifest name one version.
const found = release.readVersions(ROOT);
assert.deepStrictEqual(release.versionMismatches(found), [], 'every version source agrees with manifest.json');
assert.strictEqual(found.readme, version, 'README states the current version');
assert.strictEqual(release.semver('4.8'), '4.8.0');
assert.strictEqual(release.semver('4.8.1'), '4.8.1');
assert.deepStrictEqual(
  release.versionMismatches({ manifest: '4.9', changelog: '4.9', packageJson: '4.8.0', readme: '4.9' }),
  ['packageJson 4.8.0 != 4.9.0'],
  'a package.json left behind is named'
);
assert.deepStrictEqual(
  release.versionMismatches({ manifest: '4.9', changelog: '4.9', packageJson: '4.9.0', readme: null }),
  ['readme missing'],
  'a README with no version line is named'
);
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
assert(readme.includes('/releases/latest'), 'README links the latest release download');

// 2. Notes are the newest section's bullets, nothing of the release before it.
const md = [
  '# Changelog', '', 'Format line.', '',
  '## 5.0 - New things', '- Added: one.', '- Fixed: two.', '',
  '## 4.9 - Old things', '- Fixed: old.', ''
].join('\n');
assert.deepStrictEqual(release.releaseNotes(md, '5.0'), { title: '5.0 - New things', body: '- Added: one.\n- Fixed: two.' });
assert.deepStrictEqual(release.releaseNotes(md, '4.9'), { title: '4.9 - Old things', body: '- Fixed: old.' });
assert.throws(() => release.releaseNotes(md, '6.0'), /no CHANGELOG section for 6\.0/);
assert.strictEqual(release.releaseNotes(md.replace(/\n/g, '\r\n'), '5.0').body, '- Added: one.\n- Fixed: two.', 'CRLF checkout reads the same');

// 2b. The README's «Status: what is tested (vX.Y)» section goes into the notes; a status left on an older version stops it.
const readmeMd = [
  '# T', '', '## Status: what is tested (v5.0)', '', '**Tested**', '- a', '', '---', '', '## Installation', '- b', ''
].join('\n');
assert.strictEqual(release.releaseStatus(readmeMd, '5.0'), '**Tested**\n- a');
assert.strictEqual(release.releaseStatus(readmeMd.replace(/\n/g, '\r\n'), '5.0'), '**Tested**\n- a');
assert.throws(() => release.releaseStatus(readmeMd, '5.1'), /README has no «Status: what is tested \(v5\.1\)» section/);
assert(release.releaseStatus(readme, version).includes('beta.voyage.io'), 'the real README states what is untested for this version');

// 3. The zip holds the extension as tracked in git, minus tests/, and every file the manifest references.
const files = release.releaseFiles(ROOT, 'HEAD');
assert(files.includes('manifest.json'), 'manifest.json at the zip folder root');
assert(!files.some((f) => f.startsWith('tests/')), 'no tests in the release');
const iconList = (val) => (typeof val === 'string' ? [val] : Object.values(val || {}));
const referenced = [
  ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])]),
  manifest.background.service_worker,
  manifest.action.default_popup,
  ...iconList(manifest.icons),
  ...iconList(manifest.action.default_icon),
  ...manifest.web_accessible_resources.flatMap((w) => w.resources)
];
for (const rel of referenced) assert(files.includes(rel), `release misses a file the manifest references: ${rel}`);
assert.strictEqual(release.zipName('4.8'), 'voyage-story-archiver-v4.8.zip');

console.log('RELEASE TESTS PASSED');
