/* Nonblocking motion only on view changes, not on every record/search update. */
(() => {
  'use strict';
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const timers = new WeakMap();
  function play(el, cls) {
    if (!el || media.matches) return;
    clearTimeout(timers.get(el));
    el.classList.remove(cls);
    requestAnimationFrame(() => {
      if (!el.isConnected || media.matches) return;
      el.classList.add(cls);
      timers.set(el, setTimeout(() => el.classList.remove(cls), 280));
    });
  }
  let current = null;
  const factory = document.getElementById('app');
  const stage = document.getElementById('stage');
  function update() {
    const active = document.querySelector('.view.is-active');
    const nav = factory?.querySelector('h1')?.textContent?.trim() || '';
    const key = active ? active.id : nav;
    if (key && key !== current) {
      current = key;
      // Animate heading rather than wrapping the whole page (fixed modals stay fixed).
      play(active?.querySelector('.view-head') || factory?.querySelector('h1'), 'r43-view-enter');
    }
  }
  let scheduled = false;
  const queue = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; update(); }); } };
  if (stage || factory) new MutationObserver(queue).observe(stage || factory, {childList:true,subtree:true,attributes:true,attributeFilter:['class']});
  new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      const selector = '.myraa-confirm,[role="dialog"],dialog[open],.modalback > form,.modalback > .modal';
      const dialog = node.matches(selector) ? node : node.querySelector(selector);
      if (dialog) play(dialog, 'r43-dialog-enter');
    }
  }).observe(document.body, {childList:true,subtree:true});
  update();
})();
