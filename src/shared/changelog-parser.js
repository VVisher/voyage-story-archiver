// Pure parser: CHANGELOG.md -> [{ version, title, latest, items: [{ kind, text }] }]. Single source of truth for release notes.
(() => {
  'use strict';

  const HEADING_RE = /^##\s+(\S+)(?:\s+-\s+(.+))?$/;
  const ITEM_RE = /^-\s+(Added|Fixed|Changed):\s+(.+)$/;

  function parseChangelog(markdown) {
    const releases = [];
    for (const raw of String(markdown || '').split(/\r?\n/)) {
      const line = raw.trim();
      const head = line.match(HEADING_RE);
      if (head) {
        releases.push({ version: head[1], title: head[2] || '', latest: releases.length === 0, items: [] });
        continue;
      }
      const item = line.match(ITEM_RE);
      if (item && releases.length > 0) {
        releases[releases.length - 1].items.push({ kind: item[1].toLowerCase(), text: item[2] });
      }
    }
    return releases;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.changelogParser = { parseChangelog };
  if (typeof module !== 'undefined') module.exports = globalThis.VSD.changelogParser;
})();
