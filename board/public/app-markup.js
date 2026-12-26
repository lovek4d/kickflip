// BoardView.markup({title}) is the board view root's inner HTML: the header, the lanes' containers and the sheets.
// Load this right after app.js.
(function () {
  // The board search's magnifier and its bar under the header (app-search.js). The header's is drawn 20px at stroke 1.8
  // in the same 26px button as refresh, as its circle fills less of its box than refresh's arrows do, so their ink
  // matches (docs/adr/2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md).
  const MAGNIFIER = (size, stroke = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
  const searchButton = `<button class="ghost icon" id="searchOpen" type="button" aria-label="Search tasks" title="Search tasks (press f twice or /)" aria-controls="searchBar" aria-expanded="false">${MAGNIFIER(20, 1.8)}</button>`;
  const searchBar = `<div id="searchBar" class="search-bar" role="search" hidden>${MAGNIFIER(16)}`
    + '<input id="searchField" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Search tasks" aria-label="Search tasks">'
    + '<span class="search-hint" aria-hidden="true">↵ open · esc close</span>'
    + '<button type="button" class="ghost icon search-clear" data-search-clear aria-label="Clear search" title="Clear search (Esc)">✕</button></div>';
  // The pane's toggle, at the header's far right; app-pane.js sets its state.
  const paneToggle = '<button class="ghost icon pane-toggle" id="paneToggle" type="button" aria-label="Right pane" aria-controls="boardPane"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect class="pane-fill" x="13" y="4" width="8" height="16" rx="2" fill="currentColor" stroke="none"/><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M13 4v16"/></svg></button>';
  globalThis.BoardView.markup = function markup({ title = '' } = {}) {
    return `${globalThis.BoardUI.header({ lead: 'logo', title, moon: true, navAfter: `${searchButton}${paneToggle}`, titleMenu: '<div id="boardMenu" class="board-menu" role="menu" aria-labelledby="boardMenuOpen" hidden></div>' })}
<div class="split">
<div id="boardLoading" class="board-loading" role="status"><svg class="board-loading-moon" width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${globalThis.HubUI.TILE_PATHS.moon}</svg>
  <h2 class="board-loading-name">${globalThis.BoardUI.esc(title)}</h2><p class="board-loading-line">Loading board...</p><p class="board-loading-slow" hidden>The host is slow to answer.</p></div>
<main>
  ${searchBar}
  <section id="lateBanner" class="hub-view late-banner" hidden><div class="late-card" role="status"></div></section>
  <div id="lateRoom"></div>
  <section id="setup" class="setup" aria-live="polite" hidden></section>
  <section id="faultLines" class="hub-view" aria-label="Hub faults" hidden></section>
  <section id="pauseBanner" class="hub-view" hidden></section>
  <section id="linkedBanner" class="hub-view" hidden></section>
  <section id="tagBanner" class="hub-view" hidden></section>
  <section id="filterBanner" class="hub-view" hidden></section>
  <div id="tryMain"></div>
  <section id="newStrip" class="new-strip" aria-label="New" hidden></section>
  <div id="lanes"></div>
  <div id="downLanding" hidden></div>
  <div id="lateUnder"></div>
</main>
<div class="col-handle" data-col="pane" role="separator" aria-orientation="vertical" aria-label="Resize the pane" tabindex="0"></div>
<aside id="boardPane" class="board-pane" aria-label="Pane"></aside>
</div>
<div id="cardMenu" class="card-menu" role="menu" hidden></div>
<p id="chipSaid" class="chip-said" aria-live="polite"></p>
${globalThis.BoardNewTask.markup()}
<dialog id="mainLogSheet" class="sheet" aria-labelledby="mainLogTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'mainLogTitle', title: '', close: 'id="mainLogClose"' })}
    <p id="mainLogSource" class="main-log-source muted small"></p>
    <div id="mainLogLines" class="main-log-lines" tabindex="0" aria-label="Main’s build log"></div>
    <p id="mainLogReason" class="small" role="status" hidden></p>
    <div class="main-log-actions"><button type="button" class="primary" id="mainLogRetry">Retry</button></div>
  </div>
</dialog>
<dialog id="holdSheet" class="sheet hold-sheet" aria-labelledby="holdTitle">
  <form id="holdForm" class="sheet-body" novalidate>
    ${globalThis.BoardUI.sheetHead({ id: 'holdTitle', title: '', close: 'id="holdClose"', focus: true })}
    <p id="holdLede" class="hold-lede muted"></p>
    <div id="holdPicker"></div>
    <div id="holdUntil" class="hold-until" hidden>
      <label>Blocked until…<input id="holdWords" type="text" placeholder="e.g. the API key arrives" autocomplete="off"></label>
      <div class="sheet-actions"><button type="submit" class="primary" id="holdSend" disabled>Block</button></div>
    </div>
  </form>
</dialog>
<dialog id="waitsSheet" class="sheet waits-sheet" aria-labelledby="waitsTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'waitsTitle', title: '', close: 'id="waitsClose"' })}
    <div id="waitsBody"></div>
  </div>
</dialog>
<dialog id="readerSheet" class="sheet reader-sheet" aria-labelledby="readerTitle">
  <div class="reader-head"><h2 id="readerTitle"></h2><span class="reader-live" title="live" hidden></span><span class="reader-ref"></span><span class="reader-tools"></span><button type="button" class="ghost" data-reader="close" aria-label="Close">✕</button></div>
  <div class="reader-body" tabindex="0"></div>
  <button type="button" class="reader-new" data-reader="end" hidden></button>
  <div class="build-foot reader-foot" hidden><button type="button" data-reader="newest"></button></div>
</dialog>
<dialog id="buildSheet" class="sheet reader-sheet" aria-labelledby="buildTitle">
  <div class="reader-head"><h2 id="buildTitle">Build</h2><span class="reader-live" title="building" hidden></span><span class="reader-ref"></span><button type="button" class="ghost" data-build-close aria-label="Close">✕</button></div>
  <div class="reader-body" tabindex="0"></div>
  <div class="build-foot"></div>
</dialog>
${globalThis.BoardQuestionsSheet.markup(' id="questionsSheet" aria-label="questions"')}
<dialog id="lightbox" class="lightbox" aria-labelledby="lightboxName">
  <div class="lightbox-head"><b id="lightboxName" class="lightbox-name"></b><button type="button" class="ghost" data-lightbox="close" aria-label="Close">✕</button></div>
  <img alt="">
  <div class="lightbox-nav"><button type="button" class="ghost" data-lightbox="prev" aria-label="Previous image">‹</button><span class="lightbox-at"></span><button type="button" class="ghost" data-lightbox="next" aria-label="Next image">›</button></div>
</dialog>
<dialog id="joinSheet" class="sheet join-sheet" aria-labelledby="joinTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'joinTitle', title: 'Orchestrator', close: 'id="joinClose"' })}
    <div id="joinBody"></div>
  </div>
</dialog>
<dialog id="linksSheet" class="sheet" aria-labelledby="linksTitle">
  <div class="sheet-body">
    ${globalThis.BoardUI.sheetHead({ id: 'linksTitle', title: 'Hub links', close: 'id="linksClose"' })}
    <div id="linksList"></div>
  </div>
</dialog>`;
  };
})();
