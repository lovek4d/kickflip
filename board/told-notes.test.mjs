// [An agent's notes show everything it was told](../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
// What an agent is told, its brief and each message after, is kept beside its notes log as it is sent, read once by the
// agent, and drawn in its notes where it came. A resume's cause stays on the record until its launch is up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { at, home, launched, onHome, read, scratchRepo, site, write } from './board-fixture.mjs';
import { checkFailed } from './build-resume.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { launchBuilder } from './headless.mjs';
import { builderResume } from './resume.mjs';
import { readRun } from './run-read.mjs';
import { launchState, startBuilder, tick } from './runs.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { MIGRATIONS } from './migrations.mjs';
import * as store from './store.mjs';

const TS = '2026-12-22T10:00:00.000Z';
const GONE = 2 ** 22 + 12345;
const KEY = 'w/A1';
const card = /** @type {any} */ ({ key: KEY, kind: 'claude', model: 'opus' });
const orch = () => site('orch');
const agents = () => at('waves', 'w', 'agents');
const recordFile = () => path.join(agents(), 'A1.json');
const record = () => read(recordFile());
const ran = { session: { id: 's0', pid: GONE, log: 'x.log', at: '2026-12-22T10:00:01.000Z' } };
const handedBack = { ...ran, done: TS, handed_back: TS };

function boardOf(t, run) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', phase: 'building' }] });
  write(recordFile(), { label: 'Builder', kind: 'claude', model: 'opus', started: TS, worktree: { path: repo, branch: 'main', repo }, ...run });
}
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()), { items: true })).items;
const passes = async (launch) => tick(orch(), await items(), { launch }, launchesDue(await items(), await launchState(orch(), { grace: 0 })));
// The board's passes a minute on, past the wait of a failed launch: → the prompts it launched agents with.
async function laterPasses(t) {
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + 61_000);
  const prompts = [];
  await passes(async ({ prompt, log }) => { prompts.push(prompt); return { pid: process.pid, sessionId: 's0', log }; });
  return prompts;
}
const run = async () => readRun(orch(), KEY, record().started);
const told = async () => (await run()).told.map((e) => [e.from, e.text]);
const sendLog = (text) => {
  const file = path.join(home, 'log.md');
  fs.writeFileSync(file, text);
  return store.builderNotes(orch(), KEY, fs.readFileSync(file, 'utf8'), {});
};

test("a run's notes open with its whole brief, which stays as the agent checks in", async (t) => {
  boardOf(t, { dispatched: 'hub' });
  let prompt;
  await launchBuilder(orch(), card, { launch: async (args) => {
    prompt = args.prompt;
    assert.deepEqual((await run()).told.map((e) => [e.from, e.text, Boolean(e.read)]), [['brief', prompt, false]], 'kept before the launch');
    return { pid: process.pid, sessionId: 's1', log: args.log };
  } });
  assert.ok(prompt.length > 1000);
  await startBuilder(orch(), KEY, { kind: 'build' });
  assert.notEqual(record().started, TS, "the agent's own start restamps its record");
  const [brief, ...rest] = (await run()).told;
  assert.deepEqual([brief.from, brief.text, Boolean(brief.read), rest], ['brief', prompt, true, []]);
});

test('a launch tried again leaves one brief, the one its agent got', async (t) => {
  boardOf(t, { dispatched: 'hub' });
  await assert.rejects(launchBuilder(orch(), card, { launch: async () => { throw new Error('no claude'); } }), /no claude/);
  await launchBuilder(orch(), card, { launch: async ({ log }) => ({ pid: process.pid, sessionId: 's1', log }) });
  assert.deepEqual((await told()).map(([from]) => from), ['brief']);
});

test('words sent before, during and after a run show once each, in order, and a log sent again keeps them', async (t) => {
  boardOf(t, { dispatched: 'hub' });
  await store.passNews(orch(), KEY, { from: 'orchestrator', text: 'Before' });
  launched('orch', KEY);
  const { lines } = await startBuilder(orch(), KEY, { kind: 'build' });
  assert.match(lines.join('\n'), /the orchestrator wrote: Before/);
  await sendLog('# Log\n\n- one\n');
  await store.passNews(orch(), KEY, { from: 'orchestrator', text: 'During' });
  assert.match((await store.takeNews(orch(), KEY)).join('\n'), /During/);
  assert.deepEqual(await store.takeNews(orch(), KEY), [], 'given once');
  await sendLog('# Log\n\n- one\n- two\n');
  await store.passNews(orch(), KEY, { from: 'orchestrator', text: 'After' });
  const { notes, told: entries } = await run();
  assert.equal(notes, '# Log\n\n- one\n- two\n');
  assert.deepEqual(entries.map((e) => [e.text, e.line, Boolean(e.read)]), [['Before', 0, true], ['During', 3, true], ['After', 4, false]]);
});

