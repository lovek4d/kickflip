// [Every form keeps what you typed](../../docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md)
// What the owner typed or chose in a form and hasn't confirmed, its fields kept as a draft (shared/drafts.mjs) on the
// server of what the form is about: root is a board's ClaudeSite root, or HUB for a form of no board. The id is
// form:<form>, or taskForm(form, key) for a form on a task, so each task and each form holds its own. A field is a string
// or a boolean, and null is one with nothing to keep, as one emptied, or holding what is already saved.
// A change is saved after a pause in typing and as the page hides (draft-box.js), and again until the server has it; the
// newest change to each field wins, by the device's clock.
//   BoardUI.formDrafts.open(root, id, fill)   as a form opens → its draft:
//       fields()          {name: value} as this page has them, to draw the form from
//       set(name, value)  the owner's change
//       ref()             the draft's name for its confirming change ({root, id, names}, as JSON): the change's sender
//                         (changes.js, app-threads.js) empties it once the server has taken the change
//       sent()            ref() for a form still open once confirmed, with when each field changed: emptying it leaves
//                         what was typed since
//       changedAt()       when its newest kept field changed, '' for a draft with none
//       close()           as the form closes, which keeps the draft
//     fill(names) hears each field another device's newer change put in it, but for those changed here since open
//   BoardUI.formDrafts.empty(ref, {keepalive})   the form was confirmed, or what was typed in it discarded; keepalive as
//                                             the page goes
//   BoardUI.formDrafts.ids(root)              the forms of root with something kept
//   BoardUI.formDrafts.watch(root, fn)        fn(id) hears each form of root another device changed, open here or not.
//                                             → stops it
//   BoardUI.formDrafts.take(root, drafts)     a board answer's drafts
//   BoardUI.formDrafts.load(root)             asks for them, for a page no board answer reaches; a failure leaves what
//                                             the page has
// Load it after ui.js and draft-box.js.
(function () {
  const { BoardDraftBox } = /** @type {any} */ (globalThis);
  const HUB = '/_hub';
  const RETRY_MS = 15_000;
  // By root and id: {root, id, fields, heard: the server's draft, times: {name: when} of the changes it hasn't answered
  // for, timer, views: the open forms' {fill, own: the names changed in it}}.
  const forms = new Map();
  const watchers = new Set();
  function formOf(root, id) {
    const key = `${root}|${id}`;
    if (!forms.has(key)) forms.set(key, { root, id, fields: {}, heard: null, times: {}, timer: null, views: new Set() });
    return forms.get(key);
  }
  const urlOf = (root) => `${root}/api/drafts`;

  // A draft of the server's: each field it changed later than this page heard, unless a change here is still unanswered.
  function hear(form, draft) {
    if (draft.at <= (form.heard?.at || '')) return;
    form.heard = draft;
    const changed = Object.keys(draft.times || {}).filter((name) => !(name in form.times) && (draft.fields?.[name] ?? null) !== (form.fields[name] ?? null));
    for (const name of changed) put(form, name, draft.fields?.[name] ?? null);
    for (const view of form.views) {
      const names = changed.filter((name) => !view.own.has(name));
      if (names.length) view.fill(names);
    }
    if (changed.length) for (const { root, fn } of watchers) if (root === form.root) fn(form.id);
  }
  // When a field last changed, by the clock of the device it changed on, '' for never.
  const changedAt = (form, name) => form.times[name] ?? form.heard?.times?.[name] ?? '';
  function put(form, name, value) { if (value === null) delete form.fields[name]; else form.fields[name] = value; }
  function change(form, name, value) {
    put(form, name, value);
    // Later than the change before it, answered or not.
    form.times[name] = BoardDraftBox.stamp({ times: { [name]: form.times[name] ?? form.heard?.times?.[name] } }, name);
  }
  function saveIn(form, ms) {
    clearTimeout(form.timer);
    form.timer = setTimeout(() => save(form), ms);
  }
  async function save(form, keepalive = false) {
    clearTimeout(form.timer);
    const times = { ...form.times };
    const names = Object.keys(times);
    if (!names.length) return;
    const answered = () => { for (const name of names) if (form.times[name] === times[name]) delete form.times[name]; };
    const fields = Object.fromEntries(names.map((name) => [name, form.fields[name] ?? null]));
    try {
      const kept = await globalThis.BoardUI.throughRestart(() => BoardDraftBox.post({ url: () => urlOf(form.root) }, { id: form.id, text: '', files: [], fields, times }, keepalive));
      answered();
      hear(form, kept);
    } catch (e) {
      // One the server refuses, such as a field too long to keep, stays in its box alone.
      if (e.status === 400) answered(); else saveIn(form, RETRY_MS);
    }
  }
  const saveAll = () => { for (const form of forms.values()) save(form, true); };

  function take(root, drafts) {
    for (const [id, draft] of Object.entries(drafts || {})) if (id.startsWith('form:')) hear(formOf(root, id), draft);
  }
  async function load(root) {
    try {
      const r = await fetch(urlOf(root), { cache: 'no-store' });
      if (r.ok) take(root, (await r.json()).drafts);
    } catch { /* out of reach: the page keeps what it has */ }
  }

  function open(root, id, fill) {
    const form = formOf(root, id);
    const view = { fill, own: new Set() };
    form.views.add(view);
    return {
      fields: () => ({ ...form.fields }),
      set(name, value) {
        if ((form.fields[name] ?? null) === value) return;
        view.own.add(name);
        change(form, name, value);
        saveIn(form, BoardDraftBox.PAUSE_MS);
      },
      ref: () => ({ root, id, names: Object.keys(form.fields) }),
      sent: () => ({ root, id, names: Object.keys(form.fields), times: Object.fromEntries(Object.keys(form.fields).map((name) => [name, changedAt(form, name)])) }),
      changedAt: () => Object.keys(form.fields).map((name) => changedAt(form, name)).sort().at(-1) ?? '',
      close() { form.views.delete(view); save(form); },
    };
  }
  function empty({ root, id, names, times = null }, { keepalive = false } = {}) {
    const form = formOf(root, id);
    if (times) {
      // At the time each was sent, so the newest change still wins: what was typed since stays, on any device.
      for (const [name, at] of Object.entries(times)) {
        if (changedAt(form, name) > at) continue;
        put(form, name, null);
        form.times[name] = new Date(Date.parse(at) + 1).toISOString();
      }
    } else for (const name of new Set([...names, ...Object.keys(form.fields)])) change(form, name, null);
    save(form, keepalive);
  }
  // The forms of root with something kept.
  const ids = (root) => [...forms.values()].filter((form) => form.root === root && Object.keys(form.fields).length).map((form) => form.id);
  function watch(root, fn) {
    const watcher = { root, fn };
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  }

  // Coming back to the page, an open form takes what another device typed meanwhile.
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (document.hidden) saveAll();
    else for (const root of new Set([...forms.values()].filter((form) => form.views.size).map((form) => form.root))) load(root);
  });
  globalThis.addEventListener?.('pagehide', saveAll);

  globalThis.BoardUI.formDrafts = { HUB, taskForm: (form, key) => `form:${form}:item:${key}`, open, empty, ids, watch, take, load };
})();
