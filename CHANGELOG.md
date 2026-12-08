# Changelog

## 4.3
- Added: **Changes** tab in the popup showing release history (data in `src/shared/changelog-data.js`).
- Changed: popup widened to 460px; project is now standalone.

## 4.2
- Added: parallel NPC Conversations lane (`conversations/`, `conv-diff/`), Quicksave card, and Catalogue `CONV ON/OFF` + `Save Chat`.

## 4.1
- Fixed: `compaction-diff/` only for true compaction walls; legacy artifact cleanup; `alpha.voyage.io` prose/footer hygiene.
- Changed: OG Voyage slate + cerulean theme with optional Warm toggle.

## 4.0
- Added: parallel Game State lane, split Quicksave cards, baseline-gated `manual/` range extractor.
- Fixed: false compaction wall detection; HUD idle vs. selected highlight; live `gameState` discovery.

## 3.9
- Changed: native Voyage smoked-glass design and live CSS token sync.

## 3.8
- Fixed: HUD drag lag and position persistence; popup/picker visual issues.

## 3.7
- Added: full wind-back fix, 3-zone compaction/live/preserved view, tracker statuses, rename/delete, folder migration.

## 3.6
- Added: Quicksave vs. multi-story Catalogue with queued baselines.

## 3.5
- Added: append-only `turns.jsonl`, byte-append `story.md`, reversible `turn-diff/`.

## 3.0 â€“ 3.4
- Modular architecture, i18n, compaction-floor baselining, offscreen folder host, live React state probe, draggable HUD, `compaction-diff/`.

## 2.x
- Archive directory picker, 1:1 state + `gst-diff/`, saveId auto-append, clean JSON/Markdown/text formatters, Log tab.
