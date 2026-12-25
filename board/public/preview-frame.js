// docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md
// The board server adds this to each HTML page of the site's own public/ (a visual, a hand-written page), which runs in
// an opaque origin, so the reader sheet framing it (app-reader.js framedPage) can't read its title or its scroll, or see
// its link taps. It sends them: {kickflip: 'page', title} once loaded, {kickflip: 'page-scroll', top} as it scrolls, and
// {kickflip: 'page-link', href} for a plain tap on a link that would open in this frame, but for one to a place on this
// page, whose opening the sheet decides. The sheet's {kickflip: 'page-return', top} scrolls it back to where it was read
// (docs/adr/2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md). Alone, the page is left as it is. A
// pull down at the page's top goes to the sheet too (pull-relay.js, inlined ahead of this).
(function () {
  if (parent === window) return;
  const send = (message) => parent.postMessage(message, '*');
  pullRelay(document, send);
  addEventListener('load', () => send({ kickflip: 'page', title: document.title }));
  // The scroll the page is on its way back to, tried again as it draws the rest of itself, until it is long enough or
  // the reader moves; the scrolls on the way aren't sent.
  let back = null;
  const goBack = () => {
    if (back === null) return;
    scrollTo({ top: back, behavior: 'instant' });
    if (scrollY >= back - 1) back = null;
  };
  const grows = new ResizeObserver(goBack);
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.kickflip !== 'page-return') return;
    back = e.data.top;
    for (const el of [document.documentElement, document.body]) grows.observe(el);
    goBack();
  });
  for (const type of ['pointerdown', 'wheel', 'keydown']) addEventListener(type, () => { back = null; }, { capture: true, passive: true });
  addEventListener('scroll', () => { if (back === null) send({ kickflip: 'page-scroll', top: scrollY }); }, { passive: true });
  addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href]');
    if (!a || a.hasAttribute('download') || !['', '_self', '_top', '_parent'].includes(a.target)) return;
    const [to, hash] = a.href.split('#');
    if (hash !== undefined && to === location.href.split('#')[0]) return;
    e.preventDefault();
    send({ kickflip: 'page-link', href: a.href });
  });
})();
