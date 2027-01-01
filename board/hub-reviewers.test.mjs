// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { draftServer, serveDrafts } from './draft-server.mjs';
import { miniDom, pageContext } from './mini-dom.mjs';

const ANN = { id: 'rann', name: 'Ann', slack_user: 'U1', github: 'ann', boards: ['Orch', 'Shop'], cards: [] };
const BOB = { id: 'rbob', name: 'Bob', slack_user: '', github: 'bob', boards: [], cards: [] };

// Hub settings › Reviewers (board/public/hub-reviewers.js) over a page with no browser. answer(url, body) stands in
// for the hub's routes; confirm answers BoardDialogs.confirm, each message it was asked kept in asked. Pages given the
// same drafts (draft-server.mjs) are the owner's devices.
/** @param {{ reviewers?: object[], answer?: (url: string, body: any) => any, confirm?: boolean, drafts?: any }} [options] */
function page({ reviewers = [ANN, BOB], answer = () => ({}), confirm = true, drafts = draftServer() } = {}) {
  const listeners = [];
  class Target {
    addEventListener(type, fn) { listeners.push({ target: this, type, fn }); }
    removeEventListener(type, fn) { listeners.splice(listeners.findIndex((l) => l.target === this && l.type === type && l.fn === fn), 1); }
  }
  const document = new Target();
  const { Element } = miniDom(Target, document);
  const root = new Element('div');
  const posts = [];
  const asked = [];
  const globals = {
    document, URL, setTimeout: () => 0, clearTimeout: () => {}, AbortController, location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, matchMedia: () => ({ matches: false }),
    BoardDialogs: { confirm: async (words) => { asked.push(words); return confirm; } },
    fetch: async (url, opts) => {
      assert.equal(opts.headers['content-type'], 'application/json');
      const body = JSON.parse(opts.body);
      posts.push([url, body]);
      const { status = 200, ...out } = await answer(url, body);
      return { ok: status < 400, status, json: async () => out };
    },
  };
  serveDrafts(globals, drafts);
  const context = pageContext(globals);
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-hub.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'form-drafts.js','hub-reviewers.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
  const fire = async (target, type, extra = {}) => {
    for (const l of listeners.filter((x) => x.target === root && x.type === type)) l.fn({ target, preventDefault() {}, ...extra });
    await settle();
  };
  const $ = (sel) => root.querySelector(sel);
  const type = (field, text) => { const el = $(`[data-field="${field}"]`); el.value = text; return fire(el, 'input'); };
  const tap = (sel) => fire($(sel), 'click');
  const submit = () => fire($('[data-form]'), 'submit');
  const saved = [];
  const pane = context.HubReviewers.mount(root, { reviewers, saved: (list) => saved.push(list) });
  return { root, $, type, tap, submit, fire, posts, asked, saved, pane, settle, summary: context.HubReviewers.summary };
}

test('each reviewer shows their Slack person, GitHub login and the boards that pick them; the summary is a count', () => {
  const { root, summary } = page();
  const text = root.textContent;
  for (const words of ['Ann', 'Slack U1', 'GitHub ann', 'Picked by Orch, Shop', 'Bob', 'No Slack person', 'GitHub bob', 'No board picks them yet', 'Add reviewer']) assert.ok(text.includes(words), words);
  assert.deepEqual([summary([ANN, BOB]), summary([ANN]), summary([])], ['2 reviewers', '1 reviewer', 'No reviewers yet']);
});

test('Add searches Slack by name, a tapped member fills the entry, and Add sends it once it has a name and a person', async () => {
  const grace = { id: 'rgrace', name: 'Grace Hopper', slack_user: 'U5', github: '', boards: [], cards: [] };
  const p = page({ answer: (url, body) => (url.endsWith('/reviewer-search')
    ? { members: [{ id: 'U5', name: 'Grace Hopper', handle: 'grace' }, { id: 'U6', name: 'Grace Lee' }] }
    : { reviewers: [ANN, BOB, { ...grace, ...body.add, id: 'rgrace', boards: [] }] }) });
  assert.equal(p.$('[data-go]').disabled, true);
  await p.type('query', 'grace');
  await p.fire(p.$('[data-field="query"]'), 'keydown', { key: 'Enter' });
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewer-search', { name: 'grace' }]);
  assert.match(p.$('[data-results]').textContent, /Grace Hopper@grace · U5Grace LeeU6/);
  await p.tap('[data-found="U5"]');
  assert.equal(p.$('[data-field="name"]').value, 'Grace Hopper', 'the name fills from the member when none was typed');
  assert.match(p.$('.rv-picked').textContent, /Grace Hopper · Slack U5/);
  assert.equal(p.$('[data-go]').disabled, false);
  await p.submit();
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewers', { add: { name: 'Grace Hopper', slack_user: 'U5', github: '' } }]);
  assert.match(p.root.textContent, /Added Grace Hopper\. Tick them in a board’s settings\./);
  assert.deepEqual(p.saved.at(-1).map((r) => r.name), ['Ann', 'Bob', 'Grace Hopper']);
  assert.equal(p.$('[data-field="name"]').value, '', 'the form starts over');
});

