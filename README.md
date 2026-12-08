# Voyage Story Archiver

A local-first Chrome (MV3) extension that archives your [Voyage](https://voyage.io) stories to disk — losslessly, append-only, and without ever blocking gameplay.

## Features

Three independent parallel lanes, so rapid turns or **Continue** never wait on each other:

| Lane | Output |
|---|---|
| **Story Prose** | `turns.jsonl` (1:1 raw, append-only), `story.md` / `story.txt`, `compacted_summaries.md`, reversible `turn-diff/`, `compaction-diff/` |
| **Game State** | `state_latest.json` (untouched 1:1), `state_meta.json`, reversible `gst-diff/` |
| **NPC Conversations** | `conversations/conv_tXXXX_<Npc>_<key>.jsonl` + `.md`, reversible `conv-diff/` |

Also: resilient wind-back to the compaction floor, baseline-gated custom turn-range extractor (`manual/`), multi-story Catalogue with per-lane toggles, draggable HUD capsule, and an OG Voyage slate theme (optional warm Ember).

## Install (unpacked)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Open the popup, choose an archive folder, and grant access (re-grant once after a browser restart).
4. Refresh any open `voyage.io` story tabs.

## Archive layout

```
<ArchiveRoot>/<saveId>_<Character>/
  turns.jsonl  turns_meta.json  story.json  story.md  story.txt
  compacted_summaries.md
  state_latest.json  state_meta.json
  turn-diff/  compaction-diff/  gst-diff/  conv-diff/
  conversations/  manual/
```

## Development

```
npm test      # node tests/run-tests.js
```

Source modules are capped at 340 lines, with no inline styles and all UI text in `src/shared/i18n.js`. See [CHANGELOG.md](CHANGELOG.md).
