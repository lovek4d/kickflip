// [A draft is kept on the device until its server answers](../../docs/adr/2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md)
// The one sender of drafts, for the reply and New task boxes (drafts.js), the questions' picks, notes and files
// (ui-questions.js questionDrafts) and the forms' fields (form-drafts.js). A change is kept in this browser as it is made,
// goes to its server (shared/drafts.mjs) after a pause in changes, and is tried by the shared retries (app-sends.js) until
// the server answers, over a reload too. It is quiet: a failed one draws nothing and holds no other send. One sender for
// the whole app, whichever page is open.
// A draft's changes are {id, text, files, choice?, fields?, times}: times names each field that changed, a form's by its
// fields' names, and when, by this device's clock. Only those are changes; the server reads no other. A draft's changes
// wait as one, each field its newest.
//   BoardUI.draftSends.put(root, draft, {now, keepalive})  a change to a draft of the site at root, a ClaudeSite root or
//                                   HUB (form-drafts.js); now sends it without the pause, and keepalive in a request that
//                                   outlives the page
//   BoardUI.draftSends.of(root, id)      its changes the server hasn't answered for, or null
//   BoardUI.draftSends.all(root)         every draft's, as {root, draft}, root's alone when given
//   BoardUI.draftSends.over(kept, changes)  the draft kept with changes, if any, made to it, for one that is no form's
//   BoardUI.draftSends.flush(root, {id, keepalive})  ends the pause of root's changes, or of one draft's
//   BoardUI.draftSends.again()           tries every one that failed now, as a server is back in reach
//   BoardUI.draftSends.onKept(fn)        fn({root, id}, kept) hears each draft as its server keeps it, once a save is
//                                   answered. → stops it
// Load it after draft-box.js and app-sends.js, and before form-drafts.js.
(function () {
  const { BoardDraftBox, BoardUI } = /** @type {any} */ (globalThis);
  const { retryClock, outboxSends, sendWithin } = BoardUI;
  const STORED = 'kickflip.unsaved:';
  const FIELDS = ['text', 'files', 'choice'];

  // ---- A draft's changes ----
  // later's changes joined to earlier's, the newer of each field.
  function joined(earlier, later) {
    if (!earlier) return later;
    const older = Object.keys(earlier.times).filter((name) => !(later.times[name] >= earlier.times[name]));
    const taken = (from) => Object.fromEntries(older.filter((name) => name in from).map((name) => [name, from[name]]));
    const times = { ...later.times, ...taken(earlier.times) };
    if (later.fields) return { ...later, fields: { ...earlier.fields, ...later.fields, ...taken(earlier.fields) }, times };
    return { ...later, ...taken(earlier), times };
  }
  // draft without its changes made by the times an answered save carried, or null with none left.
  function since(draft, answered) {
    const names = Object.keys(draft.times).filter((name) => !(draft.times[name] <= answered[name]));
    if (!names.length) return null;
    const only = (from) => Object.fromEntries(names.filter((name) => name in from).map((name) => [name, from[name]]));
    return { ...draft, ...(draft.fields ? { fields: only(draft.fields) } : {}), times: only(draft.times) };
  }
  function over(kept, changes) {
    if (!changes) return kept;
    const names = FIELDS.filter((name) => name in changes.times);
    return { ...kept, ...Object.fromEntries(names.map((name) => [name, changes[name]])), times: { ...kept.times, ...changes.times } };
  }

  // ---- This browser's store ----
  // Every tab of the app writes to it, so a write joins what another tab left there and an answer takes out only what it
  // answers.
  const store = {
    read(sendId) { try { return JSON.parse(localStorage.getItem(STORED + sendId)); } catch { return null; } },
    write(sendId, m) {
      try { if (m) localStorage.setItem(STORED + sendId, JSON.stringify(m)); else localStorage.removeItem(STORED + sendId); } catch { /* storage blocked or full: this page alone keeps it */ }
    },
    all() {
      try {
        return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k) => k.startsWith(STORED)).map((k) => JSON.parse(localStorage.getItem(k)));
      } catch { return []; }
    },
    join(m) { this.write(m.sendId, { ...m, draft: joined(this.read(m.sendId)?.draft, m.draft) }); },
    answer(sendId, times) {
      const m = this.read(sendId);
      const draft = m && since(m.draft, times);
      this.write(sendId, draft && { ...m, draft });
    },
  };

  // ---- Sending ----
  // By sendId, <root>|<draft id>: {sendId, root, draft, ts} and what app-sends.js adds.
  const entries = new Map(store.all().map((m) => [m.sendId, m]));
  const idOf = (root, id) => `${root}|${id}`;
  // By sendId: the timer of a change still in its pause, the times the last try carried and its answer, and the times of a
  // save sent in a request that outlives the page.
  const pauses = new Map();
  const tried = new Map();
  const answers = new Map();
  const leaving = new Map();
  const listeners = new Set();

  async function post({ root, draft }, { signal, keepalive = false }) {
    const r = await fetch(`${root}/api/drafts`, { method: 'POST', signal, keepalive, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...draft, text: BoardDraftBox.fit(draft.text) }) });
    if (!r.ok) {
      // A board that was removed takes no draft, now or later.
      const reason = r.headers?.get('x-kickflip-down') === 'removed' ? 'No such board' : (await r.json().catch(() => null))?.error;
      throw Object.assign(new Error(`drafts ${r.status}`), { status: r.status, reason });
    }
    return r.json();
  }
  // The server answered for the changes made by times: what changed since stays, to go next.
  function answered(sendId, times) {
    store.answer(sendId, times);
    const m = entries.get(sendId);
    const draft = m && since(m.draft, times);
    if (draft) entries.set(sendId, { sendId, root: m.root, draft, ts: m.ts }); else entries.delete(sendId);
  }
  const tell = ({ root, draft }, kept) => { for (const fn of listeners) fn({ root, id: draft.id }, kept); };

  const clock = retryClock({ later: (ms, fn) => setTimeout(fn, ms), online: () => true, shown: () => false });
  const sends = outboxSends({
    clock, quiet: true, entries: () => [...entries.values()], laneOf: (m) => m.sendId, alive: () => true,
    next: (sendId, fresh) => [entries.get(sendId)].filter((m) => m && fresh(m) && !pauses.has(sendId) && !leaving.has(sendId)),
    save(list) {
      for (const m of list) entries.set(m.sendId, m);
      for (const sendId of [...entries.keys()]) if (!list.some((m) => m.sendId === sendId)) answered(sendId, tried.get(sendId));
    },
    async post(m, signal) {
      tried.set(m.sendId, m.draft.times);
      answers.set(m.sendId, await post(m, { signal }));
    },
    sent: (m) => tell(m, answers.get(m.sendId)),
    // One the server refuses, such as a field too long to keep, stays in its box alone.
    refused: (m) => answered(m.sendId, tried.get(m.sendId)),
    changed: () => {},
  });

  // Sends m now, beside a try that may not outlive the page.
  async function leave(m) {
    const { times } = m.draft;
    if (leaving.get(m.sendId) === times) return;
    leaving.set(m.sendId, times);
    const kept = await sendWithin((signal) => post(m, { signal, keepalive: true })).catch(() => null);
    if (leaving.get(m.sendId) === times) leaving.delete(m.sendId);
    if (kept) { answered(m.sendId, times); tell(m, kept); }
    sends.flush(m.sendId);
  }
  function go(sendId, keepalive = false) {
    clearTimeout(pauses.get(sendId));
    pauses.delete(sendId);
    const m = entries.get(sendId);
    if (!m) return;
    if (keepalive) leave(m);
    else if (m.tries) sends.tryNow(sendId);
    else sends.flush(sendId);
  }

  function put(root, draft, { now = false, keepalive = false } = {}) {
    const sendId = idOf(root, draft.id);
    const was = entries.get(sendId);
    const m = { ts: new Date().toISOString(), ...was, sendId, root, draft: joined(was?.draft, draft) };
    entries.set(sendId, m);
    store.join(m);
    clearTimeout(pauses.get(sendId));
    if (now || keepalive) go(sendId, keepalive);
    else pauses.set(sendId, setTimeout(() => go(sendId), BoardDraftBox.PAUSE_MS));
  }
  const all = (root = null) => [...entries.values()].filter((m) => root === null || m.root === root);
  function flush(root, { id = null, keepalive = false } = {}) {
    for (const m of all(root)) if ((id === null || m.draft.id === id) && (keepalive || pauses.has(m.sendId))) go(m.sendId, keepalive);
  }

  // As the page may go, every change goes at once.
  const leaveAll = () => { for (const { sendId } of all()) go(sendId, true); };
  globalThis.document?.addEventListener?.('visibilitychange', () => { if (document.hidden) leaveAll(); else clock.look(); });
  globalThis.addEventListener?.('pagehide', leaveAll);
  globalThis.addEventListener?.('online', clock.all);

  BoardUI.draftSends = {
    put, over, flush,
    of: (root, id) => entries.get(idOf(root, id))?.draft ?? null,
    all: (root) => all(root).map((m) => ({ root: m.root, draft: m.draft })),
    again: clock.all,
    onKept(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  // What an earlier page left goes out at once.
  sends.resume();
})();
