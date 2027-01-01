// docs/adr/2026-11-16-2000-edits-save-when-focus-leaves-them.md,
// docs/adr/2026-12-30-2215-a-half-typed-rule-is-kept-as-a-draft.md,
// docs/adr/2026-12-31-2045-each-rule-says-which-agents-its-for.md
// The rules editor (public/rules-editor.js) on a mini DOM, over the page's form drafts and the server's own store of
// them. Two pages over one store stand for the owner's two devices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { miniDom } from './mini-dom.mjs';
import { pruneGoneDrafts } from './gone-drafts.mjs';
import { applyRules } from '../hub/rules.mjs';
import { answerDrafts, readDrafts, saveDraft } from '../shared/drafts.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const START = Date.now() - 3_600_000;
const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');
// Where each root keeps its drafts: a board's and the hub's.
const stores = () => ({ '/shop': tempDir('rules-board-'), '/_hub': tempDir('rules-hub-') });
const kept = async (store, id) => (await readDrafts(store))[id]?.fields?.text;

// A device's page: mount(rules, save, root) → an editor in an open dialog, as Settings holds it.
function page(sites = stores(), { clock = START } = {}) {
  const listeners = [];
  const calls = new Set();
  let timers = [];
  let now = clock;
  class Target { addEventListener(type, fn) { listeners.push({ target: this, type, fn }); } }
  const document = /** @type {any} */ (new Target());
  miniDom(Target, document);
  document.getElementById = (id) => document.body.querySelector(`#${id}`);
  document.head = document.body;
  class PageDate extends Date { constructor(at = now) { super(at); } static now() { return now; } }
  const answer = async (url, { method = 'GET', body = '' } = {}) => {
    const [status, out] = await answerDrafts(sites[url.replace('/api/drafts', '')], method === 'POST' ? async () => JSON.parse(body) : null);
    return { ok: status === 200, status, json: async () => structuredClone(out) };
  };
  const context = vm.createContext({ Date: PageDate, document, AbortController, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, matchMedia: () => ({ matches: false }),
    fetch: (...args) => { const call = answer(...args); calls.add(call); call.catch(() => {}).finally(() => calls.delete(call)); return call; },
    setTimeout: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { timers = timers.filter((t) => t !== timer); } });
  for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'form-drafts.js', 'rules-editor.js']) vm.runInContext(read(file), context);
  // The editor and its drafts await only promises and the store's writes.
  const settle = async () => { do { await Promise.allSettled([...calls]); await new Promise(setImmediate); } while (calls.size); };
  // The pause in typing after which a draft saves.
  const pause = async () => { for (const { fn } of timers.splice(0)) fn(); await settle(); };
  // The tasks the page has queued for right after the one running.
  const tick = async () => {
    const due = timers.filter((t) => !t.ms);
    timers = timers.filter((t) => t.ms);
    for (const { fn } of due) fn();
    await settle();
  };
  const forms = context.BoardUI.formDrafts;

  function mount(rules, save, root = '/shop') {
    document.body.insertAdjacentHTML('beforeend', '<dialog open><div class="rules"></div></dialog>');
    const dialog = document.body.children.at(-1);
    const el = dialog.querySelector('.rules');
    const editor = context.RulesEditor.mount(el, { rules, save, drafts: root });
    const fire = async (target, type, extra = {}) => {
      const ev = { type, target, preventDefault() {}, ...extra };
      for (let n = target; n; n = n.parentNode) for (const l of listeners.filter((x) => x.target === n && x.type === type)) await l.fn(ev);
      await settle();
    };
    const $ = (sel) => el.querySelector(sel);
    const rule = (id) => $(`.rule[data-key="${id}"]`);
    return {
      $, rule, fire, editor, root: el, dialog,
      box: (id = null) => (id ? rule(id).querySelector('.rule-input') : $('.rule-input')),
      add: () => $('.rule-add textarea'),
      type: (box, text) => { box.value = text; return fire(box, 'input'); },
      // Focus moving off a box, as a tap elsewhere does.
      leave: async (box) => { box.blur(); await fire(box, 'focusout'); await tick(); },
      enter: (box) => fire(box, 'keydown', { key: 'Enter' }),
      edit: (id) => fire(rule(id).querySelector('[data-act="edit"]'), 'click'),
      // The groups a rule has a card in.
      at: (id) => Array.from(el.querySelectorAll(`.rule[data-key="${id}"]`), (card) => card.dataset.at),
      // Taps button, such as [data-act="move"], on a rule's card in a group.
      tap: (id, at, button) => fire($(`.rule[data-key="${id}"][data-at="${at}"]`).querySelector(button), 'click'),
      // Who the add box's rule is for, as its pressed chips say.
      addTo: () => Array.from(el.querySelectorAll('.rule-add .rule-pick')).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent),
      // Settings closing: the editor lets its drafts go, and the box loses focus as its dialog shuts.
      async close() {
        const boxes = el.querySelectorAll('textarea');
        dialog.close();
        for (const box of boxes) { box.blur(); await fire(box, 'focusout'); }
        editor.close();
        await settle();
        dialog.remove();
      },
    };
  }
  return { mount, settle, pause, tick, forms, document };
}

