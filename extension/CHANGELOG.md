# Changelog

Format: `## <version> - <title>`, then bullets as `- Added|Fixed|Changed: <text>`.
The popup's **Changes** tab renders this file directly, so this is the only place to record releases.

## 4.10.3 - One archiver per tab
- Fixed: Opening the toolbar popup, or updating the extension, while a Voyage tab is still loading no longer starts a second archiver in that tab. Before, both copies could read the story at once, and a background window could open.

## 4.10.2 - Grant access goes away once granted
- Fixed: After you grant the archive folder (the "Grant access" button, needed again after a browser restart), the button goes away and the folder line says ready, in the toolbar popup and in the pill's drawer alike. Before, the drawer kept showing "Grant access" until you pressed F5 on the tab.
- Fixed: The folder line and the "Auto-Append paused" notice name the button by its real label, "Grant access".

## 4.10.1 - The pill keeps to the story column
- Fixed: A Turn pill you drop on the story column stays in the column when Voyage moves it. Opening or closing the options sidebar or the assistant's chat slides and narrows the column; the pill used to stay where it was and could cover the column's buttons. Now it slides along with the column, frame by frame, at the same place across its width. A pill dropped outside the column stays where you put it.
- Added: After every load of the archiver into a Voyage tab, a small badge in the bottom-left corner shows the version and the time it loaded, so you can see that a reload took. It lets clicks through and fades out after 25 seconds.

## 4.10 - Nothing lost on a re-read, no F5 after an update
- Fixed: Reading a turn again no longer swaps the saved turn for a poorer copy. In Voyage's history (the turns loaded with "Show Previous Turns") a turn shows without its skill-check roll, such as "(Conjuration Magic · Easy) Great Success", and sometimes without its updates or with paragraphs run together; the archiver used to take that as an edit and replace the turn. Now a re-read replaces a turn only when it brings words or updates the saved turn lacks.
- Fixed: After you update the extension, Voyage tabs that are already open get the archiver back by themselves: the old pill goes, the new one comes, without F5.

## 4.9 - Your tab does the work
- Fixed: Locking a story into Catalogue no longer opens background windows on the story you are playing. Your own tab loads the older turns the way "Show Previous Turns" does, without moving your view, and Game State comes from your tab too. Before, the background windows opened a second session of the game, and Voyage stopped sending replies to your tab until you pressed F5. Re-baseline and the catch-up after Voyage compacts another 50 turns work the same way.
- Fixed: Reading the story feed no longer freezes the page. On a long story every read took about 2 seconds, and more as the story grew; during a lock those freezes ran back to back until Voyage dropped the connection. A read of 86 turns now takes about 40 ms, which also makes everyday play on long stories smoother.
- Changed: The background window is only the fallback now: it opens when the story's tab is closed, busy with its own save, on another story, or cannot finish the job.

## 4.8 - Polish & pinned-pill fix
- Fixed: The on-page Turn pill no longer throws `V is not defined` when a save toast folds while its drawer is pinned open.
- Fixed: After the extension is updated or reloaded, Voyage tabs left open no longer throw "Extension context invalidated"; the old pill quietly removes itself (press F5 on the tab to get the new one).
- Fixed: Game State on alpha.voyage.io: the State Editor there loads late and opens on a sub-section (or, in a small window, on the sections list), so the archiver now waits for it and steps to the state root (All Sections or the "Game state" breadcrumb) before "Download JSON".
- Fixed: "Download JSON" capture takes only the state file; another script's download made at the same moment is skipped.
- Fixed: When the background Game State window fails, the error names the State Editor step that failed instead of "not captured passively".
- Fixed: A turn is no longer saved without its story text. After F5, alpha shows the newest turn's footer before its text arrives; the archiver now waits for the text, and a turn already saved without it gets its text back in story.md the next time it is read whole.
- Fixed: While Voyage writes a reply, the archiver no longer re-saves the same turns every second; it waits until the turn is finished.
- Fixed: Game State is taken from your own game tab after each finished turn: the archiver asks Voyage for the full state the same way the State Editor does, and nothing opens on screen. Before, Voyage sent the background window to its Home page while your tab was in the game, so Game State saved only right after F5.
- Fixed: Where the background Game State window is still needed (Voyage did not answer within 30 seconds), it opens after the turn is finished instead of while the reply is still being written, and if it fails it tries again after a minute (up to 3 times).
- Changed: Catalogue story cards keep the title on the left (long titles end in an ellipsis) and the status badges on the right.
- Changed: Turn stats sit in their own framed header with the saved range on the right; popup and drawer are 16px wider.
- Changed: Shorter "How to read it" labels, so no option is cut off in the popup.

