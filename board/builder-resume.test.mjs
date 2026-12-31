// #804: builder resume passes the orchestrator's words to a running builder, or resumes a handed-back one in its own
// session; the owner's messages reach a builder only as the orchestrator quotes them, and new notes reach a running
// builder by themselves
// (docs/adr/2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardWith, home, at, write, read, threadOf, onHome, site, newsOf } from './board-fixture.mjs';
import * as store from './store.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
const onOrch = (...args) => boardWith(['--site', 'orch', ...args]);
const tree = () => ({ path: path.join(home, 'tree'), branch: 'A1', repo: path.join(home, 'repo') });
function building(extra = {}) {
  setA1({ lane: 'progress', phase: 'ready' });
  write(recordFile(), { started: new Date(Date.now() - 60_000).toISOString(), kind: 'claude', model: 'opus', worktree: tree(), session: { id: 's1', pid: null, log: 's1.log' }, ...extra });
}
const handedBack = (extra) => building({ done: new Date().toISOString(), handed_back: new Date().toISOString(), calls: [{ at: new Date().toISOString(), text: 'Kept the sheet' }], ...extra });
const pointer = () => path.join(site('orch'), 'data', 'builder-news', 's1.json');

test("builder resume passes the orchestrator's words to a running builder, whose next command prints them once", async () => {
  building();
  const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'Use the button design');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: passed to its running builder, which reads it at its next command\n');
  assert.equal(threadOf().at(-1).text, 'Passed to the builder: Use the button design');
  assert.equal(record().done, undefined, 'the build runs on');
  assert.deepEqual(read(pointer()), { key: 'w/A1' }, "the builder's hook finds it by its session");
  const next = await onOrch('builder', 'progress', 'w/A1', '--phase', 'building', 'Writing the sheet');
  assert.equal(next.code, 0, next.err);
  assert.match(next.out, /^New on w\/A1 while you build: the orchestrator wrote: Use the button design$/m);
  assert.match(next.out, /^Take it in before you hand back/m);
  assert.equal(fs.existsSync(pointer()), false);
  assert.doesNotMatch((await onOrch('builder', 'call', 'w/A1', 'Kept the sheet')).out, /New on/, 'once only');
});

// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
test("builder resume --summary is the thread's line, short or long, and the builder and its notes get the whole message", async () => {
  for (const summary of ['Use a button', 'y'.repeat(300)]) {
    building();
    const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'Use the button design, as the notes say', '--summary', summary);
    assert.equal(r.code, 0, r.err);
    const line = threadOf().at(-1);
    assert.deepEqual([line.text, line.detail, line.fold], [`Passed to the builder: ${summary}`, 'Use the button design, as the notes say', true]);
    assert.deepEqual(newsOf(record()), [['orchestrator', 'Use the button design, as the notes say']]);
  }
});

test('a notes section added while it builds reaches the builder, and builder done refuses until it has', async () => {
  building();
  const draft = path.join(home, 'draft.md');
  fs.writeFileSync(draft, 'Separate from the page.\n');
  assert.equal((await onOrch('item', 'notes', 'w/A1', '--heading', 'Separate from the page', '--file', draft)).code, 0);
  const done = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--risk', 'low', '--text', 'Checked');
  assert.equal(done.code, 1);
  assert.match(done.err, /New on w\/A1 while you build: its notes gained the section "Separate from the page"; read it in \S+\.md/);
  assert.match(done.err, /builder_done again once your build takes it in/);
  assert.equal(record().done, undefined, 'the build stays open');
  assert.deepEqual(newsOf(record()), [], 'the refusal delivered it');
});

test('builder asks --wait returns as soon as news waits, as a pause ends the wait', async (t) => {
  onHome(t);
  building();
  assert.equal((await onOrch('builder', 'ask', 'w/A1', 'Sheet or page?')).code, 0);
  await store.builderResume(site('orch'), 'w/A1', 'Separate from the page');
  const { lines } = await store.listAsks(site('orch'), 'w/A1', { wait: true });
  assert.deepEqual(lines.slice(0, 3), ['ask1. Sheet or page?', '  waiting on the orchestrator', 'New on w/A1 while you build: the orchestrator wrote: Separate from the page']);
});