test("a search that finds no one says so, and one the connector can't reach falls back to a typed member ID", async () => {
  let reply = { members: [] };
  const p = page({ answer: (url, body) => (url.endsWith('/reviewer-search') ? reply : { reviewers: [ANN, BOB, { id: 'rcy', ...body.add, boards: [], cards: [] }] }) });
  await p.type('name', 'Cy');
  await p.tap('[data-find]');
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewer-search', { name: 'Cy' }], 'with no search typed, the name is searched');
  assert.match(p.$('[data-results]').textContent, /No one in Slack matches “Cy”\. Try their full name, or type their member ID instead\./);
  reply = { members: [], unreachable: 'Slack connector not found' };
  await p.tap('[data-find]');
  assert.match(p.root.textContent, /Slack connector not found: type their Slack member ID\./);
  await p.type('slack_user', 'u7x');
  assert.equal(p.$('[data-go]').disabled, false);
  await p.submit();
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewers', { add: { name: 'Cy', slack_user: 'U7X', github: '' } }]);
});

test('Search GitHub lists nearby people before the rest of GitHub, and a tapped login fills the field', async () => {
  const people = [{ login: 'ann-near', nearby: true }, { login: 'ann-far', nearby: false }];
  const p = page({ answer: () => ({ people }) });
  await p.type('name', 'Ann');
  await p.tap('[data-find-github]');
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewer-search-github', { name: 'Ann' }], 'with no login typed, the name is searched');
  const text = p.$('[data-github-results]').textContent;
  assert.ok(text.indexOf('ann-near') < text.indexOf('ann-far'));
  assert.ok(text.includes('Near your boards') && text.includes('On GitHub'));
  await p.tap('[data-gh-pick="ann-far"]');
  assert.equal(p.$('[data-field="github"]').value, 'ann-far');
  assert.equal(p.$('[data-go]').disabled, false);
});

