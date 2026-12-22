// What the hub page and settings modals share, Board Settings' duration picker included, each through the view's B
// (app.js BoardView.page), so unmounting the view stops it all: loading and refreshing the view's data, posting its
// forms for JSON, and this device's notifications row.
(function () {
  const age = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };

  const FAILED = 'Could not save. Is the host awake?';
  // One view's answers from url, each stamped by the hub in the order it read them (hub/views.mjs nextStamp): whichever
  // way one arrives, a load or a save, the page draws it and its copy in BoardUI.pageCopy keeps it only when none newer
  // shows ([The hub page shows the newest answer by the hub's stamp](../../docs/adr/2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)).
  // shown() → the answer the view holds; paint(data) takes one into it, and draws it unless the view is gone; toast(text)
  // says why a save failed.
  //   offer(data)   takes a live answer and saves its copy beside it, which nothing waits for, as the browser may never
  //                 answer a write ([A save never waits for its copy's write](../../docs/adr/2026-12-22-1052-a-save-never-waits-for-its-copys-write.md))
  //   keep()        saves the view's answer to the copy, after a save that answered with only part of it
  //   save(control, action, body, {group, land, answered})   posts the form body for JSON while control waits (ui.js
  //                 waitOn), group's other buttons disabled; one at a time. land(out) takes the hub's answer, offer by
  //                 default, then answered(out, action) runs while the view shows. The wait ends on the newest answer drawn, one that landed
  //                 meanwhile included; a failed save draws the old value back and toasts. → a promise of the end
  //   saving()      true while a save is out; onRest(fn) calls fn as each ends
  function answers(B, { url, shown, paint, toast = B.toast }) {
    const shape = document.documentElement.dataset.shape;
    let saving = false;
    // The newest answer that landed during a save, drawn as it ends.
    let held = null;
    let rested = () => {};
    const older = (data, than) => data.stamp < than?.stamp;
    const keep = () => BoardUI.pageCopy.saveAnswer(url, shape, shown());
    function offer(data) {
      if (older(data, held ?? shown())) return;
      if (saving) held = data; else paint(data);
      BoardUI.pageCopy.saveAnswer(url, shape, data);
    }
    function save(control, action, body, { group = [], land = offer, answered = (_out, _action) => {} } = {}) {
      if (saving) return Promise.resolve();
      saving = true;
      const work = async () => {
        let failed = null;
        try {
          const r = await fetch(action, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
          const out = await r.json().catch(() => null);
          if (r.ok && out) { await land(out); if (B.alive()) answered(out, action); } else failed = out?.error || FAILED;
        } catch { failed = FAILED; }
        saving = false;
        const newest = held ?? shown();
        held = null;
        if (newest) paint(newest);
        if (failed && B.alive()) toast(failed);
        rested();
      };
      return BoardUI.waitOn(control, work(), { group });
    }
    return { url, shown, paint, offer, keep, save, saving: () => saving, onRest: (fn) => { rested = fn; } };
  }

  // Loads answers' url (above) now and on each of the hub's signals, one at once after a save anywhere and one every 15 s
  // (hub/stream.mjs): signal(fn) subscribes, as the shell hands a view, and calls fn too when a dropped stream reopens.
  // While streaming() is false the page's down-check loads in its place. A signal while the page is hidden, busy(),
  // saving or loading waits until it is not, the header's time then saying how old the data is. The header's refresh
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
      if (document.hidden || loading || answers.saving() || busy()) {
        missed = true;
        if (at && status) status.textContent = age(Date.now() - at);
        return;
      }
      load();
    }
    const freed = () => { if (missed) signalled(); };
    answers.onRest(freed);
    B.on(refresh, 'click', load);
    // A dialog's close event doesn't bubble.
    B.on(B.root, 'close', freed, true);
    B.on(document, 'visibilitychange', () => { if (!document.hidden) signalled(); });
    if (signal) B.own(signal(signalled));
    B.whileDown(streaming, signalled);
    load();
    return load;
  }

  // Until the live answer is in, a tap on any button, checkbox, radio or select under the page is refused with a toast,
  // and so is any form submit, except the READS: the header (refresh, nav, the + button), the New task box (its sends wait
  // in the page's outbox, as do Retry and X on its rows), the buttons that only open or close a sheet or Settings,
  // disclosure toggles and links. A control added to the page is held without anyone listing it. A pause's Custom field
  // ([data-dur-at]) is one, since its tap opens the picker whose close posts.
  const CONTROLS = 'button, input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"], select, [data-dur-at]';
  const READS = '.top, #sheet, a, summary, [data-settings-open], [data-settings-dismiss], .routed button[data-resend], .routed button[data-unsend]';
  // → nothing; waiting(el) says whether the live answer is still out for the element tapped: the whole page's on the hub
  // page, its own part's on Board Settings. A capture listener on B.root stops each such tap and each form submit before
  // any handler sees it.
  function holdUntilLive(B, waiting) {
    const hold = (e) => {
      if (!waiting(e.target) || !e.target.closest || e.target.closest(READS)) return;
      if (e.type === 'click' && !e.target.closest(CONTROLS)) return;
      e.preventDefault();
      e.stopPropagation();
      B.toast('Waiting for the host’s live answer. Try again in a moment.');
    };
    B.on(B.root, 'click', hold, true);
    B.on(B.root, 'submit', hold, true);
  }

  // Every form in the view that posts to /_hub/ saves through answers.save (above) in place of loading a page, which
  // takes land and answered; the control that waits is the tapped button, or else the form's toggle or field, and the
  // form's other buttons are the setting's other choices. A checkbox marked data-submit saves on change, and a time input marked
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
      return answers.save(e.submitter || form.querySelector('input:not([type="hidden"]), select'), action, body, { group: form.querySelectorAll('button'), land: land && ((out) => land(out, action)), answered });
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
      if (el.matches?.('input[data-autosave]') && accepts(el.form?.getAttribute('action') || '', el.form)) save(el);
    });
  }

  // This device's push subscription, as HubUI.deviceRow shows it: Turn on subscribes, Test sends a test push, and each
  // showing of the row tells the hub of a subscription this device no longer has.
  // iOS allows web push only in a Home Screen app, and asks for permission only from a tap, so requestPermission runs
  // first in the tap. paint() redraws the row, never before device() returns; changed() follows a subscription this
  // device just made.
  // state.pushes is on or off where this device can take pushes, and absent where it can't or turning on failed.
  // → {state() for HubUI.deviceRow with the hub's line for an `on` device, busy(), ready: a promise settled once the
  // row first shows}
  function device(B, { paint, changed = () => {} }) {
    let state = null;
    let busy = false;
    const standalone = navigator.standalone || globalThis.matchMedia?.('(display-mode: standalone)').matches;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
    const keyBytes = (k) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const post = (p, body) => fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then((r) => r.json());
    const show = (next) => { if (!B.alive()) return; state = next; paint(); };
    // The endpoint this device last gave the hub, kept in this browser, so that once the subscription goes (the
    // browser dropped or replaced it, or notifications were blocked) the page tells the hub to forget it
    // (docs/adr/2026-11-03-0501-the-hub-reads-healthy-degraded-or-a-site-down.md).
    const KEPT = 'kickflip.push.endpoint';
    const kept = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };
    const keep = (endpoint) => { try { if (endpoint) localStorage.setItem(KEPT, endpoint); else localStorage.removeItem(KEPT); } catch { /* storage blocked here */ } };
    // The id the hub gave that subscription, so the Integrations list marks this device's line (view-hub.js).
    const subscribe = (sub) => post('/_hub/push/subscribe', sub.toJSON()).then(({ id }) => { try { localStorage.setItem('kickflip.push.id', id); } catch { /* storage blocked here */ } });
    const settle = (endpoint = null) => {
      const old = kept();
      if (old && old !== endpoint) post('/_hub/push/unsubscribe', { endpoint: old }).catch(() => {});
      keep(endpoint);
    };

    async function render() {
      if (!('serviceWorker' in navigator) || !('PushManager' in globalThis)) {
        if (ios && !standalone) show({ title: 'Add to Home Screen', sub: 'Tap Share, then Add to Home Screen, and open Claude from your Home Screen to turn on notifications.' });
        return;
      }
      if (Notification.permission === 'denied') {
        settle();
        show({ title: 'Notifications are blocked', sub: `Allow them in ${ios ? 'Settings → Notifications → Claude.' : "this browser's site settings."}` });
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      settle(sub?.toJSON().endpoint);
      if (sub) {
        subscribe(sub).catch(() => {});
        show({ title: 'This device', pushes: 'on', action: { label: 'Test', act: 'test', quiet: true } });
      } else {
        show({ title: 'This device', pushes: 'off', sub: 'Off · Claude sessions tell you here when something needs you.', action: { label: 'Turn on', act: 'on' } });
      }
    }
    async function enable() {
      busy = true;
      show({ ...state, action: { ...state.action, busy: true } });
      try {
        if (await Notification.requestPermission() !== 'granted') { await render(); return; }
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        await navigator.serviceWorker.ready;
        const { key } = await (await fetch('/_hub/push/key')).json();
        const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
        await subscribe(sub);
        await render();
        changed();
      } catch (err) { show({ title: 'Could not turn on notifications', sub: String(err?.message || err) }); }
      finally { busy = false; }
    }
    async function test() {
      show({ ...state, action: { ...state.action, busy: true } });
      const r = await post('/_hub/push/test').catch(() => null);
      show({ ...state, action: { ...state.action, busy: false, label: r?.sent ? 'Sent' : 'Could not send' } });
    }
    B.on(B.root, 'click', (e) => {
      const act = e.target.closest?.('[data-device]')?.dataset.device;
      if (act === 'on') enable(); else if (act === 'test') test();
    });
    const ready = Promise.resolve().then(render).catch(() => {});
    return { state: (line) => (state?.pushes === 'on' ? { ...state, sub: `On · ${line}` } : state), busy: () => busy, ready };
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

  // The one duration picker Pause hub and Pause board share (hub/duration.mjs): chips that post
  // `name` to `action` at once, then Custom, whose date and time posts as `name` too. While its setting is on, `on`
  // replaces it with when it ends and a button that posts `name`=off.
  function durationPicker({ id, title, icon, action, name, choices, on, button }) {
    const { esc } = HubUI;
    if (on) return `<div class="row dur-on">${icon}<span class="body"><span class="text title">${esc(on.title)}</span><form method="post" action="${action}"><button class="btn quiet" name="${name}" value="off">${button}</button></form></span></div>`;
    if (!choices) return '';
    const chips = choices.map((c) => `<button class="btn quiet" name="${name}" value="${esc(c.value)}" aria-label="${esc(`${c.label}, ${c.until}`)}">${esc(c.label)}</button>`).join('');
    return `<div class="block" role="group" aria-labelledby="${id}Title"><div class="dur-head">${icon}<span class="title" id="${id}Title">${title}</span></div><div class="dur-chips"><form class="dur-choices" method="post" action="${action}">${chips}</form><form class="dur-custom" method="post" action="${action}"><input type="hidden" name="${name}"><span class="btn quiet" aria-hidden="true">Custom</span><input type="datetime-local" data-dur-at required aria-label="Custom ${title.toLowerCase()} until a date and time"></form></div></div>`;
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
      if (e.target.matches?.('[data-dur-at]')) saveCustom(e.target);
    });
    return { painted: () => { for (const input of B.root.querySelectorAll('[data-dur-at]')) customBounds(input, true); } };
  }

  globalThis.HubKit = { answers, live, holdUntilLive, forms, device, durationPicker, durationPickers };
})();
