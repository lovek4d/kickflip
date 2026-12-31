import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { miniDom, pageContext } from './mini-dom.mjs';
import { prEmojiView } from '../hub/views.mjs';

// Hub › Slack's emoji rows (board/public/slack-emoji.js) over a page with no browser: the rows hub/views.mjs
// prEmojiView words, each a title, a field and a preview, saved on leaving the field or Enter.
function page({ picks: start = {}, offline = false } = {}) {
  const listeners = [];
  class Target {
    addEventListener(type, fn) { listeners.push({ target: this, type, fn }); }
    removeEventListener(type, fn) { listeners.splice(listeners.findIndex((l) => l.target === this && l.type === type && l.fn === fn), 1); }
  }
  const document = new Target();
  const { Element } = miniDom(Target, document);
  const root = new Element('div');
  document.body = root;
  const calls = [];
  let picks = start;
  let held = null;
  const viewOf = (/** @type {Record<string, string>} */ { signature, ...prPicks }) => JSON.parse(JSON.stringify(prEmojiView({ picks: prPicks, signOff: signature || 'skateboard', line: `_- written by Claude Opus :${signature || 'skateboard'}:_` })));
  const context = pageContext({
    document, URLSearchParams,
    fetch: async (url, opts = {}) => {
      calls.push({ url, body: opts.body?.toString() ?? null });
      if (offline) throw new Error('offline');
      assert.equal(url, '/_hub/settings/slack-emoji', 'the only request is a save');
      await held?.promise;
      const kind = opts.body.get('state');
      const name = opts.body.get('emoji');
      if (name && !/^[a-z0-9_+'-]+$/.test(name)) return { ok: false, json: async () => ({ error: 'emoji must be an emoji name such as white_check_mark' }) };
      const { [kind]: _, ...rest } = picks;
      picks = name ? { ...rest, [kind]: name } : rest;
      const view = viewOf(picks);
      return { ok: true, json: async () => view };
    },
  });
  for (const file of ['draft-box.js', 'ui-hub.js', 'standard-emoji.js', 'slack-emoji.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const settle = () => new Promise((r) => setImmediate(r));
  let prevented = 0;
  const fire = async (target, type, extra = {}) => {
    for (const l of listeners.filter((x) => x.target === root && x.type === type)) l.fn({ target, preventDefault() { prevented++; }, ...extra });
    await settle();
  };
  const row = (kind) => root.querySelector(`[data-se-row="${kind}"]`);
  const field = (kind) => row(kind).querySelector('input');
  const see = (kind) => { const s = row(kind).querySelector('.se-see'); return [s.textContent, s.getAttribute('class').replace('se-see', '').trim(), s.getAttribute('aria-label')]; };
  const type = async (kind, text) => { field(kind).value = text; await fire(field(kind), 'input'); };
  const leave = (kind) => fire(field(kind), 'focusout');
  const key = (kind, k) => fire(field(kind), 'keydown', { key: k });
  const posts = () => calls.filter((c) => c.body !== null).map((c) => c.body);
  // Holds every save from here until the returned release is called.
  const hold = () => { held = Promise.withResolvers(); return async () => { held.resolve(); held = null; await settle(); await settle(); }; };
  const error = () => root.querySelector('.flash.error')?.textContent ?? null;
  const saved = [];
  const mount = () => context.SlackEmoji.mount(root, { view: viewOf(start), saved: (v) => saved.push(v) });
  return { root, document, calls, listeners, mount, row, field, see, type, leave, key, posts, hold, error, saved, viewOf, prevented: () => prevented };
}

test('switching away from the window saves no half-typed name', async () => {
  const p = page();
  await p.mount();
  await p.type('approved', 'tad');
  // A browser says focusout as a window or tab is left, with the field still the focused one.
  p.field('approved').focus();
  await p.leave('approved');
  assert.deepEqual(p.posts(), []);
  await p.type('approved', 'tada');
  p.field('approved').blur();
  await p.leave('approved');
  assert.deepEqual(p.posts(), ['state=approved&emoji=tada']);
});

const KINDS = ['approved', 'merged', 'closed', 'received', 'thinking', 'waiting', 'done', 'signature'];

test("Hub › Slack's emoji rows are each a title, a plain text field and a preview: a default row empty with its standard name as placeholder, a custom name previewed as ?", async () => {
  const p = page({ picks: { merged: 'git_merged', thinking: 'hourglass' } });
  p.mount();
  assert.deepEqual(p.calls, [], 'the rows draw at once, with no request');
  assert.doesNotMatch(p.root.textContent, /Loading/);
  assert.equal(p.root.querySelector('h2').textContent, 'Reactions and signature');
  assert.deepEqual(p.root.querySelectorAll('.se-row').map((r) => r.dataset.seRow), KINDS);
  assert.deepEqual(p.root.querySelectorAll('.se-row .title').map((t) => t.textContent), ['Approved', 'Merged', 'Closed', 'Received', 'Thinking', 'Waiting on owner', 'Done', 'Signature']);
  assert.deepEqual([p.field('approved').value, p.field('approved').getAttribute('placeholder'), p.field('approved').getAttribute('type')], ['', ':white_check_mark:', 'text']);
  assert.deepEqual([p.field('merged').value, p.field('merged').getAttribute('placeholder')], [':git_merged:', ':large_purple_circle:']);
  assert.deepEqual(p.see('approved'), ['✅', '', 'Default, :white_check_mark:']);
  assert.deepEqual(p.see('merged'), ['?', 'unknown', 'No preview']);
  assert.deepEqual(p.see('thinking'), ['⌛', '', ':hourglass:']);
  assert.equal(p.root.querySelector('button, .sub, .icon, img'), null, 'no row icon, second line, button or picture');
  assert.match(p.root.querySelector('.note').textContent, /^One set for every board\..*can't remove a reaction/);
});

test('a typed name previews as it is typed and saves once on Enter or leaving the field, with or without colons', async () => {
  const p = page();
  await p.mount();
  await p.type('approved', 'tada');
  assert.deepEqual(p.see('approved'), ['🎉', '', ':tada:']);
  assert.deepEqual(p.posts(), [], 'typing saves nothing');
  const field = p.field('approved');
  await p.key('approved', 'Enter');
  await p.leave('approved');
  assert.deepEqual(p.posts(), ['state=approved&emoji=tada']);
  assert.equal(p.field('approved'), field, 'the row updates in place');
  assert.equal(field.value, ':tada:');
  await p.type('signature', ':ship_it:');
  assert.deepEqual(p.see('signature'), ['?', 'unknown', 'No preview']);
  await p.leave('signature');
  assert.deepEqual(p.posts().at(-1), 'state=signature&emoji=ship_it');
  assert.equal(p.field('signature').value, ':ship_it:');
  await p.leave('closed');
  assert.equal(p.posts().length, 2, 'leaving an untouched field saves nothing');
});

test("clearing a field resets its row to the default, and so does typing the default's own name", async () => {
  const p = page({ picks: { approved: 'rocket', closed: 'tada' } });
  await p.mount();
  await p.type('approved', '');
  assert.deepEqual(p.see('approved'), ['✅', '', 'Default, :white_check_mark:']);
  await p.leave('approved');
  assert.deepEqual(p.posts(), ['state=approved&emoji=']);
  assert.deepEqual([p.field('approved').value, p.see('approved')], ['', ['✅', '', 'Default, :white_check_mark:']]);
  await p.type('closed', ':x:');
  await p.key('closed', 'Enter');
  assert.deepEqual(p.posts().at(-1), 'state=closed&emoji=');
  assert.deepEqual([p.field('closed').value, p.see('closed')], ['', ['❌', '', 'Default, :x:']]);
  await p.type('done', 'white_check_mark');
  await p.leave('done');
  assert.deepEqual([p.field('done').value, p.posts().length], ['', 2], 'a default row stays as it is');
});

test('Escape puts the saved name back, and is kept from the modal only while the field differs from it', async () => {
  const p = page({ picks: { approved: 'rocket' } });
  await p.mount();
  await p.type('approved', 'tad');
  await p.key('approved', 'Escape');
  assert.deepEqual([p.field('approved').value, p.see('approved')[0], p.prevented()], [':rocket:', '🚀', 1]);
  await p.key('approved', 'Escape');
  assert.equal(p.prevented(), 1);
  await p.leave('approved');
  assert.deepEqual(p.posts(), []);
});

test('a refused name stays in its field, marked invalid, with why above the rows, until it is changed', async () => {
  const p = page();
  await p.mount();
  await p.type('approved', 'Party Parrot');
  await p.leave('approved');
  assert.deepEqual(p.posts(), ['state=approved&emoji=Party+Parrot']);
  assert.deepEqual([p.field('approved').value, p.field('approved').getAttribute('aria-invalid')], ['Party Parrot', 'true']);
  assert.equal(p.error(), 'emoji must be an emoji name such as white_check_mark');
  await p.type('closed', 'tada');
  await p.leave('closed');
  assert.equal(p.error(), 'emoji must be an emoji name such as white_check_mark', "another row's save keeps it");
  await p.type('approved', 'rocket');
  assert.equal(p.field('approved').getAttribute('aria-invalid'), null);
  await p.leave('approved');
  assert.deepEqual([p.field('approved').value, p.error()], [':rocket:', null]);
  await p.type('merged', 'No Way');
  await p.leave('merged');
  await p.key('merged', 'Escape');
  assert.deepEqual([p.field('merged').value, p.field('merged').getAttribute('aria-invalid'), p.error()], ['', null, null]);
});

test("each row saves on its own, an answer leaves alone what was typed since, and a row's newer name takes its older one's place", async () => {
  const p = page();
  await p.mount();
  const release = p.hold();
  await p.type('approved', 'tada');
  await p.leave('approved');
  await p.type('closed', 'fire');
  await p.leave('closed');
  assert.deepEqual(p.posts(), ['state=approved&emoji=tada', 'state=closed&emoji=fire']);
  await p.type('approved', 'tada_more');
  await release();
  assert.deepEqual(p.posts(), ['state=approved&emoji=tada', 'state=closed&emoji=fire']);
  assert.deepEqual([p.field('approved').value, p.field('closed').value], ['tada_more', ':fire:']);

  // Going back to the saved name while another is out saves it again.
  const again = p.hold();
  await p.type('closed', 'star');
  await p.leave('closed');
  await p.type('closed', 'fire');
  await p.leave('closed');
  await again();
  assert.deepEqual(p.posts().slice(2), ['state=closed&emoji=star', 'state=closed&emoji=fire']);
  assert.equal(p.field('closed').value, ':fire:');
});

test('with the host asleep the rows still show, and destroy takes the listeners off', async () => {
  const off = page({ offline: true, picks: { approved: 'rocket' } });
  const mounted = off.mount();
  assert.equal(off.field('approved').value, ':rocket:');
  assert.equal(off.error(), null);
  mounted.destroy();
  assert.equal(off.listeners.filter((l) => l.target === off.root).length, 0);
});

test('a save hands on the rows it answered with, even after the rows are gone', async () => {
  const p = page();
  const mounted = p.mount();
  const release = p.hold();
  await p.type('approved', 'tada');
  await p.leave('approved');
  mounted.destroy();
  await release();
  assert.deepEqual(p.saved.map((v) => v.rows[0].name), ['tada']);
});

test('newer rows update the untouched fields and their note in place, and leave a typed, refused or saving one alone', async () => {
  const p = page();
  const mounted = p.mount();
  const merged = p.field('merged');
  await p.type('closed', 'typing');
  await p.type('done', 'No Way');
  await p.leave('done');
  mounted.set(p.viewOf({ approved: 'rocket', merged: 'tada', closed: 'fire', done: 'star', signature: 'ship' }));
  assert.equal(p.field('merged'), merged);
  assert.deepEqual([p.field('approved').value, merged.value, p.see('merged')[0]], [':rocket:', ':tada:', '🎉']);
  assert.deepEqual([p.field('closed').value, p.field('done').value], ['typing', 'No Way']);
  assert.match(p.root.querySelector('.note').textContent, /:ship:/);

  const release = p.hold();
  await p.type('approved', 'tada');
  await p.leave('approved');
  mounted.set(p.viewOf({ approved: 'star' }));
  assert.equal(p.field('approved').value, 'tada', 'a save out wins over older rows');
  await release();
  assert.equal(p.field('approved').value, ':tada:');
});
