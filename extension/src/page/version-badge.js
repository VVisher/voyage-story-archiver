// A small badge in the page's bottom-left corner on every load of the archiver into a tab: the loaded version and the
// time it loaded, so a reload shows that it took. Clicks go through it; content.css fades it out over 25 s and the
// badge leaves the page when its animation ends.
(() => {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');

  function show() {
    const V = globalThis.VSD;
    const old = document.getElementById(V.VERSION_BADGE_ID);
    if (old) old.remove(); // a copy from before an update re-attached the archiver
    const now = new Date();
    const el = document.createElement('div');
    el.id = V.VERSION_BADGE_ID;
    el.className = 'vsd-version-badge';
    el.textContent = `Story Archiver v${chrome.runtime.getManifest().version} · `
      + `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    el.addEventListener('animationend', () => el.remove());
    (document.documentElement || document.body).appendChild(el);
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.versionBadge = { show };
})();