const plain = (value) => JSON.parse(JSON.stringify(value));
const RULES = () => [{ id: 'r1', text: 'Ask first', by: 'owner', at: '2026-10-20T00:00:00Z' }, { id: 'r2', text: 'Screenshots', by: 'claude', at: '2026-10-21T00:00:00Z' }];
// The fake host: the page's own payload goes through the hub's applyRules.
function host() {
  const h = { rules: RULES(), saved: [], drafts: [], refuse: '' };
  h.save = async (body, at, draft) => {
    h.saved.push(plain(body));
    h.drafts.push(draft && plain(draft));
    if (h.refuse) throw new Error(h.refuse);
    ({ rules: h.rules } = applyRules(h.rules, body.rules, body.base));
    return { rules: h.rules };
  };
  return h;
}

test('a rule saves when focus leaves its box, an added rule at Enter or Add and not when focus leaves the add box, a removal at once; Escape and an unchanged edit save nothing, and a refusal keeps what was typed', async () => {
  const h = host();
  const p = page().mount(h.rules, h.save);
  assert.equal(p.$('[data-act="save"]'), null, 'no Save button');
  await p.edit('r1');
  assert.equal(p.root.querySelector('[data-act="done"], [data-act="cancel"]'), null, 'no Done or Cancel');
  await p.type(p.box(), 'Ask before main');
  await p.leave(p.box());
  assert.deepEqual(h.saved, [{ rules: [{ id: 'r1', text: 'Ask before main' }, { id: 'r2' }], base: ['r1', 'r2'] }]);
  assert.equal(p.box(), null);
  assert.match(p.rule('r1').textContent, /Ask before main/);

  await p.edit('r1');
  await p.leave(p.box());
  await p.edit('r1');
  await p.type(p.box(), 'Changed');
  await p.fire(p.box(), 'keydown', { key: 'Escape' });
  assert.equal(h.saved.length, 1, 'unchanged and Escaped edits save nothing');
  assert.equal(p.box(), null);
  assert.match(p.rule('r1').textContent, /Ask before main/);

  await p.edit('r1');
  await p.type(p.box(), 'Ask twice');
  h.refuse = 'The host is asleep.';
  await p.leave(p.box());
  assert.equal(p.box().value, 'Ask twice', 'a refused save keeps the box and its text');
  assert.match(p.rule('r1').querySelector('.rule-said').textContent, /host is asleep/, 'and the rule itself says why');
  h.refuse = '';
  await p.leave(p.box());
  assert.match(p.rule('r1').textContent, /Ask twice/);

  let before = h.saved.length;
  await p.type(p.add(), 'Run the tests');
  await p.leave(p.add());
  assert.equal(h.saved.length, before, 'leaving the add box adds nothing');
  assert.equal(p.add().value, 'Run the tests');
  await p.enter(p.add());
  assert.equal(h.saved.at(-1).rules.at(-1).text, 'Run the tests');
  assert.equal(h.rules.at(-1).id, h.saved.at(-1).rules.at(-1).id, 'a new rule keeps the id the page gave it');
  assert.equal(p.add().value, '');
  await p.type(p.add(), 'Name each test');
  await p.fire(p.$('.rule-add'), 'submit');
  assert.equal(h.rules.at(-1).text, 'Name each test');
  before = h.saved.length;
  await p.enter(p.add());
  assert.equal(h.saved.length, before, 'an empty add box saves nothing');

  await p.fire(p.rule('r2').querySelector('[data-act="remove"]'), 'click');
  assert.deepEqual(h.saved.at(-1).rules, ['r1', ...h.rules.slice(1).map((r) => r.id)].map((id) => ({ id })), 'the ones left go without the text they already have');
  assert.deepEqual(Array.from(h.rules, (r) => r.text), ['Ask twice', 'Run the tests', 'Name each test']);
  assert.equal(p.rule('r2'), null);
});

