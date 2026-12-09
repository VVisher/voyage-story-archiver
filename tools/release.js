// Packs the extension into a downloadable zip and publishes it as a GitHub release.
//   node tools/release.js            check versions, run tests, build dist/<zip> and dist/notes-v<ver>.md
//   node tools/release.js --publish  the same, then tag v<ver>, push the tag and create the GitHub release
// Releases come only from a clean tree whose HEAD is on origin/main, so the zip is exactly a pushed commit.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const REPO = 'VVisher/voyage-story-archiver';

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, ...opts });
}

function semver(v) {
  const parts = String(v).split('.');
  while (parts.length < 3) parts.push('0');
  return parts.join('.');
}

function readVersions(root) {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const changelogTop = read('extension/CHANGELOG.md').match(/^## (\S+) - /m);
  const readmeLine = read('README.md').match(/Current version:\s*\*\*v?(\d+(?:\.\d+)*)\*\*/);
  return {
    manifest: JSON.parse(read('extension/manifest.json')).version,
    changelog: changelogTop ? changelogTop[1] : null,
    packageJson: JSON.parse(read('package.json')).version,
    readme: readmeLine ? readmeLine[1] : null
  };
}

function versionMismatches(found) {
  const v = found.manifest;
  const out = [];
  if (found.changelog !== v) out.push(found.changelog ? `changelog ${found.changelog} != ${v}` : 'changelog missing');
  if (found.packageJson !== semver(v)) out.push(`packageJson ${found.packageJson} != ${semver(v)}`);
  if (found.readme !== v) out.push(found.readme ? `readme ${found.readme} != ${v}` : 'readme missing');
  return out;
}

function releaseNotes(md, version) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## ${version} - `));
  if (start < 0) throw new Error(`no CHANGELOG section for ${version}`);
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end < 0) end = lines.length;
  return { title: lines[start].slice(3), body: lines.slice(start + 1, end).join('\n').trim() };
}

function releaseStatus(readmeMd, version) {
  const lines = readmeMd.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim() === `## Status: what is tested (v${version})`);
  if (start < 0) throw new Error(`README has no «Status: what is tested (v${version})» section`);
  let end = lines.findIndex((l, i) => i > start && (l.startsWith('## ') || l.trim() === '---'));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').trim();
}

function releaseFiles(root, ref) {
  return run('git', ['-C', root, 'ls-tree', '-r', '--name-only', `${ref}:extension`])
    .split('\n').map((s) => s.trim()).filter((f) => f && !f.startsWith('tests/'));
}

function zipName(version) {
  return `voyage-story-archiver-v${version}.zip`;
}

function fail(msg) {
  console.error(`release: ${msg}`);
  process.exit(1);
}

function main(argv) {
  const publish = argv.includes('--publish');
  const found = readVersions(ROOT);
  const bad = versionMismatches(found);
  if (bad.length) fail(`versions disagree: ${bad.join('; ')}`);
  const version = found.manifest;
  const tag = `v${version}`;

  if (run('git', ['status', '--porcelain']).trim()) fail('the tree has uncommitted changes; release a commit');
  run('git', ['fetch', '-q', 'origin', 'main']);
  if (run('git', ['rev-parse', 'HEAD']).trim() !== run('git', ['rev-parse', 'origin/main']).trim()) {
    fail('HEAD is not origin/main; push first');
  }

  run(process.execPath, ['extension/tests/run-tests.js'], { stdio: 'inherit' });
  run(process.execPath, ['tools/release.test.js'], { stdio: 'inherit' });

  const dist = path.join(ROOT, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const zipPath = path.join(dist, zipName(version));
  run('git', ['archive', '--format=zip', `--prefix=voyage-story-archiver-${tag}/`, '-o', zipPath,
    'HEAD:extension', '--', ...releaseFiles(ROOT, 'HEAD')]);
  const notes = releaseNotes(fs.readFileSync(path.join(ROOT, 'extension/CHANGELOG.md'), 'utf8'), version);
  const status = releaseStatus(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), version);
  const notesPath = path.join(dist, `notes-${tag}.md`);
  const install = `\n\n**Install:** download \`${zipName(version)}\` below, extract it, open \`chrome://extensions\`, ` +
    `turn on Developer mode, click **Load unpacked** and pick the extracted \`voyage-story-archiver-${tag}\` folder.`;
  fs.writeFileSync(notesPath, `${notes.body}\n\n### What is tested\n\n${status}${install}\n`);
  console.log(`built ${path.relative(ROOT, zipPath)} (${fs.statSync(zipPath).size} bytes) and ${path.relative(ROOT, notesPath)}`);
  if (!publish) return;

  const tags = run('git', ['tag', '--list', tag]).trim();
  if (!tags) run('git', ['tag', '-a', tag, '-m', `Voyage Story Archiver ${notes.title}`]);
  run('git', ['push', '-q', 'origin', tag]);
  run('gh', ['release', 'create', tag, zipPath, '-R', REPO, '--verify-tag',
    '--title', `Voyage Story Archiver ${notes.title}`, '--notes-file', notesPath], { stdio: 'inherit' });
}

module.exports = { semver, readVersions, versionMismatches, releaseNotes, releaseStatus, releaseFiles, zipName };

if (require.main === module) main(process.argv.slice(2));