test("a failed check's whole message is kept, and the resumed builder is given it", async (t) => {
  boardOf(t, handedBack);
  const why = 'tests failed in tree (1 failing)\nview.test.mjs:12\n```\nexpected 1\n';
  await checkFailed(orch(), KEY, why);
  assert.deepEqual(await told(), [['check', why]]);
  const [prompt] = await laterPasses(t);
  assert.ok(prompt.includes(why));
  assert.deepEqual([record().rerun, record().done, Boolean((await run()).told[0].read)], [undefined, undefined, true]);
});

test('a pause that cleared is told, whole', async (t) => {
  boardOf(t, { ...ran, pause: { cause: 'usage', words: 'usage limit', at: TS, paused: TS } });
  const [prompt] = await laterPasses(t);
  assert.deepEqual(await told(), [['pause', prompt]]);
  assert.equal(record().pause, undefined);
});

const CAUSES = /** @type {[string, any, () => Promise<any>, () => Promise<any>, RegExp][]} */ ([
  ['a sent-back build', handedBack, () => builderResume(orch(), KEY, 'Make it blue'), () => store.takeRerun(orch(), KEY), /Make it blue/],
  ['a paused build', { ...ran, pause: { cause: 'usage', words: 'usage limit', at: TS, paused: TS } }, async () => {}, () => store.resumePaused(orch(), KEY), /pause has cleared/],
]);
for (const [what, state, send, take, words] of CAUSES) {
  test(`the resume of ${what} whose launch fails, and whose write back fails too, is made later with its words`, async (t) => {
    boardOf(t, state);
    await send();
    t.after(() => fs.chmodSync(agents(), 0o755));
    await passes(async () => { fs.chmodSync(agents(), 0o555); throw new Error('no claude'); }).catch(() => {});
    fs.chmodSync(agents(), 0o755);
    const prompts = await laterPasses(t);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], words);
    assert.deepEqual([record().rerun, record().pause, record().done], [undefined, undefined, undefined]);
  });

  test(`the resume of ${what} the server stopped partway is made by the next one, with its words, once`, async (t) => {
    boardOf(t, state);
    await send();
    assert.ok(await take(), 'the server stops here, its cause taken and nothing launched');
    const prompts = await laterPasses(t);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], words);
    assert.deepEqual(await laterPasses(t), []);
  });
}

test("a stop on a resume the server stopped partway ends it: nothing resumes until the orchestrator does", async (t) => {
  boardOf(t, handedBack);
  await builderResume(orch(), KEY, 'Make it blue');
  await store.takeRerun(orch(), KEY);
  await store.markStopped(orch(), KEY, 'build');
  assert.deepEqual(await laterPasses(t), []);
  await builderResume(orch(), KEY, 'Carry on');
  assert.match((await laterPasses(t))[0], /Make it blue[^]*Carry on/);
});

// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
test('a question is in the notes of its agent, whole, as it is asked, and its answer after it; neither is given to the agent as news', async (t) => {
  boardOf(t, ran);
  const { id, lines } = await store.askOrchestrator(orch(), KEY, 'Does the sheet open over the page, or in its place?', { summary: 'Sheet or page?' });
  assert.deepEqual(await told(), [['ask', 'Does the sheet open over the page, or in its place?']]);
  assert.doesNotMatch(lines.join('\n'), /New on/);
  await store.answerBuilder(orch(), KEY, id, 'A sheet, over the page', { summary: 'A sheet' });
  assert.deepEqual((await told()).at(-1), ['orchestrator', 'Your question: Sheet or page?\n\nA sheet, over the page']);
  assert.deepEqual(await store.takeNews(orch(), KEY), []);
  const { id: second } = await store.askOrchestrator(orch(), KEY, 'Which colour?', {});
  await store.answerBuilder(orch(), KEY, second, 'Blue');
  assert.deepEqual((await told()).slice(-2), [['ask', 'Which colour?'], ['orchestrator', 'Your question: Which colour?\n\nBlue']]);
});

test('the words waiting on a record from before are moved beside its notes, still unread', async (t) => {
  boardOf(t, { ...handedBack, rerun: { at: TS, from: 'land', text: 'x' }, news: [{ at: TS, from: 'land', text: 'x is red' }] });
  await MIGRATIONS.find((m) => m.id === 'news-to-told').run({ site: orch() });
  assert.equal(record().news, undefined);
  assert.deepEqual((await run()).told.map((e) => [e.at, e.from, e.text, e.read]), [[TS, 'land', 'x is red', undefined]]);
  assert.match((await laterPasses(t))[0], /x is red/);
});

// ---- The page ----

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const chrome = sharedChrome();
const { runNotes } = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const entry = (line, from, text, more = /** @type {{read?: string}} */ ({ read: TS })) => ({ id: 1, at: TS, from, text, line, ...more });
const log = 'one\n\ntwo\n\nthree\n';

