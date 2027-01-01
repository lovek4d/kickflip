// The sheet the board menu's Waits row opens (ui-header.js boardMenu), listing the cards and events waiting on the orchestrator, one row for each
// in the waits file's order (docs/adr/2026-11-15-0930-the-board-header-counts-what-waits-on-the-orchestrator.md,
// docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md; ui-waits.js
// waitsRows picks the rows and waitsList draws them). A
// card's row opens the card. It repaints each half-minute, so the durations count up between board changes, as the menu's count does with the header's status; the colour
// is the server's tone. Needs app-core.js.
BoardView.part((B) => {
  const { $, state } = B;
  const { setHTML, waitsRows, waitsList, waitsTitle } = BoardUI;
  const sheet = $('#waitsSheet');

  function renderWaits(d) {
    if (!sheet.open) return;
    const rows = waitsRows(d.orchestratorWaits || []);
    if (!rows.length) { sheet.close(); return; }
    $('#waitsTitle').textContent = waitsTitle(rows.length);
    setHTML($('#waitsBody'), waitsList(rows, d.items, { links: B.links }));
  }

  B.on($('#boardMenu'), 'click', (ev) => {
    if (ev.target.closest('[data-waits]') && !ev.target.closest('[aria-disabled="true"]') && !sheet.open) open();
  });
  // With nothing waiting, renderWaits closes it again.
  function open() {
    BoardUI.openSheet(sheet);
    renderWaits(state.board);
  }
  B.keepSheet('waits', sheet, () => true, open);
  B.tick(() => { if (!document.hidden && state.board) renderWaits(state.board); }, 2);
  B.atUnmount(BoardUI.swipeToDismiss(sheet));
  B.on(sheet, 'click', (ev) => {
    // A task link closes the sheet, which would else cover the task it opens.
    if (BoardUI.onBackdrop(ev, sheet) || ev.target.closest('#waitsClose, a[href^="#selectedCard="]')) { sheet.close(); return; }
    const open = ev.target.closest('[data-wait-open]');
    if (open) { sheet.close(); B.focusCard(open.dataset.waitOpen); }
  });

  Object.assign(B, { renderWaits });
});
