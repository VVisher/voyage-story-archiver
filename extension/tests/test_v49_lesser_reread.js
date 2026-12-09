// v4.9 tests: a turn read again from the history feed can show less than the read made while it was live -- Voyage
// leaves out the skill-check roll there, joins paragraphs, drops reaction glyphs. Such a re-read has no words the kept
// read lacks; it must not replace the kept read or write a turn-diff. A re-read with new words still does.
'use strict';

const assert = require('assert');

const LIVE = [
  'Rael: I trace the sigil again and ask the ink to answer.',
  'The ink stirs under the lamp and curls into a crescent.',
  '(Conjuration Magic · Easy)',
  'Great Success',
  'Intelligence +12, Conjuration Magic +5',
  'The sigil answers with a cold light that climbs the page.',
  'Mirela sets her cup down and watches the glow without a word.',
  'w_play',
  'w_thumbsup',
  'Turn 10',
  'w_chevron_down',
  'Relationship Update',
  'Relationship with Mirela +2 (now at 3).'
].join('\n');

const withoutLines = (text, drop) => text.split('\n').filter((l) => !drop.includes(l)).join('\n');

function plan(VSD, prevText, incText) {
  const turn = (text) => ({ number: 10, turnOrigin: 'page-dom', rawTurn: { turn: 10, text }, text });
  const first = VSD.turnLedger.planTurnArchiveWrite({
    existingJsonlText: '', existingTurnsMeta: null, incomingTurns: [turn(prevText)], saveId: '1748875', nowIso: '2026-12-09T15:00:00Z'
  });
  return VSD.turnLedger.planTurnArchiveWrite({
    existingJsonlText: first.jsonlAppendChunk,
    existingTurnsMeta: first.nextTurnsMeta,
    incomingTurns: [turn(incText)],
    saveId: '1748875',
    nowIso: '2026-12-09T15:05:00Z'
  });
}

module.exports = function runV49LesserRereadTests(VSD) {
  const kept = (out, why) => {
    assert.strictEqual(out.diffedCount, 0, `${why}: no turn-diff`);
    assert.strictEqual(out.turnDiffDocs.length, 0, `${why}: no turn-diff file`);
    assert(/Great Success/.test(out.allCleanTurns[0].narrative), `${why}: the kept read, roll included, stays active`);
  };

  // The history feed shows the turn without its roll.
  kept(plan(VSD, LIVE, withoutLines(LIVE, ['(Conjuration Magic · Easy)', 'Great Success', 'Intelligence +12, Conjuration Magic +5'])),
    'a re-read without the skill-check roll');

  // The same words, two paragraphs joined into one line and reaction glyphs between them.
  const joined = LIVE.replace('climbs the page.\nMirela', 'climbs the page. Mirela').replace('crescent.\n', 'crescent.\n🙂︎\n🙂︎\n');
  kept(plan(VSD, LIVE, joined), 'a re-read with paragraphs joined and glyph lines');

  // The footer drawer collapsed: the update is not shown.
  kept(plan(VSD, LIVE, withoutLines(LIVE, ['w_chevron_down', 'Relationship Update', 'Relationship with Mirela +2 (now at 3).'])),
    'a re-read with the footer drawer collapsed');

  // Both at once: no roll, no update, paragraphs joined.
  kept(plan(VSD, LIVE, withoutLines(joined, ['Great Success', 'Relationship Update'])), 'a re-read lacking several parts');

  // Real changes still replace the kept read, with a reversible turn-diff.
  const grown = LIVE.replace('without a word.', 'without a word.\nThen she asks where Rael learned the old script.');
  const grew = plan(VSD, LIVE, grown);
  assert.strictEqual(grew.diffedCount, 1, 'a re-read with more prose writes a turn-diff');
  assert.deepStrictEqual(grew.grewTurns, [10], 'a turn whose prose only grew is marked for the prose rebuild');

  const regenerated = LIVE.replace('a cold light that climbs the page', 'a warm hum that fills the room');
  assert.strictEqual(plan(VSD, LIVE, regenerated).diffedCount, 1, 'a re-read with different words writes a turn-diff');

  const newUpdate = LIVE.replace('Relationship with Mirela +2 (now at 3).', 'Relationship with Mirela +2 (now at 3).\nInventory Update\nSilver ink (1)');
  assert.strictEqual(plan(VSD, LIVE, newUpdate).diffedCount, 1, 'a re-read with an update the kept read lacks writes a turn-diff');

  // A turn read before its roll arrived gets it later: more words, a real change.
  const early = withoutLines(LIVE, ['(Conjuration Magic · Easy)', 'Great Success', 'Intelligence +12, Conjuration Magic +5']);
  assert.strictEqual(plan(VSD, early, LIVE).diffedCount, 1, 'a re-read that adds the roll writes a turn-diff');
};
