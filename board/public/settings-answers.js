// Board Settings' answers (view-settings.js, settings-scripts.js): each part draws the answer this device last saved at
// once, then the live one when it comes, and takes changes over either
// ([Board Settings draws its saved answers, then the live ones](../../docs/adr/2026-12-18-1215-board-settings-draws-its-saved-answers-then-the-live-ones.md),
// [What you start or change with no signal is sent once you're back](../../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)).
// A copy is {shape, data} in BoardUI.pageCopy under its URL, as the hub page saves its own (hub-kit.js live), since both
// read /_hub/api/settings.
//
// Opened out of reach, each part shows its copy under the copy line and asks again until its live answer lands in place.
// A copy of another shape shows only then, read only, and Settings reopens live once the board answers. With no copy of
// any part, Settings waits out a restart, then shows the landing
// (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md), and reopens the same way.
//
// Load it after ui-snapshot.js, changes.js and hub-kit.js.
// mount(B, {body, reload}) → {load, get, again, reread, save, keep}.
(globalThis.BoardAnswers ||= {}).mount = (B, { body, reload }) => {
  const { root, site } = B;
  const { fetchJSON, pageCopy, copyNote, downLanding, changes } = globalThis.BoardUI;
  const shape = document.documentElement.dataset.shape;

  // The URLs shown from their copy while the board is out of reach, and the line that says so.
  const copied = new Set();
  let note = null;
  function showNote(savedAt, ending = undefined) {
    note?.remove();
    body.insertAdjacentHTML('afterbegin', copyNote('Settings', savedAt, ending));
    note = body.querySelector('.copy-note');
  }
  const reopenOnceBack = () => {
    // poll: settings-retry
    B.every(5000, () => { fetchJSON(site.url('api/settings'), { limit: 0 }).then(() => { if (B.alive()) reload(); }, () => {}); });
  };
  let readOnly = false;
  function onlyRead(savedAt) {
    if (readOnly) return;
    readOnly = true;
    body.inert = true;
    showNote(savedAt);
    reopenOnceBack();
  }
  function fromCopy(url, savedAt) {
    copied.add(url);
    if (!note) inPlace(() => showNote(savedAt, 'What you change is sent once the board is back.'));
  }
  function isLive(url) {
    if (copied.delete(url) && !copied.size && !readOnly) inPlace(() => { note.remove(); note = null; });
  }
  function down(e) {
    if (copied.size || root.classList.contains('down')) return;
    root.classList.add('down');
    body.insertAdjacentHTML('afterbegin', downLanding(e.down));
    reopenOnceBack();
  }

  // What waits for the live answer, of each load still out: {selector: the words saying why}.
  const out = new Set();
  const waits = (el) => {
    for (const holds of out) for (const [at, words] of Object.entries(holds)) if (el.closest?.(at)) return words;
    return null;
  };
  // A text box that waits takes no typing.
  const lock = () => { for (const el of root.querySelectorAll('textarea, input')) el.readOnly = Boolean(waits(el)); };
  globalThis.HubKit.holdUntilLive(B, waits);
  // A select opens before its click, so one that waits goes back to the option it was drawn with.
  B.on(root, 'change', (e) => {
    if (e.target.tagName !== 'SELECT' || !waits(e.target)) return;
    e.stopPropagation();
    e.target.selectedIndex = Math.max(0, [...e.target.options].findIndex((o) => o.defaultSelected));
  }, true);

  // A selector that finds el again once its part is redrawn: its own names and those of what it sits in.
  const NAMES = /^(id|name|value|aria-label|data-.*)$/;
  function pathOf(el) {
    const path = [];
    for (let at = el; at !== body; at = at.parentElement) {
      const names = [...at.attributes].filter(({ name }) => NAMES.test(name)).map(({ name, value }) => `[${name}="${CSS.escape(value)}"]`).join('');
      if (names) path.unshift(names);
    }
    return path.join(' ');
  }
  // Runs draw() with the heading or row at the top of the view left where it is, and focus on the control that had it.
  function inPlace(draw) {
    const focused = body.contains(document.activeElement) && document.activeElement !== body ? document.activeElement : null;
    const path = focused && pathOf(focused);
    const top = body.getBoundingClientRect().top;
    const mark = [...body.querySelectorAll('h2, #closeBoard')].find((el) => el.getBoundingClientRect().top >= top);
    const was = mark?.getBoundingClientRect().top;
    draw();
    if (mark) body.scrollTop += mark.getBoundingClientRect().top - was;
    if (path && !focused.isConnected) body.querySelector(path)?.focus({ preventScroll: true });
  }

  // Each URL's answer as last kept, for a save that answers with part of it.
  const bodies = new Map();
  // Saves patch over url's last answer, so the next open draws what a save in Settings changed.
  function keep(url, patch) {
    const data = { ...bodies.get(url), ...patch };
    bodies.set(url, data);
    pageCopy.saveAnswer(url, shape, data);
  }
  // How many saves each URL's answer has taken, so a read that began before one is read again.
  const taken = new Map();
  // Sends body to url as a change (changes.js send, which says name, at, value, quiet and draft), and keeps what kept(out) takes
  // of the answer, all of it by default, as from's, which is url by default. paint(answer) then draws it while Settings
  // shows; paint(null), after a refusal, draws what the board held.
  // → {answer, out, why, replaced, takenBack}: what paint took, the whole answer, why it was refused, and whether a newer
  // change to the same setting took its place or the owner took it back, either of which paints nothing
  async function save(url, body, { name = url, at = undefined, value = undefined, quiet = false, draft = undefined, from = url, kept = (out) => out, paint = (_answer) => {} } = {}) {
    const { ok, out, already, why, replaced, takenBack } = await changes.send({ url, name, body, at, value, quiet, draft });
    if (replaced || takenBack) return { replaced, takenBack };
    if (ok) taken.set(from, (taken.get(from) ?? 0) + 1);
    const answer = !ok ? null : already ? (await again(from)).body : kept(out);
    if (ok && !already) keep(from, answer);
    if (B.alive()) { paint(answer); changes.draw(); } else {
      if (quiet && why) changes.refusedToast(why);
      changes.left({ name, url }, { ok, out, already, why });
    }
    return { answer, out, why };
  }
  // Each part's drawing of its live answer, by URL.
  const parts = new Map();
  // Draws url's part from its live answer again, keeping what is typed in it.
  const reread = (url) => again(url).then(({ ok, body }) => { if (ok && B.alive()) parts.get(url)(body); });
  // A change an earlier page left ends: every part takes its live answer again.
  B.own(changes.onLeft(() => { for (const url of parts.keys()) reread(url); }));
  B.atUnmount(() => changes.forget());
  // Whether the board itself has answered since Settings opened, from when on a part out of reach says nothing of it.
  // The hub's own answers say nothing of that.
  let answered = false;
  // One read of url, tried again until limit ms have passed. → {ok, body}; rejects once they have
  async function live(url, opts = {}) {
    for (;;) {
      const before = taken.get(url);
      const r = await fetchJSON(url, { sleep: B.sleep, ...opts });
      if (url.startsWith(site.url(''))) answered = true;
      if (taken.get(url) === before) return r;
    }
  }
  const kept = (url, r) => { if (r.ok) keep(url, r.body); return r; };
  // url's live answer now, for a tap that needs one; rejects when nothing answers.
  const get = async (url) => kept(url, await live(url, { limit: 0 }));
  // url's live answer whenever it comes, for what the page already shows: a read that fails leaves the page as it is and
  // is tried again.
  async function again(url, onWait) {
    for (;;) { try { return kept(url, await live(url, { onWait })); } catch { /* still out of reach */ } }
  }
  // Draws url's answer with paint(pick(body), ok): the saved one at once, then the live one unless it is the same. holds
  // names the controls that need the live answer first, {selector: the words saying why}; onWait hears a restart being
  // waited out. → pick(body) of the live answer, however long it takes. It rejects when nothing answers and there is no
  // copy to show; the live answer still draws when it comes.
  async function load(url, paint, { holds = {}, onWait = undefined, pick = (b) => b } = {}) {
    out.add(holds);
    lock();
    let copy = null, drawn = null, landed = false;
    const draw = (data, ok) => { inPlace(() => paint(data, ok)); lock(); changes.draw(); };
    parts.set(url, (body) => draw(pick(body), true));
    const looked = pageCopy.read(url).then((saved) => {
      if (landed || !saved?.body.data || !B.alive()) return;
      copy = saved;
      if (!shape || copy.body.shape !== shape) return;
      if (!bodies.has(url)) bodies.set(url, copy.body.data);
      const data = pick(copy.body.data);
      draw(data, true);
      // Named drawn only once it is, so the live answer still draws over a copy that threw.
      drawn = JSON.stringify(data);
    });
    // The first try found nothing. The copy may never answer, so nothing waits for it.
    const outOfReach = () => looked.then(() => {
      if (landed || answered || !copy || !B.alive()) return;
      if (drawn !== null) fromCopy(url, copy.savedAt);
      else if (copy.body.shape !== shape) { onlyRead(copy.savedAt); draw(pick(copy.body.data), true); }
    });
    function land(r) {
      const data = pick(r.body);
      if (!B.alive()) return data;
      landed = true;
      out.delete(holds);
      if (!r.ok || taken.has(url) || JSON.stringify(data) !== drawn) draw(data, r.ok); else lock();
      isLive(url);
      // Kept once painted, so a copy is always one the page could draw.
      if (r.ok) keep(url, r.body);
      return data;
    }
    // A drawn copy says more than that a restart is being waited out.
    const waiting = (...waited) => { if (drawn === null && !readOnly) onWait?.(...waited); };
    try { return land(await live(url, { limit: 0 })); } catch { if (!answered) outOfReach(); }
    if (!answered) {
      try { return land(await live(url, { onWait: waiting })); } catch (e) {
        if (!answered && drawn === null && !readOnly) {
          down(e);
          again(url).then(land);
          throw e;
        }
      }
    }
    return land(await again(url, waiting));
  }
  return { load, get, again, reread, save, keep };
};
