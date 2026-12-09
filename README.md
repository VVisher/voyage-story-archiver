<p align="center">
  <img src="extension/icon.png" width="96" height="96" alt="Voyage Story Archiver Icon" />
</p>

<h1 align="center">Voyage Story Archiver</h1>

<p align="center">
  <strong>Local-first Chrome/Chromium archive suite for <a href="https://voyage.io">Voyage</a> stories, game states, and live NPC conversations.</strong><br/>
  Zero-loss append-only ledgers · Reversible JSON diffs · Non-blocking parallel lanes
</p>

---

## Repository Structure

```
voyage-story-archiver/
├── README.md           # Monorepo overview & installation guide
├── package.json        # Root test script (`npm test`)
├── assets/             # Showcase screenshots
└── extension/          # Unpacked Chromium MV3 extension (`Load unpacked` this folder)
    ├── manifest.json
    ├── icon.png
    ├── CHANGELOG.md    # Single source of truth for the in-app Changes tab
    ├── src/
    └── tests/
```

---

## Screenshots

<p align="center">
  <img src="assets/hud-drawer.png" width="760" alt="In-Page Turn Pill & Unfolded 4-Tab Drawer" /><br/>
  <sub><b>In-Page Turn Pill &amp; Drawer:</b> Draggable 60/120 FPS capsule unfolds the full UI directly on any Voyage story page.</sub>
</p>

<table>
  <tr>
    <td align="center" width="33%">
      <img src="assets/quicksave.png" alt="Quicksave Tab" /><br/>
      <sub><b>Quicksave</b><br/>Story prose, baseline-gated <code>/manual/</code> ranges, Game State &amp; NPC Conversations</sub>
    </td>
    <td align="center" width="33%">
      <img src="assets/catalogue.png" alt="Catalogue Tab" /><br/>
      <sub><b>Catalogue</b><br/>3-zone compaction breakdown + per-lane <code>GST</code> &amp; <code>CONV</code> toggles</sub>
    </td>
    <td align="center" width="33%">
      <img src="assets/changes.png" alt="Changes Tab" /><br/>
      <sub><b>Changes</b><br/>Rendered directly from <code>extension/CHANGELOG.md</code></sub>
    </td>
  </tr>
</table>

---

## Features

Three independent parallel write lanes ensure rapid turns or clicking **Continue** never block or wait on heavier state diffs:

| Lane | On-Disk Output | Purpose |
|---|---|---|
| **Story Prose** | `turns.jsonl`, `story.md`, `story.txt`, `compacted_summaries.md`, `turn-diff/`, `compaction-diff/` | Untouched 1:1 per-turn payloads, clean Markdown with `<!-- vsd:player / response / updates -->` seams, and per-beat wind-back harvesting past compaction traps |
| **Game State** | `gamestate/state_latest.json`, `gamestate/state_meta.json`, `gamestate/gst-diff/` | 1:1 pristine game state snapshots with forward/backward diffs |
| **NPC Conversations** | `conversations/conv_tXXXX_<Npc>_<key>.jsonl` + `.md`, `conv-diff/` | Live-streamed NPC chat transcripts + end-of-conversation summaries captured before Voyage condenses and discards the modal |

Plus:
- **On-Page Turn Pill & Drawer UI:** A 60/120 FPS draggable smoked-glass pill (`Turn N · GST`) that unfolds the full 4-tab UI (`Quicksave | Catalogue | Log | Changes`) right inside the page.
- **Custom Turn Range (`manual/`):** Baseline-gated `From → To` turn extractor for exporting clean standalone `.md`/`.json`/`.txt` slices (e.g. for custom re-compaction).
- **Multi-Story Catalogue:** Per-story `Active`/`Missing`/`Paused` tracking, 3-zone compaction/live/preserved metrics, and safe archive folder migration.

---

## Installation (Chromium / Chrome / Edge / Brave)

1. **Download this repository**
   - Either clone with Git:
     ```bash
     git clone https://github.com/VVisher/voyage-story-archiver.git
     ```
   - Or click **Code → Download ZIP** on GitHub and extract it anywhere on disk.
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the **`extension/`** subfolder inside `voyage-story-archiver` (the folder containing `manifest.json`).
5. Open any story on [voyage.io](https://voyage.io) (and refresh any previously open tabs with `F5`):
   - Click the floating **`Turn N`** pill on the page (or the toolbar icon) to open the Archiver UI.
   - Choose a local **Archive folder on disk** (or select a Downloads option) and grant write access.
   - After a browser restart, click **Grant access** once when prompted to resume background writes.

---

## Archive Folder Layout

Each tracked story is stored cleanly under `<ArchiveRoot>/<saveId>_<Character>/`:

```
<saveId>_<Character>/
├── turns.jsonl              # Append-only 1:1 raw turns
├── turns_meta.json          # Turn UUIDs, hashes, and diff ledger
├── story.json               # Metadata, compaction ledger, and RAG memories
├── story.md / story.txt     # Clean prose with viewer seams
├── compacted_summaries.md   # Flat prose of Voyage summary blocks + revisions
├── state_latest.json        # (Legacy migrated automatically into gamestate/)
├── gamestate/               # 1:1 pristine state_latest.json, state_meta.json & gst-diff/
├── turn-diff/               # Reversible turn mutation/upgrade patches
├── compaction-diff/         # Compaction-wall rollup & shift records
├── conversations/           # Live NPC chat transcripts + summaries + conv-diff/
└── manual/                  # Standalone custom turn-range exports
```

---

## Development & Tests

Run the full Node architecture, static lint, and ledger test suite from the repo root:

```bash
npm test
# or directly:
node extension/tests/run-tests.js
```

All release notes live in [extension/CHANGELOG.md](extension/CHANGELOG.md) (rendered directly by the popup's **Changes** tab).

---

## License

[MIT](LICENSE) © 2026 VVisher
