// The app shell's router (docs/adr/2026-10-29-2005-one-app-for-the-whole-hub.md): every URL on the hub names a view, and a view
// names its URL, so a push link, a reload and a shared link all land on the same view. viewOf and urlOf are pure;
// ui.test.mjs runs them in node:vm. listen() catches clicks on links to a view the shell mounts, and replace() writes the
// URL of the view shown, in the app's one history entry
// ([the app makes no browser history](../../docs/adr/2026-12-30-1900-the-app-makes-no-browser-history.md)).
// A view is {kind, …}:
//   start                       `/`, which the shell turns into the last board
//   board {route, hash}         /<route>/, hash such as #selectedCard=<key>, #show=<box>,… or the older #item=<key>&reply
//   settings {route}            /<route>/settings.html, a request to open the modal over that board
//   questions {route, id}       /<route>/questions.html#<id>, the old Waiting on you page's links, which the shell
//                               turns into the board (shell.js go; docs/adr/2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md)
//   notes {route, item}         /<route>/notes.html?item=<key>, and plan.html, which the shell turns into the board with
//                               that task's notes in its reader sheet (shell.js go)
//   hub {hash}                  /_hub/ with a settings modal named by hash; legacy /_hub/settings opens the same modals
//                               ([hub settings open as modals](docs/adr/2026-11-01-1221-hub-settings-open-as-modals.md)),
//                               and the old Polling page, /_hub/settings/polling, opens Overnight work
//   frame {route, url}          any other page under a route, a folder or an .html file: other sites and every other
//                               board page, shown in a frame, but a board's card page (isCardPage) opens in its sheet
// Any other URL, such as an image or another origin, is no view (null) and loads as itself.
// A push's from=push mark (addressOf) is no part of the view, so a push link reads as the view its page shows.
globalThis.AppRouter = (function () {
  // The kinds the shell mounts in place; a link to any other kind loads its page.
  const MOUNTED = new Set(['board', 'settings', 'questions', 'notes', 'hub', 'frame']);
  // A page's path under its route. hub/shell.mjs pageOf takes the same rule, so the hub answers a page load of every view
  // this mounts with the shell; hub/shell.test.mjs checks the two agree.
  const isPagePath = (rest) => rest === '' || rest.endsWith('/') || /\.html?$/.test(rest);

  // href against base; boards, the set of board routes. null for another origin.
  function viewOf(href, { boards = new Set(), base = globalThis.location?.href } = {}) {
    let u;
    try { u = new URL(href, base); } catch { return null; }
    if (base && u.origin !== new URL(base).origin) return null;
    const p = u.pathname;
    if (p === '/') return { kind: 'start' };
    if (['/_hub/', '/_hub/settings', '/_hub/settings/polling'].includes(p)) {
      const hash = p === '/_hub/settings/polling' ? '#nightly' : u.hash || (p === '/_hub/settings' ? '#notifications' : '');
      return { kind: 'hub', ...(hash ? { hash } : {}) };
    }
    const m = /^\/([^/]+)\/(.*)$/.exec(p);
    let route = null;
    try { route = m && decodeURIComponent(m[1]); } catch { return null; }
    if (!route || route === '_hub' || !isPagePath(m[2])) return null;
    const frame = { kind: 'frame', route, url: p + u.search + u.hash };
    if (!boards.has(route)) return frame;
    const page = m[2];
    if (page === '') return { kind: 'board', route, hash: u.hash };
    if (page === 'settings.html') return { kind: 'settings', route };
    if (page === 'questions.html') {
      let id = null;
      try { id = u.hash.length > 1 ? decodeURIComponent(u.hash.slice(1)) : null; } catch { id = u.hash.slice(1); }
      if (id?.startsWith('openItemsCard=')) id = id.slice('openItemsCard='.length);
      return { kind: 'questions', route, id };
    }
    if (page === 'notes.html' || page === 'plan.html') {
      return { kind: 'notes', route, item: u.searchParams.get('item') };
    }
    return frame;
  }

  function urlOf(view) {
    const r = view.route !== undefined ? `/${encodeURIComponent(view.route)}/` : '';
    switch (view.kind) {
      case 'start': return '/';
      case 'board': return r + (view.hash || '');
      case 'settings': return `${r}settings.html`;
      case 'questions': return `${r}questions.html${view.id ? `#${encodeURIComponent(view.id)}` : ''}`;
      case 'notes': return `${r}notes.html${view.item ? `?item=${encodeURIComponent(view.item)}` : ''}`;
      case 'hub': return `/_hub/${view.hash || ''}`;
      default: return view.url;
    }
  }

  const mounted = (view) => Boolean(view && MOUNTED.has(view.kind));

  // A push to a page other than the board carries from=push (board/store.mjs pushUrl), which the app's URL drops.
  // → href without it
  function addressOf(href) {
    const u = new URL(href, globalThis.location?.href);
    if (u.searchParams.get('from') === 'push') u.searchParams.delete('from');
    return u.href;
  }

  // A board's card page: a prototype round's page or a visual (board/store.mjs PROTOTYPE_PAGE, VISUAL_PAGE). It opens in
  // the board's reader sheet at every width (shell.js go, app-reader.js openPage), never as a view of its own
  // (docs/adr/2026-11-16-0514-prototypes-and-visuals-open-in-the-reader-sheet.md).
  const CARD_PAGE = /^\/[^/]+\/(?:prototype-[\w-]+|visuals\/[\w-]+\/[\w-]+)\.html$/;
  const isCardPage = (view, boards) => view?.kind === 'frame' && boards.has(view.route) && CARD_PAGE.test(new URL(view.url, 'http://hub').pathname);

  // Writes the URL of the view shown over the one before it, adding no history entry, so on an iPhone a swipe from the
  // left edge has no page to go back to and opens the sidebar (sidebar.js).
  const replace = (href) => history.replaceState(null, '', addressOf(href));

  // go(view, href) shows a view. boards() → the board routes now.
  function listen({ boards, go }) {
    // The entry keeps its state, which marks a reload's (app.js keepForReload).
    history.replaceState(history.state, '', addressOf(location.href));

    // Listens after sidebar.js, so a tap the drawer took (its logo, ✕) is already defaultPrevented.
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest?.('a[href]');
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      const view = viewOf(url.href, { boards: boards() });
      if (!mounted(view)) return;
      e.preventDefault();
      // A link to another card only moves the hash, which the board follows itself, under its Settings too; the hub's page
      // opens the settings the hash names. The browser's own move would add an entry.
      if (view.kind !== 'hub' && url.pathname === location.pathname && url.search === location.search && url.hash && url.hash !== location.hash) {
        replace(url.href);
        dispatchEvent(new HashChangeEvent('hashchange'));
        return;
      }
      go(view, url.href);
    });
  }

  // A board's fragment is &-joined keys: selectedCard=<key> (the focused card) and show=<box>,…
  // (the board filter's boxes to show, app.js readFragment). The older #item=<key> reads as selectedCard, and any other
  // key, such as an old link's &reply, reads as nothing.
  // → {selectedCard, show}, each null when absent.
  function fragmentOf(hash) {
    const out = { selectedCard: null, show: null };
    const decode = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
    for (const part of String(hash).replace(/^#/, '').split('&')) {
      const eq = part.indexOf('=');
      const [k, v] = eq < 0 ? [part, ''] : [part.slice(0, eq), part.slice(eq + 1)];
      if (k === 'selectedCard' || k === 'item') out.selectedCard = decode(v) || null;
      else if (k === 'show') out.show = decode(v).split(',').filter(Boolean);
    }
    return out;
  }
  // hash with the card of changes replaced (null drops it) → the new fragment, '' for none. A #show= link is
  // alone in its fragment, so a change to the card replaces it.
  function hashWith(hash, changes) {
    const next = { selectedCard: fragmentOf(hash).selectedCard, ...changes };
    return next.selectedCard ? `#selectedCard=${encodeURIComponent(next.selectedCard)}` : '';
  }

  return { viewOf, urlOf, mounted, addressOf, isCardPage, replace, listen, fragmentOf, hashWith };
})();
