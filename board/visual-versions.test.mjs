// [A revised visual keeps its earlier versions](../docs/adr/2026-12-24-2055-a-revised-visual-keeps-its-earlier-versions.md)
// What makes a page a version of another, how a thread draws a visual's versions, and what the agents are told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { asActor, ORCHESTRATOR, stampEnv } from './actor.mjs';
import { readerBrief } from './agent-briefs.mjs';
import { at as homeAt, boardWith, home, lines, onHome, site, write } from './board-fixture.mjs';
import { threadOf } from './domain.mjs';
import { addVisual, visualLinks } from './thread-posts.mjs';

const KEY = 'w/A1';
const page = (words) => { const file = path.join(home, 'drawn.html'); fs.writeFileSync(file, `<!doctype html><title>${words}</title>`); return file; };
const stored = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map(({ text, link, replaces }) => [text, link, replaces]);
const run = (role, agent) => ({ role, run: { key: KEY, agent, label: 'Agent' } });
const add = (actor, title, more = {}, readsCheck = undefined) => asActor(actor, () => addVisual(site('orch'), KEY, { file: page(title), title, ...more }, readsCheck));
// The run of a reader briefed to draw a page, its record as the board keeps it.
const pageReader = (agent) => {
  const time = '2026-12-24T10:00:00.000Z';
  write(homeAt('waves', 'w', 'agents', `A1@${agent}.json`), { kind: 'reader', beside: true, started: time, brief: { kind: 'reader', at: time, brief: { heading: 'H', text: 'Draw it.', at: time, report: 'page' } } });
  return run('reading', agent);
};

test("a page reader's second add in one run is a version of its first, whatever its title; another run's is a visual of its own", async (t) => {
  onHome(t);
  const first = pageReader('reader-1');
  await add(first, 'The flow');
  await add(first, 'The flow, fixed');
  await add(first, 'The flow');
  await add(pageReader('reader-2'), 'The flow');
  assert.deepEqual(stored(), [
    ['The flow', 'visuals/A1/the-flow.html', undefined],
    ['The flow, fixed', 'visuals/A1/the-flow-fixed.html', 'visuals/A1/the-flow.html'],
    ['The flow', 'visuals/A1/the-flow-2.html', 'visuals/A1/the-flow-fixed.html'],
    ['The flow', 'visuals/A1/the-flow-3.html', undefined],
  ]);
  assert.match(fs.readFileSync(site('orch', 'public', 'visuals', 'A1', 'the-flow.html'), 'utf8'), /The flow</, 'the first page stays');
});

test("the orchestrator's adds and those of a reader whose report is markdown are visuals of their own unless they name the page they replace", async (t) => {
  onHome(t);
  for (const actor of [ORCHESTRATOR, run('reading', 'reader-1')]) {
    await add(actor, 'One');
    await add(actor, 'Two');
  }
  assert.deepEqual(stored().map(([, , replaces]) => replaces), [undefined, undefined, undefined, undefined]);
  await add(ORCHESTRATOR, 'Three', { replaces: 'visuals/A1/one.html' });
  assert.deepEqual(stored().at(-1), ['Three', 'visuals/A1/three.html', 'visuals/A1/one.html']);
});

test("visual add --replaces makes a later run's page a version of the one it names, and refuses a page no visual line links", async () => {
  const cli = (agent, ...flags) => boardWith(['--site', 'orch', 'visual', 'add', KEY, '--file', page('Flow'), '--title', 'Flow', ...flags], stampEnv('reading', pageReader(agent).run));
  assert.equal((await cli('reader-1')).code, 0);
  assert.equal((await cli('reader-2', '--replaces', 'visuals/A1/flow.html')).code, 0);
  const before = stored();
  assert.deepEqual(before.map(([, , replaces]) => replaces), [undefined, 'visuals/A1/flow.html']);
  const refused = await cli('reader-3','--replaces', 'visuals/A1/gone.html');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /--replaces names visuals\/A1\/gone\.html, which is no visual on w\/A1; its visuals: visuals\/A1\/flow\.html, visuals\/A1\/flow-2\.html/);
  assert.deepEqual(stored(), before);
  assert.equal(fs.existsSync(site('orch', 'public', 'visuals', 'A1', 'flow-3.html')), false, 'nothing is placed');
});

