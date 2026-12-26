// docs/adr/2026-12-05-2345-a-drafted-text-box-holds-20000-characters.md
// What every drafted text box shares: one whose text the board's server keeps as a draft (shared/drafts.mjs), saved as
// the page hides: New task, a thread reply (drafts.js), a question's note (ui-questions.js questionDrafts, and the
// prototype viewer's) and a form's fields (form-drafts.js).
//   BoardDraftBox.CAP          the most characters such a box holds, counted as maxlength and a string's length count
//   BoardDraftBox.PAUSE_MS     the pause in typing after which a draft saves
//   BoardDraftBox.fit(text, room)  the first of text that fits in room characters, CAP unless given
//   BoardDraftBox.insert(box, text)  puts text at box's cursor, as much of it as fits, which setRangeText alone ignores
//   BoardDraftBox.stamp(draft, field)  the ISO time of a change to a field now, by this device's clock, and past the
//                              change it was made over: draft is the server's as last heard, if any
//   BoardDraftBox.post(site, draft, keepalive)  saves {id, text, files, choice?, fields?, times} on the site (a
//                              ClaudeSite.site), times the stamp of each field that changed, its text cut to fit;
//                              keepalive lets the request outlive the page → the draft as the server keeps it, {text,
//                              files, choice?, fields?, at, times}, each field its newest change; rejects if unsaved,
//                              with .status, and .restarting when a restarting board turned it away (ui.js throughRestart)
//   BoardDraftBox.onHide(B, flush)  runs flush as the page hides and as the view B unmounts
// Load this before form-drafts.js, ui-questions.js, attach.js and drafts.js. shared/drafts.mjs imports it for CAP.
globalThis.BoardDraftBox = (function () {
  // A browser refuses a keepalive request, the page-hide save, whose body is over 64 KB. At three bytes a character,
  // the most UTF-8 takes for one, a full box stays under it with the draft's other fields.
  const CAP = 20_000;
  const PAUSE_MS = 1000;

  function fit(text, room = CAP) {
    if (text.length <= room) return text;
    // Never half of a surrogate pair.
    return text.slice(0, Math.max(room, 0)).replace(/[\uD800-\uDBFF]$/, '');
  }

  function insert(box, text) {
    const { selectionStart: from, selectionEnd: to } = box;
    box.setRangeText(fit(text, CAP - box.value.length + (to - from)), from, to, 'end');
  }

  const stamp = (draft, field) => new Date(Math.max(Date.now(), Date.parse(draft?.times?.[field] || draft?.at || 0) + 1)).toISOString();

  async function post(site, draft, keepalive) {
    const r = await fetch(site.url('api/drafts'), { method: 'POST', keepalive, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...draft, text: fit(draft.text) }) });
    if (!r.ok) throw Object.assign(new Error(`drafts ${r.status}`), { status: r.status, restarting: r.headers?.has('x-kickflip-restarting') === true });
    const kept = await r.json();
    // A board server not yet restarted onto this page's code answers {at} alone, having kept what was sent.
    return 'text' in kept ? kept : { ...draft, ...kept };
  }

  function onHide(B, flush) {
    B.on(document, 'visibilitychange', () => { if (document.hidden) flush(); });
    B.on(window, 'pagehide', () => flush());
    B.atUnmount(flush);
  }

  return { CAP, PAUSE_MS, fit, insert, stamp, post, onHide };
})();