for (const root of ['/shop', '/_hub']) {
  test(`a rule half typed on ${root === '/_hub' ? 'the hub' : 'a board'} is there when Settings opens again, on this device and another, until it is added or saved`, async () => {
    const sites = stores();
    const h = host();
    const mac = page(sites);
    let p = mac.mount(h.rules, h.save, root);
    await p.type(p.add(), 'Run the t');
    await p.close();
    p = mac.mount(h.rules, h.save, root);
    assert.equal(p.add().value, 'Run the t');
    await p.edit('r1');
    await p.type(p.box(), 'Ask before ma');
    await p.close();
    p = mac.mount(h.rules, h.save, root);
    assert.equal(p.box('r1').value, 'Ask before ma');
    assert.equal(p.rule('r2').querySelector('.rule-input'), null, 'an untouched rule stays shut');
    assert.ok(!mac.document.activeElement, 'and no box takes the focus, which leaving would save');
    assert.deepEqual(h.saved, [], 'closing adds and saves nothing');

    const phone = page(sites, { clock: START + 60_000 });
    const q = phone.mount(h.rules, h.save, root);
    await phone.forms.load(root);
    await phone.settle();
    assert.equal(q.add().value, 'Run the t', 'the drafts arrive after the editor is drawn');
    assert.equal(q.box('r1').value, 'Ask before ma');

    await q.leave(q.box('r1'));
    assert.equal(h.rules[0].text, 'Ask before ma');
    await q.type(q.add(), 'Run the tests');
    await q.enter(q.add());
    assert.equal(q.add().value, '');
    assert.equal(q.box(), null);
    assert.equal(await kept(sites[root], 'form:rule-add'), undefined, 'adding a rule empties its draft');
    assert.equal(await kept(sites[root], 'form:rule:r1'), undefined, 'saving one empties its draft');
    await phone.forms.load(root);
    const after = phone.mount(h.rules, h.save, root);
    assert.equal(after.add().value, '');
    assert.equal(after.box(), null);
  });
}

