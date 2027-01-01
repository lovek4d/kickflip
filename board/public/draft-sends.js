// [What you change goes straight into the device's copy](../../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
// The one sender of drafts, for the reply and New task boxes (drafts.js), the questions' picks, notes and files
// (ui-questions.js questionDrafts) and the forms' fields (form-drafts.js). This device has one record of each draft
// (device-store.js, draft-record.js), which a change here and a server's answer both go into as they come, the newer of
// each field, and which every box draws from. What was changed here goes to its server (shared/drafts.mjs) after a pause
// in changes, and is tried by the shared retries (app-sends.js) until the server answers, over a reload too. It is quiet:
// a failed one draws nothing and holds no other send. One sender for the whole app, whichever page is open.
// A change is {id, text, files, choice?, fields?, times}: times names each field that changed, a form's by its fields'
// names, and when, by this device's clock. Only those are changes.
//   BoardUI.draftSends.put(root, draft, {now, keepalive})  a change to a draft of the site at root, a ClaudeSite root or
//                                   HUB (form-drafts.js); now sends it without the pause, and keepalive in a request that
//                                   outlives the page
//   BoardUI.draftSends.take(root, drafts, asOf)  a server's answer with every draft it has, {id: draft}, or none where it
//                                   says they haven't changed. One it lacks goes from the device, unless a change to it is
//                                   unsent or it was saved after asOf, the server's time of the answer
//   BoardUI.draftSends.load(root)        asks for them, for a page no board answer reaches; a failure leaves what the
//                                   device has
//   BoardUI.draftSends.of(root, id)      the draft as this device has it, or null
//   BoardUI.draftSends.ids(root)         every draft's id
//   BoardUI.draftSends.flush(root, {id, keepalive})  ends the pause of root's changes, or of one draft's
//   BoardUI.draftSends.again()           tries every one that failed now, as a server is back in reach
//   BoardUI.draftSends.dropAnswered(gone)  drops the drafts of each root gone(root) is true for, but for the unsent
//   BoardUI.draftSends.onKept(fn)        fn({root, id}) hears each draft that changed but for a change put here. → stops it
// Load it after draft-box.js, app-sends.js and device-store.js, and before form-drafts.js.
(function () {
  const { BoardDraftBox, BoardUI } = /** @type {any} */ (globalThis);
  const { retryClock, outboxSends, sendWithin, device, draftRecord } = BoardUI;
  const idOf = (root, id) => `${root}|${id}`;
  const keyOf = (sendId) => `draft|${sendId}`;
  const recordsOf = (root = null) => device.all(root === null ? 'draft|' : `draft|${root}|`);
  const recordAt = (sendId) => device.get(keyOf(sendId));

  // ---- Sending ----
  // By sendId, <root>|<draft id>: the timer of a change still in its pause, the times the last try carried and its
  // answer, and the times of a save sent in a request that outlives the page.
  const pauses = new Map();
  const tried = new Map();
  const answers = new Map();
  const leaving = new Map();
  // The drafts whose board is closed or removed: they wait, unsent, for it to be back.
  const parked = new Set();
  const listeners = new Set();
  const tell = ({ root, id }) => { for (const fn of listeners) fn({ root, id }); };
  const unsent = (root = null) => recordsOf(root).filter((m) => m.unsent.length);
  const timesOf = (m) => draftRecord.unsentOf(m).times;

  async function post(m, { signal, keepalive = false }) {
    const draft = draftRecord.unsentOf(m);
    const r = await fetch(`${m.root}/api/drafts`, { method: 'POST', signal, keepalive, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...draft, text: BoardDraftBox.fit(draft.text) }) });
    if (!r.ok) {
      if (r.headers?.get('x-kickflip-down') === 'removed') parked.add(m.sendId);
      throw Object.assign(new Error(`drafts ${r.status}`), { status: r.status, reason: (await r.json().catch(() => null))?.error });
    }
    return r.json();
  }
  // The server answered a save of the fields in times with the draft as it keeps it, or refused it with none: what
  // changed since stays unsent, to go next.
  const answered = (sendId, times, kept) => device.edit(keyOf(sendId), (m) => (kept ? draftRecord.answered(m, times, kept) : draftRecord.refused(m, times)));

  const clock = retryClock({ later: (ms, fn) => setTimeout(fn, ms), online: () => true, shown: () => false });
  const entries = () => unsent().filter((m) => !parked.has(m.sendId));
  const sends = outboxSends({
    clock, quiet: true, entries, laneOf: (m) => m.sendId, alive: () => true,
    next: (sendId, fresh) => entries().filter((m) => m.sendId === sendId && fresh(m) && !pauses.has(sendId) && !leaving.has(sendId)),
    save(list) {
      for (const { sendId, tries, retryAt } of list) {
        const m = recordAt(sendId);
        if (m.tries !== tries || m.retryAt !== retryAt) device.edit(keyOf(sendId), (now) => now && { ...now, tries, retryAt });
      }
      for (const { sendId } of entries()) if (!list.some((m) => m.sendId === sendId)) answered(sendId, tried.get(sendId), answers.get(sendId));
    },
    async post(m, signal) {
      tried.set(m.sendId, timesOf(m));
      answers.set(m.sendId, await post(m, { signal }));
    },
    sent: (m) => tell({ root: m.root, id: m.draft.id }),
    // One the server refuses, such as a field too long to keep, stays on this device alone.
    refused: (m) => answered(m.sendId, tried.get(m.sendId), null),
    changed: () => {},
  });

  // Sends m now, beside a try that may not outlive the page.
  async function leave(m) {
    const times = timesOf(m);
    const carried = JSON.stringify(times);
    if (leaving.get(m.sendId) === carried) return;
    leaving.set(m.sendId, carried);
    const kept = await sendWithin((signal) => post(m, { signal, keepalive: true })).catch(() => null);
    if (leaving.get(m.sendId) === carried) leaving.delete(m.sendId);
    if (kept) { answered(m.sendId, times, kept); tell({ root: m.root, id: m.draft.id }); }
    sends.flush(m.sendId);
  }
  function go(sendId, keepalive = false) {
    clearTimeout(pauses.get(sendId));
    pauses.delete(sendId);
    const m = recordAt(sendId);
    if (!m?.unsent.length) return;
    if (keepalive) leave(m);
    else if (m.tries) sends.tryNow(sendId);
    else sends.flush(sendId);
  }

  function put(root, draft, { now = false, keepalive = false } = {}) {
    const sendId = idOf(root, draft.id);
    const of = { sendId, root, ts: new Date().toISOString() };
    device.edit(keyOf(sendId), (m) => draftRecord.changed(m, of, draft));
    parked.delete(sendId);
    clearTimeout(pauses.get(sendId));
    if (now || keepalive) go(sendId, keepalive);
    else pauses.set(sendId, setTimeout(() => go(sendId), BoardDraftBox.PAUSE_MS));
  }
  function flush(root, { id = null, keepalive = false } = {}) {
    for (const m of unsent(root)) if ((id === null || m.draft.id === id) && (keepalive || pauses.has(m.sendId))) go(m.sendId, keepalive);
  }

  // ---- The server's drafts ----
  function take(root, drafts, asOf) {
    // It answers, so it is open again.
    for (const { sendId } of recordsOf(root)) if (parked.delete(sendId)) go(sendId);
    if (!drafts) return;
    for (const [id, draft] of Object.entries(drafts)) {
      const sendId = idOf(root, id);
      if (device.edit(keyOf(sendId), (m) => draftRecord.taken(m, { sendId, root, id }, draft))) tell({ root, id });
    }
    // One with no at was never on the server, which refused it.
    for (const { sendId, draft } of recordsOf(root)) {
      if (draft.at <= asOf && !Object.hasOwn(drafts, draft.id)) device.edit(keyOf(sendId), (m) => (m?.unsent.length ? m : undefined));
    }
  }
  async function load(root) {
    // One saved while the answer is on its way may be missing from it.
    const asOf = recordsOf(root).map((m) => m.draft.at ?? '').sort().at(-1) ?? '';
    try {
      const r = await fetch(`${root}/api/drafts`, { cache: 'no-store' });
      if (r.ok) take(root, (await r.json()).drafts, asOf);
    } catch { /* out of reach: the page keeps what it has */ }
  }

  // As the page may go, every change goes at once.
  const leaveAll = () => { for (const { sendId } of unsent()) go(sendId, true); };
  globalThis.document?.addEventListener?.('visibilitychange', () => { if (document.hidden) leaveAll(); else clock.look(); });
  globalThis.addEventListener?.('pagehide', leaveAll);
  globalThis.addEventListener?.('online', clock.all);

  device.onChange((keys, { tab }) => {
    const drafts = keys.filter((key) => key.startsWith('draft|')).map((key) => device.get(key)).filter(Boolean);
    for (const { root, draft } of drafts) tell({ root, id: draft.id });
    if (drafts.length && !tab) sends.resume();
  });

  BoardUI.draftSends = {
    put, flush, take, load,
    of: (root, id) => recordAt(idOf(root, id))?.draft ?? null,
    ids: (root) => recordsOf(root).map((m) => m.draft.id),
    again() {
      const back = [...parked];
      parked.clear();
      clock.all();
      for (const sendId of back) go(sendId);
    },
    dropAnswered(gone) { for (const { sendId, root, unsent: waits } of recordsOf()) if (!waits.length && gone(`${root}/`)) device.edit(keyOf(sendId), () => undefined); },
    onKept(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  // What an earlier page left goes out at once.
  sends.resume();
})();
