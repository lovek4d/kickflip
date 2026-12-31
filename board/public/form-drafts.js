// [Every form keeps what you typed](../../docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md)
// What the owner typed or chose in a form and hasn't confirmed, its fields kept as a draft (shared/drafts.mjs) on the
// server of what the form is about: root is a board's ClaudeSite root, or HUB for a form of no board. The id is
// form:<form>, or taskForm(form, key) for a form on a task, so each task and each form holds its own. A field is a string
// or a boolean, and null is one with nothing to keep, as one emptied, or holding what is already saved.
// Each change goes to draft-sends.js, which keeps it on this device and sends it until the server has it; the newest
// change to each field wins, by the device's clock.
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
// Load it after ui.js and draft-sends.js.
(function () {
  const { BoardDraftBox, BoardUI: { draftSends } } = /** @type {any} */ (globalThis);
  const HUB = '/_hub';
  const isForm = (id) => id.startsWith('form:');
  // By root and id: {root, id, fields, heard: the server's draft, views: the open forms' {fill, own: the names changed in
  // it}}.
  const forms = new Map();
  const watchers = new Set();
  // The changes the server hasn't answered for.
  const unanswered = ({ root, id }) => draftSends.of(root, id) ?? { fields: {}, times: {} };
  function put(form, name, value) { if (value === null) delete form.fields[name]; else form.fields[name] = value; }
  function formOf(root, id) {
    const key = `${root}|${id}`;
    if (!forms.has(key)) {
      const form = { root, id, fields: {}, heard: null, views: new Set() };
      for (const [name, value] of Object.entries(unanswered(form).fields)) put(form, name, value);
      forms.set(key, form);
    }
    return forms.get(key);
  }

  function hear(form, draft) {
    if (draft.at <= (form.heard?.at || '')) return false;
    form.heard = draft;
    return true;
  }
  // The server's fields in place of the page's, but for those with a change here it hasn't answered for.
  function settle(form) {
    const { fields = {}, times = {} } = form.heard;
    const mine = unanswered(form).times;
    const changed = Object.keys(times).filter((name) => !(name in mine) && (fields[name] ?? null) !== (form.fields[name] ?? null));
    for (const name of changed) put(form, name, fields[name] ?? null);
    for (const view of form.views) {
      const names = changed.filter((name) => !view.own.has(name));
      if (names.length) view.fill(names);
    }
    if (changed.length) for (const { root, fn } of watchers) if (root === form.root) fn(form.id);
  }
  // When a field last changed, by the clock of the device it changed on, '' for never.
  const changedAt = (form, name) => unanswered(form).times[name] ?? form.heard?.times?.[name] ?? '';
  // Changes fields, {name: value}, each at its time in times, or now, later than the change before it, answered or not.
  function change(form, fields, times = {}, how = {}) {
    const names = Object.keys(fields);
    if (!names.length) return;
    for (const name of names) put(form, name, fields[name]);
    const at = (name) => times[name] ?? BoardDraftBox.stamp({ times: { [name]: changedAt(form, name) } }, name);
    draftSends.put(form.root, { id: form.id, text: '', files: [], fields, times: Object.fromEntries(names.map((name) => [name, at(name)])) }, how);
  }

  function take(root, drafts) {
    for (const [id, draft] of Object.entries(drafts || {})) {
      if (!isForm(id)) continue;
      const form = formOf(root, id);
      if (hear(form, draft)) settle(form);
    }
  }
  async function load(root) {
    try {
      const r = await fetch(`${root}/api/drafts`, { cache: 'no-store' });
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
        change(form, { [name]: value });
      },
      ref: () => ({ root, id, names: Object.keys(form.fields) }),
      sent: () => ({ root, id, names: Object.keys(form.fields), times: Object.fromEntries(Object.keys(form.fields).map((name) => [name, changedAt(form, name)])) }),
      changedAt: () => Object.keys(form.fields).map((name) => changedAt(form, name)).sort().at(-1) ?? '',
      close() { form.views.delete(view); draftSends.flush(root, { id }); },
    };
  }
  function empty({ root, id, names, times = null }, { keepalive = false } = {}) {
    const form = formOf(root, id);
    const nulls = (list) => Object.fromEntries(list.map((name) => [name, null]));
    if (times) {
      // At the time each was sent, so the newest change still wins: what was typed since stays, on any device.
      const sent = Object.keys(times).filter((name) => changedAt(form, name) <= times[name]);
      change(form, nulls(sent), Object.fromEntries(sent.map((name) => [name, new Date(Date.parse(times[name]) + 1).toISOString()])), { now: true, keepalive });
    } else change(form, nulls([...new Set([...names, ...Object.keys(form.fields)])]), {}, { now: true, keepalive });
  }
  // The forms of root with something kept.
  const ids = (root) => [...forms.values()].filter((form) => form.root === root && Object.keys(form.fields).length).map((form) => form.id);
  function watch(root, fn) {
    const watcher = { root, fn };
    watchers.add(watcher);
    return () => watchers.delete(watcher);
  }

  draftSends.onKept(({ root, id }, kept) => {
    if (!isForm(id)) return;
    const form = formOf(root, id);
    hear(form, kept);
    settle(form);
  });
  // What an earlier page left unsent.
  for (const { root, draft } of draftSends.all()) if (isForm(draft.id)) formOf(root, draft.id);
  // Coming back to the page, an open form takes what another device typed meanwhile.
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (!document.hidden) for (const root of new Set([...forms.values()].filter((form) => form.views.size).map((form) => form.root))) load(root);
  });

  globalThis.BoardUI.formDrafts = { HUB, taskForm: (form, key) => `form:${form}:item:${key}`, open, empty, ids, watch, take, load };
})();
