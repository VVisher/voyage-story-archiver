// Modular localization dictionary and `t(key, ...args)` resolver.
// Every user-facing label, status message, toast, and diagnostic warning lives here.
(() => {
  'use strict';

  const LOCALES = {
    en: {
      popupTitle: 'Voyage Story Archiver',
      popupTabExport: 'Quicksave',
      popupTabCatalogue: 'Catalogue',
      popupTabCatalogueCount: (n) => (n > 0 ? `Catalogue (${n})` : 'Catalogue'),
      popupTabLog: 'Log',
      popupTabChanges: 'Changes',
      changesHeading: 'Release History',
      changesSubhead: (ver) => `Build v${ver} · Local-first Voyage archive engine`,
      changesLatestBadge: 'Latest',
      changesKindAdded: 'Added',
      changesKindFixed: 'Fixed',
      changesKindChanged: 'Changed',
      themeToggleVoyage: 'OG',
      themeToggleEmber: 'Warm',
      themeToggleTooltip: 'Switch colour theme: OG Voyage Slate vs. Warm Ember',

      popupSectionStory: 'Story Target & Delivery',
      popupSectionTurns: 'Story Prose (Full Baseline & Save)',
      popupSectionRange: 'Custom Turn Range (→ /manual/)',
      popupSectionState: 'Game State (1:1 + gst-diff/)',
      popupSectionConv: 'NPC Conversations (1:1 → conversations/)',
      popupSectionSave: 'Save to',
      popupTarget: 'Open story page',
      popupMode: 'How to read it',
      popupTrackSave: 'Also lock into Catalogue (parallel auto-write)',
      popupFrom: 'From turn',
      popupTo: 'To turn',
      popupHint: 'Winds back to the earliest reachable turn and saves the full story + compacted summaries.',
      rangeBadgeLocked: 'Scan baseline first',
      rangeBadgeScanning: 'Scanning…',
      rangeBadgeBounds: (min, max) => `Valid: ${min}–${max}`,
      rangeGateHint: 'Run a baseline scan first to discover the earliest reachable turn before exporting a custom turn range.',
      rangeGateScanning: 'Scanning earliest reachable turn in minimized window…',
      rangeScanBaselineBtn: 'Scan Baseline Limit Now',
      rangeSourceLabel: 'Extract turns from',
      rangeSourceArchive: (min, max, count) => `Saved Archive on disk (Turns ${min}–${max} · ${count} saved)`,
      rangeSourceArchiveEmpty: 'Saved Archive on disk (no turns saved yet)',
      rangeSourceLive: (min, max) => `Live Voyage page (Turns ${min}–${max} reachable)`,
      rangeHintUnlocked: 'Writes standalone .md/.json/.txt files into /manual/ without modifying story.md or turns.jsonl.',
      rangeSelectCompactedBtn: (from, to) => `Select Compacted (${from}–${to})`,
      rangeSaveManualBtn: 'Save Range to /manual/',
      rangeRequiredError: 'Enter at least a "From turn" number for a custom range extract.',
      rangeNeedsBaselineError: 'Run the baseline scan first so available turn bounds are verified.',
      rangeOutOfBounds: (from, to, src, min, max) => `Turns ${from}–${to} are outside available ${src} bounds (${min}–${max}).`,
      manualNoSavedTurns: 'No saved turns found in this story archive yet — run Save Full Story / Baseline first.',
      manualExtractSummary: (count, from, to, relDir) => `Extracted ${count} turns (${from}–${to}) → ${relDir}`,
      baselineScanDone: (min, max) => `Baseline limit verified: Turns ${min}–${max} reachable.`,
      popupIncludeState: 'Auto-save Game State in parallel lane',
      popupStateHint: 'Runs independently in parallel so rapid turns or Continue never wait on state diffs.',
      popupSaveStateNow: 'Save Game State Now',
      popupStateMetaIdle: 'Parallel lane',
      popupStateMetaSaved: (turn, uuid, diffs) => `t${turn ?? '?'} [${String(uuid || '').slice(0, 8)}]${diffs ? ` · ${diffs} diff${diffs === 1 ? '' : 's'}` : ''}`,
      popupConvHint: 'Streams open NPC chat turns live before Voyage condenses them.',
      popupIncludeConv: 'Auto-save open NPC Conversations in parallel lane',
      popupSaveConvNow: 'Save Active Chat Now',
      convBadgeNone: 'No chat open',
      convBadgeLive: (npc, n) => `${npc} · ${n} msg${n === 1 ? '' : 's'}`,
      convNoneOpen: 'Open an NPC conversation modal on this story page first.',
      convNoMessages: 'No messages inside the open conversation modal yet.',
      convUnknownNpc: 'Conversation',
      convUnknownPlayer: 'Player',
      popupFormat: 'Format',
      popupFolderName: 'Folder name (inside Downloads)',
      modeAuto: 'Auto (this page if ready, else minimized window)',
      modePassive: 'Locked page, no clicking (safe)',
      modeInteractive: 'Locked page, click through if needed',
      modeWindow: 'Separate minimized window (full wind-back)',
      formatBoth: 'Markdown + JSON (.md + .json)',
      formatMd: 'Markdown (.md)',
      formatJson: 'Clean JSON (.json)',
      formatTxt: 'Plain text (.txt)',
      destArchive: 'Archive folder on disk',
      destFolder: 'Subfolder in Downloads',
      destStory: 'Per-story folder in Downloads',
      destRoot: 'Downloads root folder',
      destAsk: 'Save As… (ask every time)',
      destHint: 'Downloads options stay inside your browser Downloads folder. Use "Chosen folder on disk" to archive anywhere.',
      popupSave: 'Save Full Story / Baseline',
      popupFirstTurn: 'Earliest Turn',
      chooseArchiveBtn: 'Change…',
      grantArchiveBtn: 'Grant access',
      logCopy: 'Copy',
      logClear: 'Clear',
      logCountLabel: (n) => `${n} event${n === 1 ? '' : 's'}`,
      loadingSessions: 'Scanning Voyage tabs…',
      noSessionsOption: '(no story page found)',
      noSessions: 'No Voyage story page found. Open a story on voyage.io.',
      notAttached: 'cannot attach',
      unknownCharacter: 'unknown character',
      reloadTabOption: (title) => `⟳ Reload this tab first: ${title}`,
      reloadTabsBanner: 'Some Voyage tabs were open before the extension updated. Reload them (F5), then reopen this popup.',
      needsReload: 'Extension permissions updated: click Reload on this extension in chrome://extensions first.',
      injectFailed: (msg) => `Could not attach to this page: ${msg}`,
      notVoyagePage: 'Open a voyage.io story page first.',
      notVoyageUrl: 'This tab is not on voyage.io.',
      lockMissing: 'This page is not locked on a story.',
      pageChanged: 'The locked page changed while exporting; nothing was saved.',
      archiveNoneSelected: 'No folder chosen yet — click "Choose folder…".',
      archiveReady: (name) => `Folder: ${name} (ready)`,
      archiveNeedsGrant: (name) => `Folder: ${name} — click "Grant folder access" after browser restart`,
      archiveMissingError: 'Choose an archive folder first (click "Choose folder…"), or select a Downloads option.',
      archivePermissionDenied: 'Folder write permission was not granted.',
      archiveRegrantToast: 'Voyage Auto-Append paused: open the extension and click "Grant folder access".',
      pickerTitle: 'Choose Voyage Archive Folder',
      pickerDesc: 'Pick any folder on any drive (except protected OS roots like Downloads itself — create a subfolder inside Downloads or on another drive). Each tracked saveId gets its own subfolder with 1:1 turns.jsonl, story.md, compacted summaries, state_latest.json, and diffs.',
      pickerMigrateTitle: 'Change or Move Archive Folder',
      pickerMigrateDesc: 'Choose how existing story archives should be handled when switching to a new folder:',
      pickerMigrateWarn: (folder, stories, turns, rescued) => `⚠️ Compaction Risk: "${folder}" currently holds ${stories} tracked stor${stories === 1 ? 'y' : 'ies'} (${turns} preserved turns${rescued > 0 ? `, including ${rescued} already wiped behind Voyage's compaction wall` : ''}). Voyage permanently compacts older turns — switching folders without moving existing files risks splitting or losing earlier history.`,
      pickerMigrateMoveOpt: 'Move existing story folders to the new folder (Recommended)',
      pickerMigrateCopyOpt: 'Copy existing story folders to the new folder (Keep old backup)',
      pickerMigrateEmptyOpt: 'Switch folder without moving (Old files stay behind — shows Missing)',
      pickerWorkingBtn: 'Moving story archives…',
      pickerChoose: 'Select folder…',
      pickerGrantTitle: 'Grant Archive Folder Write Access',
      pickerGrantDesc: (name) => `Browser restarted or reset write access for "${name}". Click below to re-authorize read/write access for this session.`,
      pickerGrantBtn: (name) => `Grant write access to "${name}"`,
      pickerCancel: 'Cancel',
      pickerUnsupported: 'Directory picker is not supported in this browser.',
      pickerSaved: (name) => `Selected "${name}". Closing…`,
      catalogueEmpty: 'No stories locked in Catalogue yet. Lock one or more open story pages above — each story runs an initial baseline load and auto-appends new turns & diffs in parallel.',
      catalogueFolderHeading: 'Archive Folder',
      catalogueMoveFolderBtn: 'Move / Change…',
      catalogueScanBtn: 'Scan',
      catalogueRehydratedLog: (n, folder) => `Reconnected ${n} stor${n === 1 ? 'y' : 'ies'} from "${folder}"`,
      catalogueOpenSection: 'Open Story Pages',
      catalogueTrackedSection: 'Catalogue Trackers',
      catalogueAllOpenLocked: 'All currently open story pages are locked in Catalogue.',
      catalogueNoOpenPages: 'No open voyage.io story tabs detected right now.',
      catalogueLockOneBtn: '+ Lock & Load',
      catalogueLockAllBtn: (n) => `Lock All Open (${n})`,
      catalogueFocusTabBtn: 'Focus',
      catalogueOpenUrlBtn: 'Open',
      catalogueLiveTabPill: '● Live tab',
      catalogueClosedTabPill: '○ Tab closed',
      catalogueTargetTrackedTag: (label, customTitle) => (customTitle && !label.startsWith(customTitle) ? `★ ${customTitle} · ${label}` : `★ ${label}`),
      cataloguePauseBtn: 'Pause',
      catalogueResumeBtn: 'Resume',
      catalogueRenameBtn: 'Rename',
      catalogueRenameSaveBtn: 'Save',
      catalogueRenameCancelBtn: 'Cancel',
      catalogueRenamePlaceholder: 'Story / character name…',
      catalogueDeleteBtn: 'Delete',
      catalogueDeletePrompt: 'Remove tracker only, or also delete its archive files on disk?',
      catalogueDeleteKeepFilesBtn: 'Untrack only',
      catalogueDeleteWithFilesBtn: 'Delete + Files',
      catalogueRecoverBtn: 'Move here from old folder',
      catalogueBaselineBtn: 'Re-baseline',
      catalogueStatusPending: 'Pending',
      catalogueStatusQueued: 'Queued…',
      catalogueStatusRunning: 'Baselining…',
      catalogueStatusFailed: 'Failed',
      catalogueStatusIncomplete: 'Incomplete',
      catalogueStatusPaused: 'Paused',
      catalogueStatusMissing: 'Missing',
      catalogueStatusReady: 'Active',
      catalogueZoneWallLabel: 'Compaction wall',
      catalogueZoneWallNone: 'None (uncompacted)',
      catalogueZoneWallSpan: (through, blocks) => `1–${through}${blocks ? ` (${blocks} summar${blocks === 1 ? 'y' : 'ies'})` : ''}`,
      catalogueZoneLiveLabel: 'Full currently',
      catalogueZoneLiveNone: 'Awaiting baseline…',
      catalogueZoneLiveSpan: (first, last, count) => `${first}–${last} (${count} live)`,
      catalogueZonePreservedLabel: 'Full preserved',
      catalogueZonePreservedNone: 'No turns saved yet',
      catalogueZonePreservedSpan: (first, last, total, rescued) => `${first}–${last} (${total} saved${rescued > 0 ? ` · +${rescued} rescued` : ''})`,
      catalogueStatsToggle: (first, last, total) => (total ? `Stats · ${first ?? '?'}–${last ?? '?'} (${total})` : 'Turn stats'),
      hudFoldTooltip: 'Collapse / expand',
      catalogueStateMetaLine: (item) => (item.lastStateUuid ? `Game State: t${item.lastStateTurn ?? '?'} [${item.lastStateUuid.slice(0, 8)}]` : 'Game State: not saved yet'),
      catalogueGstLabel: 'Game State',
      catalogueGstSynced: (turn, uuid8, diffs) => `t${turn ?? '?'} [${uuid8}]${diffs > 0 ? ` · ${diffs} diff${diffs === 1 ? '' : 's'}` : ''}`,
      catalogueGstPending: 'Not saved yet',
      catalogueGstSyncing: 'Syncing…',
      catalogueGstPaused: 'Off',
      catalogueGstToggleOn: 'GST ON',
      catalogueGstToggleOff: 'GST OFF',
      catalogueGstSyncNowBtn: 'Sync GST',
      catalogueConvLabel: 'Conversations',
      catalogueConvToggleOn: 'CONV ON',
      catalogueConvToggleOff: 'CONV OFF',
      catalogueConvSyncNowBtn: 'Save Chat',
      catalogueConvPaused: 'Off',
      catalogueConvPending: 'Watching chats',
      catalogueConvLive: (npc, msgs, n) => `${npc}: ${msgs} msg${msgs === 1 ? '' : 's'}${n > 1 ? ` (${n} chats)` : ''}`,
      catalogueConvSavedCount: (n) => `${n} chat${n === 1 ? '' : 's'} archived`,
      destCatalogueSwitchWarn: 'Note: Active Catalogue trackers always write to your Archive Folder on disk so compacted turns are never split. Use "Change / Move Folder…" in Catalogue to relocate archives.',
      catalogueRowMeta: (item) => {
        const turns = item.totalTurns ? `Turns ${item.firstTurn ?? '?'}–${item.lastTurn ?? '?'} (${item.totalTurns})` : 'Awaiting initial baseline';
        const comp = item.compactedThroughTurn ? ` · Compacted ≤t${item.compactedThroughTurn}` : '';
        const st = item.lastStateUuid ? ` · State t${item.lastStateTurn ?? '?'} [${item.lastStateUuid.slice(0, 8)}]` : '';
        return `${turns}${comp}${st}`;
      },
      logEmpty: 'No log entries yet.',
      logCopied: 'Log copied.',
      sessionLabel: (s) => {
        if (s.kind === 'world-save') {
          const turn = `Turn ${s.latestTurn ?? '?'}`;
          if (s.scene) return s.character ? `${s.character} · ${s.scene} - ${turn}` : `${s.scene} - ${turn}`;
          return `${s.character || 'Story'} · ${turn} · #${s.saveId || '?'}`;
        }
        return `${s.title} · ${s.latestTurn ?? '?'} turns · adventure`;
      },
      badNumber: 'Turn numbers must be whole numbers ≥ 0 (0 = opening).',
      badOrder: '"From" must not be greater than "To".',
      emptyRange: (from, to, min, max, source) => `No turns in ${from}-${to}. Available from ${source}: ${min}-${max} (earlier turns may be compacted).`,
      notAdventure: 'Open an adventure play page (/adventure/<id>/…/play) first.',
      timeout: 'Timed out waiting for the page.',
      bgTimeout: (what) => `Timed out waiting for ${what}.`,
      downloadInterrupted: 'The download was interrupted.',
      downloadFallbackRoot: (folder, err) => `Could not save into "${folder}" (${err}); saved directly in Downloads instead.`,
      saveCancelled: 'Save cancelled.',
      started: 'Working — watch the progress bar in the bottom-right corner.',
      bgStarted: 'Running in a minimized window — watch the progress bar on your story tab.',
      baselineStarted: (saveId) => `Initial baseline started for save #${saveId} in a minimized window…`,
      working: 'Collecting story turns…',
      progressOpening: 'Opening minimized worker window…',
      progressLoadingPage: 'Waiting for story page to load…',
      progressWaiting: 'Waiting for initial story data…',
      progressState: 'Reading pristine game state…',
      progressWindback: (current, target, pct) => `Winding back to compaction floor: turn ${current} → ${target} (${pct}%)`,
      progressSaving: 'Writing files to archive…',
      elapsedFormat: (mins, secsPad) => `${mins}:${secsPad}`,
      progressLine: (text, elapsed) => `${text} · ${elapsed}`,
      done: (n, compNote) => `Saved ${n} turns${compNote}.`,
      stateDownloadDone: (turn) => `Saved pristine Game State (Turn ${turn}).`,
      stateArchiveSummary: (r) => {
        if (!r || !r.stateResult) return 'Game State synced';
        const st = r.stateResult;
        if (st.outcome === 'initial') return `Game State t${st.turn} saved [${st.stateUuid.slice(0, 8)}]`;
        if (st.outcome === 'diffed') return `Game State updated (+${st.changeCount} diff → t${st.turn})`;
        return `Game State verified (t${st.turn}, unchanged)`;
      },
      convDownloadDone: (npc, n) => `Saved conversation with ${npc} (${n} msg${n === 1 ? '' : 's'}).`,
      convArchiveSummary: (r) => `Conv ${r.npcName || 'NPC'}: ${r.totalMessages || 0} msgs${r.addedCount ? ` (+${r.addedCount})` : ''}${r.editedCount ? ` (+${r.editedCount} diff)` : ''}`,
      compactedSuffix: (floor, sumCount) => ` (compaction floor t${floor}, ${sumCount} summary block${sumCount === 1 ? '' : 's'} saved)`,
      partial: (n, e) => `Saved ${n} of ${e} turns — incomplete (see diagnostics).`,
      savedTo: (summary, path) => `${summary} → ${path}`,
      failed: (msg) => `Could not save story: ${msg}`,
      archiveSummary: (r) => {
        const span = r.firstTurn !== null ? `${r.firstTurn}–${r.lastTurn}` : '0';
        const delta = r.addedTurns ? ` (+${r.addedTurns} appended)` : '';
        const tDiff = r.diffedTurns ? ` (+${r.diffedTurns} turn diff)` : '';
        const comp = r.compactedCount ? ` · ${r.compactedCount} compacted block${r.compactedCount === 1 ? '' : 's'}` : '';
        const compDelta = r.compactionEventsCount ? ` (+${r.compactionEventsCount} compaction diff)` : '';
        let st = '';
        if (r.stateResult) {
          if (r.stateResult.outcome === 'initial') st = ` · State t${r.stateResult.turn} [${r.stateResult.stateUuid.slice(0, 8)}]`;
          else if (r.stateResult.outcome === 'diffed') st = ` · Diff +${r.stateResult.changeCount} → t${r.stateResult.turn}`;
          else st = ' · State unchanged';
        }
        return `Archived ${r.totalTurns} turns (${span})${delta}${tDiff}${comp}${compDelta}${st}`;
      },
      hudGripSymbol: '⋮⋮',
      hudDrawerTitle: 'Voyage Story Archiver',
      hudTooltip: 'Drag to move anywhere · Click to open Archiver UI',
      hudStripeIdle: (turn, hasState) => {
        if (turn === null || turn === undefined) return 'Archiver';
        return `Turn ${turn}${hasState ? ' · GST' : ''}`;
      },
      hudExpandedIdle: (turn, hasState, stateTurn) => {
        if (turn === null || turn === undefined) return 'Catalogue locked · Waiting for baseline';
        const gstPart = hasState ? ` · GST t${stateTurn ?? turn}` : '';
        return `Synced Turn ${turn}${gstPart}`;
      },
      hudSaveUpdateLine: (r) => {
        const parts = [];
        if (r.addedTurns > 0) {
          parts.push(r.addedTurns === 1
            ? `Turn ${r.lastTurn} appended (+1)`
            : `Turns ${r.firstTurn}–${r.lastTurn} saved (+${r.addedTurns})`);
        }
        if (r.diffedTurns > 0) {
          parts.push(`+${r.diffedTurns} Turn diff saved`);
        }
        if (r.stateResult && r.stateResult.outcome === 'initial') {
          parts.push(`Game State saved (t${r.stateResult.turn})`);
        } else if (r.stateResult && r.stateResult.outcome === 'diffed') {
          parts.push(`Game State updated (+${r.stateResult.changeCount} diff → t${r.stateResult.turn})`);
        }
        if (r.conversationOnly) {
          if (r.summarySaved && !r.addedCount) return `${r.npcName || 'Chat'}: Summary saved`;
          return `${r.npcName || 'Chat'}: ${r.addedCount ? `+${r.addedCount} msg saved` : `${r.totalMessages || 0} msgs verified`}`;
        }
        if (r.compactionEventsCount > 0) {
          parts.push(`+${r.compactionEventsCount} Compaction archived`);
        }
        if (parts.length === 0) {
          return `Archive verified (Turn ${r.lastTurn ?? '?'})`;
        }
        return parts.join(' · ');
      },
      hudWatchdogStopped: 'Progress timed out; HUD folded back to idle stripe.',
      supplementNote: (span) => `Turns ${span} were outside state.turnData and read from the play feed.`,
      compactionDetectedNote: (earliestTurn, summarySpan) => `Voyage compacted earlier turns (${summarySpan}); full turn logs start at Turn ${earliestTurn}.`,
      passiveGap: (floor, until) => `Turns ${floor}-${until} are not loaded on this page. Use Auto or Separate window to wind back.`,
      passiveNoState: 'Game state was not captured passively on this tab (reload once or use Auto/Window mode).',
      legacyHookWarning: 'Page answered with an older extension version — reload the tab (F5).',

      mdDefaultTitle: 'Voyage Story',
      mdHeaderTurns: (first, last, count) => `- **Turns:** ${first}–${last} (${count} full turns)`,
      mdHeaderCompacted: (through, blocks) => `- **Compacted History:** Turns 1–${through} (${blocks} summary block${blocks === 1 ? '' : 's'})`,
      mdHeaderExported: (iso) => `- **Exported:** ${iso}`,
      mdHeaderSource: (url) => `- **Source:** ${url}`,
      mdCompactedSectionTitle: '## Compacted Earlier Story (Voyage Summaries)',
      mdCompactedRolledUpTag: (into) => ` *(also rolled up into ${into})*`,
      mdCompactedRevisionHeading: (title, revNum, hash, atTurn) => `### ${title} — Archived Revision #${revNum} (\`${hash}\`${atTurn !== null && atTurn !== undefined ? `, at t${atTurn}` : ''})`,
      mdTurnHeading: (n) => `## Turn ${n}`,
      txtCompactedHeader: '=== Compacted Earlier Story (Voyage Summaries) ===',
      txtTurnHeading: (n) => `=== Turn ${n} ===`
    }
  };

  let activeLocale = (globalThis.VSD && globalThis.VSD.DEFAULT_LOCALE) || 'en';

  function setLocale(localeCode) {
    if (LOCALES[localeCode]) activeLocale = localeCode;
  }

  function t(key, ...args) {
    const table = LOCALES[activeLocale] || LOCALES.en;
    const entry = key in table ? table[key] : LOCALES.en[key];
    if (typeof entry === 'function') return entry(...args);
    if (typeof entry === 'string') return entry;
    return `[${key}]`;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.i18n = { LOCALES, t, setLocale, getLocale: () => activeLocale };
})();
