// SlackEmoji: Hub › Slack's emoji for each PR state's reaction on its Slack messages, each status a Slack message on a
// Slack-filed task shows (docs/adr/2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md), and the signature that ends every
// message the hub posts (docs/adr/2026-11-18-0434-a-prs-state-is-reactions-again-and-the-signature-is-picked.md), under
// the connector's state. A row per state and the signature, from GET /_hub/api/slack-emoji (hub/views.mjs prEmojiView):
// its title, a text field holding the emoji's name and a preview of it, ? for a name outside the standard emoji.
// docs/adr/2026-12-04-1300-slack-emoji-are-typed-into-plain-text-fields.md: an empty field is the default, named by its
// placeholder. A field saves when it is left or on Enter, through POST /_hub/settings/slack-emoji; Escape puts the saved
// name back.
(function () {
  const FAILED = 'Could not save. Is the host awake?';
  const UNLOADED = 'Could not load the emoji. Is the host awake?';
  const shown = (name) => (name ? `:${name}:` : '');
  const typed = (text) => text.replace(/:/g, '').trim();

  // Draws the rows into root. → {destroy()}
  function mount(root) {
    const { esc } = HubUI;
    let view = null, queue = Promise.resolve(), destroyed = false;
    const sending = new Map(); // kind → {name}, its last save while that is out
    const refused = new Map(); // kind → why its last save failed

    const rowOf = (kind) => view.rows.find((r) => r.kind === kind);
    const savedName = (kind) => (sending.get(kind) ?? rowOf(kind)).name;
    // The name a field's text saves as: the default's own name is the default.
    const nameIn = (kind, text) => (typed(text) === rowOf(kind).standard ? '' : typed(text));
    // An empty name previews the default, faded as its placeholder is.
    function preview(name, standard) {
      const char = view.standard.find((e) => e.name === (name || standard))?.char;
      const [cls, label] = !char ? [' unknown', 'No preview'] : name ? ['', `:${name}:`] : [' faded', `Default, :${standard}:`];
      return `<span class="se-see${cls}" role="img" aria-label="${esc(label)}"><span>${char || '?'}</span></span>`;
    }
    const row = (r) => `<div class="row se-row" data-se-row="${r.kind}"><label class="title" for="se-${r.kind}">${esc(r.title)}</label><span class="se-ctl">`
      + `<input id="se-${r.kind}" class="se-field" data-se="${r.kind}" type="text" value="${esc(shown(r.name))}" placeholder="${esc(shown(r.standard))}" aria-label="${esc(r.title)} emoji" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done">`
      + `<span class="se-preview">${preview(r.name, r.standard)}</span></span></div>`;
    function paint(loadError) {
      if (!view) { root.innerHTML = loadError ? HubUI.flash({ text: loadError, error: true }) : '<p class="note">Loading the emoji…</p>'; return; }
      root.innerHTML = `<h2 class="label">${esc(view.label)}</h2><div class="se-flash"></div><div class="group se-rows">${view.rows.map(row).join('')}</div><p class="note">${esc(view.note)}</p>`;
    }
    // The rows are updated in place, so the field being typed in keeps its focus and caret.
    const field = (kind) => root.querySelector(`[data-se="${kind}"]`);
    const draw = (kind) => { root.querySelector(`[data-se-row="${kind}"] .se-preview`).innerHTML = preview(typed(field(kind).value), rowOf(kind).standard); };
    function mark(kind) {
      if (refused.has(kind)) field(kind).setAttribute('aria-invalid', 'true'); else field(kind).removeAttribute('aria-invalid');
      const why = [...refused.values()].at(-1);
      root.querySelector('.se-flash').innerHTML = why ? HubUI.flash({ text: why, error: true }) : '';
    }
    function show(kind, name) {
      field(kind).value = shown(name);
      refused.delete(kind);
      draw(kind);
      mark(kind);
    }

    async function load() {
      let failed = null;
      try {
        const r = await fetch('/_hub/api/slack-emoji', { cache: 'no-store', headers: { accept: 'application/json' } });
        if (!r.ok) throw new Error();
        view = await r.json();
      } catch { failed = UNLOADED; }
      if (!destroyed) paint(failed);
    }
    // A refused or unsent name stays in its field, to be put right or sent again.
    async function save(kind, sent) {
      let why = null;
      try {
        const r = await fetch('/_hub/settings/slack-emoji', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ state: kind, emoji: sent.name }) });
        const out = await r.json().catch(() => null);
        if (r.ok && out) view = out; else why = out?.error || FAILED;
      } catch { why = FAILED; }
      if (sending.get(kind) !== sent) return;
      sending.delete(kind);
      if (destroyed || nameIn(kind, field(kind).value) !== sent.name) return;
      if (why) { refused.set(kind, why); mark(kind); } else show(kind, rowOf(kind).name);
    }
    function commit(kind) {
      const name = nameIn(kind, field(kind).value);
      if (name === savedName(kind)) { show(kind, name); return; }
      const sent = { name };
      sending.set(kind, sent);
      refused.delete(kind);
      if (!name) field(kind).value = '';
      draw(kind);
      mark(kind);
      // One save at a time, so each answer holds the ones before it.
      queue = queue.then(() => save(kind, sent));
    }

    const kindOf = (e) => e.target.dataset?.se;
    const onInput = (e) => { if (kindOf(e)) { e.target.removeAttribute('aria-invalid'); draw(kindOf(e)); } };
    const onLeave = (e) => { if (kindOf(e)) commit(kindOf(e)); };
    const onKey = (e) => {
      const kind = kindOf(e);
      if (!kind) return;
      if (e.key === 'Enter') commit(kind);
      // Escape on a changed field is the field's alone: the modal under it stays open.
      else if (e.key === 'Escape' && e.target.value !== shown(savedName(kind))) { e.preventDefault(); show(kind, savedName(kind)); }
    };
    const listeners = [['input', onInput], ['focusout', onLeave], ['keydown', onKey]];
    for (const [type, fn] of listeners) root.addEventListener(type, fn);
    paint();
    load();
    return {
      destroy() { destroyed = true; for (const [type, fn] of listeners) root.removeEventListener(type, fn); },
    };
  }

  globalThis.SlackEmoji = { mount };
})();
