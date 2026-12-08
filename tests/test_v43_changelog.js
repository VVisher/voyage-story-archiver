// v4.3 tests: release history data integrity and popup Changes tab wiring.
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const VALID_KINDS = new Set(['added', 'fixed', 'changed']);

module.exports = function runV43ChangelogTests(VSD, extRoot) {
  const data = require(path.join(extRoot, 'src/shared/changelog-data.js'));
  assert(data.RELEASES.length > 0, 'release list must not be empty');
  assert.strictEqual(data.RELEASES[0].version, VSD.VERSION, 'newest release must match VSD.VERSION');
  assert.strictEqual(data.RELEASES.filter((r) => r.latest).length, 1, 'exactly one latest release');
  for (const rel of data.RELEASES) {
    assert(rel.title && rel.items.length > 0, `release ${rel.version} needs title and items`);
    for (const it of rel.items) {
      assert(VALID_KINDS.has(it.kind), `bad kind in ${rel.version}: ${it.kind}`);
      assert(it.text && it.text.trim().length > 0, `empty text in ${rel.version}`);
    }
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.version, VSD.VERSION, 'manifest version matches config VERSION');
  const html = fs.readFileSync(path.join(extRoot, 'src/ui/popup/popup.html'), 'utf8');
  for (const id of ['tab-changes', 'view-changes', 'changes-list', 'changes-subhead']) {
    assert(html.includes(`id="${id}"`), `popup.html missing #${id}`);
  }
};
