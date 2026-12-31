// What a close or a delete left on this Mac, listed in a sheet of the page's own, so a close's stays over the Hub page it
// moves to. It stays until Done, ✕ or Escape
// ([What a close or a delete left shows in a sheet that stays until closed](../../docs/adr/2026-12-31-1604-what-a-close-or-a-delete-left-shows-in-a-sheet-that-stays.md)).
// Needs ui.js, ui-sheet.js and ui-hub.js.
(function () {
  const INFO = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>';

  // title: the board's. closed: a close's answer, else a delete's. kept: the answer's [{at, why}]; with none, nothing shows.
  function showLeft({ title, closed, kept }) {
    if (!kept?.length) return;
    const { esc, row } = globalThis.HubUI;
    const { sheetHead, makeSheet, closeSheet } = globalThis.BoardUI;
    const one = kept.length === 1;
    const noun = closed ? 'thing' : 'folder';
    const todo = closed
      ? `${one ? 'It stays as it is' : 'They stay as they are'} while the board is closed. To go on with the work, reopen the board from Hub settings, Closed boards.`
      : `The hub won’t try again. Remove ${one ? 'this folder' : 'these folders'} on the Mac when you like.`;
    const sheet = makeSheet({
      className: 'left-sheet', labelledBy: 'leftTitle', stays: true,
      html: `<div class="sheet-body hub-view"><div class="grab" aria-hidden="true"></div>${sheetHead({ id: 'leftTitle', title: `${esc(title)} is ${closed ? 'closed' : 'deleted'}`, close: 'data-left-done' })}`
        + `<div class="hold-banner linked" role="status">${INFO}<span><b>${kept.length} ${noun}${one ? '' : 's'} stayed on this Mac</b></span></div>`
        + `<div class="group left-list">${kept.map(({ at, why }) => row({ title: esc(at), sub: esc(why) })).join('')}</div>`
        + `<p class="note">${todo}</p><div class="sheet-actions left-actions"><button class="btn" type="button" data-left-done>Done</button></div></div>`,
    });
    sheet.addEventListener('click', (e) => { if (e.target.closest('[data-left-done]')) closeSheet(sheet); });
  }

  Object.assign(globalThis.BoardUI, { showLeft });
})();