test('a rule emptied and left stays empty and says it needs words, with the saved rule in force, until words are typed or Escape leaves it', async () => {
  const sites = stores();
  const h = host();
  const mac = page(sites);
  let p = mac.mount(h.rules, h.save);
  await p.edit('r1');
  const need = () => p.rule('r1').querySelector('.rule-need');
  assert.equal(need().hidden, true);
  await p.type(p.box(), '  ');
  await p.leave(p.box());
  await p.fire(p.box(), 'keydown', { key: 'Enter' });
  assert.equal(p.box().value, '  ');
  assert.equal(need().hidden, false);
  assert.match(need().textContent, /A rule needs words\./);
  assert.ok(need().querySelector('[data-act="remove"]'), 'Remove is within reach');
  assert.deepEqual(h.saved, []);
  await p.close();

  const phone = page(sites, { clock: START + 60_000 });
  await phone.forms.load('/shop');
  const q = phone.mount(h.rules, h.save);
  assert.equal(q.box('r1').value, '  ', 'an emptied edit is a draft as any other');
  assert.equal(q.rule('r1').querySelector('.rule-need').hidden, false);
  await q.type(q.box(), '');
  await q.type(q.box(), 'Ask after');
  assert.equal(q.rule('r1').querySelector('.rule-need').hidden, true);
  await q.leave(q.box());
  assert.equal(h.rules[0].text, 'Ask after');
  assert.equal(await kept(sites['/shop'], 'form:rule:r1'), undefined);

  p = mac.mount(h.rules, h.save);
  await mac.forms.load('/shop');
  await p.edit('r1');
  await p.type(p.box(), '');
  await p.fire(p.box(), 'keydown', { key: 'Escape' });
  await mac.settle();
  assert.equal(p.box(), null);
  await p.close();
  assert.equal(await kept(sites['/shop'], 'form:rule:r1'), undefined, 'Escape drops the draft');
});

// A browser says focusout as a window or tab is left, with the box still the focused one.
test('switching away from the window saves nothing, and keeps the rule half typed', async () => {
  const h = host();
  const mac = page();
  const p = mac.mount(h.rules, h.save);
  p.add().focus();
  await p.type(p.add(), 'Run the t');
  await p.fire(p.add(), 'focusout');
  await p.edit('r1');
  await p.type(p.box(), 'Ask before ma');
  await p.fire(p.box(), 'focusout');
  await mac.tick();
  assert.deepEqual(h.saved, []);
  assert.equal(p.add().value, 'Run the t');
  assert.equal(p.box().value, 'Ask before ma');
});

// A browser redraws nothing for the tap: the box it is on its way to has to be there, and focused, afterwards.
test('a tap from the add box into a rule half typed stays in it as the rule added is drawn', async () => {
  const h = host();
  const mac = page();
  let take;
  const p = mac.mount(h.rules, (...args) => new Promise((resolve) => { take = () => resolve(h.save(...args)); }));
  await p.edit('r1');
  await p.type(p.box(), 'Ask before ma');
  await p.type(p.add(), 'Run the tests');
  p.add().focus();
  await p.enter(p.add());
  p.box().focus();
  await p.fire(p.add(), 'focusout', { relatedTarget: p.box() });
  await mac.tick();
  await take();
  await mac.settle();
  assert.equal(h.rules.at(-1).text, 'Run the tests');
  assert.equal(p.box().focused, true);
  assert.equal(p.box().value, 'Ask before ma');
});

// A browser moves the focus while a tap is under way, a mouse's during the press and a finger's after the pointer lifts:
// a redraw before the click would take away the button it is on.
for (const [pointer, lifted] of [['a mouse', false], ['a finger', true]]) {
  for (const act of ['edit', 'remove']) {
    test(`one tap with ${pointer} on ${act === 'edit' ? 'Edit' : '✕'} lands when another rule's box is left with new words in it`, async () => {
      const h = host();
      const mac = page();
      const p = mac.mount(h.rules, h.save);
      await p.edit('r2');
      await p.type(p.box('r2'), 'Screenshots always');
      const left = p.box('r2');
      left.focus();
      const button = p.rule('r1').querySelector(`[data-act="${act}"]`);
      await p.fire(mac.document, 'pointerdown');
      if (lifted) await p.fire(mac.document, 'pointerup');
      left.blur();
      await p.fire(left, 'focusout');
      if (!lifted) {
        await mac.tick();
        assert.deepEqual(h.saved, [], 'nothing while the press is on');
        await p.fire(mac.document, 'pointerup');
      }
      assert.equal(button.isConnected, true, 'the click still finds its button');
      await p.fire(button, 'click');
      await mac.tick();
      assert.deepEqual(Array.from(h.rules, (r) => r.text), act === 'edit' ? ['Ask first', 'Screenshots always'] : ['Screenshots always']);
      if (act === 'edit') assert.equal(p.box('r1').focused, true);
    });
  }
}

// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md: only confirming empties it, and a refused one stays.
test('the draft goes once the server takes the rule, keeps what was typed since, and stays when it is refused', async () => {
  const sites = stores();
  const h = host();
  const mac = page(sites);
  let answer;
  const p = mac.mount(h.rules, (body, at, draft) => new Promise((resolve, reject) => {
    answer = { take: () => h.save(body, at, draft).then(resolve, reject), refuse: (why) => reject(new Error(why)) };
  }));
  await p.type(p.add(), 'One');
  await mac.pause();
  await p.enter(p.add());
  assert.equal(p.add().value, '', 'it shows as a rule at once');
  assert.equal(await kept(sites['/shop'], 'form:rule-add'), 'One', 'and its words are kept until the server has it');
  await p.type(p.add(), 'Tw');
  await answer.take();
  await mac.settle();
  assert.deepEqual([h.drafts[0].id, h.drafts[0].names], ['form:rule-add', ['text']], 'the change names its draft, for a page reloaded meanwhile');
  p.editor.set(h.rules);
  assert.equal(p.add().value, 'Tw');
  await p.close();
  assert.equal(await kept(sites['/shop'], 'form:rule-add'), 'Tw');

  const q = mac.mount(h.rules, (body, at, draft) => new Promise((resolve, reject) => { answer = { refuse: (why) => reject(new Error(why)), draft }; }));
  await q.enter(q.add());
  answer.refuse('A list takes at most 50 rules.');
  await mac.settle();
  assert.equal(q.add().value, 'Tw');
  assert.equal(await kept(sites['/shop'], 'form:rule-add'), 'Tw');
  await q.edit('r1');
  await q.type(q.box(), 'Ask twice');
  await q.leave(q.box());
  assert.equal(answer.draft.id, 'form:rule:r1');
  answer.refuse('The host is asleep.');
  await mac.settle();
  await q.close();
  assert.equal(await kept(sites['/shop'], 'form:rule:r1'), 'Ask twice');
});

test('Move saves who a rule is for at each tap, its open picker going along, and a refused one goes back and says so on the rule', async () => {
  const h = host();
  const p = page().mount(h.rules, h.save);
  const pick = (at, to) => p.tap('r1', at, `[data-to="${to}"]`);
  await p.tap('r1', 'everyone', '[data-act="move"]');
  await pick('everyone', '');
  assert.deepEqual(h.saved, [], 'a tap on who it is already for saves nothing');
  await pick('everyone', 'builders');
  assert.deepEqual(h.saved, [{ rules: [{ id: 'r1', for: ['builders'] }, { id: 'r2' }], base: ['r1', 'r2'] }]);
  assert.deepEqual(p.at('r1'), ['builders']);
  assert.match(p.rule('r1').querySelector('.rule-said').textContent, /^Saved\. Builders are told as they start\.$/);
  await pick('builders', 'orchestrator');
  assert.deepEqual(h.rules[0].for, ['orchestrator', 'builders']);
  assert.deepEqual(p.at('r1'), ['orchestrator', 'builders']);

  h.refuse = 'The host is asleep.';
  await pick('builders', 'orchestrator');
  assert.deepEqual(p.at('r1'), ['orchestrator', 'builders']);
  assert.match(p.rule('r1').querySelector('.rule-said').textContent, /host is asleep/);
  h.refuse = '';
  await pick('builders', 'planners');
  assert.equal(h.rules[0].for, undefined, 'all of them picked is everyone');
  assert.deepEqual(p.at('r1'), ['everyone']);
  await p.tap('r1', 'everyone', '[data-act="move"]');
  assert.equal(p.$('.rule-move'), null, 'Move again closes it');
});

