// Regression Tests for v4.1 Hygiene:
//  1. Uncompacted RAG shifts emit ZERO compaction-diff/, auto-purge pre-v4.0 compaction artifacts & strip story.md bogus header
//  2. alpha.voyage.io `🙂︎` spacers, `w_*` ligatures, multi-line `Inventory Update`, & footer-collapse turn-diff guard
//  3. Prevent double `<saveId>_<saveId>_` folder prefixes in resolveStoryDir & renameStoryFolder
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

module.exports = async function runV41HygieneTests(VSD, makeFsDirHandle) {
  function withRemove(rootPath) {
    const base = makeFsDirHandle(rootPath);
    return {
      ...base,
      async *entries() {
        for (const dirent of fs.readdirSync(rootPath, { withFileTypes: true })) {
          const child = path.join(rootPath, dirent.name);
          yield [dirent.name, dirent.isDirectory() ? withRemove(child) : { kind: 'file', name: dirent.name }];
        }
      },
      async getDirectoryHandle(name, opts = {}) {
        const sub = path.join(rootPath, name);
        if (!fs.existsSync(sub)) {
          if (!opts.create) throw new Error('ENOENT');
          fs.mkdirSync(sub, { recursive: true });
        }
        return withRemove(sub);
      },
      async removeEntry(name, opts = {}) {
        fs.rmSync(path.join(rootPath, name), { recursive: Boolean(opts.recursive), force: true });
      }
    };
  }

  // ---- 1. alpha.voyage.io `🙂︎` spacer, `w_*` icons, multi-line `Inventory Update`, & Footer Collapse Guard ----
  const expandedTurn78Raw = [
    'Lisandre: "More than fine by me."',
    'LISANDRE - calmly',
    '"More than fine by me."',
    '\uD83D\uDE42\uFE0E',
    '\uD83D\uDE42\uFE0E',
    'Hulwin slides the purse across the desk.',
    '\uD83D\uDE42\uFE0E',
    '\uD83D\uDE42\uFE0E',
    'w_play',
    'w_thumbsup',
    'w_thumbsdown',
    'w_share',
    'Turn 78',
    'w_chevron_down',
    'w_chest',
    'Inventory Update',
    'Lisandre: ',
    'Open',
    'Florins',
    'in your inventory',
    ' +290, Valcyr House Chit -1.'
  ].join('\n');

  const cleaned78 = VSD.formatters.cleanTurn({ number: 78, text: expandedTurn78Raw });
  assert(!cleaned78.narrative.includes('\uD83D\uDE42'), '🙂 spacer glyphs must be stripped');
  assert(!cleaned78.narrative.includes('w_play') && !cleaned78.narrative.includes('w_thumbsup'), 'icon ligatures must be stripped');
  assert.deepStrictEqual(cleaned78.updates, ['Inventory Update: Lisandre: Florins +290, Valcyr House Chit -1.']);
  const md78 = VSD.formatters.formatTurnMarkdown(cleaned78);
  assert(md78.includes('- *Inventory Update: Lisandre: Florins +290, Valcyr House Chit -1.*') && !md78.includes('\uD83D\uDE42'));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-v41-'));
  try {
    const rootHandle = withRemove(tmpRoot);

    // ---- 2. Prevent Double `<saveId>_<saveId>_` Prefixes ----
    const { folderName: noDoubleName } = await VSD.archiveStore.resolveStoryDir(rootHandle, '1679534', '1679534_Lisandre');
    assert.strictEqual(noDoubleName, '1679534_Lisandre', 'must strip redundant saveId prefix when creating folder');
    const renamed = await VSD.archiveMigrator.renameStoryFolder(rootHandle, '1679534', noDoubleName, '1679534_Lisandre');
    assert.strictEqual(renamed, '1679534_Lisandre', 'renameStoryFolder must not emit 1679534_1679534_Lisandre');

    // ---- 3. Auto-Purge Pre-v4.0 Compaction Artifacts on Uncompacted Archives & Suppress False Footer turn-diff/ ----
    const storyDirDisk = path.join(tmpRoot, '1679534_Lisandre');
    fs.mkdirSync(path.join(storyDirDisk, 'compaction-diff'), { recursive: true });
    fs.writeFileSync(path.join(storyDirDisk, 'compaction-diff', 'comp_t0027_bogus.json'), '{"eventCount":1}\n');
    fs.writeFileSync(path.join(storyDirDisk, 'compacted_summaries.md'), '## Wooden Spoon\n\n×4\n');
    fs.writeFileSync(path.join(storyDirDisk, 'story.json'), JSON.stringify({
      schemaVersion: VSD.SCHEMA_VERSION,
      saveId: '1679534',
      compaction: { isCompacted: true, reachedCompactionFloor: true, earliestFullTurn: 10, compactedThroughTurn: 9, summaryBlockCount: 1 },
      compactedSummaries: [{ kind: 'chapter', title: 'Wooden Spoon', text: '×4' }],
      ragMemories: [{ id: 'm1', type: 'tier1Summary', gameTick: 10, text: 'Met Hulwin at dock.' }],
      expectedActionCount: 78
    }, null, 2));
    fs.writeFileSync(path.join(storyDirDisk, 'story.md'), [
      '# Voyage Story',
      '- **Turns:** 10–78 (69 full turns)',
      '- **Compacted History:** Turns 1–9 (6 summary blocks)',
      '- **Exported:** 2026-12-06T06:59:18Z',
      '',
      '---',
      '',
      '## Compacted Earlier Story (Voyage Summaries)',
      '',
      '### Florins',
      '',
      '×60',
      '',
      '---',
      '',
      '## Turn 77',
      '',
      'Before Hulwin.'
    ].join('\n') + '\n');

    // First write Turn 78 expanded
    const rExp = await VSD.archiveStore.writeSaveArchive(rootHandle, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-07T16:05:00Z',
      kind: 'world-save',
      source: { saveId: '1679534' },
      adventure: { title: 'Lisandre', character: 'Lisandre' },
      ragMemories: [{ id: 'm1', type: 'tier2Summary', gameTick: 10, text: 'Hulwin weighed Florins.' }],
      turns: [
        { number: 0, text: 'Opening docks.' },
        { number: 77, text: 'Before Hulwin.' },
        { number: 78, text: expandedTurn78Raw }
      ],
      diagnostics: { complete: true }
    }, { format: VSD.FORMAT_BOTH, includeState: false });

    assert.strictEqual(rExp.compactionEventsCount, 0, 'RAG memory shift on uncompacted game must emit ZERO compaction-diff/ events');
    assert.strictEqual(rExp.compactionDiffFile, null);
    assert(!fs.existsSync(path.join(storyDirDisk, 'compaction-diff')), 'bogus pre-v4.0 compaction-diff/ folder must be purged');
    assert(!fs.existsSync(path.join(storyDirDisk, 'compacted_summaries.md')), 'bogus compacted_summaries.md must be purged');

    const cleanedStoryMd = fs.readFileSync(path.join(storyDirDisk, 'story.md'), 'utf8');
    assert(!cleanedStoryMd.includes('Compacted Earlier Story') && !cleanedStoryMd.includes('Compacted History'), 'bogus compaction block stripped from story.md');
    assert(cleanedStoryMd.includes('## Turn 77') && cleanedStoryMd.includes('## Turn 78'));

    // Next write Turn 79 with Turn 78's footer collapsed (`w_chevron_right`, no Inventory Update) -> MUST NOT emit false turn-diff/!
    const collapsedTurn78Raw = expandedTurn78Raw.replace(/\nw_play[\s\S]*$/, '\nTurn 78\nw_chevron_right');
    const rCollapsed = await VSD.archiveStore.writeSaveArchive(rootHandle, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-07T16:06:00Z',
      kind: 'world-save',
      source: { saveId: '1679534' },
      adventure: { title: 'Lisandre', character: 'Lisandre' },
      turns: [
        { number: 78, text: collapsedTurn78Raw },
        { number: 79, text: 'Lisandre pockets the purse.\nTurn 79\nw_chevron_right' }
      ],
      diagnostics: { complete: false }
    }, { format: VSD.FORMAT_BOTH, includeState: false });

    assert.strictEqual(rCollapsed.diffedTurns, 0, 'collapsed footer on Turn 78 must NOT spam turn-diff/ or overwrite richer Inventory Update');
    assert.strictEqual(rCollapsed.addedTurns, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
};
