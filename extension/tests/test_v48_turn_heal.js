// v4.8: a turn saved before its narrative arrived (alpha draws the footer first after a reload) heals story.md once
// the turn is read whole; a turn whose narrative was rewritten (not extended) keeps story.md's bytes.
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

module.exports = async function runV48TurnHealTests(VSD, makeFsDirHandle, tmpRoot) {
  const ACTION = 'Lisandre: "And one more thing, Hulwin. Has anyone come asking after a man named Ondo?"';
  const ROLL = ['(Speechcraft · Medium)', '', 'Basic Success', '', 'Charisma +10, Speechcraft +13'];
  const partial80 = [ACTION, '', ...ROLL, '', 'w_thumbsup', 'w_thumbsdown', 'w_share', 'Turn 80', 'w_chevron_down',
    'w_group', 'Relationship Update', 'Relationship with Hulwin +2 (now at 3).'].join('\n');
  const whole80 = [ACTION, '', ...ROLL, '', 'HULWIN - low', '"Two nights ago. Grey-green sash, no house I know."',
    'Turn 80', 'w_chevron_right'].join('\n');
  const turn79 = 'Lisandre: She signs the ledger.\nHULWIN - flat\n"Fifty crowns, entered."\nTurn 79\nw_chevron_right';
  const turn81 = 'Lisandre: "Then I will find this rider."\nCYRENNE - dry\n"Not alone, you won\'t."\nTurn 81\nw_chevron_right';

  async function write(root, turns) {
    return VSD.archiveStore.writeSaveArchive(root, {
      schemaVersion: VSD.SCHEMA_VERSION, exportedAt: new Date().toISOString(), kind: 'world-save',
      source: { saveId: '1679534' }, adventure: { title: 'Lisandre', character: 'Lisandre' },
      turns: turns.map(([number, text]) => ({ number, text })), diagnostics: { complete: false }
    }, { format: VSD.FORMAT_BOTH, includeState: false });
  }

  const grewRoot = path.join(tmpRoot, 'v48-heal-grew');
  fs.mkdirSync(grewRoot, { recursive: true });
  await write(makeFsDirHandle(grewRoot), [[79, turn79], [80, partial80]]);
  const res = await write(makeFsDirHandle(grewRoot), [[79, turn79], [80, whole80], [81, turn81]]);
  const storyDir = path.join(grewRoot, fs.readdirSync(grewRoot).find((n) => n.startsWith('1679534')));
  const md = fs.readFileSync(path.join(storyDir, 'story.md'), 'utf8');
  assert.strictEqual(res.diffedTurns, 1, 'the whole turn 80 is recorded as a turn-diff');
  assert(md.includes('Two nights ago'), 'story.md gains the narrative turn 80 was saved without');
  assert.strictEqual((md.match(/^## Turn 80\b/gm) || []).length, 1, 'turn 80 appears once in story.md');
  assert(md.includes('## Turn 81'), 'the next turn is still appended');
  assert.strictEqual(fs.readFileSync(path.join(storyDir, 'turns.jsonl'), 'utf8').trim().split('\n').length, 3,
    'turns.jsonl only appends: 79, 80 (first read), 81');

  const rewrittenRoot = path.join(tmpRoot, 'v48-heal-rewritten');
  fs.mkdirSync(rewrittenRoot, { recursive: true });
  await write(makeFsDirHandle(rewrittenRoot), [[79, turn79], [80, whole80]]);
  const rewritten80 = whole80.replace('Two nights ago', 'Three nights ago');
  await write(makeFsDirHandle(rewrittenRoot), [[79, turn79], [80, rewritten80], [81, turn81]]);
  const rewrittenDir = path.join(rewrittenRoot, fs.readdirSync(rewrittenRoot).find((n) => n.startsWith('1679534')));
  const md2 = fs.readFileSync(path.join(rewrittenDir, 'story.md'), 'utf8');
  assert(md2.includes('Two nights ago') && !md2.includes('Three nights ago'),
    'a rewritten (not extended) narrative leaves story.md as it was; the change lives in turn-diff/');
};