test('builder resume on a handed-back build marks it for the board to resume, its words waiting for the resumed session', async () => {
  handedBack();
  const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'Make it a button');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: the board resumes its builder in its own session\n');
  const rec = record();
  assert.equal(rec.rerun.text, 'Make it a button');
  assert.deepEqual(newsOf(rec), [['orchestrator', 'Make it a button']]);
  assert.equal(fs.existsSync(pointer()), false, 'no session runs to read it');
  assert.ok(rec.done && rec.handed_back, 'it reads handed back until the board resumes it');
  // docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md: a second resume joins the one waiting.
  const again = await onOrch('builder', 'resume', 'w/A1', '--text', 'And blue');
  assert.equal(again.code, 0, again.err);
  assert.equal(record().rerun.text, 'Make it a button');
  assert.deepEqual(newsOf(record()).map(([, text]) => text), ['Make it a button', 'And blue']);
});

test('a resumed build that was a lander reads as a build again, so no land pass takes it for a finished landing', async (t) => {
  onHome(t);
  handedBack({ label: 'Lander', verified: { at: new Date().toISOString() }, session: { id: 's1', pid: 2 ** 22 + 12345, log: 's1.log' } });
  assert.equal((await onOrch('builder', 'resume', 'w/A1', '--text', 'Fix the tests')).code, 0);
  await store.takeRerun(site('orch'), 'w/A1');
  assert.equal(record().label, 'Builder');
  assert.equal(record().done, undefined);
  assert.ok(record().verified, 'the verification it lands stays');
});

// [A builder's resume is decided by its build, not its task's lane](../docs/adr/2026-12-31-0219-a-builders-resume-is-decided-by-its-build-not-its-tasks-lane.md)
const waiting = (fields) => {
  handedBack({ rerun: { at: new Date().toISOString(), from: 'orchestrator', text: 'Go on' } });
  setA1({ held: undefined, ...fields });
};
const built = async () => buildBoard(await readSnapshot(site('orch'), await outsideData(site('orch')))).items;
const due = (items) => launchesDue(items).filter((d) => d.run === 'rerun').map((d) => d.key);

test('a waiting resume starts whichever open lane its task is stored in', async (t) => {
  onHome(t);
  for (const lane of ['todo', 'progress', 'review']) {
    waiting({ lane });
    assert.deepEqual(due(await built()), ['w/A1'], lane);
    assert.ok(await store.takeRerun(site('orch'), 'w/A1'), lane);
    assert.equal(record().done, undefined, `${lane}: its record is open again`);
  }
});

test('the launch list takes a waiting resume whichever open lane its task reads in', async (t) => {
  onHome(t);
  waiting({ lane: 'progress' });
  const items = await built();
  const reading = (lane) => due(items.map((i) => ({ ...i, lane })));
  for (const lane of ['todo', 'progress', 'review']) assert.deepEqual(reading(lane), ['w/A1'], lane);
  assert.deepEqual(reading('done'), []);
});

test('no waiting resume starts on a closed or blocked task', async (t) => {
  onHome(t);
  waiting({ lane: 'done', closed_at: new Date().toISOString() });
  const closed = await built();
  assert.deepEqual(due(closed), []);
  // A landed task with a step left for the owner is closed, though it reads In Review.
  assert.deepEqual(due(closed.map((i) => ({ ...i, lane: 'review' }))), []);
  assert.equal(await store.takeRerun(site('orch'), 'w/A1'), null);
  assert.ok(record().done && record().rerun, 'the mark stays, its record closed');

  waiting({ lane: 'review', closed_at: undefined, held: true });
  assert.deepEqual(due(await built()), []);
});

test('builder resume on an open build whose process is gone marks it for the board to resume, not queueing to a dead session', async (t) => {
  onHome(t);
  building({ session: { id: 's1', pid: 2 ** 22 + 12345, log: 's1.log' } });
  const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'Carry on');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: the board resumes its builder in its own session\n');
  assert.equal(record().rerun.text, 'Carry on');
  assert.equal(fs.existsSync(pointer()), false, 'no session runs to read it');
  const taken = await store.takeRerun(site('orch'), 'w/A1');
  assert.deepEqual(taken.news.slice(0, 1), ['New on w/A1 while you build: the orchestrator wrote: Carry on']);
  assert.equal(record().done, undefined);
});

test('builder resume refuses a card not In Progress and one with no running or handed-back build', async () => {
  handedBack();
  setA1({ lane: 'todo' });
  assert.match((await onOrch('builder', 'resume', 'w/A1', '--text', 'x')).err, /builder resume takes a task In Progress, In Review or Done; A1 is in todo/);
  building({ done: new Date().toISOString() });
  assert.match((await onOrch('builder', 'resume', 'w/A1', '--text', 'x')).err, /A1 has no running or handed-back build to resume/);
  building();
  assert.match((await onOrch('builder', 'resume', 'w/A1')).err, /--text/);
});