test('a rule for two agents is one rule: its edit shows in both groups, and a removal in one leaves none in the other', async () => {
  const h = host();
  h.rules[0].for = ['orchestrator', 'planners'];
  const p = page().mount(h.rules, h.save);
  assert.deepEqual(p.at('r1'), ['orchestrator', 'planners']);
  await p.tap('r1', 'planners', '[data-act="edit"]');
  const boxes = p.root.querySelectorAll('.rule-input');
  assert.deepEqual(Array.from(boxes, (b) => b.closest('.rule').dataset.at), ['planners'], 'one box, in the card tapped');
  await p.type(boxes[0], 'Ask before main');
  await p.leave(boxes[0]);
  assert.deepEqual(Array.from(p.root.querySelectorAll('.rule[data-key="r1"] .rule-text'), (t) => t.textContent), ['Ask before main', 'Ask before main']);
  await p.tap('r1', 'orchestrator', '[data-act="remove"]');
  assert.deepEqual(p.at('r1'), []);
  assert.deepEqual(Array.from(h.rules, (r) => r.id), ['r2']);
});

test('who a new rule is for is kept with its words until it is added, then is everyone again; a refused one keeps both', async () => {
  const h = host();
  const mac = page();
  let p = mac.mount(h.rules, h.save);
  assert.deepEqual(p.addTo(), ['Everyone']);
  await p.type(p.add(), 'Name each test');
  await p.fire(p.$('.rule-add [data-to="builders"]'), 'click');
  await p.close();
  assert.deepEqual(h.saved, []);
  p = mac.mount(h.rules, h.save);
  assert.deepEqual([p.add().value, p.addTo()], ['Name each test', ['Builders']]);
  h.refuse = 'The host is asleep.';
  await p.enter(p.add());
  assert.deepEqual([p.add().value, p.addTo()], ['Name each test', ['Builders']]);
  h.refuse = '';
  await p.enter(p.add());
  assert.deepEqual([h.rules.at(-1).text, h.rules.at(-1).for], ['Name each test', ['builders']]);
  assert.deepEqual([p.add().value, p.addTo()], ['', ['Everyone']]);
  await p.close();
  p = mac.mount(h.rules, h.save);
  assert.deepEqual([p.add().value, p.addTo()], ['', ['Everyone']]);
});

test("the board server's pass over its drafts drops the edit of a rule its board.json no longer holds", async () => {
  const site = tempDir('rules-pass-');
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ rules: [RULES()[0]] }));
  for (const id of ['form:rule:r1', 'form:rule:r2', 'form:rule-add']) await saveDraft(site, { id, text: '', files: [], fields: { text: 'half' }, times: { text: new Date().toISOString() } });
  await pruneGoneDrafts(site, { items: [], owner: [] });
  assert.deepEqual(Object.keys(await readDrafts(site)), ['form:rule:r1', 'form:rule-add']);
});

test('a rule removed under a draft takes its box and its draft with it', async () => {
  const sites = stores();
  const h = host();
  const mac = page(sites);
  const p = mac.mount(h.rules, h.save);
  await p.edit('r1');
  await p.type(p.box(), 'Ask before ma');
  await p.close();
  const q = mac.mount(h.rules, h.save);
  assert.ok(q.box('r1'));
  // Removed elsewhere, such as by the CLI, as the next answer brings it.
  h.rules = h.rules.slice(1);
  q.editor.set(h.rules);
  assert.equal(q.rule('r1'), null);
  assert.equal(q.box(), null);
  await q.close();

  // Removed here.
  const r = mac.mount(h.rules, h.save);
  await r.edit('r2');
  await r.type(r.box(), '');
  await r.leave(r.box());
  await r.fire(r.rule('r2').querySelector('[data-act="remove"]'), 'click');
  assert.equal(r.rule('r2'), null);
  assert.equal(h.saved.at(-1).rules.length, 0);
  assert.equal(h.drafts.at(-1).id, 'form:rule:r2');
  assert.equal(await kept(sites['/shop'], 'form:rule:r2'), undefined);
});
