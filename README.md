<p align="center">
  <img src="extension/icon.png" width="96" height="96" alt="Voyage Story Archiver Icon" />
</p>

<h1 align="center">Voyage Story Archiver</h1>

<p align="center">
  <strong>Local-first Chrome/Chromium archive suite for <a href="https://voyage.io">Voyage</a> stories, game states, and live NPC conversations.</strong><br/>
  Zero-loss append-only ledgers · Reversible JSON diffs · Non-blocking parallel lanes
</p>

<p align="center">
  <a href="https://github.com/VVisher/voyage-story-archiver/releases/latest"><img src="https://img.shields.io/github/v/release/VVisher/voyage-story-archiver?label=release" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" /></a><br/>
  <a href="https://github.com/VVisher/voyage-story-archiver/releases/latest"><b>⬇ Download the latest release</b></a>
</p>

## Features

Three independent parallel write lanes ensure rapid turns or clicking **Continue** never block or wait on heavier state diffs. Works automatically while playing after locking in onto a respective game.

| Lane | On-Disk Output | Purpose |
|---|---|---|
| **Story Prose** | `turns.jsonl`, `story.md`, `story.txt`, `compacted_summaries.md`, `turn-diff/`, `compaction-diff/` | Untouched 1:1 per-turn payloads, saves via clean Markdown with `<!-- vsd:player / response / updates -->` seams, supports turn windback and harvesting turns past compaction imperfections |
| **Game State** | `gamestate/state_latest.json`, `gamestate/state_meta.json`, `gamestate/gst-diff/` | 1:1 pristine game state snapshots with writing the forward/backward diffs separately on turn updates |
| **NPC Conversations** | `conversations/conv_tXXXX_<Npc>_<key>.jsonl` + `.md`, `conv-diff/` | Live-streams the chats with NPCs + saves the end-of-conversation summaries captured before Voyage condenses and stores the modal into **Game State**. |

Plus:
- **On-Page Turn Pill & Drawer UI:** A 60/120 FPS draggable smoked-glass pill (`Turn N · GST`) that unfolds the full 4-tab UI (`Quicksave | Catalogue | Log | Changes`) right inside the page.
- **Custom Turn Range (`manual/`):** Baseline-gated `From → To` turn extractor for exporting clean standalone `.md`/`.json`/`.txt` slices (e.g. for custom re-compaction).
- **Multi-Story Catalogue:** Per-story `Active`/`Missing`/`Paused` tracking, 3-zone compaction/live/preserved metrics, and safe archive folder migration.
---

## Installation (Chromium / Chrome / Edge / Brave)

