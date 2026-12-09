// Pure comparison of two page reads of the same turn. A turn read again from the history feed can show less than the
// read made while it was live: Voyage leaves the skill-check roll out there, a footer drawer may be collapsed,
// paragraphs come joined and reaction glyphs come and go. Such a read is the same turn seen less, not an edit.
(() => {
  'use strict';

  const wordsOf = (text) => String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

  function streamOf(clean) {
    const input = clean.playerInput ? `${clean.playerInput.actor} ${clean.playerInput.text}` : '';
    return wordsOf(`${input} ${clean.narrative || ''}`);
  }

  /** True when every word of `part` appears in `whole`, in the same order. */
  function isSubsequence(part, whole) {
    let i = 0;
    for (const word of whole) if (i < part.length && word === part[i]) i += 1;
    return i === part.length;
  }

  /** How a new read of a turn relates to the kept one, both from formatters.cleanTurn: 'same' (the same words and
   *  updates, any layout), 'lesser' (it lacks words or updates the kept read has, and adds none) or 'changed'. */
  function rereadKind(keptClean, newClean) {
    const keptUpdates = keptClean.updates || [];
    const newUpdates = newClean.updates || [];
    if (!newUpdates.every((u) => keptUpdates.includes(u))) return 'changed';
    const kept = streamOf(keptClean);
    const seen = streamOf(newClean);
    if (!isSubsequence(seen, kept)) return 'changed';
    return seen.length === kept.length && newUpdates.length === keptUpdates.length ? 'same' : 'lesser';
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.turnReread = { rereadKind };
})();
