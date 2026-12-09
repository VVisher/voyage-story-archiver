// Comprehensive Node test & architecture audit suite for Voyage Story Archiver v3.0.
// Run: node tests/run-tests.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { execFileSync } = require('child_process');

const EXT_ROOT = path.resolve(__dirname, '..');
const MAX_MODULE_LINES = 340;

function listFilesRec(dir) {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...listFilesRec(p));
    else out.push(p);
  }
  return out;
}

// ---- 1. Syntax, manifest integrity, cross-world isolation, no-inline-styles, no-godfiles, i18n & HTML IDs ----
const allSrcFiles = listFilesRec(path.join(EXT_ROOT, 'src'));
for (const file of allSrcFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const lineCount = content.split(/\r?\n/).length;
  assert(lineCount <= MAX_MODULE_LINES, `Module exceeds ${MAX_MODULE_LINES} lines (${lineCount}): ${path.relative(EXT_ROOT, file)}`);
  if (file.endsWith('.js')) {
    execFileSync(process.execPath, ['--check', file]);
    assert(!/\.style\s*\./.test(content) && !/setAttribute\(\s*['"]style['"]/.test(content), `Inline style mutation in ${file}`);
  }
  if (file.endsWith('.html')) {
    assert(!/\sstyle\s*=/.test(content), `Inline style attribute in ${file}`);
  }
}

const manifest = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'manifest.json'), 'utf8'));
const mainScripts = new Set(manifest.content_scripts[0].js);
const isoScripts = new Set(manifest.content_scripts[1].js);
for (const s of isoScripts) {
  assert(!mainScripts.has(s), `Cross-world content_scripts collision in manifest.json: ${s}`);
}
const iconList = (val) => (typeof val === 'string' ? [val] : Object.values(val || {}));
const referencedPaths = [
  ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])]),
  manifest.background.service_worker,
  manifest.action.default_popup,
  ...iconList(manifest.icons),
  ...iconList(manifest.action.default_icon),
  ...manifest.web_accessible_resources.flatMap((w) => w.resources)
];
for (const rel of referencedPaths) {
  assert(fs.existsSync(path.join(EXT_ROOT, rel)), `manifest.json references missing file: ${rel}`);
}

// Load shared + core + backend/page modules into VM
const LOAD_ORDER = [
  'src/shared/config.js',
  'src/shared/i18n.js',
  'src/shared/logger.js',
  'src/core/range-and-paths.js',
  'src/core/state-inspector.js',
  'src/core/compaction.js',
  'src/core/formatters.js',
  'src/core/state-diff.js',
  'src/core/turn-reread.js',
  'src/core/turn-ledger.js',
  'src/core/conversation-ledger.js',
  'src/backend/archive-store.js',
  'src/backend/state-archive-store.js',
  'src/backend/conversation-archive-store.js',
  'src/backend/manual-range-store.js',
  'src/backend/archive-migrator.js',
  'src/backend/archive-rehydrator.js',
  'src/backend/catalogue-store.js',
  'src/ui/popup/catalogue-item-card.js',
  'src/page/react-state-probe.js',
  'src/page/world-state.js',
  'src/page/world-dom.js',
  'src/page/world-save.js',
  'src/page/world-conversation.js'
];
for (const rel of LOAD_ORDER) {
  const full = path.join(EXT_ROOT, rel);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: rel });
}
const VSD = globalThis.VSD;

for (const rel of [...VSD.INJECT_MAIN_FILES, ...VSD.INJECT_ISOLATED_FILES, ...VSD.INJECT_CSS_FILES]) {
  assert(fs.existsSync(path.join(EXT_ROOT, rel)), `INJECT_* references missing file: ${rel}`);
}

// Verify every t('key') call and STATIC_TEXT_IDS / fillSelect key exists in LOCALES.en
const enDict = VSD.i18n.LOCALES.en;
for (const file of allSrcFiles.filter((f) => f.endsWith('.js'))) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*'(\w+)'/g)) {
    assert(m[1] in enDict, `Missing i18n key "${m[1]}" in ${path.relative(EXT_ROOT, file)}`);
  }
  for (const m of src.matchAll(/\bV(?:SD)?\.([A-Z][A-Z0-9_]+)\b/g)) {
    assert(m[1] in VSD, `Undefined VSD constant "${m[1]}" in ${path.relative(EXT_ROOT, file)}`);
  }
}