test('a second add that fails its load check leaves the first page and its line alone', async (t) => {
  onHome(t);
  const reader = pageReader('reader-1');
  await add(reader, 'The flow');
  await assert.rejects(add(reader, 'The flow', {},async () => { throw new Error('it does not scroll'); }), /does not scroll/);
  assert.deepEqual(stored(), [['The flow', 'visuals/A1/the-flow.html', undefined]]);
  assert.deepEqual(await visualLinks(site('orch'), KEY), ['visuals/A1/the-flow.html']);
});

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const at = (minute) => `2026-12-24T10:${String(minute).padStart(2, '0')}:00.000Z`;
const PAGE = { visual: (name) => `visuals/A1/${name}.html`, prototype: (name) => `prototype-${name}.html` };
const pageLine = (kind) => (minute, name, replaces) => ({ ts: at(minute), who: 'claude', kind, text: 'The flow', link: PAGE[kind](name), ...(replaces ? { replaces: PAGE[kind](replaces) } : {}) });
const visual = pageLine('visual');
const said = (minute, text) => ({ ts: at(minute), who: 'claude', text });
// Each drawn page's line as [its page, its version words, whether it is dimmed], and every other line as its class.
const drawn = (opts) => ui.threadMessages(threadOf(KEY, opts)).split(/(?=<div class="msg )/).map((html) => {
  const link = /href="(?:visuals\/A1\/|prototype-)([\w-]+)\.html"/.exec(html)?.[1];
  if (!link) return /class="msg ([^"]*)"/.exec(html)[1];
  return [link, /<span class="muted">· (?:(v\d+(?:, earlier)?) · )?/.exec(html)?.[1] ?? '', /class="msg status-line link (visual|prototype) earlier"/.test(html)];
});

// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
for (const kind of ['visual', 'prototype']) {
  const line = pageLine(kind);

  test(`a ${kind} never revised draws with no version, and two different ones never combine`, () => {
    assert.deepEqual(drawn({ lines: [line(1, 'a'), line(2, 'b')] }), [['a', '', false], ['b', '', false]]);
  });

  test(`a ${kind}'s versions with nothing between them draw as one line, which opens the newest`, () => {
    assert.deepEqual(drawn({ lines: [line(1, 'a'), line(2, 'b', 'a')] }), [['b', 'v2', false]]);
    assert.deepEqual(drawn({ lines: [line(1, 'a'), line(2, 'b', 'a'), line(3, 'c', 'a')] }), [['c', 'v3', false]], 'each naming the first');
  });

  test(`a ${kind}'s version with something after it stays where it is, dimmed, and the new one is a line of its own`, () => {
    assert.deepEqual(drawn({ lines: [line(1, 'a'), said(2, 'Wrong box'), line(3, 'b', 'a')] }), [['a', 'v1, earlier', true], 'claude', ['b', 'v2', false]]);
    assert.deepEqual(drawn({ lines: [line(1, 'a'), line(2, 'b', 'a'), said(3, 'Again'), line(4, 'c', 'b')] }), [['b', 'v2, earlier', true], 'claude', ['c', 'v3', false]]);
    assert.deepEqual(drawn({ lines: [line(1, 'a'), line(2, 'x'), line(3, 'b', 'a')] }), [['a', 'v1, earlier', true], ['x', '', false], ['b', 'v2', false]], 'another one stands between too');
  });
}

test('a prototype that replaces one with no line in the thread, only ever in a question, is the first of its versions', () => {
  const prototype = pageLine('prototype');
  assert.deepEqual(drawn({ lines: [prototype(1, 'b', 'asked')] }), [['b', '', false]]);
  assert.deepEqual(drawn({ lines: [prototype(1, 'b', 'asked'), said(2, 'Wider'), prototype(3, 'c', 'b')] }), [['b', 'v1, earlier', true], 'claude', ['c', 'v2', false]]);
});

test('a prototype shown again keeps its place among its versions', () => {
  const prototype = pageLine('prototype');
  assert.deepEqual(drawn({ lines: [prototype(1, 'a'), prototype(2, 'b', 'a'), said(3, 'Look'), prototype(4, 'b')] }), [['b', 'v2', false], 'claude', ['b', 'v2', false]]);
});

test("a run's second add draws on its first's line while it runs and once it is over, its own steps folded away from between", () => {
  const started = at(1);
  const step = (minute) => ({ ts: at(minute), who: 'claude', kind: 'status', phase: 'reading', text: 'Drawing', run: started });
  const all = [visual(3, 'a'), step(4), visual(5, 'b', 'a')];
  // A visual agent's record from before readers drew pages draws the same.
  for (const kind of ['reader', 'visual']) {
    const agents = (more) => ({ [`${kind}-1`]: { kind, model: 'sonnet', started, ...more } });
    assert.deepEqual(drawn({ lines: all, agents: agents() }).filter(Array.isArray), [['b', 'v2', false]], kind);
    assert.deepEqual(drawn({ lines: all, agents: agents({ done: at(6) }) }).filter(Array.isArray), [['b', 'v2', false]], kind);
  }
});

test("a page reader's brief says adding again keeps the earlier page, and names the task's pages for a revision", () => {
  const card = { route: 'shop', tools: true, text: undefined, thread: '/s/data/threads/w__A1.jsonl', key: KEY, ref: 'ENG-1', title: 'Go', notes: null, repo: '/r', worktree: null, base: null, agent: 'reader-1', brief: { heading: 'Brief for reader round 1', text: 'Draw it.', report: 'page' } };
  const revising = readerBrief({ ...card, visuals: ['visuals/A1/a.html', 'visuals/A1/b.html'] });
  assert.match(revising, /earlier version/);
  assert.match(revising, /"replaces":"<page>"[^\n]*visuals\/A1\/a\.html, visuals\/A1\/b\.html/);
  assert.doesNotMatch(readerBrief(card), /replaces/, 'a task with no visual has none to revise');
});