test('a GitHub login alone is enough to add, and a refused add keeps the form with the hub’s words', async () => {
  const p = page({ answer: () => ({ status: 400, error: "the hub's reviewers already have ann" }) });
  await p.type('name', 'ann');
  assert.equal(p.$('[data-go]').disabled, true, 'a name alone is not enough');
  await p.type('github', 'ann-2');
  assert.equal(p.$('[data-go]').disabled, false);
  await p.submit();
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewers', { add: { name: 'ann', slack_user: '', github: 'ann-2' } }]);
  assert.match(p.root.textContent, /the hub's reviewers already have ann/);
  assert.equal(p.$('[data-field="name"]').value, 'ann');
  assert.deepEqual(p.saved, []);
});

test('Edit changes a reviewer in place: their row turns into the form, and Save sends the id with the new fields', async () => {
  const p = page({ answer: (url, body) => ({ reviewers: [{ ...ANN, ...body.edit }, BOB] }) });
  await p.tap('[data-edit="rann"]');
  assert.equal(p.$('[data-field="name"]').value, 'Ann');
  assert.match(p.$('.rv-picked').textContent, /Ann · Slack U1/);
  assert.equal(p.$('[data-edit="rbob"]').disabled, true, 'one form at a time');
  await p.type('name', 'Ann Lee');
  await p.type('github', 'ann-lee');
  await p.submit();
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewers', { edit: { id: 'rann', name: 'Ann Lee', slack_user: 'U1', github: 'ann-lee' } }]);
  assert.match(p.root.textContent, /Ann Lee[^]*Slack U1[^]*GitHub ann-lee[^]*Picked by Orch, Shop/);
});

// [Every form keeps what you typed](../docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md)
test('each form keeps what it holds through Cancel and a close, on another device too, Add’s and each person’s their own, until it is saved', async () => {
  const drafts = draftServer();
  let refuse = true;
  const answer = (_url, body) => (refuse ? { status: 400, error: 'GitHub has no ann-lee.' } : { reviewers: [{ ...ANN, ...body.edit }, BOB] });
  const mac = page({ drafts, answer });
  await mac.type('name', 'Cy');
  await mac.type('github', 'cy');
  await mac.tap('[data-edit="rann"]');
  assert.equal(mac.$('[data-field="name"]').value, 'Ann', 'an edit starts from the reviewer, not from Add');
  await mac.type('name', 'Ann Lee');
  await mac.tap('[data-cancel]');
  assert.deepEqual([mac.$('[data-field="name"]').value, mac.$('[data-field="github"]').value], ['Cy', 'cy']);
  await mac.tap('[data-edit="rbob"]');
  assert.equal(mac.$('[data-field="name"]').value, 'Bob', 'another person’s edit has none of Ann’s');
  mac.pane.destroy();
  await mac.settle();
  assert.equal(mac.root.hasAttribute('data-dirty'), false, 'nothing to ask about on the way out');

  const phone = page({ drafts, answer });
  await phone.settle();
  assert.deepEqual([phone.$('[data-field="name"]').value, phone.$('[data-go]').disabled], ['Cy', false]);
  await phone.tap('[data-edit="rann"]');
  assert.equal(phone.$('[data-field="name"]').value, 'Ann Lee');
  await phone.submit();
  assert.deepEqual([phone.$('[data-field="name"]').value, drafts.kept('/_hub', 'form:reviewer:rann')], ['Ann Lee', { name: 'Ann Lee' }], 'a refusal keeps it');
  refuse = false;
  await phone.submit();
  assert.deepEqual([drafts.kept('/_hub', 'form:reviewer:rann'), drafts.kept('/_hub', 'form:reviewer:new')], [{}, { name: 'Cy', github: 'cy' }]);
  assert.equal(phone.$('[data-field="name"]').value, 'Cy');
});

// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
test('Remove of someone added to tasks asks first, naming each task', async () => {
  const p = page({ reviewers: [{ ...BOB, cards: ['Orch: One', 'Shop: Two'] }], answer: () => ({ reviewers: [] }) });
  assert.match(p.root.textContent, /Added to Orch: One, Shop: Two/);
  await p.tap('[data-remove="rbob"]');
  assert.deepEqual(p.asked, ['Remove Bob from this hub’s reviewers?\n\nThey were added to these tasks, which drop them too:\nOrch: One\nShop: Two\n\nThey stop getting PR links and the digest from each.']);
  assert.deepEqual(p.posts.at(-1), ['/_hub/settings/reviewers', { remove: 'rbob', confirmed: true }]);
});

test('Remove of someone no board picks sends at once; of someone boards pick asks first, naming them', async () => {
  const p = page({ confirm: false, answer: (url, body) => ({ reviewers: [ANN, BOB].filter((r) => r.id !== body.remove) }) });
  await p.tap('[data-remove="rann"]');
  assert.deepEqual(p.asked, ['Remove Ann from this hub’s reviewers?\n\nThese boards pick them and drop them too:\nOrch\nShop\n\nThose boards stop sending them PR links and the digest.']);
  assert.deepEqual(p.posts, [], 'Cancel sends nothing');
  await p.tap('[data-remove="rbob"]');
  assert.deepEqual([p.asked.length, p.posts.at(-1)], [1, ['/_hub/settings/reviewers', { remove: 'rbob', confirmed: false }]]);
  assert.match(p.root.textContent, /Removed Bob\./);

  const q = page({ answer: (url, body) => ({ reviewers: [BOB] }) });
  await q.tap('[data-remove="rann"]');
  assert.deepEqual(q.posts.at(-1), ['/_hub/settings/reviewers', { remove: 'rann', confirmed: true }]);
  assert.match(q.root.textContent, /Removed Ann from the hub and Orch, Shop\./);
  assert.deepEqual(q.saved.at(-1).map((r) => r.name), ['Bob']);
});
