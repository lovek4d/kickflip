// docs/adr/2026-12-05-2345-a-drafted-text-box-holds-20000-characters.md
// What every drafted text box shares: one whose text the board's server keeps as a draft (shared/drafts.mjs), sent there
// by draft-sends.js: New task, a thread reply (drafts.js), a question's note (ui-questions.js questionDrafts, and the
// prototype viewer's) and a form's fields (form-drafts.js). And when any box of the page is left.
//   BoardDraftBox.left(box)    whether box's focusout is the owner leaving it: not a window or tab switch, which leaves it
//                              the focused one
//   BoardDraftBox.afterPress(fn)  runs fn once no press is under way, in a task of its own, so what a box's leaving draws
//                              or saves doesn't take the tapped button away before its click
//   BoardDraftBox.CAP         the most characters such a box holds, counted as maxlength and a string's length count
//   BoardDraftBox.PAUSE_MS     the pause in typing after which a draft is sent
//   BoardDraftBox.fit(text, room)  the first of text that fits in room characters, CAP unless given
//   BoardDraftBox.insert(box, text)  puts text at box's cursor, as much of it as fits, which setRangeText alone ignores
//   BoardDraftBox.stamp(draft, field)  the ISO time of a change to a field now, by this device's clock, and past the
//                              change it was made over: draft is the one the page shows, if any
//   BoardDraftBox.onHide(B, flush)  runs flush as the page hides and as the view B unmounts
// Load this before draft-sends.js, form-drafts.js, ui-questions.js, attach.js and drafts.js. shared/drafts.mjs imports it
// for CAP.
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

  function onHide(B, flush) {
    B.on(document, 'visibilitychange', () => { if (document.hidden) flush(); });
    B.on(window, 'pagehide', () => flush());
    B.atUnmount(flush);
  }

  const left = (box) => globalThis.document.activeElement !== box;

  // A mouse moves the focus while its press is on, and a finger's tap only after the pointer lifts, with the click still
  // to come in the same task.
  let pressed = false;
  const waiting = [];
  const release = () => setTimeout(() => { if (!pressed) for (const fn of waiting.splice(0)) fn(); }, 0);
  function afterPress(fn) {
    waiting.push(fn);
    if (!pressed) release();
  }
  // shared/drafts.mjs imports this file, where there is no page.
  const page = /** @type {any} */ (globalThis).document;
  page?.addEventListener?.('pointerdown', () => { pressed = true; }, true);
  for (const type of ['pointerup', 'pointercancel']) page?.addEventListener?.(type, () => { pressed = false; if (waiting.length) release(); }, true);

  return { CAP, PAUSE_MS, fit, insert, stamp, onHide, left, afterPress };
})();
