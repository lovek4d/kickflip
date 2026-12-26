// The rules editor on Board Settings and on the Hub page
// (docs/adr/2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md). Every change saves as it is made, an
// edit when focus leaves its box (docs/adr/2026-11-16-2000-edits-save-when-focus-leaves-them.md), an add or a removal
// at once: it hands {rules: [{id?, text}], base: [the ids it loaded]} to the page's save(), whose server merges it
// (hub/rules.mjs applyRules). It brings its own CSS, colours from colors.css only, and takes the page's button classes.
// rows, payload and render are pure, for ui.test.mjs; mount touches the DOM.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const one = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

  const rows = (rules) => (rules || []).map((r) => ({ key: r.id, id: r.id, text: r.text, by: r.by }));
  // next is the list to save; loaded is the list the owner was looking at, whose ids are the base: a rule in the base
  // and not in next was removed, where one in neither is added elsewhere and kept by the server.
  const payload = (next, loaded) => ({
    rules: next.map((r) => (r.id ? { id: r.id, text: r.text } : { text: r.text })),
    base: loaded.filter((r) => r.id).map((r) => r.id),
  });

  // editing: the key of the row open for editing, its box holding text when the save of it failed. buttons: the page's
  // {quiet, icon} classes; icon is ✕'s.
  function render(list, { readOnly = false, editing = null, text = null, buttons = {}, empty = 'No rules yet.' } = {}) {
    if (!list.length) return `<p class="muted small rule-empty">${esc(empty)}</p>`;
    const quiet = esc(buttons.quiet || '');
    return list.map((r) => {
      if (!readOnly && r.key === editing) {
        return `<div class="rule editing" data-key="${esc(r.key)}"><textarea class="rule-input" rows="3" aria-label="Rule text">${esc(text ?? r.text)}</textarea></div>`;
      }
      const meta = r.by === 'claude' ? '<div class="rule-meta"><span class="rule-by">Added by Claude</span></div>' : '';
      const actions = readOnly ? '' : `<div class="rule-actions"><button type="button" class="${quiet}" data-act="edit" aria-label="Edit this rule">Edit</button>
        <button type="button" class="${esc(buttons.icon ?? buttons.quiet ?? '')}" data-act="remove" aria-label="Remove this rule">✕</button></div>`;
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
.rules-editor textarea { box-sizing:border-box; width:100%; min-width:0; resize:vertical; font:inherit; font-size:var(--size-field); color:var(--text); background:var(--panel); border:1px solid var(--line); border-radius:var(--radius-m); padding:6px 8px; }
.rules-editor .rule-add { display:flex; align-items:flex-end; gap:6px; margin-top:8px; }
.rules-editor .rule-add textarea { flex:1; }
.rules-editor .rule-status { min-height:1em; margin-top:6px; font-size:var(--size-status); color:var(--muted); }`;

  // opts: {rules, readOnly, buttons, empty, placeholder, save(payload, at) → Promise}, at being the element whose rule
  // changed. The promise is {rules, message} once the server has the list, null when a newer save took its place, and a
  // refusal throws its reason. A change shows at once; the page names a new rule, so a list sent again adds it once.
  // Sets data-dirty on el while a box is open or holds text, so a page that reloads itself can wait.
  function mount(el, opts) {
    if (!document.getElementById('rules-editor-css')) document.head.insertAdjacentHTML('beforeend', `<style id="rules-editor-css">${CSS}</style>`);
    const b = opts.buttons || {};
    let list = rows(opts.rules);
    let editing = null;
    let typed = null;
    el.classList.add('rules-editor');
    el.innerHTML = `<div class="rule-list"></div>${opts.readOnly ? '' : `<form class="rule-add"><textarea rows="2" placeholder="${esc(opts.placeholder || 'Add a rule')}" aria-label="New rule"></textarea><button type="submit" class="${esc(b.quiet || '')}">Add</button></form>
      <div class="rule-status" role="status" data-rules-status></div>`}`;
    const listEl = el.querySelector('.rule-list');
    const addBox = el.querySelector('.rule-add textarea');
    const status = el.querySelector('.rule-status');
    function mark() {
      if (editing !== null || addBox.value.trim()) el.dataset.dirty = ''; else delete el.dataset.dirty;
    }
    function draw() {
      listEl.innerHTML = render(list, { readOnly: opts.readOnly, editing, text: typed, buttons: b, empty: opts.empty });
      if (opts.readOnly) return;
      mark();
      const input = listEl.querySelector('.rule-input');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
    draw();
    if (opts.readOnly) return { set(rules) { list = rows(rules); draw(); } };
    // Every rule the page has shown, so one taken out of the list is removed even if its add's answer never came.
    const seen = new Map(list.map((r) => [r.key, r]));
    // The saves on their way.
    let out = 0;
    const redraw = () => { if (editing === null) draw(); };
    // Shows next at once and saves it, key being the rule that changed. A refusal puts back the list before it, sent
    // again if the save it took the place of hadn't ended. → whether the server took it, or a newer save's place it
    async function save(next, key = null) {
      const before = list;
      const behind = out > 0;
      list = next;
      for (const r of next) seen.set(r.key, r);
      status.textContent = 'Saving…';
      redraw();
      out += 1;
      try {
        const r = await opts.save(payload(next, [...seen.values()]), (key && listEl.querySelector(`[data-key="${key}"]`)) || status);
        if (!r) return true;
        list = rows(r.rules);
        for (const rule of list) seen.set(rule.key, rule);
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
    // Leaving a rule's box saves it, an emptied or unchanged one reverts; Escape reverts without leaving. A refused edit
    // opens its box again with what was typed.
    async function leaveEdit(input) {
      const row = list.find((r) => r.key === editing);
      const text = one(input.value);
      editing = null;
      typed = null;
      if (!text || text === row.text) { draw(); return; }
      if (await save(list.map((r) => (r === row ? { ...r, text } : r)), row.key) || editing !== null) return;
      editing = row.key;
      typed = text;
      draw();
    }
    listEl.addEventListener('keydown', (ev) => {
      if (!ev.target.matches('.rule-input')) return;
      if (ev.key === 'Escape') { editing = null; typed = null; draw(); }
      else if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); leaveEdit(ev.target); }
    });
    listEl.addEventListener('focusout', (ev) => { if (editing !== null && ev.target.matches('.rule-input')) leaveEdit(ev.target); });
    listEl.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-act]');
      const row = btn && list.find((r) => r.key === btn.closest('.rule').dataset.key);
      if (!row) return;
      if (btn.dataset.act === 'edit') { editing = row.key; typed = null; status.textContent = ''; draw(); return; }
      return save(list.filter((r) => r !== row));
    });
    const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const add = async () => {
      const text = one(addBox.value);
      if (!text) return;
      addBox.value = '';
      const id = newId();
      mark();
      if (await save([...list, { key: id, id, text, by: 'owner' }], id) || addBox.value) return;
      addBox.value = text;
      mark();
    };
    el.querySelector('.rule-add').addEventListener('submit', (ev) => { ev.preventDefault(); add(); });
    // A rule is one line, so Enter adds it; leaving the box adds it too.
    addBox.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); add(); } });
    addBox.addEventListener('focusout', add);
    addBox.addEventListener('input', mark);
    // Newer rules, left while a save is on its way, whose answer brings them.
    return { set(rules) { if (out) return; list = rows(rules); for (const r of list) seen.set(r.key, r); editing = null; typed = null; draw(); } };
  }

  globalThis.RulesEditor = { rows, payload, render, mount, CSS };
})();
