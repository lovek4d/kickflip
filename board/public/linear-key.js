// Hub's token slot for Linear's key. The Hub settings modal for Linear mounts it, and the External tickets
// picker (tickets-control.js) opens Linear's over Board settings or New board when Linear is tapped without a working key
// (docs/adr/2026-11-02-1712-a-board-picks-linear-only-while-hubs-key-works.md). A token saves on paste, change or Enter
// through POST /_hub/settings/<kind>, which checks it with the service; state is hub/views.mjs settingsView's `<kind>`.
(function () {
  const works = (state) => Boolean(state?.set && !state.refused);
  const KINDS = {
    linear: { field: 'key', input: 'linearKey', checking: 'Checking the key with Linear…', first: 'Paste a Linear API key', replace: 'Paste a new key to replace it', label: 'Linear API key',
      note: 'Stays on the host. Boards use it to list teams and projects, create issues and move the ones that are yours. A board can pick Linear for its tickets only while this key works.',
      confirm: 'Boards on Linear fall back to internal tickets, and their tasks keep the Linear tickets they have. Remove the Linear key?' },
  };

  function slot(kind, state, checking) {
    const { esc, row, tile } = HubUI;
    const k = KINDS[kind];
    const sub = checking ? `${globalThis.BoardUI.iconText('spinner', 'current', '')}${k.checking}`
      : `${state.down ? `<span class="st wait">${esc(state.down)}</span> · ` : ''}${state.keys
        ? esc(state.sub).replace(esc(state.keys.label), `<a href="${esc(state.keys.url)}" target="_blank" rel="noopener">${esc(state.keys.label)}</a>`)
        : esc(state.sub)}`;
    const remove = state.set && !checking ? `<button type="button" class="btn quiet danger" data-${kind}-remove>Remove</button>` : '';
    const placeholder = checking ? 'Checking…' : state.set ? k.replace : k.first;
    return `<div class="group">${row({ icon: tile('key', state.refused ? 'var(--color-notice)' : 'var(--color-quiet)'), title: esc(state.title), sub, wrap: !works(state), trail: remove })}`
      + `<form class="block lk-form"><input id="${k.input}" name="${k.field}" type="password" required${checking ? ' disabled' : ''} placeholder="${placeholder}" aria-label="${k.label}" autocomplete="off" autocapitalize="off" spellcheck="false"></form></div>`
      + `<p class="note">${k.note}</p>`;
  }

  const hubSettings = () => fetch('/_hub/api/settings', { cache: 'no-store', headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`answered ${r.status}`))));

  // Draws kind's slot into root and saves from it (changes.js), the token kept in this page alone while it is on its way,
  // also once the slot is destroyed. saved(out) gets each answer, /_hub/api/settings's JSON, before the slot repaints;
  // worked() follows a saved token the service accepted.
  // → {settled(): a promise that resolves once no save is out, state(), set(state) unless one is, destroy()}
  function mount(root, { kind = 'linear', state, saved = (_out) => {}, worked = () => {} }) {
    const k = KINDS[kind];
    const input = `#${k.input}`;
    const { changes } = globalThis.BoardUI;
    let current = state, checking = false, pending = null, destroyed = false;
    const paint = () => {
      const typed = root.querySelector(input)?.value || '';
      root.innerHTML = slot(kind, current, checking);
      if (!checking) root.querySelector(input).value = typed;
      changes.draw();
    };
    function post(body) {
      checking = body.has(k.field);
      pending = changes.send({ url: `/_hub/settings/${kind}`, at: input, secret: true, body }).then(async ({ ok, out, already }) => {
        const answer = already ? await hubSettings() : ok ? out : null;
        if (answer) { current = answer[kind]; saved(answer); }
        const key = checking;
        checking = false;
        pending = null;
        if (destroyed) return;
        paint();
        if (key && works(current)) worked();
      });
      paint();
    }
    const save = (value) => { if (!pending && value.trim()) post(new URLSearchParams({ [k.field]: value.trim() })); };
    const onPaste = (e) => {
      const text = e.clipboardData?.getData('text');
      if (!e.target.matches?.(input) || !text) return;
      e.preventDefault();
      e.target.value = text.trim();
      save(e.target.value);
    };
    const onChange = (e) => { if (e.target.matches?.(input)) save(e.target.value); };
    const onSubmit = (e) => {
      if (!e.target.matches?.('.lk-form')) return;
      e.preventDefault();
      save(e.target.querySelector(input).value);
    };
    const onClick = async (e) => {
      if (!e.target.closest?.(`[data-${kind}-remove]`) || pending) return;
      if (await BoardDialogs.confirm(k.confirm) && !destroyed) post(new URLSearchParams({ remove: '1' }));
    };
    const listeners = [['paste', onPaste], ['change', onChange], ['submit', onSubmit], ['click', onClick]];
    for (const [type, fn] of listeners) root.addEventListener(type, fn);
    paint();
    return {
      settled: () => pending || Promise.resolve(),
      state: () => current,
      set(next) { if (!pending) { current = next; paint(); } },
      destroy() { destroyed = true; for (const [type, fn] of listeners) root.removeEventListener(type, fn); },
    };
  }

  // The slot in a modal of its own over the page. It closes itself once a pasted key works, and Done, ✕, Escape and the
  // backdrop close it at any time. → a promise of whether the key works, once it is closed and no save is out
  function open() {
    const previous = document.activeElement;
    const wrap = document.createElement('div');
    // hub.css styles the slot under .hub-view main; sheets.css draws both as display: contents.
    wrap.setAttribute('class', 'hub-view lk-over');
    wrap.innerHTML = `<main><dialog class="settings-modal hub-modal" id="linearKeyModal" aria-labelledby="linearKeyTitle">${globalThis.BoardUI.sheetHead({ id: 'linearKeyTitle', title: 'Linear', sub: 'Hub settings', close: 'data-lk-done', label: 'Close Linear key', focus: true })}`
      + '<div class="set settings-body"><div class="setting-content"><p class="note">Loading…</p></div></div><div class="settings-footer"><button type="button" data-lk-done>Done</button></div></dialog></main>';
    document.body.appendChild(wrap);
    const dialog = wrap.querySelector('dialog');
    const content = wrap.querySelector('.setting-content');
    let key = null, finished = false, resolve;
    const result = new Promise((r) => { resolve = r; });
    function finish() {
      if (finished) return;
      finished = true;
      key?.destroy();
      globalThis.BoardUI.closeSheet(dialog);
    }
    dialog.addEventListener('close', async () => {
      if (dialog.open) return; // shown again in its place (ui-sheet.js restack)
      wrap.remove();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      await key?.settled();
      resolve(works(key?.state()));
    });
    dialog.addEventListener('click', (e) => {
      if (e.target.closest?.('[data-lk-done]')) { finish(); return; }
      if (!BoardUI.onBackdrop(e, dialog)) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) finish();
    });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(); });
    BoardUI.swipeToDismiss(dialog);
    BoardUI.openSheet(dialog);
    hubSettings().then((out) => {
      if (finished) return;
      key = mount(content, { state: out.linear, worked: finish });
    }).catch(() => { if (!finished) content.innerHTML = '<p class="note">Offline. Is the host awake?</p>'; });
    return result;
  }

  globalThis.LinearKey = { works, mount, open };
})();