// Verify popup.html <-> popup.js and picker.html <-> picker.js element IDs
for (const [htmlRel, jsRel] of [
  ['src/ui/popup/popup.html', 'src/ui/popup/popup.js'],
  ['src/ui/picker/picker.html', 'src/ui/picker/picker.js']
]) {
  const html = fs.readFileSync(path.join(EXT_ROOT, htmlRel), 'utf8');
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const js = fs.readFileSync(path.join(EXT_ROOT, jsRel), 'utf8');
  for (const m of js.matchAll(/\$\('([^']+)'\)/g)) {
    assert(ids.has(m[1]), `${jsRel} uses missing HTML id "${m[1]}"`);
  }
}
const popupJs = fs.readFileSync(path.join(EXT_ROOT, 'src/ui/popup/popup.js'), 'utf8');
const staticBlock = popupJs.match(/const STATIC_TEXT_IDS = \{([\s\S]*?)\};/)[1];
const popupHtmlIds = new Set([...fs.readFileSync(path.join(EXT_ROOT, 'src/ui/popup/popup.html'), 'utf8').matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
for (const m of staticBlock.matchAll(/(?:'([\w-]+)'|\b(\w+))\s*:\s*'(\w+)'/g)) {
  const htmlId = m[1] || m[2];
  const i18nKey = m[3];
  assert(popupHtmlIds.has(htmlId), `STATIC_TEXT_IDS missing HTML id "${htmlId}"`);
  assert(i18nKey in enDict, `STATIC_TEXT_IDS missing i18n key "${i18nKey}"`);
}

// ---- 2. Classic + ECS (`Baier - Larion` saveId=109594) State & Compaction Tests ----
const makeLog = (fromTick, toTick, actor = 'Baier') =>
  Array.from({ length: toTick - fromTick + 1 }, (_, idx) => {
    const tick = fromTick + idx;
    return {
      type: tick === 0 ? 'simple' : 'complex',
      tick,
      storyMessage: `Story prose at tick ${tick}`,
      playerInputs: tick === 0 ? {} : { [actor]: `Action ${tick}` }
    };
  });

// ECS schema matching Baier saveId=109594 (ticks: 909, turnData: 810..909, systemResults.memory)
const ecsBaierState = {
  entities: {
    parties: {
      aEkj5pi0: {
        id: 'aEkj5pi0',
        components: {
          Party: {
            engineState: { ticks: 909, prevTicks: 909 },
            turnData: makeLog(810, 909, 'Baier'),
            systemResults: {
              memory: {
                playerMemories: {
                  Baier: [
                    { type: 'tier1Summary', sourceSummaryId: 'F8Px5UQ7', storySequence: 401, gameTick: 402, text: 'Baier and Elspeth exchange brief banter.' }
                  ]
                },
                relevantMemoryResults: {
                  memories: [
                    { type: 'tier1Summary', sourceSummaryId: 'A1B2C3D4', storySequence: 120, gameTick: 121, text: 'Baier settled the forge order with Stern.' }
                  ]
                }
              }
            }
          }
        }
      }
    }
  }
};

assert(VSD.compaction.looksLikeGameState(ecsBaierState), 'ECS state must be recognized');
const ecsParty = VSD.compaction.inspectStateParty(ecsBaierState);
assert(ecsParty && ecsParty.partyId === 'aEkj5pi0' && ecsParty.ticks === 909 && ecsParty.turnData.length === 100);
assert.deepStrictEqual(VSD.compaction.extractCharacterNames(ecsBaierState, ecsParty), ['Baier']);
const ragMems = VSD.compaction.extractStateMemories(ecsParty.memory);
assert.strictEqual(ragMems.length, 2);
assert.strictEqual(ragMems[0].gameTick, 121);
assert.strictEqual(ragMems[1].gameTick, 402);

// Compaction floor evaluation: unscrolled passive vs wound-back with summary cards 1..820
const unscrolledComp = VSD.compaction.evaluateCompaction(
  makeLog(900, 909).map((t) => ({ number: t.tick })),
  [],
  { hasShowPreviousButton: true, windbackExhausted: false }
);
assert.strictEqual(unscrolledComp.isCompacted, true);
assert.strictEqual(unscrolledComp.reachedCompactionFloor, false, 'unscrolled feed with Show Previous Turns must not claim floor');

const baierSummaries = [
  { fromTurn: 1, toTurn: 256, title: 'Turns 1-256', text: 'At Riverside Manor, Baier discovers property debts.' },
  { fromTurn: 257, toTurn: 488, title: 'Turns 257-488', text: 'Baier negotiates with Willowford guilds.' },
  { fromTurn: 489, toTurn: 660, title: 'Turns 489-660', text: 'Investigations into Cassie Aldwyn deepen.' },
  { fromTurn: 661, toTurn: 820, title: 'Turns 661-820', text: 'Stern delivers the portable laboratory.' }
];
const woundBackComp = VSD.compaction.evaluateCompaction(
  makeLog(810, 909).map((t) => ({ number: t.tick })),
  baierSummaries,
  { hasShowPreviousButton: false, windbackExhausted: true }
);
assert.strictEqual(woundBackComp.isCompacted, true);
assert.strictEqual(woundBackComp.reachedCompactionFloor, true, 'summaries 1..820 + full turns 810..909 reach compaction floor');
assert.strictEqual(woundBackComp.compactedThroughTurn, 820);
assert.strictEqual(woundBackComp.earliestFullTurn, 810);

// Range selection on compacted story
const firstOnCompacted = VSD.applyRange(
  makeLog(810, 909).map((t) => ({ number: t.tick })),
  VSD.FIRST_TURN_RANGE,
  'state.turnData',
  woundBackComp
);
assert.strictEqual(firstOnCompacted.turns[0].number, 810);
assert.strictEqual(firstOnCompacted.info.rangeComplete, true);
assert.throws(() => VSD.applyRange(makeLog(810, 909).map((t) => ({ number: t.tick })), { from: 1, to: 3 }, 'state.turnData', woundBackComp));

// ---- 3. Formatters (More actions stripping, compacted summaries section, flat prose) ----
const domTurnWithChrome = {
  number: 820,
  text: 'Baier : Baier inspects the seal.\nMore actions\nBAIER - low, murmuring\n"Older than the manor."\nTurn 820\nw_chevron_right\nSkill Update\nBaier lore +1'
};
const parsedDom = VSD.formatters.cleanTurn(domTurnWithChrome);
assert.deepStrictEqual(parsedDom.playerInput, { actor: 'Baier', text: 'Baier inspects the seal.' });
assert.strictEqual(parsedDom.segments[0].speaker, 'BAIER');
assert.strictEqual(parsedDom.segments[0].mood, 'low, murmuring');
assert(!parsedDom.narrative.includes('More actions'));
assert.deepStrictEqual(parsedDom.updates, ['Skill Update: Baier lore +1']);

// ---- 4. Reversible 1-to-1 State Diffs + Archive Store End-to-End ----
function makeFsDirHandle(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  return {
    kind: 'directory',
    name: path.basename(dirPath),
    async *entries() {
      for (const dirent of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const child = path.join(dirPath, dirent.name);
        yield [dirent.name, dirent.isDirectory() ? makeFsDirHandle(child) : { kind: 'file', name: dirent.name }];
      }
    },
    async getDirectoryHandle(name, opts = {}) {
      const sub = path.join(dirPath, name);
      if (!fs.existsSync(sub)) {
        if (!opts.create) throw new Error('ENOENT');
        fs.mkdirSync(sub, { recursive: true });
      }
      return makeFsDirHandle(sub);
    },
    async removeEntry(name) { fs.rmSync(path.join(dirPath, name), { recursive: true, force: true }); },
    async getFileHandle(name, opts = {}) {
      const fp = path.join(dirPath, name);
      if (!fs.existsSync(fp)) {
        if (!opts.create) throw new Error('ENOENT');
        fs.writeFileSync(fp, '');
      }
      return {
        kind: 'file',
        name,
        async getFile() {
          return {
            size: fs.existsSync(fp) ? fs.statSync(fp).size : 0,
            async text() { return fs.readFileSync(fp, 'utf8'); }
          };
        },
        async createWritable(wOpts = {}) {
          let buf = wOpts.keepExistingData && fs.existsSync(fp) ? fs.readFileSync(fp) : Buffer.alloc(0);
          let cursor = 0;
          return {
            async seek(pos) { cursor = pos; },
            async write(chunk) {
              const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
              const endPos = cursor + incoming.length;
              if (endPos > buf.length) {
                const grown = Buffer.alloc(endPos);
                buf.copy(grown, 0);
                buf = grown;
              }
              incoming.copy(buf, cursor);
              cursor = endPos;
            },
            async close() { fs.writeFileSync(fp, buf); }
          };
        }
      };
    }
  };
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-v3-'));
  try {
    const rootHandle = makeFsDirHandle(tmpRoot);
    // 1. Initial baseline of compacted Baier save (Turns 1..820 summaries + 810..909 full turns + ECS state @909)
    const baselineStory = {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-03T02:30:00Z',
      kind: 'world-save',
      source: { url: 'https://voyage.io/play/save?saveId=109594', saveId: '109594' },
      adventure: { title: 'Baier', character: 'Baier' },
      compaction: woundBackComp,
      compactedSummaries: baierSummaries,
      ragMemories: ragMems,
      expectedActionCount: 909,
      turnCount: 100,
      turns: makeLog(810, 909, 'Baier').map((e, index) => ({ number: e.tick, index, ...e })),
      pristineState: ecsBaierState,
      diagnostics: { complete: true }
    };
    const r1 = await VSD.archiveStore.writeSaveArchive(rootHandle, baselineStory, {
      format: VSD.FORMAT_BOTH,
      includeState: true,
      preferredLabel: 'Baier'
    });
    assert.strictEqual(r1.folderName, '109594_Baier');
    assert.strictEqual(r1.totalTurns, 100);
    assert.strictEqual(r1.compactedCount, 4);
    assert.strictEqual(r1.compactedThroughTurn, 820);
    assert.strictEqual(r1.reachedCompactionFloor, true);
    assert.strictEqual(r1.stateResult.outcome, 'initial');
    assert.strictEqual(r1.stateResult.turn, 909);

    const compMd = fs.readFileSync(path.join(tmpRoot, '109594_Baier', 'compacted_summaries.md'), 'utf8');
    assert(compMd.includes('## Turns 1-256') && compMd.includes('## Turns 661-820'));
    const storyDirDisk = path.join(tmpRoot, '109594_Baier');
    const storyMdPath = path.join(storyDirDisk, 'story.md');
    const jsonlPath = path.join(storyDirDisk, 'turns.jsonl');
    const storyMd = fs.readFileSync(storyMdPath, 'utf8');
    assert(storyMd.includes('## Compacted Earlier Story') && storyMd.includes('## Turn 810') && storyMd.includes('## Turn 909'));

    // Verify 1:1 untouched raw lines in turns.jsonl (zero synthetic keys added)
    const jsonlLines1 = fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(jsonlLines1.length, 100);
    assert.deepStrictEqual(jsonlLines1[0].raw, ecsBaierState.entities.parties.aEkj5pi0.components.Party.turnData[0]);

    // Simulate user manually editing earlier prose in story.md (with multi-byte UTF-8 em-dashes & curly quotes!)
    const userEditedMd = storyMd.replace('Story prose at tick 850', 'Story prose at tick 850 \u2014 \u201cUser custom annotation!\u201d');
    fs.writeFileSync(storyMdPath, userEditedMd, 'utf8');
    const mdBytesBeforeAppend = fs.readFileSync(storyMdPath);
    const jsonlBytesBeforeAppend = fs.readFileSync(jsonlPath);

    // 2. Periodic append of Turn 910 (1:1 state turn) + state @910 -> strictly byte-appends turns.jsonl & story.md!
    const nextEcsState = JSON.parse(JSON.stringify(ecsBaierState));
    nextEcsState.entities.parties.aEkj5pi0.components.Party.engineState.ticks = 910;
    nextEcsState.entities.parties.aEkj5pi0.components.Party.turnData.shift(); // simulate server dropping 810!
    const rawTurn910 = {
      type: 'complex',
      tick: 910,
      storyMessage: 'The harbor bell tolls once.',
      playerInputs: { Baier: 'Walk to the pier.' },
      logs: [{ sys: 'time', delta: 1 }]
    };
    nextEcsState.entities.parties.aEkj5pi0.components.Party.turnData.push(rawTurn910);

    const r2 = await VSD.archiveStore.writeSaveArchive(rootHandle, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-03T02:35:00Z',
      kind: 'world-save',
      source: { saveId: '109594' },
      adventure: { title: 'D8 - Pier', character: 'Baier' },
      turns: [{ number: 910, turnOrigin: 'state.turnData', rawTurn: rawTurn910, ...rawTurn910 }],
      pristineState: nextEcsState,
      diagnostics: { complete: false }
    }, { format: VSD.FORMAT_BOTH, includeState: true });

    assert.strictEqual(r2.folderName, '109594_Baier');
    assert.strictEqual(r2.firstTurn, 810, 'archived turn 810 must survive even after server rolled its 100-turn window');
    assert.strictEqual(r2.lastTurn, 910);
    assert.strictEqual(r2.totalTurns, 101);
    assert.strictEqual(r2.addedTurns, 1);
    assert.strictEqual(r2.diffedTurns, 0);
    assert.strictEqual(r2.compactedCount, 4, 'compacted summaries preserved across appends');
    assert.strictEqual(r2.stateResult.outcome, 'diffed');
    assert(r2.stateResult.diffFile.startsWith('gamestate/gst-diff/diff_t0909_to_t0910_'));

    // Prove byte-for-byte preservation of prior bytes in BOTH turns.jsonl AND user-edited story.md!
    const jsonlBytesAfterAppend = fs.readFileSync(jsonlPath);
    assert(jsonlBytesAfterAppend.length > jsonlBytesBeforeAppend.length);
    assert.strictEqual(Buffer.compare(jsonlBytesAfterAppend.subarray(0, jsonlBytesBeforeAppend.length), jsonlBytesBeforeAppend), 0,
      'turns.jsonl existing bytes must never be overwritten');
    const mdBytesAfterAppend = fs.readFileSync(storyMdPath);
    assert(mdBytesAfterAppend.length > mdBytesBeforeAppend.length);
    assert.strictEqual(Buffer.compare(mdBytesAfterAppend.subarray(0, mdBytesBeforeAppend.length), mdBytesBeforeAppend), 0,
      'story.md existing bytes (including user edits with multi-byte UTF-8) must never be overwritten');
    assert(mdBytesAfterAppend.toString('utf8').includes('## Turn 910') && mdBytesAfterAppend.toString('utf8').includes('User custom annotation!'));

    const latestState = JSON.parse(fs.readFileSync(path.join(tmpRoot, '109594_Baier', 'gamestate', 'state_latest.json'), 'utf8'));
    assert.deepStrictEqual(latestState, nextEcsState, 'state_latest.json is 1:1 pristine ECS state @910');
    const diffDoc = JSON.parse(fs.readFileSync(path.join(tmpRoot, '109594_Baier', r2.stateResult.diffFile), 'utf8'));
    assert.deepStrictEqual(VSD.stateDiff.applyStateDiff(latestState, diffDoc, 'backward'), ecsBaierState, 'backward diff reconstructs exact ECS state @909');
    assert.deepStrictEqual(VSD.stateDiff.applyStateDiff(ecsBaierState, diffDoc, 'forward'), latestState, 'forward diff reconstructs exact ECS state @910');

    // 3. Compaction rollup + shorter re-compression + non-numeric chapter card + RAG tier shift -> 0 data loss + compaction-diff/
    const shiftedEcsState = JSON.parse(JSON.stringify(nextEcsState));
    shiftedEcsState.entities.parties.aEkj5pi0.components.Party.engineState.ticks = 911;
    // Evict A1B2C3D4 from active RAG window and re-compress F8Px5UQ7 into tier2Summary
    shiftedEcsState.entities.parties.aEkj5pi0.components.Party.systemResults.memory.relevantMemoryResults.memories = [];
    shiftedEcsState.entities.parties.aEkj5pi0.components.Party.systemResults.memory.playerMemories.Baier = [
      { type: 'tier2Summary', sourceSummaryId: 'F8Px5UQ7', storySequence: 401, gameTick: 402, text: 'Tighter banter recap.' }
    ];

    const r3 = await VSD.archiveStore.writeSaveArchive(rootHandle, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-03T02:40:00Z',
      kind: 'world-save',
      source: { saveId: '109594' },
      adventure: { title: 'D8 - Pier', character: 'Baier' },
      compactedSummaries: [
        // Wider rollup covering 1-256 + 257-488 -> 1-488
        { fromTurn: 1, toTurn: 488, title: 'Turns 1-488', text: 'Rolled-up Act I summary of manor and guilds.' },
        // Shorter re-compression of 661-820 (previously would have been dropped!)
        { fromTurn: 661, toTurn: 820, kind: 'arcSummary', title: 'Turns 661-820', text: 'Short lab note.' },
        // Non-numeric chapter card
        { kind: 'chapter', title: 'Prologue — The Inheritance', text: 'Before arriving in Willowford.' }
      ],
      ragMemories: VSD.compaction.extractStateMemories(shiftedEcsState.entities.parties.aEkj5pi0.components.Party.systemResults.memory),
      turns: [
        // Mutate existing Turn 910 1:1 payload -> must write reversible turn-diff/ without overwriting turns.jsonl!
        {
          number: 910,
          turnOrigin: 'state.turnData',
          rawTurn: { ...rawTurn910, storyMessage: 'The harbor bell tolls twice across the fog.' }
        },
        { number: 911, text: 'Baier: Board the skiff.\nMist rises off the river.' }
      ],
      pristineState: shiftedEcsState,
      diagnostics: { complete: false }
    }, { format: VSD.FORMAT_BOTH, includeState: true });

    assert.strictEqual(r3.addedTurns, 1);
    assert.strictEqual(r3.diffedTurns, 1, 'mutated Turn 910 must emit 1 reversible turn-diff file');
    assert.strictEqual(r3.turnDiffFiles.length, 1);
    assert(r3.turnDiffFiles[0].startsWith('turn-diff/turn_t0910_'));

    // Verify turns.jsonl was strictly appended (102 lines total, line 101 still holds original Turn 910 raw!)
    const jsonlLines3 = fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(jsonlLines3.length, 102);
    assert.deepStrictEqual(jsonlLines3[100].raw, rawTurn910, 'baseline Turn 910 line in turns.jsonl remains untouched');
    const turnDiffDoc = JSON.parse(fs.readFileSync(path.join(storyDirDisk, r3.turnDiffFiles[0]), 'utf8'));
    const reconstructedMutated910 = VSD.stateDiff.applyStateDiff(jsonlLines3[100].raw, turnDiffDoc, 'forward');
    assert.strictEqual(reconstructedMutated910.storyMessage, 'The harbor bell tolls twice across the fog.');
    assert.deepStrictEqual(VSD.stateDiff.applyStateDiff(reconstructedMutated910, turnDiffDoc, 'backward'), rawTurn910);

    // Lower-fidelity page-dom scrape of an existing state.turnData turn must NOT emit a false downgrade diff
    const rNoDowngrade = await VSD.archiveStore.writeSaveArchive(rootHandle, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-03T02:41:00Z',
      kind: 'world-save',
      source: { saveId: '109594' },
      turns: [{ number: 910, turnOrigin: 'page-dom', rawTurn: { turn: 910, text: 'DOM fallback text' }, text: 'DOM fallback text' }],
      diagnostics: { complete: false }
    }, { format: VSD.FORMAT_BOTH, includeState: false });
    assert.strictEqual(rNoDowngrade.diffedTurns, 0, 'lower-fidelity DOM scrape must not overwrite or diff 1:1 state turn');

    assert.strictEqual(r3.compactedCount, 6, 'all 4 original blocks + wider 1-488 rollup + Prologue chapter card must survive');
    assert(r3.compactionEventsCount >= 3, 'rollup + shifted + added compaction-diff events recorded');
    assert(r3.compactionDiffFile && r3.compactionDiffFile.startsWith('compaction-diff/comp_t0911_'));

    const mergedStoryJson = JSON.parse(fs.readFileSync(path.join(tmpRoot, '109594_Baier', 'story.json'), 'utf8'));
    assert.strictEqual(mergedStoryJson.turns, undefined, 'story.json manifest must not duplicate/overwrite turns array');
    assert.strictEqual(mergedStoryJson.turnsLedger, 'turns.jsonl');
    const slot661 = mergedStoryJson.compactedSummaries.find((s) => s.fromTurn === 661 && s.toTurn === 820);
    assert.strictEqual(slot661.text, 'Short lab note.', 'shorter re-compressed text becomes active');
    assert.strictEqual(slot661.revisions.length, 1, 'prior longer version preserved in revisions[]');
    assert.strictEqual(slot661.revisions[0].text, 'Stern delivers the portable laboratory.');
    const slot1 = mergedStoryJson.compactedSummaries.find((s) => s.fromTurn === 1 && s.toTurn === 256);
    assert.strictEqual(slot1.rolledUpInto, 'Turns 1-488', 'narrower range annotated with wider rollup');
    assert.strictEqual(mergedStoryJson.ragMemories.length, 3, 'evicted A1B2C3D4 + both tier1 and tier2 versions of F8Px5UQ7 preserved');

    const compProseAfter = fs.readFileSync(path.join(tmpRoot, '109594_Baier', 'compacted_summaries.md'), 'utf8');
    assert(compProseAfter.includes('Short lab note.') && compProseAfter.includes('Stern delivers the portable laboratory.'), 'flat prose retains both active and archived revision');
    assert(compProseAfter.includes('## Prologue — The Inheritance'));

    const hudLine = VSD.i18n.t('hudSaveUpdateLine', r3);
    assert(hudLine.includes('Turn 911 appended') && hudLine.includes('Turn diff saved') && hudLine.includes('Game State updated') && hudLine.includes('Compaction archived'));

    await require('./test_parallel_catalogue')(VSD, makeFsDirHandle);
    await require('./test_v40_lanes_and_compaction')(VSD, makeFsDirHandle);
    await require('./test_v41_hygiene')(VSD, makeFsDirHandle);
    await require('./test_v42_conversations')(VSD, makeFsDirHandle, tmpRoot);
    require('./test_v43_changelog')(VSD, EXT_ROOT);
    await require('./test_v45_gamestate')(VSD, makeFsDirHandle, tmpRoot);
    await require('./test_v46_rehydrator')(VSD, makeFsDirHandle, tmpRoot);
    require('./test_v48_hud_fold')(VSD, EXT_ROOT);
    await require('./test_v48_ext_context')(VSD, EXT_ROOT);
    await require('./test_v48_turn_heal')(VSD, makeFsDirHandle, tmpRoot);
    await require('./test_v48_settled_turn')(VSD, EXT_ROOT);
    await require('./test_v48_full_state_request')(VSD, EXT_ROOT);
    await require('./test_v49_origin_tab')(VSD, EXT_ROOT);
    require('./test_v49_lesser_reread')(VSD);
    require('./test_v410_hud_column')(VSD, EXT_ROOT);

    console.log('ALL V3 ARCHITECTURE & COMPACTION TESTS PASSED');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})();
