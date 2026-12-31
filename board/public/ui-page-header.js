// Every page's header, for the board pages and the hub's pages alike. It needs nothing else, since board/server.mjs
// renders each board page's <!--header {…}--> with it and hub/hub.mjs renders the hub's headers, each in a vm context.
(function () {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (size, paths) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const ARROW = icon(24, '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>');
  const REFRESH = icon(18, '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>');
  const GEAR = icon(18, '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>');
  const MOON = icon(16, '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>');
  // The logo's address, its ?v= the start of the file's SHA-1, so a browser fetches a replaced logo at once. hub/logo.test.mjs
  // holds every address of it to the file.
  const LOGO = '/_hub/kickflip.png?v=0c9302c3';
  // The headers' logo, docs/logo/skateboard.svg cropped as kickflip.png is, inline so sidebar.css can colour its arrows
  // by the state sidebar.js sets on <html>; with none they keep the drawing's orange. hub/logo.test.mjs holds it to the drawing.
  const HEADER_LOGO = '<svg class="logo" width="32" height="32" viewBox="112 112 656 656" aria-hidden="true">'
    + '<path fill="#581b30" d="M677.9 181.3C716.5 205.1 743.9 242.7 742.5 290.5C741.4 327.9 722.3 358.3 701 379.5L438.9 639.5C397.6 680.4 348.7 711.3 295.1 711.1C221.5 710.8 157.4 658 157.4 583.8Z"/>'
    + '<path fill="#d97757" d="M191.5 503.6L479.7 216.1C514.7 181.2 550.4 156.2 600.2 156C643.1 155.9 706.9 178.5 706.4 246.3C706 291.1 677.9 326.6 632.9 371.5L433.8 569.8C373.7 629.7 331.8 664 268.5 664.6C212.3 665.1 159.1 631.5 157.6 579.7C156.7 552.6 170.4 524.6 191.5 503.6Z"/>'
    + '<g fill="#141413"><ellipse cx="527" cy="264" rx="20.5" ry="19" transform="rotate(-20 527 264)"/><ellipse cx="586" cy="304" rx="20.5" ry="19" transform="rotate(-20 586 304)"/>'
    + '<ellipse cx="296" cy="503" rx="20.5" ry="19" transform="rotate(-20 296 503)"/><ellipse cx="355" cy="542" rx="20.5" ry="19" transform="rotate(-20 355 542)"/></g>'
    + '<g class="logo-arrows" fill="#f0ad54">'
    + '<path d="M327.1 153.2L318.8 148.3C313.2 144.9 309.5 139.1 309.7 132.2C310.2 119.4 322.6 113.4 333.2 116.1C359.4 123 390.3 134.7 415.3 146.6C422.1 149.9 425.4 156.1 425.1 163.5C424.9 168.8 422.7 173 419.2 177L367.7 237.2C363.6 242 358.4 245.2 351.8 244.8C342.6 244.2 336 237.7 335.2 228.4C334.9 224.9 335.9 222.1 337.4 219L347.7 198C293.9 206.5 248.7 230.9 214.5 265.9C181.9 299.2 162.1 342.4 160.9 383.6C160.7 391.3 161.2 399.4 162 407.1C163.2 418.4 153.7 425.8 144.8 425.8C137 425.8 129.9 420.6 127.6 412.6C124 399.8 121.7 382.6 122 369.2C123.2 320.2 143.9 270.3 187.8 227.3C227.8 188.1 277.2 164.9 327.1 153.2Z"/>'
    + '<path d="M556.3 722.5L567.2 730.8C572.8 735.1 575.6 739.8 575.6 747.5C575.5 759.5 562 767.8 547.9 762.6C522.9 753.3 494.2 739.3 471.2 725.5C466.6 722.7 463.1 717.7 462.7 712.2C462.5 707.7 463.2 703.6 466.2 699.9L514.4 641.9C518.4 637.1 522.7 633.6 529.4 633.3C539.5 633 548.2 641.7 547.8 651.3C547.6 656.6 544 662.4 542.6 665.4L537.1 677.7C586 669.6 631.5 646.1 664.4 613.8C693.2 585.6 719.1 542.9 717.4 493.4C717.1 482.3 715.8 479.2 715.6 471.9C715.4 462.1 725.4 455 733.4 455.2C741 455.4 748.3 460.3 750.8 467.1C755.7 480.4 757.9 494.8 758.3 508.7C759.7 563.2 733.2 614.8 691.8 653.3C647.8 694.2 596.2 713.4 556.3 722.5Z"/>'
    + '</g></svg>';
  const id = (v) => (v ? ` id="${esc(v)}"` : '');

  // Where the back arrow goes (docs/adr/2026-10-29-1639-a-questions-takes-show-inline.md): 'back', one step back in history, when
  // the page before was on this hub; else 'href', its backHref. A page a push opened, and one framed in the app, whose
  // history holds no page of the app to go back to, always take their backHref
  // ([the app makes no browser history](../../docs/adr/2026-12-30-1900-the-app-makes-no-browser-history.md)).
  function backStep({ pushed = false, framed = false, referrer = '', href, depth = 1 }) {
    if (pushed || framed) return 'href';
    let ref = null;
    try { ref = referrer ? new URL(referrer) : null; } catch { ref = null; }
    return ref && ref.origin === new URL(href).origin && ref.href !== href && depth > 1 ? 'back' : 'href';
  }

  // Runs in the page as the header's own script, so it uses nothing outside itself and step. The push mark lives in
  // sessionStorage, since prototype-switcher.js drops from=push (board/store.mjs pushUrl) from the URL; a reload keeps it.
  function wireBack(step) {
    const key = 'from-push:' + location.pathname;
    let pushed = new URLSearchParams(location.search).get('from') === 'push';
    try {
      if (pushed) sessionStorage.setItem(key, '1');
      else if (performance.getEntriesByType('navigation')[0]?.type === 'navigate') sessionStorage.removeItem(key);
      pushed = sessionStorage.getItem(key) === '1';
    } catch { /* no storage: only this load knows */ }
    const target = () => step({ pushed, framed: globalThis.top !== globalThis.self, referrer: document.referrer, href: location.href, depth: history.length });
    globalThis.PageBack = { pushed, target };
    document.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || !e.target.closest?.('a.back') || target() !== 'back') return;
      e.preventDefault();
      history.back();
    });
  }

  // lead is 'logo' (the kickflip, which toggles the sidebar, sidebar.js; logoHref, the hub's page, without it)
  // or 'back' (the arrow, which follows backStep, with backHref the work item or the board, after the logo). The controls (time and refresh) paint disabled with refresh spinning until the
  // page's script turns them on (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md). With controls
  // false, trail (HTML) takes their place; navAfter (HTML) goes after the controls. leadAttrs adds to or replaces the lead link's attributes, and level is the
  // title's heading level, for a header that isn't the page's own, such as the sidebar's (ui-sidebar.js). titleMenu (HTML) makes the
  // title the button that opens it, the board menu (app-header.js), and goes after the title and its moon. moon puts the
  // away moon right of the title, hidden until app-header.js renderStatus shows it (docs/adr/2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md).
  function header({ lead = 'logo', title = '', titleId, backHref = './', backLabel = 'Back to the board', backId,
    controls = true, trail = '', time = '…', moon = false, logoHref = '/_hub/', leadAttrs = {}, level = 1, navAfter = '', titleMenu = '' } = {}) {
    const attrs = (base) => Object.entries({ ...base, ...leadAttrs }).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    const logo = (cls = 'hub') => `<a class="${cls}" href="${esc(logoHref)}"${attrs({ 'aria-label': 'Boards' })}>${HEADER_LOGO}</a>`;
    const first = lead === 'back'
      ? `${logo('hub')}<a class="back" href="${esc(backHref)}"${id(backId)}${attrs({ 'aria-label': backLabel })}>${ARROW}</a>`
      : logo();
    const nav = controls ? `<nav class="nav">`
      + `<span class="refresh"><button class="ghost spinning" id="refresh" type="button" disabled aria-label="Refresh" title="Refresh">${REFRESH}</button><span class="muted" id="status">${esc(time)}</span></span>${navAfter}</nav>` : trail;
    const script = lead === 'back' ? `<script>(${wireBack})(${backStep});</script>` : '';
    const h = `h${[1, 2, 3, 4, 5, 6].includes(level) ? level : 1}`;
    const away = moon ? `<span class="away-moon" role="img" aria-label="Away" aria-hidden="true">${MOON}</span>` : '';
    const named = titleMenu ? `<button type="button" class="title-menu" id="boardMenuOpen" aria-haspopup="menu" aria-expanded="false" aria-controls="boardMenu">${esc(title)}</button>` : esc(title);
    return `<header class="top"><div class="brand">${first}<${h}${id(titleId)}>${named}</${h}>${away}${titleMenu}</div>${nav}</header>${script}`;
  }

  Object.assign(globalThis.BoardUI ||= {}, { header, GEAR, LOGO });
})();
