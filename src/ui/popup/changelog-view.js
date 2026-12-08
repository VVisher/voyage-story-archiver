// Popup "Changes" tab renderer (DOM only; no innerHTML, no inline styles).
(() => {
  'use strict';

  const KIND_LABEL_KEYS = { added: 'changesKindAdded', fixed: 'changesKindFixed', changed: 'changesKindChanged' };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function buildRelease(rel) {
    const t = globalThis.VSD.i18n.t;
    const card = el('article', rel.latest ? 'cl-card cl-card--latest' : 'cl-card');
    const head = el('div', 'cl-head');
    head.append(el('span', 'cl-ver', `v${rel.version}`), el('span', 'cl-title', rel.title));
    if (rel.latest) head.append(el('span', 'cat-badge cat-badge--ready', t('changesLatestBadge')));
    const list = el('div', 'cl-items');
    for (const it of rel.items) {
      const row = el('div', 'cl-item');
      row.append(el('span', `cl-tag cl-tag--${it.kind}`, t(KIND_LABEL_KEYS[it.kind])), el('span', 'cl-text', it.text));
      list.append(row);
    }
    card.append(head, list);
    return card;
  }

  function render(listHost, subheadEl) {
    const V = globalThis.VSD;
    subheadEl.textContent = V.i18n.t('changesSubhead', V.VERSION);
    listHost.replaceChildren(...V.changelogData.RELEASES.map(buildRelease));
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.changelogView = { render };
})();