// docs/adr/2026-12-24-0758-a-build-with-no-session-to-resume-gets-a-new-one-in-its-place.md
test('builder resume on a build with no session to resume marks it and says a new builder starts', async () => {
  for (const extra of [{ session: undefined }, { kind: 'codex' }]) {
    handedBack(extra);
    const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'Make it a button');
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, 'A1: its build has no session to resume, so the board starts a new builder in its worktree\n');
    assert.equal(record().rerun.text, 'Make it a button');
  }
});

const ownerSays = (id, text, ts = new Date().toISOString()) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id, ts, kind: 'item-message', data: { key: 'w/A1', text } }) + '\n');

test('an owner message on a building card is no news; builder resume --quote relays it word for word, and builder done waits until it has', async () => {
  building();
  ownerSays('m1', 'Stop at the API');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the sheet')).out.includes('New on'), false, 'the builder hears nothing of it');
  const done = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--risk', 'low', '--text', 'Checked');
  assert.equal(done.code, 1);
  assert.match(done.err, /An owner message waits on the orchestrator/);
  const relay = await onOrch('builder', 'resume', 'w/A1', '--quote', 'm1', '--text', 'Drop the sheet work');
  assert.equal(relay.code, 0, relay.err);
  assert.equal(threadOf().at(-1).text, 'Passed to the builder: Owner, verbatim: "Stop at the API"\nDrop the sheet work', 'the relay keeps its line break');
  const next = await onOrch('builder', 'call', 'w/A1', 'Stopped at the API');
  assert.match(next.out, /New on w\/A1 while you build: the orchestrator wrote: Owner, verbatim: "Stop at the API"/);
  assert.doesNotMatch((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--risk', 'low', '--text', 'Checked')).err, /waits on the orchestrator/);
});

// docs/adr/2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md
test('an owner message on a ready card the pull then takes holds builder done, and reaches a build whose session has not started', async () => {
  ownerSays('m1', 'Stop at the API', new Date(Date.now() - 120_000).toISOString());
  building();
  const done = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--risk', 'low', '--text', 'Checked');
  assert.match(done.err, /An owner message waits on the orchestrator/, 'one sent before the build started');

  building({ dispatched: 'hub', session: undefined, started: new Date().toISOString() });
  const relay = await onOrch('builder', 'resume', 'w/A1', '--quote', 'm1');
  assert.equal(relay.code, 0, relay.err);
  assert.equal(relay.out, 'A1: passed to its running builder, which reads it at its next command\n');
  assert.equal(record().rerun, undefined, 'no second builder is asked for');
  assert.match((await onOrch('builder', 'start', 'w/A1', '--kind', 'claude')).out, /New on w\/A1 while you build: the orchestrator wrote: Owner, verbatim: "Stop at the API"/);
});

// docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md
test("the owner's own Slack message on a building card holds builder done until relayed, as their board message does; a teammate's holds nothing", async () => {
  building();
  const slackSays = (id, text, by) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id, ts: new Date().toISOString(), kind: 'item-message', data: { key: 'w/A1', text, slack: { link: 'https://acme.slack.com/x', ...(by ? { by } : {}) } } }) + '\n');
  slackSays('s1', 'looks good, ship it', 'Sam');
  const done = () => onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.', '--risk', 'low', '--text', 'Checked');
  assert.doesNotMatch((await done()).err, /waits on the orchestrator/, "a teammate's");
  building();
  slackSays('s2', 'Stop at the API');
  assert.match((await done()).err, /An owner message waits on the orchestrator/, "the owner's own");
  assert.equal((await onOrch('builder', 'resume', 'w/A1', '--quote', 's2', '--text', 'Drop the sheet work')).code, 0);
  assert.doesNotMatch((await done()).err, /waits on the orchestrator/);
});

test('builder resume --quote refuses an id that is not an owner message on the card', async () => {
  building();
  const r = await onOrch('builder', 'resume', 'w/A1', '--quote', 'nope');
  assert.equal(r.code, 1);
  assert.match(r.err, /--quote nope must name an owner message on A1/);
  // A teammate's message on the card is not the owner's, whatever it says.
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 's1', ts: new Date().toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'Stop at the API', slack: { link: 'https://acme.slack.com/x', by: 'Sam' } } }) + '\n');
  assert.match((await onOrch('builder', 'resume', 'w/A1', '--quote', 's1')).err, /--quote s1 must name an owner message on A1/);
});
