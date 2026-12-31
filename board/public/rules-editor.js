// The rules editor on Board Settings and on the Hub page
// (docs/adr/2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md). Every change saves as it is made, an
// edit when focus leaves its box (docs/adr/2026-11-16-2000-edits-save-when-focus-leaves-them.md), an add or a removal
// at once: it hands {rules: [{id, text?}], base: [the ids it loaded]} to the page's save(), whose server merges it
// (hub/rules.mjs applyRules). What is typed and not yet saved is a draft (form-drafts.js), form:rule-add for the add box
// and form:rule:<id> for a rule's edit ([A half-typed rule is kept as a draft](../../docs/adr/2026-12-30-2215-a-half-typed-rule-is-kept-as-a-draft.md)).
// It brings its own CSS, colours from colors.css only, and takes the page's button classes. rows, payload and render are
// pure, for ui.test.mjs; mount touches the DOM.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const one = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

  const rows = (rules) => (rules || []).map((r) => ({ key: r.id, id: r.id, text: r.text, by: r.by }));
  // next is the list to save; seen holds the ids the owner has looked at, the base: a rule in the base and not in next was
  // removed, where one in neither is added elsewhere and kept by the server. held is {id: text} as the server last gave
  // it: a rule still reading so goes without its text, so a list from an old copy never undoes another device's edit.
  const payload = (next, seen, held) => ({
    rules: next.map((r) => (held.get(r.id) === r.text ? { id: r.id } : { id: r.id, text: r.text })),
    base: [...seen],
  });

  // editing: {key: text} of the rows open for editing, text being what was typed, else the rule's own. An emptied one
  // says so, with its ✕. buttons: the page's {quiet, icon} classes; icon is ✕'s.
  /** @param {any[]} list @param {{ readOnly?: boolean, editing?: Record<string, string | undefined>, buttons?: { quiet?: string, icon?: string }, empty?: string }} [how] */
  function render(list, { readOnly = false, editing = {}, buttons = {}, empty = 'No rules yet.' } = {}) {
    if (!list.length) return `<p class="muted small rule-empty">${esc(empty)}</p>`;
    const quiet = esc(buttons.quiet || '');
    const remove = `<button type="button" class="${esc(buttons.icon ?? buttons.quiet ?? '')}" data-act="remove" aria-label="Remove this rule">✕</button>`;
    return list.map((r) => {
      if (!readOnly && Object.hasOwn(editing, r.key)) {
        const text = editing[r.key] ?? r.text;
        return `<div class="rule editing" data-key="${esc(r.key)}"><textarea class="rule-input" rows="3" aria-label="Rule text">${esc(text)}</textarea>
        <div class="rule-need"${one(text) ? ' hidden' : ''}><span>A rule needs words.</span>${remove}</div></div>`;
      }
      const meta = r.by === 'claude' ? '<div class="rule-meta"><span class="rule-by">Added by Claude</span></div>' : '';
      const actions = readOnly ? '' : `<div class="rule-actions"><button type="button" class="${quiet}" data-act="edit" aria-label="Edit this rule">Edit</button>
        ${remove}</div>`;
      return `<div class="rule" data-key="${esc(r.key)}"><div class="rule-body"><div class="rule-text">${esc(r.text)}</div>${meta}</div>${actions}</div>`;
    }).join('');
  }

  const CSS = `.rules-editor .rule { display:flex; align-items:flex-start; gap:8px; padding:9px 10px; margin:6px 0; border:1px solid var(--line); border-radius:var(--radius-l); background:var(--panel); }
.rules-editor .rule.editing { flex-direction:column; align-items:stretch; }
.rules-editor .rule-body { flex:1; min-width:0; }
.rules-editor .rule-text { overflow-wrap:anywhere; }
.rules-editor .rule-meta { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-by { padding:0 6px; border-radius:var(--radius-s); background:var(--chip); color:var(--muted); }
.rules-editor .rule-actions { flex:none; display:flex; gap:4px; }
.rules-editor .rule-need { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-need[hidden] { display:none; }
.rules-editor textarea { box-sizing:border-box; width:100%; min-width:0; resize:vertical; font:inherit; font-size:var(--size-field); color:var(--text); background:var(--panel); border:1px solid var(--line); border-radius:var(--radius-m); padding:6px 8px; }
.rules-editor .rule-add { display:flex; align-items:flex-end; gap:6px; margin-top:8px; }
.rules-editor .rule-add textarea { flex:1; }
.rules-editor .rule-status { min-height:1em; margin-top:6px; font-size:var(--size-status); color:var(--muted); }`;

  // opts: {rules, readOnly, buttons, empty, placeholder, drafts, save(payload, at, draft) → Promise}, drafts being the
  // root whose store keeps what is typed (form-drafts.js), at the element whose rule changed, and draft the one the change
  // confirms (form-drafts.js ref), if any. The promise is {rules, message} once the server has the list, null when a newer
  // save took its place, and a refusal throws its reason. A change shows at once; the page names a new rule, so a list
  // sent again adds it once. → {set(rules), close()}, close() as the page lets the editor go
  function mount(el, opts) {
    if (!document.getElementById('rules-editor-css')) document.head.insertAdjacentHTML('beforeend', `<style id="rules-editor-css">${CSS}</style>`);
    const b = opts.buttons || {};
    let list = rows(opts.rules);
    el.classList.add('rules-editor');
    el.innerHTML = `<div class="rule-list"></div>${opts.readOnly ? '' : `<form class="rule-add"><textarea rows="2" placeholder="${esc(opts.placeholder || 'Add a rule')}" aria-label="New rule"></textarea><button type="submit" class="${esc(b.quiet || '')}">Add</button></form>
      <div class="rule-status" role="status" data-rules-status></div>`}`;
    const listEl = el.querySelector('.rule-list');
    const addBox = el.querySelector('.rule-add textarea');
    const status = el.querySelector('.rule-status');
    // The rows the owner opened or typed in here. A row whose draft differs from its rule is open besides.
    const editing = new Set();
    // Each box's draft: the add box's under '', a rule's under its key.
    const forms = new Map();
    let closed = false;
    let drawing = false;
    function formOf(key) {
      if (!forms.has(key)) forms.set(key, globalThis.BoardUI.formDrafts.open(opts.drafts, key ? `form:rule:${key}` : 'form:rule-add', () => heard(key)));
      return forms.get(key);
    }
    const typed = (key) => formOf(key).fields().text;
    const keyOf = (el) => el.closest('.rule').dataset.key;
    const inputOf = (key) => listEl.querySelector(`.rule[data-key="${key}"] .rule-input`);
    // The element focus is on its way to while a box's focusout runs, which has no focus yet.
    let heading = null;
    const focusedInput = () => {
      const at = heading ?? document.activeElement;
      return listEl.contains(at) && at.matches('.rule-input') ? /** @type {HTMLTextAreaElement} */ (at) : null;
    };
    function focus(key, from, to = from) {
      const input = inputOf(key);
      if (!input) return;
      input.focus();
      input.setSelectionRange(from ?? input.value.length, to ?? input.value.length);
    }
    function draw() {
      if (closed) return;
      const at = focusedInput();
      const [key, from, to] = at ? [keyOf(at), at.selectionStart, at.selectionEnd] : [];
      const open = {};
      for (const r of opts.readOnly ? [] : list) {
        const text = typed(r.key);
        if (editing.has(r.key) || (text !== undefined && one(text) !== r.text)) open[r.key] = text;
      }
      // Taking a focused box out of the page says focusout.
      drawing = true;
      listEl.innerHTML = render(list, { readOnly: opts.readOnly, editing: open, buttons: b, empty: opts.empty });
      if (key) focus(key, from, to);
      drawing = false;
    }
    // Another device's newer change to a box's draft.
    function heard(key) {
      if (closed) return;
      if (key) draw(); else addBox.value = typed('') ?? '';
    }
    if (opts.readOnly) { draw(); return { set(rules) { list = rows(rules); draw(); }, close() {} }; }
    addBox.value = typed('') ?? '';
    draw();
    // The id of every rule the page has shown, so one taken out of the list is removed even if its add's answer never came,
    // and each rule's text as the server last gave it.
    const seen = new Set();
    let held = new Map();
    const given = () => { held = new Map(list.map((r) => [r.id, r.text])); for (const r of list) seen.add(r.id); };
    given();
    // The saves on their way.
    let out = 0;
    // A box being typed in is left as it is.
    const redraw = () => { if (!focusedInput()) draw(); };
    // The server has what from's box held: its draft empties, of that alone, and the box hears other devices anew.
    function confirm(from, draft) {
      globalThis.BoardUI.formDrafts.empty(draft);
      if (closed) return;
      forms.get(from).close();
      forms.delete(from);
      formOf(from);
    }
    // Shows next at once and saves it, key being the rule that changed and from the box whose draft this confirms. A
    // refusal puts back the list before it, sent again if the save it took the place of hadn't ended. → whether the server
    // took it, or a newer save's place it
    async function save(next, key = null, from = undefined) {
      const before = list;
      const behind = out > 0;
      const draft = from === undefined ? undefined : formOf(from).sent();
      list = next;
      for (const r of next) seen.add(r.id);
      status.textContent = 'Saving…';
      draw();
      out += 1;
      try {
        const r = await opts.save(payload(next, seen, held), (key && listEl.querySelector(`[data-key="${key}"]`)) || status, draft);
        if (draft) confirm(from, draft);
        if (!r) return true;
        list = rows(r.rules);
        given();
        status.textContent = r.message;
        return true;
      } catch (e) {
        list = before;
        if (behind) await save(before);
        status.textContent = e.message;
        return false;
      } finally {
        out -= 1;
        redraw();
      }
    }
    // Leaving a rule's box saves it, and an unchanged one closes. An emptied one stays open: the saved rule holds until
    // new words are typed. A refused edit's draft opens its box again.
    function leaveEdit(input) {
      const key = keyOf(input);
      const row = list.find((r) => r.key === key);
      const text = one(input.value);
      if (row && !text) return;
      editing.delete(key);
      if (!row || text === row.text) { formOf(key).set('text', null); draw(); return; }
      formOf(key).set('text', input.value);
      return save(list.map((r) => (r === row ? { ...r, text } : r)), key, key);
    }
    // Whether a box's focusout is the owner leaving it: not a window or tab switch, which leaves the box the focused one,
    // nor its dialog closing, nor a redraw taking it away.
    const left = (box) => !drawing && document.activeElement !== box && el.closest('dialog')?.open !== false;
    // Runs save() for a box the owner left, keeping the box they are on their way to.
    function leaving(ev, save) {
      if (!left(ev.target)) return;
      heading = ev.relatedTarget;
      save();
      heading = null;
    }
    listEl.addEventListener('input', (ev) => {
      if (!ev.target.matches('.rule-input')) return;
      const key = keyOf(ev.target);
      const row = list.find((r) => r.key === key);
      editing.add(key);
      formOf(key).set('text', ev.target.value === row?.text ? null : ev.target.value);
      ev.target.closest('.rule').querySelector('.rule-need').hidden = Boolean(one(ev.target.value));
    });
    listEl.addEventListener('keydown', (ev) => {
      if (!ev.target.matches('.rule-input')) return;
      if (ev.key === 'Escape') {
        const key = keyOf(ev.target);
        editing.delete(key);
        formOf(key).set('text', null);
        draw();
      } else if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); leaveEdit(ev.target); }
    });
    listEl.addEventListener('focusout', (ev) => { if (ev.target.matches('.rule-input')) leaving(ev, () => leaveEdit(ev.target)); });
    listEl.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-act]');
      const row = btn && list.find((r) => r.key === keyOf(btn));
      if (!row) return;
      if (btn.dataset.act === 'edit') { editing.add(row.key); status.textContent = ''; draw(); focus(row.key); return; }
      editing.delete(row.key);
      return save(list.filter((r) => r !== row), null, row.key);
    });
    const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const add = async () => {
      const text = one(addBox.value);
      if (!text) return;
      formOf('').set('text', addBox.value);
      addBox.value = '';
      const id = newId();
      if (await save([...list, { key: id, id, text, by: 'owner' }], id, '') || addBox.value) return;
      addBox.value = text;
    };
    el.querySelector('.rule-add').addEventListener('submit', (ev) => { ev.preventDefault(); add(); });
    // A rule is one line, so Enter adds it; leaving the box adds it too.
    addBox.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); add(); } });
    addBox.addEventListener('focusout', (ev) => leaving(ev, add));
    addBox.addEventListener('input', () => formOf('').set('text', addBox.value.trim() ? addBox.value : null));
    return {
      // Newer rules, left while a save is on its way, whose answer brings them.
      set(rules) {
        if (out) return;
        list = rows(rules);
        given();
        // Words a change an earlier page left has since added.
        if (typed('') === undefined) addBox.value = '';
        redraw();
      },
      close() {
        closed = true;
        for (const form of forms.values()) form.close();
      },
    };
  }

  globalThis.RulesEditor = { rows, payload, render, mount, CSS };
})();
