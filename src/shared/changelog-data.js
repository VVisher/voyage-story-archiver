// Release history data rendered by the popup "Changes" tab. Newest first; keep in sync with CHANGELOG.md.
(() => {
  'use strict';

  const item = (kind, text) => ({ kind, text });

  const RELEASES = [
    { version: '4.3', title: 'In-app changelog', latest: true, items: [
      item('added', 'Changes tab in the popup showing release history.'),
      item('changed', 'Now maintained as a standalone project with its own repository.')
    ] },
    { version: '4.2', title: 'NPC Conversations lane', items: [
      item('added', 'Open NPC chats are archived live to conversations/ (.jsonl + .md) before Voyage condenses them.'),
      item('added', 'Edited or regenerated messages are kept as reversible conv-diff/ files.'),
      item('added', 'Conversations card in Quicksave and CONV ON/OFF + Save Chat in Catalogue.')
    ] },
    { version: '4.1', title: 'Hygiene and OG theme', items: [
      item('fixed', 'compaction-diff/ is only written for true compaction walls; bogus legacy files are cleaned up.'),
      item('fixed', 'alpha.voyage.io prose and collapsed-footer noise no longer creates false turn diffs.'),
      item('changed', 'OG Voyage slate and cerulean theme, with an optional Warm toggle.')
    ] },
    { version: '4.0', title: 'Parallel lanes and manual range', items: [
      item('added', 'Game State saves in its own parallel lane so fast turns never wait on it.'),
      item('added', 'Custom turn range extractor writing to manual/, gated behind a baseline scan.'),
      item('fixed', 'False compaction wall on short campaigns; HUD highlight only when selected.')
    ] },
    { version: '3.9', title: 'Native Voyage look', items: [
      item('changed', 'Popup and HUD restyled with Voyage smoked-glass tokens sampled from the live page.')
    ] },
    { version: '3.8', title: 'HUD drag and polish', items: [
      item('fixed', 'HUD drag lag and position not saving.'),
      item('fixed', 'Popup and picker layout issues found in a visual audit.')
    ] },
    { version: '3.7', title: 'Zones, statuses and folder move', items: [
      item('added', 'Compaction wall / Full currently / Full preserved breakdown per story.'),
      item('added', 'Pause, Rename, Delete, Missing status, and safe archive folder migration.'),
      item('fixed', 'Wind-back now reliably reaches the earliest reachable turn.')
    ] },
    { version: '3.6', title: 'Catalogue', items: [
      item('added', 'Quicksave vs. multi-story Catalogue with queued baselines and Lock All Open.')
    ] },
    { version: '3.5', title: 'Append-only archive', items: [
      item('added', 'Untouched 1:1 turns.jsonl, byte-append story.md, and reversible turn-diff/.')
    ] },
    { version: '3.0 - 3.4', title: 'Foundations', items: [
      item('added', 'Modular architecture, i18n, compaction-floor baselining, and offscreen folder host.'),
      item('added', 'Live React state probe, draggable HUD, and compaction-diff/ ledger.')
    ] },
    { version: '2.x', title: 'Early releases', items: [
      item('added', 'Archive folder picker, 1:1 game state with gst-diff/, auto-append per story, Log tab.')
    ] }
  ];

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.changelogData = { RELEASES };
  if (typeof module !== 'undefined') module.exports = globalThis.VSD.changelogData;
})();