1. **Download the release:** open [Releases → latest](https://github.com/VVisher/voyage-story-archiver/releases/latest), download `voyage-story-archiver-vX.Y.zip` and extract it anywhere on disk you will keep (the browser loads the extension from that folder, so don't delete it).
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the extracted **`voyage-story-archiver-vX.Y`** folder (the one containing `manifest.json`).
5. Open any story on [voyage.io](https://voyage.io) (and refresh any previously open tabs with `F5`):
   - Click the floating **`Turn N`** pill on the page (or the toolbar icon) to open the Archiver UI.
   - Choose a local **Archive folder on disk** (or select a Downloads option) and grant write access.
   - After a browser restart, click **Grant access** once when prompted to resume background writes.

**Updating:** download the new release zip, replace the old folder's contents with the new ones (same place on disk), then press the **reload** icon on the extension's card in `chrome://extensions`. Voyage tabs you have open get the new version by themselves (press `F5` on a tab only if its pill does not come back). Your archive folder and catalogue stay as they are.

**From source** (developers): `git clone https://github.com/VVisher/voyage-story-archiver.git` and **Load unpacked** the `extension/` subfolder.

---

## Repository Structure

```
voyage-story-archiver/
├── README.md           # Monorepo overview & installation guide
├── package.json        # `npm test`, `npm run release`
├── tools/release.js    # Builds the release zip and publishes the GitHub release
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

## Status: what is tested (v4.10.3)

**Tested and working**
- **v4.10.3's one archiver per tab**, by tests in real Chromium: with the page's body held back 3 s, the attach that follows an update used to leave two copies in the tab, both taking the same save, and now leaves one; attaching a second time to a tab with a live copy leaves one copy and one pill; after an update the new copy still takes over from the old one. Not yet seen live.
- **v4.10.2's grant fix**, by a test in real Chromium: with a folder that needs a grant, the popup page shows "Grant access"; once the folder's permission reads granted, the button is gone and the folder line says ready within 2 s, though the grant wrote back the very settings already stored (which fires no change event). Not yet seen live: that needs a browser restart to make Thorium forget the permission.
- **v4.10.1's pill and badge**, by tests in real Chromium: a pill dropped on the story column follows the column as it slides and narrows (under a CSS transition and under a script that moves it after a click, at most one or two frames behind), a pill dropped outside it stays put; the version badge appears bottom-left with the version and load time, lets clicks through, and is gone by 26 s. Seen live in the player's Thorium at 4.10.1: the pill glides along with the column as the options sidebar and the assistant's chat open and close.
- **v4.10's two fixes**, by tests: re-reads replayed from a real archive (every turn-diff that had only lost a skill-check roll, an update or the paragraph layout is now skipped; each one still written adds prose or an update), and an update of the extension in real Chromium with a Voyage tab open (the old pill goes, a new one comes, the page runs the new code, no `F5`). Seen live in the player's Thorium: after the reload on `chrome://extensions`, both open Voyage tabs got the archiver back by themselves.
- **voyage.io**, in a Chromium-based browser (Thorium), from source at the v4.9 code: locking a story with its tab open read the whole story (turns 0–85) inside that tab in 29 s and took Game State from the same tab; no background window opened and the tab stayed connected. A new turn played in that tab right after got its reply without `F5`, was appended to the archive, and Game State was updated from the tab.
- **voyage.io**, from the v4.8 release zip: the Turn pill and drawer, new turns appended, and Game State taken from the player's own tab after each turn (2.5–2.7 s per read). The saved `gst-diff/` was replayed independently: undoing it from the new state gives back exactly the state Voyage's own State Editor downloads for the turn before.
- **alpha.voyage.io**, v4.9 in the player's own browser on a live story: a new turn appended and Game State read from the player's tab (the State Editor's full-state request, 4 s), with no background window.
- **alpha.voyage.io**, in daily play up to v4.8: story prose, healing a turn saved before its text arrived, Game State through the background window and the State Editor.
- **Diff ledgers**, checked by an independent replay of every diff in six real archives: all `gst-diff/` files and all `turn-diff/` chains rebuild the saved files exactly, with every recorded before/after value matching.

**Not tested, or known to be shaky**
- **beta.voyage.io** has never been tried.
- **alpha.voyage.io** has not yet run v4.9's lock (reading a whole story inside the player's tab); its game page runs the same code for it as voyage.io.
- When the story's tab cannot do the work (closed, busy, on another story), the old background window still opens, and while it runs Voyage can stop sending replies to the tab you play in until `F5`.
- Archives made before v4.10 keep the turns an earlier re-read stripped of their skill-check roll; the full text of each is still in `turns.jsonl`.
- **NPC Conversations** have been captured in one real session only.
- Chrome, Edge and Brave themselves are untested (the same Chromium extension APIs).

---

## Versioning & Releases

Current version: **4.10.3**

- Versions are `MAJOR.MINOR` (a fix-only build may add a third number, e.g. `4.8.1`). The same number is in `extension/manifest.json` (shown on the extension's card in `chrome://extensions`), at the top of [extension/CHANGELOG.md](extension/CHANGELOG.md) (the popup's **Changes** tab), in `package.json` (as `4.10.3`) and on this line; `npm test` fails if any of them disagree.
- Every release is a git tag `vX.Y` with a GitHub release whose notes are that version's CHANGELOG section and whose asset is `voyage-story-archiver-vX.Y.zip`: the `extension/` folder at that tag, without its tests.
- [All releases](https://github.com/VVisher/voyage-story-archiver/releases)

To cut a release (maintainers): bump the version in all four places, rewrite **Status: what is tested** for the new version (its heading carries the version, and the release notes include it), commit and push to `main`, then

```bash
npm run release              # checks versions + clean tree on origin/main, runs the tests, builds dist/<zip> and the notes
npm run release -- --publish # the same, then tags vX.Y, pushes the tag and creates the GitHub release with the zip
```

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
node extension/tests/run-tests.js   # the extension
node tools/release.test.js          # version agreement + release packaging
```

All release notes live in [extension/CHANGELOG.md](extension/CHANGELOG.md) (rendered directly by the popup's **Changes** tab).

---

## License

[MIT](LICENSE) © 2026 Blinkmorrow Entertainment, VVish