## 4.7 - Foldable Quicksave & Catalogue cards
- Added: Every Quicksave card collapses cleanly to a slim header + live status badge (`vsdCollapsedCards`).
- Added: Catalogue story cards can collapse either the entire story card or the Turn stats breakdown (`Compaction wall`, `Full currently`, `Full preserved`).
- Fixed: Manual `Sync GST` on Catalogue cards always reports worker progress/errors visibly instead of silently swallowing failures.

## 4.6 - Archive Anchor & Zero-Loss Disk Re-Hydration
- Added: Root anchor ledger (`voyage_archiver_anchor.json`) synced automatically inside your Archive folder alongside deep depth-2 disk scanning (`archive-rehydrator.js`).
- Added: Reconnecting or granting your Archive folder after a browser restart, extension move, or profile switch automatically restores saved stories, custom names, gameState/conversation metadata, and baseline bounds (plus manual `Scan` button in Catalogue).
- Changed: Directory picker opens directly inside `Downloads` (`startIn: 'downloads'`), and nested story folders (e.g. `Lisandre/<saveId>_*`) resolve cleanly in place.

## 4.5 - Dedicated gamestate/ folder & State Editor capture fix
- Added: Moved Game State files (`state_latest.json`, `state_meta.json`, `gst-diff/`) into `<story>/gamestate/` with automatic migration of legacy root-level state files.
- Fixed: Removed stray conversation code inside `HTMLAnchorElement.prototype.click` in `page-hook.js`, added `dispatchEvent` download interception, and raised State Editor JSON timeout to 20s.
- Fixed: Dismiss Voyage's startup "Here's what happened so far" recap dialog cleanly before opening Settings -> Creator Tools -> State Editor, and log full `stateTrace` steps to the Log tab.

## 4.4 - In-page pill drawer UI
- Added: Clicking the draggable on-page Turn pill unfolds the full 4-tab Archiver UI inside a viewport-smart iframe drawer (closes on Escape, outside click, or re-clicking the pill).
- Fixed: Harvest visible turns on every wind-back step before Voyage's final compaction click prunes them, rescuing extra turns below the compaction ceiling.
- Changed: Turns in story.md now emit invisible viewer seam comments (vsd:player / vsd:response / vsd:updates) and rebuild all prior turns on Re-baseline.
- Changed: The Turn pill now appears quietly on any Voyage play page even before tracking in Catalogue.

## 4.3 - In-app changelog
- Added: Changes tab in the popup showing release history, read straight from this file.
- Fixed: Strip legacy `🙂︎` spacer glyph lines (and Windows-1252 `ðŸ™‚ï¸Ž` mojibake) from new and previously saved story.md / story.txt files.
- Changed: Now maintained as a standalone project with its own repository.
- Changed: Popup widened to 460px so all tabs fit.

## 4.2 - NPC Conversations lane
- Added: Open NPC chats are archived live to conversations/ (.jsonl + .md) before Voyage condenses them.
- Added: Edited or regenerated messages are kept as reversible conv-diff/ files.
- Added: Conversations card in Quicksave and CONV ON/OFF + Save Chat in Catalogue.

## 4.1 - Hygiene and OG theme
- Fixed: compaction-diff/ is only written for true compaction walls; bogus legacy files are cleaned up.
- Fixed: alpha.voyage.io prose and collapsed-footer noise no longer creates false turn diffs.
- Changed: OG Voyage slate and cerulean theme, with an optional Warm toggle.

## 4.0 - Parallel lanes and manual range
- Added: Game State saves in its own parallel lane so fast turns never wait on it.
- Added: Custom turn range extractor writing to manual/, gated behind a baseline scan.
- Fixed: False compaction wall on short campaigns; HUD highlight only when selected.

## 3.9 - Native Voyage look
- Changed: Popup and HUD restyled with Voyage smoked-glass tokens sampled from the live page.

## 3.8 - HUD drag and polish
- Fixed: HUD drag lag and position not saving.
- Fixed: Popup and picker layout issues found in a visual audit.

## 3.7 - Zones, statuses and folder move
- Added: Compaction wall / Full currently / Full preserved breakdown per story.
- Added: Pause, Rename, Delete, Missing status, and safe archive folder migration.
- Fixed: Wind-back now reliably reaches the earliest reachable turn.

## 3.6 - Catalogue
- Added: Quicksave vs. multi-story Catalogue with queued baselines and Lock All Open.

## 3.5 - Append-only archive
- Added: Untouched 1:1 turns.jsonl, byte-append story.md, and reversible turn-diff/.

## 3.0 to 3.4 - Foundations
- Added: Modular architecture, i18n, compaction-floor baselining, and offscreen folder host.
- Added: Live React state probe, draggable HUD, and compaction-diff/ ledger.

## 2.x - Early releases
- Added: Archive folder picker, 1:1 game state with gst-diff/, auto-append per story, Log tab.
