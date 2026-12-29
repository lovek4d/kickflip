// Board Settings' answers (view-settings.js, settings-scripts.js): each part draws the answer this device last saved at
// once, then the live one when it comes, and takes no change until then
// ([Board Settings draws its saved answers, then the live ones](../../docs/adr/2026-12-18-1215-board-settings-draws-its-saved-answers-then-the-live-ones.md)).
// A copy is {shape, data} in BoardUI.pageCopy under its URL, as the hub page saves its own (hub-kit.js live), since both
// read /_hub/api/settings. One of another shape shows only while the board is out of reach.
//
// Opened out of reach, a part draws its copy and the whole body turns read only under the copy line, reopening live once
// the board answers; a part with no copy waits out a restart, then the body shows the landing
// (docs/adr/2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md). Once the board has answered,
// a read that fails leaves the page as it is and is tried again, and nothing opens Settings again under an edit.
//
// Load it after ui-snapshot.js, changes.js, toasts.js and hub-kit.js.
// mount(B, {body, reload}) → {load, get, again, save, keep}.
(globalThis.BoardAnswers ||= {}).mount = (B, { body, reload }) => {
  const { root, site } = B;
  const { fetchJSON, pageCopy, copyNote, downLanding, openSheets, changes } = globalThis.BoardUI;
  const shape = document.documentElement.dataset.shape;

  let readOnly = false;
  function fromCopy(savedAt) {
    if (readOnly) return;
    readOnly = true;
    body.inert = true;
    body.insertAdjacentHTML('afterbegin', copyNote('Settings', savedAt));
    // poll: settings-retry
    B.every(5000, () => { fetchJSON(site.url('api/settings'), { limit: 0 }).then(() => { if (B.alive()) reload(); }, () => {}); });
  }
  function down(e) {
    if (readOnly || root.classList.contains('down')) return;
    root.classList.add('down');
    body.insertAdjacentHTML('afterbegin', downLanding(e.down));
  }

  // The holds of each load whose live answer is still out: a selector of the controls it fills.
  const out = new Set();
  const held = (el) => [...out].some(({ holds }) => holds && el.closest?.(holds));
  // A held text box takes no typing, and looks the same.
  const lock = () => { for (const el of root.querySelectorAll('textarea, input')) el.readOnly = held(el); };
  // The toasts sit in the top sheet, Settings or the Scripts page over it: one beneath would hide them.
  let toasts = null, under = null;
  const toast = (text) => {
    const top = openSheets().at(-1);
    if (top !== under) { toasts?.destroy(); toasts = globalThis.BoardToasts.create(top); under = top; }
    toasts.toast(text);
  };
  B.atUnmount(() => toasts?.destroy());
  globalThis.HubKit.holdUntilLive({ ...B, toast }, held);
  // A select opens before its click, so a held one's pick goes back to the option it was drawn with.
  B.on(root, 'change', (e) => {
    if (!held(e.target)) return;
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
  // Sends body to url as a change (changes.js send, which says name, at, value, quiet and draft), and keeps what kept(out) takes
  // of the answer, all of it by default, as from's, which is url by default. paint(answer) then draws it while Settings
  // shows; paint(null), after a refusal, draws what the board held.
  // → {answer, out, why, replaced}: what paint took, the whole answer, why it was refused, and whether a newer change to
  // the same setting took its place, which paints nothing
  async function save(url, body, { name = url, at = undefined, value = undefined, quiet = false, draft = undefined, from = url, kept = (out) => out, paint = (_answer) => {} } = {}) {
    const { ok, out, already, why, replaced } = await changes.send({ url, name, body, at, value, quiet, draft });
    if (replaced) return { replaced };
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
  // A change an earlier page left ends: every part takes its live answer again, each keeping what is typed in it.
  B.own(changes.onLeft(() => {
    for (const [url, paint] of parts) again(url).then(({ ok, body }) => { if (ok && B.alive()) paint(body); });
  }));
  B.atUnmount(() => changes.forget());
  // Whether the board itself has answered since Settings opened, from when on Settings stays live. The hub's own answers
  // say nothing of that.
  let answered = false;
  // One read of url, tried again until limit ms have passed. → {ok, body, saved: false}; rejects once they have
  async function live(url, opts = {}) {
    const r = await fetchJSON(url, { sleep: B.sleep, ...opts });
    if (url.startsWith(site.url(''))) answered = true;
    return { ...r, saved: false };
  }
  const kept = (url, r) => { if (r.ok) keep(url, r.body); return r; };
  // url's live answer now, for a tap that needs one; rejects when nothing answers.
  const get = async (url) => kept(url, await live(url, { limit: 0 }));
  // url's live answer whenever it comes, for what the page already shows: a read that fails leaves the page as it is and
  // is tried again.
  async function again(url, onWait) {
    for (;;) { try { return kept(url, await live(url, { onWait })); } catch { /* still out of reach */ } }
  }
  // A part's first answer. → {ok, body, saved}, saved true for the copy shown while the board is out of reach
  async function first(url, onWait) {
    try { return await live(url, { limit: 0 }); } catch {}
    if (answered) return again(url, onWait);
    // Whichever comes first, as the copy may never answer: the copy, or the live answer once a restart is waited out.
    return new Promise((resolve, reject) => {
      let ended = false;
      const once = (then) => (value) => { if (!ended) { ended = true; then(value); } };
      const copied = once((copy) => { fromCopy(copy.savedAt); resolve({ ok: true, body: copy.body.data, saved: true }); });
      pageCopy.read(url).then((copy) => { if (copy?.body.data && B.alive() && !answered) copied(copy); });
      live(url, { onWait: (...waited) => { if (!ended) onWait(...waited); } })
        .then(once(resolve), once((e) => { if (answered) again(url, onWait).then(resolve); else { down(e); reject(e); } }));
    });
  }
  // Draws url's answer with paint(pick(body), ok): the saved one at once, then the live one unless it is the same. holds
  // names the controls that take no change until the live one lands; onWait hears a restart being waited out.
  // → pick(body) of the live answer, or of the copy while the board is out of reach
  async function load(url, paint, { holds = '', onWait = undefined, pick = (b) => b } = {}) {
    const mine = { holds };
    out.add(mine);
    lock();
    let drawn = null, landed = false;
    const draw = (data, ok) => { inPlace(() => paint(data, ok)); lock(); changes.draw(); };
    parts.set(url, (body) => draw(pick(body), true));
    pageCopy.read(url).then((copy) => {
      if (landed || !shape || copy?.body.shape !== shape || !B.alive()) return;
      const data = pick(copy.body.data);
      draw(data, true);
      // Named drawn only once it is, so the live answer still draws over a copy that threw.
      drawn = JSON.stringify(data);
    });
    // A drawn copy says more than that a restart is being waited out.
    const r = await first(url, (...waited) => { if (drawn === null) onWait?.(...waited); });
    const data = pick(r.body);
    if (!B.alive()) return data;
    landed = true;
    if (!r.saved) out.delete(mine);
    if (!r.ok || JSON.stringify(data) !== drawn) draw(data, r.ok); else lock();
    // Kept once painted, so a copy is always one the page could draw.
    if (r.ok && !r.saved) keep(url, r.body);
    return data;
  }
  return { load, get, again, save, keep };
};