test('notes draw each message where it came, headed by who sent it and when, with the brief at the top', () => {
  const words = textOf(runNotes(log, [entry(0, 'brief', 'Build it.'), entry(2, 'orchestrator', 'Make it blue'), entry(9, 'notes', 'the section "Blue"', {})]));
  assert.match(words, /^Brief Build it\. one The orchestrator · .*\d\d? ?[ap]m Make it blue two three The orchestrator added to the task's notes · .* · not read yet the section "Blue"$/i);
});

test("an agent's own question is headed as its question, and the thread folds the whole of a message under its summary", () => {
  assert.match(textOf(runNotes(log, [entry(2, 'ask', 'Sheet or page?')])), /one Its question to the orchestrator · .* Sheet or page\? two three$/);
  const drawn = (m) => context.BoardUI.threadMessages([{ ts: TS, who: 'claude', ...m }]);
  for (const summary of ['Use a sheet', 'y'.repeat(300)]) {
    for (const [lead, m] of /** @type {[string, any][]} */ ([
      ['Builder asked', { kind: 'builder-ask', ask: 'ask1', text: 'The **whole** of it', summary }],
      ['Answered the builder', { kind: 'builder-answer', ask: 'ask1', text: 'The **whole** of it', summary }],
      ['Passed to the builder', { kind: 'hub', line: 'builder-told', text: `Passed to the builder: ${summary}`, detail: 'The **whole** of it', fold: true }],
    ])) {
      const html = drawn(m);
      const [head, whole] = html.split('</summary>');
      assert.ok(textOf(head).includes(`${lead}: ${summary}`), lead);
      assert.doesNotMatch(textOf(head), /whole/, lead);
      assert.match(whole, /<div class="line-message md">[^]*<strong>whole<\/strong>/, lead);
    }
  }
  assert.doesNotMatch(drawn({ kind: 'builder-ask', ask: 'ask1', text: 'Sheet?' }), /<details|line-message/, 'one with no summary is its line alone');
});

test("a failure's output shows as it was written, and a fence it leaves open swallows nothing after it", () => {
  const html = runNotes(log, [entry(0, 'land', 'red\n```\n  <b> x'), entry(2, 'orchestrator', 'text\n```\ncode')]);
  assert.match(html, /<pre>red\n```\n {2}&lt;b&gt; x<\/pre>/);
  assert.match(textOf(html), /two three$/);
});

test("a resumed row's part holds the words it resumed with, and one from before words were kept its lines alone", () => {
  const entries = [entry(0, 'brief', 'Build it.'), entry(2, 'orchestrator', 'Told while it ran'), entry(2, 'land', 'It failed')];
  const partOf = (part, list = entries) => textOf(/<div class="reader-resumed">([^]*?)<\/div>/.exec(runNotes(log, list, { part }))[1]);
  assert.match(partOf({ from: 2, to: 4, toldFrom: 2 }), /^The board: its land failed .* It failed two$/);
  assert.equal(partOf({ from: 2, to: null }, []), 'two three');
  assert.match(partOf({ from: 0, to: 2, toldTo: 2 }), /^Brief Build it\. one The orchestrator .* Told while it ran$/);
});

test('a long brief and a long failure wrap at phone width, with nothing to scroll sideways', { skip: !chromeInstalled }, async () => {
  const long = `/Users/me/${'worktree'.repeat(40)}`;
  const brief = `Work only in ${long}. Run \`kickflip ${long}\`.\n\n- Commit with ${long}\n\n| File | Why |\n| --- | --- |\n| ${long} | It is long |`;
  const drawn = (source) => `<dialog class="reader-sheet" open><div class="reader-body">${runNotes(log, [entry(0, 'brief', brief), entry(2, 'land', `not ok 1\n  ${'expected '.repeat(60)}\n  ${long}`)], { source })}</div></dialog>`;
  const pub = fileURLToPath(new URL('./public/', import.meta.url));
  const dir = tempDir('told-notes-');
  for (const source of [false, true]) {
    const page = path.join(dir, `${source}.html`);
    fs.writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${pub}style.css"></head><body>${drawn(source)}
<script>{
  const wide = [document.documentElement, document.querySelector('.reader-body'), ...document.querySelectorAll('.reader-body *')].filter((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).display !== 'inline');
  const probe = document.createElement('pre'); probe.id = 'probe'; probe.textContent = JSON.stringify({ width: innerWidth, wide: wide.map((el) => [el.tagName, el.className, el.scrollWidth, el.clientWidth]) }); document.body.append(probe);
}</script></body></html>`);
    assert.deepEqual(await chrome.probe(`file://${page}`, 390), { width: 390, wide: [] }, source ? 'Source' : 'Notes');
  }
});

test('Source shows the same words in the same order, as written', () => {
  assert.match(runNotes(log, [entry(0, 'brief', '**Build** it.')], { source: true }), /^<pre class="reader-raw">## Brief\n\n\*\*Build\*\* it\.\n\none\n/);
});
