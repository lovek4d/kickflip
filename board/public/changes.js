// [A change sent again runs once and never undoes a newer one](../../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
// The settings' own sender, for the hub page, Hub settings and Board settings: a change shows on its control at once and
// is sent until the server takes it or refuses it (app-sends.js), whichever page is open. The control pulses meanwhile,
// red from the first failed try. It is one for the whole app, and a change left by a reload goes on from this device's
// store (device-store.js), but for a secret, which is never stored, and a tap, which starts something on the host and so
// goes with its page
// ([What you start or change with no signal is sent once you're back](../../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)).
// A setting is newest wins; closing, reopening or deleting a board, and placing or dismissing a routed message, is first
// wins ([What you change goes straight into the device's copy](../../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)).
// Needs ui.js, ui-sheet.js, app-sends.js and device-store.js; toasts.js when it toasts.
(function () {
  const { retryClock, outboxSends, stateOf, openSheets, madeNow, heardOf, iconText, device } = globalThis.BoardUI;
  const SET = 'set|';
  const inOrder = (list) => list.sort((a, b) => a.ts.localeCompare(b.ts));

  // {sendId, name, url, method, type, body, ts, at?, value?, secret?, tap?} and what app-sends.js adds. ts is when the owner made it.
  let entries = inOrder(device.all(SET));
  let online = true;
  const waiting = new Map();
  const answers = new Map();
  // By setting, why its last change was refused, and where that shows: {why, at}.
  const refusals = new Map();
  const heard = new Set();
  // The views that draw a change themselves, told as one is made, fails its try or ends.
  const watchers = new Set();
  // By send id, its try under way: {cut, what cuts it off, ended, a promise of its end}.
  const tries = new Map();

  function save(list) {
    const had = new Set(entries.map((m) => m.sendId));
    for (const m of entries) if (!list.some((o) => o.sendId === m.sendId)) device.edit(SET + m.sendId, () => undefined);
    // One another tab saw answered doesn't come back.
    for (const m of list) if (!m.secret && !m.tap && !entries.includes(m)) device.edit(SET + m.sendId, (now) => (now || !had.has(m.sendId) ? m : undefined));
    entries = list;
  }

  // ---- The control ----
  // What finds el again once its view is drawn again: its form's action and hidden fields with its own name, else its tag,
  // id and data attributes.
  function placeOf(el) {
    const form = el.closest?.('form[action]');
    if (form) {
      return { action: form.getAttribute('action'), hidden: hiddenOf(form), name: el.getAttribute('name'), option: el.tagName === 'BUTTON' ? el.getAttribute('value') : null };
    }
    const named = [...el.attributes].filter(({ name }) => name === 'id' || name.startsWith('data-') || (name === 'value' && el.tagName === 'BUTTON'));
    return el.tagName.toLowerCase() + named.map(({ name, value }) => (value ? `[${name}="${CSS.escape(value)}"]` : `[${name}]`)).join('');
  }
  const hiddenOf = (form) => JSON.stringify([...form.querySelectorAll('input[type="hidden"]')].map((i) => [i.getAttribute('name'), i.getAttribute('value')]));
  function find(at) {
    if (!at || !globalThis.document?.body) return null;
    if (typeof at === 'string') return document.body.querySelector(at);
    const form = [...document.body.querySelectorAll('form')].find((f) => f.getAttribute('action') === at.action && hiddenOf(f) === at.hidden);
    if (!form) return null;
    // A stepper's buttons take new values as it steps, so its number is its mark.
    if (form.dataset.step) return form.querySelector('input');
    const named = [...form.querySelectorAll(at.name ? `[name="${at.name}"]` : 'button')];
    return at.option === null ? named[0] ?? null : named.find((b) => b.getAttribute('value') === at.option) ?? null;
  }
  // Draws value on its control: a checkbox, a field, one of a row of choices, or a stepper (ui-hub.js), which steps on from it.
  function put(el, value) {
    if (value === undefined) return;
    const step = el.closest('form[data-step]');
    if (step) globalThis.HubUI.stepTo(step, Number(value));
    else if (el.getAttribute('type') === 'checkbox') el.checked = value;
    else if (el.hasAttribute('aria-pressed')) for (const b of el.parentElement.querySelectorAll('[aria-pressed]')) b.setAttribute('aria-pressed', String(b === el));
    // A box being typed in keeps its words, and one the owner emptied and left (data-emptied) stays empty.
    else if (el.tagName !== 'BUTTON' && el !== document.activeElement && el.getAttribute('data-emptied') === null) el.value = value;
  }
  const marked = new Map();
  const notes = new Map();
  const wordsOf = (m) => (m.tap ? (m.tries ? 'Not sent, retrying' : 'Sending') : m.tries ? 'Not saved, retrying' : 'Saving');
  function unmark(el) {
    el.classList.remove('changing');
    el.classList.remove('retrying');
    el.removeAttribute('title');
    el.removeAttribute('aria-description');
  }
  // Every change on its way, on its control, and every refusal's reason under its own. A view calls it once it has drawn.
  function draw() {
    const now = new Map(entries.map((m) => [find(m.at), m]));
    now.delete(null);
    for (const el of marked.keys()) if (!now.has(el)) { unmark(el); marked.delete(el); }
    for (const [el, m] of now) {
      put(el, m.value);
      el.classList.add('changing');
      el.classList.toggle('retrying', Boolean(m.tries));
      el.setAttribute('title', wordsOf(m));
      el.setAttribute('aria-description', wordsOf(m));
      marked.set(el, m);
    }
    for (const [name, note] of notes) if (!refusals.has(name)) { note.remove(); notes.delete(name); }
    for (const [name, { why, at }] of refusals) {
      const el = find(at);
      if (!el || notes.get(name)?.isConnected) continue;
      const note = document.createElement('p');
      note.setAttribute('class', 'change-refused');
      note.setAttribute('role', 'alert');
      note.textContent = `Not saved: ${why}`;
      // A stepper's reason goes under its row, which has no room beside it.
      const beside = el.closest('.ub-row') ?? el.closest('form, label, [role="group"]') ?? el;
      beside.parentNode.insertBefore(note, beside.nextSibling);
      notes.set(name, note);
    }
  }
  function changed() {
    draw();
    for (const fn of watchers) fn();
  }
  function onScreen(at) {
    const el = !globalThis.document?.hidden && find(at);
    if (!el) return false;
    const box = el.getBoundingClientRect();
    return (box.width > 0 || box.height > 0) && box.bottom > 0 && box.top < innerHeight;
  }

  // ---- Sending ----
  const clock = retryClock({ later: (ms, fn) => setTimeout(fn, ms), online: () => online, shown: (m) => onScreen(m.at) });
  // r is an answer from a hub or a board, which is in reach again, with the latest time it has taken.
  function reached(r) {
    heardOf(r);
    if (online) return;
    online = true;
    clock.all();
  }
  function post(m, signal) {
    const cut = new AbortController();
    signal.addEventListener('abort', () => cut.abort());
    const answered = tryOnce(m, cut.signal);
    const over = () => { tries.delete(m.sendId); };
    tries.set(m.sendId, { cut, ended: answered.then(over, over) });
    return answered;
  }
  // The answers of a server that has no such address, which no retry changes.
  const NO_ADDRESS = [404, 405];
  async function tryOnce(m, signal) {
    const r = await fetch(m.url, { method: m.method, signal, keepalive: Boolean(m.keepalive && !m.tries), body: m.body,
      headers: { accept: 'application/json', ...(m.type ? { 'content-type': m.type } : {}), 'x-kickflip-send': m.sendId, 'x-kickflip-setting': encodeURIComponent(m.name), 'x-kickflip-made': m.ts } })
      .catch((e) => { throw Object.assign(e, { unreachable: true }); });
    const out = await r.json().catch(() => null);
    // Only a server that takes changes says the latest it took, so the hub's page in a stopped board's place doesn't.
    if (!out && NO_ADDRESS.includes(r.status) && r.headers?.get?.('x-kickflip-changed')) {
      reached(r);
      const reason = `the server takes no such change (it answered ${r.status})`;
      throw Object.assign(new Error(reason), { status: r.status, reason });
    }
    // A page of the hub's in the board's place, a sign-in's or a restart's, is no answer to the change.
    if (!out || r.headers?.get?.('x-kickflip-restarting')) throw Object.assign(new Error(`answered ${r.status}`), { unreachable: true });
    reached(r);
    // One a newer change took the place of meanwhile has nobody to hear it.
    if (waiting.has(m.sendId) || entries.some((o) => o.sendId === m.sendId)) answers.set(m.sendId, out);
    if (!r.ok) throw Object.assign(new Error(out.error || `answered ${r.status}`), { status: r.status, reason: out.error });
  }
  function settle(m, result) {
    const out = answers.get(m.sendId);
    answers.delete(m.sendId);
    const resolve = waiting.get(m.sendId);
    waiting.delete(m.sendId);
    const ended = { out, already: out?.already, ...result };
    if (resolve) resolve(ended);
    // One an earlier page sent has nothing waiting on it, so the views load what it changed.
    else if (!ended.replaced) for (const fn of heard) fn(m, ended);
  }
  let toasts = null, under = null;
  // Says text over whatever shows, in the top sheet, as one beneath it would hide the toast.
  function toast(text) {
    const top = openSheets().at(-1) ?? document.body;
    if (top !== under) { toasts?.destroy(); toasts = globalThis.BoardToasts.create(top); under = top; }
    toasts.toast(text);
  }
  const refusedToast = (why) => toast(`Not saved: ${why}`);
  // Why name's change wasn't taken: under its control at, or as a toast while that is off the screen.
  function say(name, why, at) { if (onScreen(at)) refusals.set(name, { why, at }); else refusedToast(why); }
  const sends = outboxSends({
    clock, entries: () => entries, save, laneOf: (m) => m.sendId, next: (id, fresh) => entries.filter((m) => m.sendId === id && fresh(m)),
    post, alive: () => true, unreachable: () => { online = false; }, changed,
    takeBack: null, gone: null,
    sent(m) {
      if (m.draft) globalThis.BoardUI.formDrafts.empty(m.draft);
      settle(m, { ok: true, retried: Boolean(m.tries) });
    },
    refused(m, why) {
      if (m.at && !m.quiet) say(m.name, why, m.at);
      save(entries.filter((o) => o.sendId !== m.sendId));
      settle(m, { ok: false, why });
    },
  });

  // Sends one change: a POST, or method, of body to url, form fields or an object sent as JSON. name is what it sets, by
  // default its url: a second change to it takes the first's place. at is its control and value what that control shows
  // meanwhile. quiet: the caller shows a refusal itself. secret: it is kept in this page alone. tap: so is this, which
  // starts something on the host rather than sets it. draft: the form's draft it confirms (form-drafts.js ref), emptied
  // once the server has taken it, after a reload too.
  // → a promise of {ok, out, already?, retried?, why?} once the server has taken or refused it, which may be long after
  // the view is gone, or {replaced: true}, or {takenBack: true}. already: it changed nothing now, so what the server holds
  // is to be loaded. retried: it took more than one try.
  function send({ url, name = url, method = 'POST', body = undefined, at = undefined, value = undefined, quiet = false, secret = false, tap = false, keepalive = false, draft = undefined }) {
    const older = entries.filter((m) => m.name === name);
    save(entries.filter((m) => !older.includes(m)));
    for (const m of older) settle(m, { replaced: true });
    refusals.delete(name);
    const ts = madeNow();
    const form = body instanceof URLSearchParams;
    const m = { sendId: `${Date.parse(ts).toString(36)}-${Math.random().toString(36).slice(2, 10)}`, name, url, method, ts,
      ...(body === undefined ? {} : { type: form ? 'application/x-www-form-urlencoded' : 'application/json', body: form ? body.toString() : JSON.stringify(body) }),
      ...(at ? { at: typeof at === 'string' ? at : placeOf(at) } : {}), ...(value === undefined ? {} : { value }), ...(quiet ? { quiet } : {}), ...(secret ? { secret } : {}), ...(tap ? { tap } : {}), ...(keepalive ? { keepalive } : {}), ...(draft ? { draft } : {}) };
    save([...entries, m]);
    const ended = new Promise((resolve) => { waiting.set(m.sendId, resolve); });
    changed();
    sends.flush(m.sendId);
    return ended;
  }
  // Drops the change to name before it goes, cutting off a try under way. letEnd: that try goes on, as the server may
  // be saving it. → a promise of the try's end, when what the server holds can be read
  async function takeBack(name, { letEnd = false } = {}) {
    const m = entries.find((o) => o.name === name);
    if (!m) return;
    const trying = tries.get(m.sendId);
    save(entries.filter((o) => o !== m));
    if (!letEnd) trying?.cut.abort();
    settle(m, { takenBack: true });
    changed();
    await trying?.ended;
  }

  globalThis.document?.addEventListener?.('visibilitychange', () => { if (document.hidden) clock.hide(); else clock.look(); });
  globalThis.addEventListener?.('online', () => { online = true; clock.all(); });
  sends.resume();
  // What an earlier page left, from a store that opened after this page did. One set again here since is over.
  device.onChange((keys, { tab }) => {
    if (tab) return;
    const left = keys.filter((key) => key.startsWith(SET)).map((key) => device.get(key)).filter((m) => m && !entries.some((o) => o.sendId === m.sendId));
    if (!left.length) return;
    const over = left.filter((m) => entries.some((o) => o.name === m.name));
    for (const m of over) device.edit(SET + m.sendId, () => undefined);
    entries = inOrder([...entries, ...left.filter((m) => !over.includes(m))]);
    changed();
    sends.resume();
  });

  globalThis.BoardUI.changes = {
    send, draw, reached, takeBack, toast,
    // Says a quiet change's refusal over whatever shows, its own view being gone.
    refusedToast,
    // An entry on el the page itself won't send as a change of name, said as the server's refusal of one is.
    refuse(name, why, el) { say(name, why, placeOf(el)); draw(); },
    // The change to name on its way, {value, body as sent, since when it was made, state: sending | retrying}, or null.
    of(name) { const m = entries.find((o) => o.name === name); return m ? { value: m.value, body: m.body, since: m.ts, state: stateOf(m).state } : null; },
    // "retrying…" under a red pulse, as HTML for the line beside name's Save, while its change is being tried again, else ''.
    retryingWords: (name) => (entries.find((o) => o.name === name)?.tries ? `<span class="not-sent">${iconText('pulse', 'red', '')}retrying…</span>` : ''),
    // fn() hears each change made, each failed try and each end, for a view that draws one itself. → stops it
    watch: (fn) => { watchers.add(fn); return () => watchers.delete(fn); },
    // fn(change, {ok, out, already?, why?}) hears each one an earlier page made as it ends. → stops it
    onLeft: (fn) => { heard.add(fn); return () => heard.delete(fn); },
    // The same for a change whose own view closed before it ended, so the view opened since draws what it set.
    left(m, ended) { for (const fn of heard) fn(m, ended); },
    // Drops the refusals' reasons, as their view goes, or the one of the setting name, as the owner changes what it was about.
    forget(name = undefined) { if (name === undefined) refusals.clear(); else refusals.delete(name); draw(); },
  };
})();
