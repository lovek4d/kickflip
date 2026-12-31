// What the hub page and settings modals share, Board Settings' duration picker included, each through the view's B
// (app.js BoardView.page), so unmounting the view stops it all: loading and refreshing the view's data, posting its
// forms for JSON, and this device's notifications.
(function () {
  const age = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };

  // One view's answers from url, each stamped by the hub in the order it read them (hub/stamp.mjs nextStamp): whichever
  // way one arrives, a load or a save, the page draws it and its copy in BoardUI.pageCopy keeps it only when none newer
  // shows ([The hub page shows the newest answer by the hub's stamp](../../docs/adr/2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)).
  // shown() → the answer the view holds; paint(data) takes one into it, and draws it unless the view is gone, with the
  // changes on their way over it (changes.js draw).
  //   offer(data)   takes a live answer and saves its copy beside it, which nothing waits for, as the browser may never
  //                 answer a write ([A save never waits for its copy's write](../../docs/adr/2026-12-22-1052-a-save-never-waits-for-its-copys-write.md))
  //   keep()        saves the view's answer to the copy, after a save that answered with only part of it
  //   save(control, action, body, {value, name, land, answered})   sends the form body as a change of the setting name
  //                 (changes.js send), action by default, control showing value at once and pulsing until the hub has it.
  //                 land(out) takes the hub's answer, offer by default, then answered(out, action) runs while the view
  //                 shows. A refused one draws the old value back. → a promise of the end
  //   load()        loads a live answer (live, below)
  function answers(B, { url, shown, paint }) {
    const shape = document.documentElement.dataset.shape;
    const { changes } = globalThis.BoardUI;
    const keep = () => BoardUI.pageCopy.saveAnswer(url, shape, shown());
    function offer(data) {
      // What shows is drawn again, as a change's control may still hold the value it sent.
      if (data.stamp < shown()?.stamp) { paint(shown()); return; }
      paint(data);
      BoardUI.pageCopy.saveAnswer(url, shape, data);
    }
    const kept = { url, shown, paint, offer, keep, save, load: async () => {} };
    async function save(control, action, body, { value = undefined, name = action, land = offer, answered = (_out, _action) => {} } = {}) {
      const { ok, out, already, replaced } = await changes.send({ url: action, name, body, at: control, value });
      if (replaced) return;
      if (!ok) { if (shown()) paint(shown()); return; }
      if (already) { await kept.load(); return; }
      await land(out);
      if (B.alive()) answered(out, action);
    }
    B.own(changes.onLeft(() => kept.load()));
    B.atUnmount(changes.forget);
    return kept;
  }

  // Loads answers' url (above) now and on each of the hub's signals, one at once after a save anywhere and one every 15 s
  // (hub/stream.mjs): signal(fn) subscribes, as the shell hands a view, and calls fn too when a dropped stream reopens.
  // While streaming() is false the page's down-check loads in its place. A signal while the page is hidden, busy()
  // or loading waits until it is not, the header's time then saying how old the data is. The header's refresh
  // button loads at once. The last answer, a copy of this shape, paints at once while the first load is out, its time saying
  // how old it is (docs/adr/2026-11-17-1700-the-hub-page-paints-its-last-answer-at-once.md). paint(null) means a load
  // failed with no answer to show. linked(online) hears whether each load reached the host, the first one marking the
  // live answer in or out. → load()
  function live(B, { answers, signal, streaming = () => false, busy = () => false, linked = (_online) => {} }) {
    const { url, shown, paint } = answers;
    const refresh = B.$('#refresh');
    const status = B.$('#status');
    let at = 0;
    let loaded = false;
    let loading = 0;
    let missed = false;
    const shape = document.documentElement.dataset.shape;
    // Read beside the first load, which never waits for it ([The board never waits for its saved copy](../../docs/adr/2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)):
    // one that comes after an answer paints only if the hub stamped it higher. A copy the page can't draw is left for the
    // live answer.
    BoardUI.pageCopy.read(url).then((c) => {
      if (!shape || c?.body?.shape !== shape || !B.alive()) return;
      const { data } = c.body;
      if (!shown() || data.stamp > shown().stamp) paint(data);
      if (status && !loaded) status.textContent = age(Date.now() - Date.parse(c.savedAt));
    }).catch((e) => console.error(e));
    async function load() {
      missed = false;
      loading++;
      if (refresh) refresh.disabled = true;
      refresh?.classList.add('spinning');
      const timeout = new AbortController();
      const stopTimer = B.later(B.loadTimeout, () => timeout.abort());
      try {
        const r = await fetch(url, { cache: 'no-store', signal: timeout.signal, headers: { accept: 'application/json' } });
        if (!r.ok) throw new Error(String(r.status));
        const data = await r.json();
        globalThis.BoardUI.changes.reached(r);
        stopTimer();
        if (!B.alive()) return;
        at = Date.now();
        globalThis.AppShell?.codeSeen?.(r.headers?.get('x-hub-code'));
        answers.offer(data);
        linked(true);
        if (status) status.textContent = 'now';
      } catch {
        stopTimer();
        if (!B.alive()) return;
        linked(false);
        if (!shown()) paint(null);
        if (status) status.innerHTML = BoardUI.statusLine(undefined, { link: 'offline' });
      }
      loaded = true;
      if (refresh) refresh.disabled = false;
      refresh?.classList.remove('spinning');
      const gear = B.$('#settingsLink');
      gear?.removeAttribute('aria-disabled');
      gear?.removeAttribute('tabindex');
      loading--;
      freed();
    }
    function signalled() {
      if (document.hidden || loading || busy()) {
        missed = true;
        if (at && status) status.textContent = age(Date.now() - at);
        return;
      }
      load();
    }
    const freed = () => { if (missed) signalled(); };
    answers.load = load;
    B.on(refresh, 'click', load);
    // A dialog's close event doesn't bubble.
    B.on(B.root, 'close', freed, true);
    B.on(document, 'visibilitychange', () => { if (!document.hidden) signalled(); });
    if (signal) B.own(signal(signalled));
    B.whileDown(streaming, signalled);
    load();
    return load;
  }

  // [What you start or change with no signal is sent once you're back](../../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
  // A page or Settings drawn from its saved copy takes changes, but for the few controls that need the live answer first.
  // why(el) → the words saying why el waits, while it does, else nothing. A tap on one, or its form's submit, is stopped
  // before any handler sees it, and says them.
  function holdUntilLive(B, why) {
    const hold = (e) => {
      const words = why(e.target);
      if (!words) return;
      e.preventDefault();
      e.stopPropagation();
      globalThis.BoardUI.changes.toast(words);
    };
    B.on(B.root, 'click', hold, true);
    B.on(B.root, 'submit', hold, true);
  }

  // Every form in the view that posts to /_hub/ saves through answers.save (above) in place of loading a page, which
  // takes land and answered; its control is the tapped button, or else the form's toggle or field. A form's hidden fields
  // say which setting of its action's it is, such as an overnight job. A checkbox marked data-submit saves on change, and a time input marked
  // data-autosave once its picker closes, so turning an iOS wheel doesn't save each value it passes. accepts(action, form)
  // limits it to some of those forms, since the Hub page and its hub settings each wire their own over one root.
  function forms(B, { answers, land, answered, accepts = () => true }) {
    B.on(B.root, 'submit', (e) => {
      if (e.defaultPrevented) return;
      const form = e.target;
      const action = form.getAttribute?.('action') || '';
      if (!action.startsWith('/_hub/') || !accepts(action, form)) return;
      e.preventDefault();
      const body = new URLSearchParams(new FormData(form));
      if (e.submitter?.name) body.append(e.submitter.name, e.submitter.value);
      const field = form.querySelector('input:not([type="hidden"]), select');
      const value = e.submitter ? e.submitter.value : field?.getAttribute('type') === 'checkbox' ? field.checked : field?.value;
      // A duration's hidden field holds the time picked, not which setting it is.
      const which = [...form.querySelectorAll('input[type="hidden"][value]:not([data-dur-value])')].map((i) => i.value);
      return answers.save(e.submitter || field, action, body, { name: [action, ...which].join(' '), value, land: land && ((out) => land(out, action)), answered });
    });
    const save = (el) => { if (el.value && el.value !== el.defaultValue && el.checkValidity()) el.form.requestSubmit(); };
    B.on(B.root, 'change', (e) => {
      const el = e.target;
      if (el.form && !accepts(el.form.getAttribute('action') || '', el.form)) return;
      if (el.matches?.('input[data-submit]')) el.form.requestSubmit();
      else if (el.matches?.('input[data-autosave]') && document.activeElement !== el) save(el);
    });
    B.on(B.root, 'focusout', (e) => {
      const el = e.target;
      if (el.matches?.('input[data-autosave]') && globalThis.BoardDraftBox.left(el) && accepts(el.form?.getAttribute('action') || '', el.form)) save(el);
    });
  }

  // [Notifications belong to a device](../../docs/adr/2026-12-30-1830-notifications-belong-to-a-device.md)
  // This browser's push subscription, which the hub keeps under the device it is signed in as. The hub's answer, never the
  // subscription alone, says whether this device gets notifications, as they can be turned off from another device.
  const pushPost = async (p, body = {}) => {
    const r = await globalThis.BoardUI.hubChange(p, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error || `The hub answered ${r.status}`);
    return out;
  };
  // The endpoint this browser last gave the hub, kept here, so the hub hears which one a new one replaces, or that it went.
  const KEPT = 'kickflip.push.endpoint';
  const keptEndpoint = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };
  const keepEndpoint = (endpoint) => { try { if (endpoint) localStorage.setItem(KEPT, endpoint); else localStorage.removeItem(KEPT); } catch { /* storage blocked here */ } };
  // What gives the hub this browser's subscription. on: the owner is turning notifications on here, which alone adds a
  // device the hub doesn't hold.
  function subscriptionBody(sub, { on = false } = {}) {
    const json = sub.toJSON();
    const was = keptEndpoint();
    return { ...json, ...(was && was !== json.endpoint ? { was } : {}), ...(on ? { on } : {}) };
  }
  // Gives the hub this browser's subscription as a page shows. → whether this device gets notifications
  async function postSubscription(sub) {
    const out = await pushPost('/_hub/push/subscribe', subscriptionBody(sub));
    keepEndpoint(sub.toJSON().endpoint);
    return out.on;
  }

  // Whether this device can take notifications, for Hub settings › Devices. Each showing gives the hub this browser's
  // subscription, or tells it of one that went.
  // iOS allows web push only in a Home Screen app, and asks for permission only from a tap, so requestPermission runs
  // first in the tap. paint() follows each change of state, never before device() returns.
  // → {state(): null while unknown, else {kind, why}, kind one of ready, blocked, install (an iPhone's Home Screen app is
  // needed), unsupported or failed (turning on did, why saying how), turnOn({at}): the selector of its switch, resolves once it has ended, test(): resolves to whether a
  // device took a test push, busy(), ready: a promise settled once the state is known and the hub has heard it}
  function device(B, { paint }) {
    const { changes } = globalThis.BoardUI;
    let state = null;
    let busy = false;
    const standalone = navigator.standalone || globalThis.matchMedia?.('(display-mode: standalone)').matches;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
    const keyBytes = (k) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const show = (kind, why = '') => { if (!B.alive()) return; state = { kind, why }; paint(); };
    async function forget() {
      const old = keptEndpoint();
      if (!old) return;
      await pushPost('/_hub/push/unsubscribe', { endpoint: old });
      keepEndpoint(null);
    }

    async function render() {
      if (!('serviceWorker' in navigator) || !('PushManager' in globalThis)) { show(ios && !standalone ? 'install' : 'unsupported'); return; }
      if (Notification.permission === 'denied') {
        show('blocked', `Allow them in ${ios ? 'Settings → Notifications → Claude.' : "this browser's site settings."}`);
        await forget();
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      show('ready');
      if (sub) await postSubscription(sub); else await forget();
    }
    async function turnOn({ at }) {
      busy = true;
      // Each step the hub answers is sent until it does (changes.js), the switch at marked meanwhile.
      const step = async (request) => {
        const { out, why } = await changes.send({ ...request, name: 'notifications here', at, value: true, tap: true, quiet: true });
        if (why) throw new Error(why);
        return out;
      };
      try {
        if (await Notification.requestPermission() !== 'granted') { await render(); return; }
        const { key } = await step({ url: '/_hub/push/key', method: 'GET' });
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
        await step({ url: '/_hub/push/subscribe', body: subscriptionBody(sub, { on: true }) });
        keepEndpoint(sub.toJSON().endpoint);
        show('ready');
      } catch (err) { show('failed', String(err?.message || err)); }
      finally { busy = false; }
    }
    const test = () => pushPost('/_hub/push/test').then((r) => r.sent > 0, () => false);
    const ready = Promise.resolve().then(render).catch(() => {});
    return { state: () => state, turnOn, test, busy: () => busy, ready };
  }

  // datetime-local speaks the device's clock; the picker's hidden field carries its UTC ISO value to the server.
  const localInput = (d) => {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  function customBounds(input, reset = false) {
    const now = Date.now();
    input.min = localInput(new Date(now + 60_000));
    input.max = localInput(new Date(now + 30 * 86_400_000));
    if (reset) input.value = input.defaultValue = localInput(new Date(now + 3_600_000));
  }

  // Pause hub's duration picker (hub/duration.mjs): chips that post
  // `name` to `action` at once, then Custom, whose date and time posts as `name` too. While its setting is on, `on`
  // replaces it with when it ends and a button that posts `name`=off.
  function durationPicker({ id, title, icon, action, name, choices, on, button }) {
    const { esc } = HubUI;
    if (on) return `<div class="row dur-on">${icon}<span class="body"><span class="text title">${esc(on.title)}</span><form method="post" action="${action}"><button class="btn quiet" name="${name}" value="off">${button}</button></form></span></div>`;
    if (!choices) return '';
    const chips = choices.map((c) => `<button class="btn quiet" name="${name}" value="${esc(c.value)}" aria-label="${esc(`${c.label}, ${c.until}`)}">${esc(c.label)}</button>`).join('');
    return `<div class="block" role="group" aria-labelledby="${id}Title"><div class="dur-head">${icon}<span class="title" id="${id}Title">${title}</span></div><div class="dur-chips"><form class="dur-choices" method="post" action="${action}">${chips}</form><form class="dur-custom" method="post" action="${action}"><input type="hidden" name="${name}" data-dur-value><span class="btn quiet" aria-hidden="true">Custom</span><input type="datetime-local" data-dur-at required aria-label="Custom ${title.toLowerCase()} until a date and time"></form></div></div>`;
  }

  // Wires every duration picker under B.root: Custom opens its picker, and closing it submits its form with the time
  // chosen. → painted(), which a view calls after drawing a picker to set Custom's bounds and suggested time.
  function durationPickers(B) {
    let openPicker = null;
    B.on(B.root, 'click', (e) => {
      const input = e.target.closest?.('[data-dur-at]');
      if (!input) return;
      openPicker = input;
      customBounds(input, input.value === input.defaultValue);
      try { input.showPicker(); } catch { /* iOS opens its wheel on the tap itself. */ }
    });
    // A chip's pointerdown comes before Custom's focusout; without this reset Custom posts first and the chip's post is dropped.
    B.on(B.root, 'pointerdown', (e) => {
      const input = e.target.closest?.('.dur-choices button') && e.target.closest('.dur-chips')?.querySelector('[data-dur-at]');
      if (!input) return;
      openPicker = null;
      input.value = input.defaultValue;
    });
    // Closing an opened picker accepts its suggested time; an unchanged field reached by Tab does nothing.
    const saveCustom = (input) => {
      if (!input.value || (input !== openPicker && input.value === input.defaultValue) || !input.checkValidity()) return;
      const at = new Date(input.value);
      if (Number.isNaN(at.getTime())) return;
      input.form.querySelector('input[type="hidden"]').value = at.toISOString();
      input.form.requestSubmit();
      openPicker = null;
      input.defaultValue = input.value;
    };
    B.on(B.root, 'change', (e) => {
      if (e.target.matches?.('[data-dur-at]') && document.activeElement !== e.target) saveCustom(e.target);
    });
    B.on(B.root, 'focusout', (e) => {
      if (e.target.matches?.('[data-dur-at]') && globalThis.BoardDraftBox.left(e.target)) saveCustom(e.target);
    });
    return { painted: () => { for (const input of B.root.querySelectorAll('[data-dur-at]')) customBounds(input, true); } };
  }

  globalThis.HubKit = { answers, live, holdUntilLive, forms, device, postSubscription, durationPicker, durationPickers };
})();
