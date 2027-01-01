// The rules editor on Board Settings and on the Hub page: an add box, then a group for each of hub/rules.mjs AUDIENCES and
// one for everyone, each rule a card in every group it is for
// ([Each rule says which agents it's for](../../docs/adr/2026-12-31-2045-each-rule-says-which-agents-its-for.md)). Every
// change saves as it is made, an edit when focus leaves its box
// (docs/adr/2026-11-16-2000-edits-save-when-focus-leaves-them.md), an add by Add or Enter, a move or a removal at its tap:
// it hands {rules: [{id, text?, for?}], base: [the ids it loaded]} to the page's save(), whose server merges it
// (hub/rules.mjs applyRules). What is typed or picked and not yet saved is a draft (form-drafts.js), form:rule-add for the
// add box and form:rule:<id> for a rule's edit ([A half-typed rule is kept as a draft](../../docs/adr/2026-12-30-2215-a-half-typed-rule-is-kept-as-a-draft.md)).
// It brings its own CSS, colours from colors.css only, and takes the page's button classes. rows, payload and render are
// pure, for ui.test.mjs; mount touches the DOM.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const one = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

  const AGENTS = [['orchestrator', 'Orchestrator'], ['builders', 'Builders'], ['planners', 'Planners']];
  const NAME = Object.fromEntries(AGENTS);
  const GROUPS = [['everyone', 'Everyone', 'Every agent is told these'], ...AGENTS.map(([id, name]) => [id, name, 'Told these and Everyone’s'])];
  const COVERS = 'Builders includes the helpers a build asks for. Planners includes the agents that draw prototypes and write reports.';

  // for: the agents told the rule, none of them for everyone.
  const rows = (rules) => (rules || []).map((r) => ({ key: r.id, id: r.id, text: r.text, by: r.by, at: r.at, edited: r.edited, for: r.for ?? [] }));
  const groupsOf = (r) => (r.for.length ? r.for : ['everyone']);
  // next is the list to save; seen holds the ids the owner has looked at, the base: a rule in the base and not in next was
  // removed, where one in neither is added elsewhere and kept by the server. held is {id: row} as the server last gave it:
  // a rule goes with only what differs from there, so a list from an old copy never undoes another device's change.
  const payload = (next, seen, held) => ({
    rules: next.map((r) => {
      const had = held.get(r.id) ?? { for: [] };
      return { id: r.id, ...(had.text === r.text ? {} : { text: r.text }), ...(String(had.for) === String(r.for) ? {} : { for: [...r.for] }) };
    }),
    base: [...seen],
  });

  // Who a rule for `to` is for once the owner taps v, '' being Everyone. All of them picked is everyone.
  function toggled(to, v) {
    const next = v ? AGENTS.map(([a]) => a).filter((a) => (a === v) !== to.includes(a)) : [];
    return next.length === AGENTS.length ? [] : next;
  }
  const picks = (to, act) => [['', 'Everyone'], ...AGENTS].map(([v, name]) => `<button type="button" class="rule-pick" data-act="${act}" data-to="${v}" aria-pressed="${v ? to.includes(v) : !to.length}">${name}</button>`).join('');
  // The orchestrator is told at once; any other agent is given the rules there are as it starts.
  function savedWords(to) {
    if (!to.length) return 'Saved. The orchestrator is told now, other agents as they start.';
    const others = to.filter((a) => a !== 'orchestrator').map((a) => NAME[a]).join(' and ');
    if (others.length && to.includes('orchestrator')) return `Saved. The orchestrator is told now, ${others.toLowerCase()} as they start.`;
    return others ? `Saved. ${others} are told as they start.` : 'Saved. The orchestrator is told now.';
  }

  const day = (iso) => {
    const d = new Date(iso);
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(Date.now() - d.getTime() > 365 * 86_400_000 ? { year: 'numeric' } : {}) });
  };
  const madeBy = (r) => `${r.by === 'claude' ? 'Added by Claude' : 'Added by you'}${r.at ? `, ${day(r.at)}` : ''}${r.edited ? ` · edited ${day(r.edited)}` : ''}`;

  // The groups, newest rule first in each. hub: the hub's rules, shown on a board's own settings, where they can't be
  // changed. editing: {key: {text, at}} of the rules open for editing, text being what was typed, else the rule's own, and
  // at the group whose card holds the box. An emptied one says so, with its ✕. picking: {key, at} of the card whose Move is
  // open. said: {key, text, bad} of the last change to a rule. buttons: the page's {quiet, icon} classes; icon is ✕'s.
  /** @param {any[]} list @param {{ hub?: any[], editing?: Record<string, { text?: string, at: string }>, picking?: { key: string, at: string } | null, said?: { key: string, text: string, bad: boolean }, buttons?: { quiet?: string, icon?: string } }} [how] */
  function render(list, { hub = [], editing = {}, picking = null, said = { key: '', text: '', bad: false }, buttons = {} } = {}) {
    const quiet = esc(buttons.quiet || '');
    const remove = `<button type="button" class="${esc(buttons.icon ?? buttons.quiet ?? '')}" data-act="remove" aria-label="Remove this rule">✕</button>`;
    const also = (r, at) => (r.for.length > 1 ? `<span class="rule-tag">Also ${r.for.filter((a) => a !== at).map((a) => NAME[a]).join(', ')}</span>` : '');
    const hubCard = (r, at) => `<div class="rule rule-card of-hub"><div class="rule-text">${esc(r.text)}</div><div class="rule-line"><span class="rule-tag">Every board</span>${also(r, at)}<span>${madeBy(r)}</span><span class="rule-actions"><a class="button" href="/_hub/#rules">Hub settings ›</a></span></div></div>`;
    function card(r, at) {
      const open = editing[r.key]?.at === at ? editing[r.key] : null;
      const text = open && (open.text ?? r.text);
      const moving = picking?.key === r.key && picking.at === at;
      const body = open ? `<textarea class="rule-input" rows="4" aria-label="Rule text">${esc(text)}</textarea><div class="rule-need"${one(text) ? ' hidden' : ''}><span>A rule needs words.</span>${remove}</div>` : `<div class="rule-text">${esc(r.text)}</div>`;
      const actions = open ? '' : `<span class="rule-actions"><button type="button" class="${quiet}" data-act="move" aria-expanded="${moving}" aria-label="Move this rule">Move</button><button type="button" class="${quiet}" data-act="edit" aria-label="Edit this rule">Edit</button>${remove}</span>`;
      const mine = said.key === r.key;
      return `<div class="rule rule-card${open ? ' editing' : ''}" data-key="${esc(r.key)}" data-at="${at}">${body}<div class="rule-line">${also(r, at)}<span>${madeBy(r)}</span>${actions}</div>${
        moving ? `<div class="rule-move"><div class="rule-picks" role="group" aria-label="Who this rule is for">${picks(r.for, 'to')}</div><p>${COVERS}</p></div>` : ''
      }<div class="rule-said${mine && said.bad ? ' bad' : ''}" role="status">${mine ? esc(said.text) : ''}</div></div>`;
    }
    return GROUPS.map(([at, name, note]) => {
      const inGroup = (rules) => [...rules].reverse().filter((r) => groupsOf(r).includes(at));
      const cards = [...inGroup(list).map((r) => card(r, at)), ...inGroup(hub).map((r) => hubCard(r, at))].join('');
      return `<div class="rule-group"><h3>${name}</h3><span>${note}</span></div>${cards || `<p class="rule-none">${at === 'everyone' ? 'No rules for everyone.' : 'No rules of its own.'}</p>`}`;
    }).join('');
  }

  // Board Settings' schedules wear .rule, .rule-body, .rule-text, .rule-meta and .rule-actions too (settings-schedules.js).
  const CSS = `.rules-editor .rule { display:flex; align-items:flex-start; gap:8px; padding:9px 10px; margin:6px 0; border:1px solid var(--line); border-radius:var(--radius-l); background:var(--panel); }
.rules-editor .rule.editing { flex-direction:column; align-items:stretch; }
.rules-editor .rule-body { flex:1; min-width:0; }
.rules-editor .rule-text { overflow-wrap:anywhere; }
.rules-editor .rule-meta { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-actions { flex:none; display:flex; gap:4px; }
.rules-editor .rule-card { display:block; padding:10px 12px; }
.rules-editor .rule-card.of-hub { background:var(--band); }
.rules-editor .rule-group { display:flex; align-items:baseline; flex-wrap:wrap; justify-content:space-between; gap:2px 12px; margin:20px 0 6px; }
.rules-editor .rule-group h3 { margin:0; font-size:var(--size-body); font-weight:600; }
.rules-editor :is(.rule-group span, .rule-none) { font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-none { margin:6px 0; }
.rules-editor .rule-line { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px; margin-top:6px; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-line .rule-actions { margin-left:auto; }
.rules-editor .rule-line :is(button, a) { display:inline-flex; align-items:center; justify-content:center; min-width:36px; min-height:36px; font-size:var(--size-control); }
.rules-editor .rule-tag { padding:1px 7px; border-radius:var(--radius-s); background:var(--chip); color:var(--text); }
.rules-editor .rule-move { margin-top:10px; padding-top:10px; border-top:1px solid var(--line); }
.rules-editor .rule-move p { margin:8px 0 0; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-picks { display:flex; flex-wrap:wrap; gap:6px; }
.rules-editor .rule-pick { min-height:40px; padding:4px 11px; border:1px solid var(--line); border-radius:var(--radius-pill); background:var(--panel); font-size:var(--size-control); color:var(--muted); }
.rules-editor .rule-pick[aria-pressed="true"] { border-color:var(--accent); background:var(--accent-soft); color:var(--accent); font-weight:600; }
.rules-editor .rule-need { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-need[hidden] { display:none; }
.rules-editor textarea { display:block; box-sizing:border-box; width:100%; min-width:0; resize:vertical; font:inherit; font-size:var(--size-field); color:var(--text); background:var(--panel); border:1px solid var(--line); border-radius:var(--radius-m); padding:6px 8px; }
.rules-editor .rule-add { padding:10px; border:1px solid var(--line); border-radius:var(--radius-l); background:var(--band); }
.rules-editor .rule-add-row { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:8px; }
.rules-editor .rule-add-row .rule-picks { display:contents; }
.rules-editor .rule-add-row [type="submit"] { margin-left:auto; min-height:40px; padding:6px 16px; }
.rules-editor .rule-said { margin-top:8px; font-size:var(--size-status); color:var(--muted); }
.rules-editor .rule-said:empty { display:none; }
.rules-editor .rule-said.bad { color:var(--color-danger); }`;

  // opts: {rules, hub, buttons, placeholder, drafts, save(payload, at, draft) → Promise}, hub being the hub's rules, on a
  // board's settings alone, drafts the root whose store keeps what is typed (form-drafts.js), at the element whose rule
  // changed, and draft the one the change confirms (form-drafts.js ref), if any. The promise is {rules, note} once the
  // server has the list, note being what to say after "Saved.", null when a newer save took its place, and a refusal throws
  // its reason. A change shows at once; the page names a new rule, so a list sent again adds it once.
  // → {set(rules, hub), close()}, close() as the page lets the editor go
  function mount(el, opts) {
    if (!document.getElementById('rules-editor-css')) document.head.insertAdjacentHTML('beforeend', `<style id="rules-editor-css">${CSS}</style>`);
    const b = opts.buttons || {};
    let list = rows(opts.rules);
    let hub = rows(opts.hub);
    el.classList.add('rules-editor');
    el.innerHTML = `<form class="rule-add"><textarea rows="2" placeholder="${esc(opts.placeholder || 'Add a rule')}" aria-label="New rule"></textarea><div class="rule-add-row"><div class="rule-picks" role="group" aria-label="Who the new rule is for">${picks([], 'add-to')}</div><button type="submit" class="${esc(b.primary || '')}">Add</button></div><div class="rule-said" role="status" data-rules-status></div></form><div class="rule-list"></div>`;
    const listEl = el.querySelector('.rule-list');
    const addForm = el.querySelector('.rule-add');
    const addBox = addForm.querySelector('textarea');
    const status = addForm.querySelector('.rule-said');
    // Who the add box's rule is for.
    let addTo = [];
    // The rules the owner opened or typed in here, each by the group of its card. One whose draft differs from its rule is
    // open besides.
    const editing = new Map();
    // The card whose Move is open, {key, at}.
    let picking = null;
    // What the last change came to: key is its rule, or '' for what the add box says, an add's and a removal's.
    let said = { key: '', text: '', bad: false };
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
    const cardOf = (key, at) => listEl.querySelector(`.rule[data-key="${key}"]${at ? `[data-at="${at}"]` : ''}`);
    // The group of r's cards that is at, else its first.
    const groupAt = (r, at) => (groupsOf(r).includes(at) ? at : groupsOf(r)[0]);
    const focusedInput = () => {
      const at = document.activeElement;
      return listEl.contains(at) && at.matches('.rule-input') ? /** @type {HTMLTextAreaElement} */ (at) : null;
    };
    function focus(key, from, to = from) {
      const input = inputOf(key);
      if (!input) return;
      input.focus();
      input.setSelectionRange(from ?? input.value.length, to ?? input.value.length);
    }
    // The button in the list that has the focus, as what finds it once the list is drawn again: a moved card's picker
    // goes along to another group.
    function focusedButton() {
      const at = /** @type {HTMLElement} */ (document.activeElement);
      if (!listEl.contains(at) || !at.matches('button[data-act]')) return null;
      const { act, to } = at.dataset;
      const card = /** @type {HTMLElement} */ (at.closest('.rule'));
      return `.rule[data-key="${card.dataset.key}"]${act === 'to' ? '' : `[data-at="${card.dataset.at}"]`} [data-act="${act}"]${act === 'to' ? `[data-to="${to}"]` : ''}`;
    }
    function draw() {
      if (closed) return;
      const at = focusedInput();
      const [key, from, to] = at ? [keyOf(at), at.selectionStart, at.selectionEnd] : [];
      const button = focusedButton();
      const open = {};
      for (const r of list) {
        const text = typed(r.key);
        if (editing.has(r.key) || (text !== undefined && one(text) !== r.text)) open[r.key] = { text, at: groupAt(r, editing.get(r.key)) };
      }
      const moving = picking && list.find((r) => r.key === picking.key);
      picking = moving ? { key: moving.key, at: groupAt(moving, picking.at) } : null;
      // Taking a focused box out of the page says focusout.
      drawing = true;
      listEl.innerHTML = render(list, { hub, editing: open, picking, said, buttons: b });
      if (key) focus(key, from, to);
      else if (button) listEl.querySelector(button)?.focus({ preventScroll: true });
      drawing = false;
    }
    // Says what the last change came to in place, leaving every box alone.
    function say(key, text, bad = false) {
      said = { key, text, bad };
      for (const line of el.querySelectorAll('.rule-said')) {
        const mine = (line.closest('.rule')?.dataset.key ?? '') === key;
        line.textContent = mine ? text : '';
        line.classList.toggle('bad', mine && bad);
      }
    }
    function pickFor(to) {
      addTo = to;
      for (const button of addForm.querySelectorAll('.rule-pick')) button.setAttribute('aria-pressed', String(button.dataset.to ? to.includes(button.dataset.to) : !to.length));
    }
    const draftedFor = () => formOf('').fields().for?.split(',') ?? [];
    function fillAdd() { addBox.value = typed('') ?? ''; pickFor(draftedFor()); }
    // Another device's newer change to a box's draft.
    function heard(key) {
      if (closed) return;
      if (key) draw(); else fillAdd();
    }
    fillAdd();
    draw();
    // The id of every rule the page has shown, so one taken out of the list is removed even if its add's answer never came,
    // and each rule as the server last gave it.
    const seen = new Set();
    let held = new Map();
    const given = () => { held = new Map(list.map((r) => [r.id, r])); for (const r of list) seen.add(r.id); };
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
    // Shows next at once and saves it: key is the rule that changed, if it is still there, about whose line says how it
    // went, '' for the add box's, done what that says once saved, and from the box whose draft this confirms. A refusal puts
    // back the list before it, sent again if the save it took the place of hadn't ended. → whether the server took it, or a
    // newer save's place it
    async function save(next, { key = null, about = '', done, from = undefined }) {
      const before = list;
      const behind = out > 0;
      const draft = from === undefined ? undefined : formOf(from).sent();
      list = next;
      for (const r of next) seen.add(r.id);
      say(about, 'Saving…');
      draw();
      out += 1;
      try {
        const r = await opts.save(payload(next, seen, held), (key && cardOf(key, picking?.key === key ? picking.at : null)) || status, draft);
        if (draft) confirm(from, draft);
        if (!r) return true;
        list = rows(r.rules);
        given();
        say(about, `${done}${r.note ? ` ${r.note}` : ''}`);
        return true;
      } catch (e) {
        list = before;
        if (behind) await save(before, { about, done });
        say(about, e.message, true);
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
      return save(list.map((r) => (r === row ? { ...r, text } : r)), { key, about: key, done: savedWords(row.for), from: key });
    }
    // Runs save() for a box the owner left, once their tap has landed: neither its dialog closing nor a redraw taking it
    // away is leaving it.
    function leaving(box, save) {
      const { left, afterPress } = globalThis.BoardDraftBox;
      if (!drawing && left(box) && el.closest('dialog')?.open !== false) afterPress(save);
    }
    listEl.addEventListener('input', (ev) => {
      if (!ev.target.matches('.rule-input')) return;
      const key = keyOf(ev.target);
      const row = list.find((r) => r.key === key);
      editing.set(key, ev.target.closest('.rule').dataset.at);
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
    listEl.addEventListener('focusout', (ev) => {
      const box = ev.target;
      if (!box.matches('.rule-input')) return;
      const key = keyOf(box);
      // By then its rule may have gone, removed by the tap that left it, or have its box in the card of another group.
      leaving(box, () => { if (list.some((r) => r.key === key) && focusedInput() !== inputOf(key)) leaveEdit(box); });
    });
    listEl.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-act]');
      const row = btn && list.find((r) => r.key === keyOf(btn));
      if (!row) return;
      const { key } = row;
      const { at } = btn.closest('.rule').dataset;
      const { act, to } = btn.dataset;
      if (act === 'move') { picking = picking?.key === key && picking.at === at ? null : { key, at }; draw(); return; }
      if (act === 'edit') { editing.set(key, at); picking = null; say('', ''); draw(); focus(key); return; }
      if (act === 'to') {
        const whom = toggled(row.for, to);
        if (String(whom) === String(row.for)) return;
        const saved = save(list.map((r) => (r === row ? { ...r, for: whom } : r)), { key, about: key, done: savedWords(whom) });
        cardOf(key, picking.at).scrollIntoView({ block: 'nearest' });
        return saved;
      }
      editing.delete(key);
      return save(list.filter((r) => r !== row), { done: 'Rule removed.', from: key });
    });
    const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const add = async () => {
      const text = one(addBox.value);
      if (!text) return;
      const to = addTo;
      formOf('').set('text', addBox.value);
      addBox.value = '';
      pickFor([]);
      const id = newId();
      if (await save([...list, { key: id, id, text, by: 'owner', at: new Date().toISOString(), for: to }], { key: id, done: savedWords(to), from: '' }) || addBox.value) return;
      addBox.value = text;
      if (!addTo.length) pickFor(to);
    };
    addForm.addEventListener('submit', (ev) => { ev.preventDefault(); add(); });
    addForm.addEventListener('click', (ev) => {
      const button = ev.target.closest('.rule-pick');
      if (!button) return;
      pickFor(toggled(addTo, button.dataset.to));
      formOf('').set('for', addTo.join(',') || null);
    });
    // A rule is one line, so Enter adds it. Leaving the box doesn't: a phone closes its keyboard before who it is for is
    // picked.
    addBox.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); add(); } });
    addBox.addEventListener('input', () => formOf('').set('text', addBox.value.trim() ? addBox.value : null));
    return {
      // Newer rules, left while a save is on its way, whose answer brings them.
      set(rules, ofHub) {
        if (out) return;
        list = rows(rules);
        hub = rows(ofHub);
        given();
        // Words a change an earlier page left has since added.
        if (typed('') === undefined) addBox.value = '';
        pickFor(draftedFor());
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
