// v4.3 tests: release history data integrity and popup Changes tab wiring.
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const VALID_KINDS = new Set(['added', 'fixed', 'changed']);

module.exports = function runV43ChangelogTests(VSD, extRoot) {
  const parser = require(path.join(extRoot, 'src/shared/changelog-parser.js'));
  const md = fs.readFileSync(path.join(extRoot, 'CHANGELOG.md'), 'utf8');
  const releases = parser.parseChangelog(md);
  assert(releases.length >= 10, `expected >= 10 parsed releases, got ${releases.length}`);
  assert.strictEqual(releases[0].version, VSD.VERSION, 'newest CHANGELOG.md release must match VSD.VERSION');
  assert.strictEqual(releases.filter((r) => r.latest).length, 1, 'exactly one latest release');
  for (const rel of releases) {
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
  const parsedMojibake = VSD.formatters.parseDomTurn('Line one.\n\n\u00F0\u0178\u2122\u201A\u00EF\u00B8\u017D\n\n\uD83D\uDE42\uFE0E\n\nLine two.');
  assert.strictEqual(parsedMojibake.narrative, 'Line one.\n\nLine two.');
  const healed = VSD.turnLedger.stripLegacySpacerGlyphs('First.\n\n\uD83D\uDE42\uFE0E\n\n\u00F0\u0178\u2122\u201A\u00EF\u00B8\u017D\n\nSecond.');
  assert.strictEqual(healed, 'First.\n\nSecond.');
  const seamMd = VSD.formatters.formatTurnMarkdown({
    number: 860,
    playerInput: { actor: 'Baier', text: 'Chuckles.' },
    narrative: 'Cider seller laughs.',
    segments: [{ type: 'narration', text: 'Cider seller laughs.' }],
    updates: ['Currency Update: +2 Silver']
  });
  assert(seamMd.includes('<!-- vsd:player actor="Baier" -->'));
  assert(seamMd.includes('<!-- vsd:response -->'));
  assert(seamMd.includes('<!-- vsd:updates -->'));

  // Per-beat windback harvest preserves turns temporarily exposed before final compaction collapse
  const mergedDom = VSD.worldSave.mergeDomTurns(
    [{ turn: 583, text: 'Temp 583' }, { turn: 636, text: 'Old 636' }],
    [{ turn: 636, text: 'Ceiling 636' }, { turn: 637, text: 'Turn 637' }]
  );
  assert.deepStrictEqual(mergedDom.map((t) => t.turn), [583, 636, 637]);
  assert.strictEqual(mergedDom[1].text, 'Ceiling 636');
};
