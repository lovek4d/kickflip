import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readAudit } from '../shared/audit.mjs';
import { PACKAGE_DIRS } from '../shared/package-dirs.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boardsManifest, boardWith, closeCard, home, at, site, write, read, lines, run, runAsync, board, onOrch, launched, threadOf, wave, question, git, commit, scratchRepo, worktree, boardWorktree, land, branches, record, itemOf, toolUse, toolResult, stopHook, ago, onHome, pollClock } from './board-fixture.mjs';
import * as store from './store.mjs';
import { startRebase } from './runs.mjs';
import { builtBoard } from './snapshot.mjs';
import { orchestratorWaits } from './domain.mjs';
import { appendEvents } from './files.mjs';
import { boardWorktree as makeBoardWorktree } from './worktree.mjs';

test('agent.mjs still writes builder records, beside the wave file it names', async () => {
  assert.equal(run('agent.mjs', ['start', 'w/A1', '--label', 'Opus builder']).code, 0);
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).label, 'Opus builder');
  assert.equal(run('agent.mjs', ['done', 'w/A1']).code, 0);
  assert.equal(Number.isNaN(Date.parse(read(at('waves', 'w', 'agents', 'A1.json')).done)), false);

  assert.equal(run('agent.mjs', ['start', 'audit/A1', '--dir', site('audit', 'data')]).code, 0);
  assert.equal(typeof read(site('audit', 'data', 'agents', 'A1.json')).started, 'string');
  assert.equal((await board('builder', 'done', 'audit/A1', '--site', 'audit')).code, 0);
  assert.equal(typeof read(site('audit', 'data', 'agents', 'A1.json')).done, 'string');
  assert.equal(run('agent.mjs', ['start', 'audit/A1', '--dir', site('audit', 'data')]).code, 0);
  assert.equal('done' in read(site('audit', 'data', 'agents', 'A1.json')), false);
  assert.equal(run('agent.mjs', ['start', 'w/Z9']).code, 1);
});

test('builder keeps one record per agent on an item, with its kind and an ETA it can change or clear', async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Opus builder', '--kind', 'claude')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench', '--eta', '2026-10-23T16:30:00-07:00')).code, 0);
  assert.deepEqual([read(at('waves', 'w', 'agents', 'A1.json')).kind, read(at('waves', 'w', 'agents', 'A1@bench.json')).eta], ['claude', '2026-10-23T23:30:00.000Z']);
  assert.equal((await board('builder', 'progress', 'w/A1', 'Still', 'running', '--phase', 'checking', '--site', 'orch', '--agent', 'bench', '--eta', '2026-10-24T01:00:00Z')).code, 0);
  assert.equal(read(at('waves', 'w', 'agents', 'A1@bench.json')).eta, '2026-10-24T01:00:00.000Z');
  assert.equal((await board('builder', 'progress', 'w/A1', 'Done soon', '--phase', 'checking', '--site', 'orch', '--agent', 'bench', '--clear-eta')).code, 0);
  assert.equal('eta' in read(at('waves', 'w', 'agents', 'A1@bench.json')), false);
  assert.match((await board('builder', 'progress', 'w/A1', 'x', '--phase', 'checking', '--site', 'orch', '--eta', 'soon')).err, /--eta takes an ISO time/);
  assert.equal((await board('builder', 'progress', 'w/A1', 'Benchmarking', '--phase', 'checking', '--site', 'orch', '--agent', 'bench', '--eta', '2026-10-24T01:00:00Z')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--agent', 'bench')).code, 0);
  const bench = read(at('waves', 'w', 'agents', 'A1@bench.json'));
  assert.deepEqual([typeof bench.done, 'eta' in bench, 'done' in read(at('waves', 'w', 'agents', 'A1.json'))], ['string', false, false]);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'progress');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'Review')).code, 0);
  assert.equal('done' in read(at('waves', 'w', 'agents', 'A1.json')), false);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--pr', '7')).code, 0);
  assert.deepEqual([typeof read(at('waves', 'w', 'agents', 'A1.json')).done, read(at('waves', 'w', 'agents', 'A1@bench.json')).done], ['string', bench.done]);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'review');
  // A builder's own start and done, a build's start aside, leave the card's wave entry as it is, in any lane.
  for (const [key, flags, file] of [
    ['w/A1', [], at('waves', 'w', 'wave.json')],
    ['audit/A1', ['--site', 'audit'], site('audit', 'data', 'items.json')],
    ['audit/A1', ['--dir', site('audit', 'data')], site('audit', 'data', 'items.json')],
  ]) {
    for (const fields of [{ lane: 'progress' }, { lane: 'todo', phase: 'ready', held: true }, { lane: 'review', prs: [{ number: 7 }] }, { lane: 'done', closed_at: '2026-10-23T10:00:00Z' }]) {
      const w = read(file);
      w.items[0] = { id: 'A1', title: 'One', next: 'Review', ...fields };
      write(file, w);
      const before = read(file).items[0];
      assert.equal((await board('builder', 'start', key, ...flags)).code, 0);
      assert.equal((await board('builder', 'start', key, ...flags, '--agent', 'install', '--kind', 'install')).code, 0);
      assert.equal((await board('builder', 'done', key, ...flags)).code, 0);
      assert.deepEqual(read(file).items[0], before, fields.lane);
      assert.equal((await board('builder', 'done', key, ...flags, '--agent', 'install')).code, 0);
      assert.deepEqual(read(file).items[0], before, fields.lane);
      assert.equal((await board('builder', 'done', key, ...flags, '--agent', 'install')).code, 0);
      assert.deepEqual(read(file).items[0], before, fields.lane);
    }
  }
});

test('a hand-back closes ordinary builders while an install survives until explicitly stopped or the card finishes', async () => {
  const install = at('waves', 'w', 'agents', 'A1@install.json');
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'install', '--kind', 'install', '--eta', '2026-10-30T18:00:00Z')).code, 0);
  const running = read(install);
  assert.equal((await board('builder', 'start', 'w/A1')).code, 0);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--pr', '7')).code, 0);
  assert.equal(typeof read(at('waves', 'w', 'agents', 'A1.json')).done, 'string');
  assert.deepEqual(read(install), running);
  assert.equal((await board('builder', 'start', 'w/A1')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'fix')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', '--agent', 'fix', 'Kept the old header')).code, 0);
  assert.match((await board('builder', 'done', 'w/A1', '--site', 'orch', '--agent', 'fix')).out, /^handed back: Next/m);
  for (const agent of ['A1', 'A1@fix']) {
    const closed = read(at('waves', 'w', 'agents', `${agent}.json`));
    assert.deepEqual([typeof closed.done, typeof closed.handed_back], ['string', 'string'], agent);
  }
  assert.deepEqual(read(install), running);
  assert.equal((await board('builder', 'done', 'w/A1', '--agent', 'install')).code, 0);
  assert.equal(typeof read(install).done, 'string');
  assert.equal('eta' in read(install), false);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'install', '--kind', 'install')).code, 0);
  assert.equal((await closeCard('orch', 'w/A1', { text: 'Closed.' })).code, 0);
  assert.equal(typeof read(install).done, 'string');
});

test('builder start --model records the Claude model and prints it', async () => {
  launched('orch', 'w/A1');
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'sonnet', '--label', 'Sonnet builder');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^model: Claude Sonnet$/m);
  assert.deepEqual(['kind', 'model'].map((f) => read(at('waves', 'w', 'agents', 'A1.json'))[f]), ['claude', 'sonnet']);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'x', '--kind', 'codex', '--model', 'opus')).code, 1);
});

// docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md
test('builder call appends a one-line call to the open record, calls prints them, verified marks them checked, and a restart keeps the unverified ones', async () => {
  const main = at('waves', 'w', 'agents', 'A1.json');
  const noRecord = await board('builder', 'call', 'w/A1', 'Kept the old name');
  assert.deepEqual([noRecord.code, noRecord.err], [1, 'builder call needs an open builder record on w/A1; run builder start first\n']);
  assert.equal((await board('builder', 'start', 'w/A1')).code, 0);
  assert.deepEqual(await board('builder', 'calls', 'w/A1'), { code: 0, err: '', out: 'no judgment calls recorded\n' });
  assert.match((await board('builder', 'verified', 'w/A1')).err, /no unverified judgment calls/);
  const said = await board('--site', 'orch', 'builder', 'call', 'w/A1', 'does the land check cover every agent?', '--kind', 'question');
  assert.deepEqual([said.code, said.out], [0, 'judgment call recorded on A1\n']);
  assert.equal((await board('builder', 'call', 'w/A1', 'Kept', 'the old name')).code, 0);
  assert.match((await board('builder', 'call', 'w/A1', 'two\nlines')).err, /one line/);
  assert.match((await board('builder', 'call', 'w/A1', 'x', '--kind', 'guess')).err, /--kind takes question or not-caused, not "guess"/);
  assert.deepEqual(read(main).calls.map((c) => [c.text, c.kind]), [['Question: does the land check cover every agent?', 'question'], ['Kept the old name', undefined]]);
  assert.deepEqual((await board('builder', 'calls', 'w/A1')).out.trim().split('\n'), ['1. Question: does the land check cover every agent?', '2. Kept the old name', 'not verified yet']);

  // A hand-back closes the record; a restart of the same agent is that build resumed, its calls and worktree kept.
  write(main, { ...read(main), worktree: { path: '/wt/A1', branch: 'A1', repo: '/repo' } });
  assert.match((await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch')).out, /^handed back: Next "Answer the builder's questions"$/m);
  assert.match((await board('builder', 'call', 'w/A1', 'Late')).err, /has handed back, so builder call records nothing more on it/);
  assert.equal((await board('builder', 'start', 'w/A1')).code, 0);
  assert.deepEqual([read(main).calls.length, read(main).worktree.path], [2, '/wt/A1']);
  assert.equal((await board('builder', 'call', 'w/A1', 'Dropped the cap')).code, 0);
  assert.match((await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch')).out, /^handed back: /m);
  // A dispatch on that record, and the agent's own start taking the dispatch up, keep the calls too.
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'claude')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.deepEqual([read(main).calls.length, 'dispatched' in read(main)], [3, false]);
  assert.match((await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch')).out, /^handed back: /m);

  const verified = await board('--site', 'orch', 'builder', 'verified', 'w/A1', '--note', 'All match the notes.');
  assert.deepEqual([verified.code, verified.out], [0, "A1: judgment calls verified; A1 didn't land: the build's worktree is gone\n"]);
  assert.equal(read(main).verified.note, 'All match the notes.');
  assert.match((await board('builder', 'calls', 'w/A1')).out, /^3\. Dropped the cap\nverified \S+: All match the notes\.$/m);
  assert.match((await board('builder', 'verified', 'w/A1')).err, /no unverified judgment calls/);

  // Once verified, a restart is a new build: its record starts with no calls.
  assert.equal((await board('builder', 'start', 'w/A1')).code, 0);
  assert.deepEqual(['calls' in read(main), 'verified' in read(main), 'worktree' in read(main)], [false, false, false]);
});

// A build handed back with no calls that lost its verification (a lander's start replaced the verified record) is
// marked verified again, so the board's land step finds it.
test('builder verified marks a handed-back build with no calls, and refuses one still open', async () => {
  const main = at('waves', 'w', 'agents', 'A1.json');
  assert.equal((await board('builder', 'start', 'w/A1')).code, 0);
  assert.match((await board('builder', 'verified', 'w/A1')).err, /no unverified judgment calls/, 'an open build has no hand-back to verify');
  write(main, { ...read(main), done: new Date().toISOString(), handed_back: new Date().toISOString() });
  const verified = await board('builder', 'verified', 'w/A1');
  assert.equal(verified.code, 0, verified.err);
  assert.equal(typeof read(main).verified.at, 'string');
});

// docs/adr/2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md
test('builder verified on a fix run remembers each check its calls found not caused by the change, against the head it ran on', async () => {
  const main = at('waves', 'w', 'agents', 'A1.json');
  const item = () => read(at('waves', 'w', 'wave.json')).items[0];
  const fixRun = async (head, failing, calls) => {
    const w = read(at('waves', 'w', 'wave.json'));
    w.items[0] = { ...item(), lane: 'progress', fix_run: { pr: 7, fix: `${head}:${failing.join(',')}`, failing, at: '2026-12-10T10:00:00Z' } };
    write(at('waves', 'w', 'wave.json'), w);
    const started = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--label', 'Fix CI');
    assert.equal(started.code, 0, started.err);
    for (const [words, ...checks] of calls) {
      const said = await board('--site', 'orch', 'builder', 'call', 'w/A1', words, ...(checks.length ? ['--kind', 'not-caused'] : []), ...checks.flatMap((c) => ['--check', c]));
      assert.equal(said.code, 0, said.err);
    }
    write(main, { ...read(main), done: new Date().toISOString(), handed_back: new Date().toISOString() });
    const verified = await board('--site', 'orch', 'builder', 'verified', 'w/A1');
    assert.equal(verified.code, 0, verified.err);
    return item().ci_excused;
  };
  assert.deepEqual(await fixRun('aaaaaaaaaa', ['format', 'unit (1/2)'], [['main fails it too', 'format'], ['Not caused by this change: unit (1/2), in words alone']]),
    { head: 'aaaaaaaaaa', checks: ['format'] }, "only a check a call's --check names");
  assert.equal(read(main).calls[0].text, 'Not caused by this change: format, main fails it too');
  assert.deepEqual(await fixRun('aaaaaaaaaa', ['unit (1/2)'], [['a flake', 'unit (1/2)']]),
    { head: 'aaaaaaaaaa', checks: ['format', 'unit (1/2)'] }, 'another check on the same head joins them');
  assert.deepEqual(await fixRun('bbbbbbbbbb', ['lint', 'types'], [['main fails both too', 'lint', 'types']]),
    { head: 'bbbbbbbbbb', checks: ['lint', 'types'] }, 'a new head starts over');
});

test('builder call --kind not-caused takes only failing checks of the fix run, and goes with --check', async () => {
  const w = wave();
  write(at('waves', 'w', 'wave.json'), { ...w, items: [{ ...w.items[0], fix_run: { pr: 7, fix: 'aaa:lint', failing: ['lint'], at: '2026-12-10T10:00:00Z' } }, ...w.items.slice(1)] });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--label', 'Fix CI')).code, 0);
  const call = (...args) => board('--site', 'orch', 'builder', 'call', 'w/A1', 'main fails it too', ...args);
  assert.match((await call('--kind', 'not-caused')).err, /--kind not-caused and --check "<failing check>" go together/);
  assert.match((await call('--check', 'lint')).err, /go together/);
  assert.match((await call('--kind', 'not-caused', '--check', 'unit')).err, /--check "unit" is no failing check of w\/A1's fix run, which has "lint"/);
  assert.equal(record().calls, undefined);
});

test('builder asks --wait returns once every ask is answered and fails after its timeout while one waits', async (t) => {
  onHome(t);
  const orch = (...args) => board('--site', 'orch', ...args);
  launched('orch', 'w/A1');
  assert.equal((await orch('builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'opus')).code, 0);
  assert.equal((await orch('builder', 'ask', 'w/A1', 'Spec contradicts the probe?')).code, 0);
  const { now, checked } = pollClock(t);
  const waiting = store.listAsks(site('orch'), 'w/A1', { wait: true, now });
  await checked();
  t.mock.timers.tick(9 * 60_000);
  await assert.rejects(waiting, { message: 'ask1 still waiting on the orchestrator after 9 minutes; run builder asks w/A1 --wait again' });
  t.mock.timers.reset();
  assert.equal((await orch('builder', 'answer', 'w/A1', 'ask1', '--text', 'Follow the probe.')).code, 0);
  assert.deepEqual((await orch('builder', 'asks', 'w/A1', '--wait')).out.trim().split('\n'), ['ask1. Spec contradicts the probe?', '  answered: Follow the probe.']);
});

test('builder ask posts to the thread as the builder and wakes the orchestrator, which answers or defers to the owner', async () => {
  const main = at('waves', 'w', 'agents', 'A1.json');
  const orch = (...args) => board('--site', 'orch', ...args);
  assert.match((await orch('builder', 'ask', 'w/A1', 'Stay orange?')).err, /needs an open builder record on w\/A1/);
  launched('orch', 'w/A1');
  assert.equal((await orch('builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'opus')).code, 0);
  assert.match((await board('builder', 'ask', 'w/A1', 'Stay orange?')).err, /needs --site/);
  const asked = await orch('builder', 'ask', 'w/A1', 'Should Start stay', 'orange?');
  assert.deepEqual([asked.code, asked.out], [0, 'A1: asked the orchestrator, ask1\n']);
  assert.match((await orch('builder', 'ask', 'w/A1', 'two\nlines')).err, /one line/);
  const [line] = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).filter((m) => m.kind === 'builder-ask');
  assert.deepEqual([line.who, line.text, line.ask], ['Claude Opus builder', 'Should Start stay orange?', 'ask1']);
  const event = eventLog(site('orch')).at(-1);
  assert.deepEqual([event.kind, event.data], ['builder-ask', { key: 'w/A1', ask: 'ask1', agent: 'main', text: 'Should Start stay orange?', at: line.ts }], "at is its line's time, by which the watcher knows the wait it opens (bin/event-lines.mjs toldAlready)");
  assert.deepEqual((await orch('builder', 'asks', 'w/A1')).out, 'ask1. Should Start stay orange?\n  waiting on the orchestrator\n');

  const answered = await orch('builder', 'answer', 'w/A1', 'ask1', '--text', 'Go quiet.');
  assert.deepEqual([answered.code, answered.out], [0, 'A1: ask1 answered\n']);
  assert.match((await orch('builder', 'answer', 'w/A1', 'ask1', '--text', 'Again')).err, /ask1 on w\/A1 is already answered/);
  assert.match((await orch('builder', 'answer', 'w/A1', 'ask9', '--text', 'No')).err, /no ask "ask9" on w\/A1; builder asks w\/A1 lists them/);
  const reply = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1);
  assert.deepEqual([reply.who, reply.kind, reply.ask, reply.text], ['claude', 'builder-answer', 'ask1', 'Go quiet.']);
  assert.equal((await orch('builder', 'ask', 'w/A1', 'Fold Done on a new device?')).code, 0);
  const deferred = await orch('builder', 'defer', 'w/A1', 'ask2', '--text', 'Not sure. Carry on with folded; I put it to the owner after review.');
  assert.deepEqual([deferred.code, deferred.out], [0, 'A1: ask2 deferred to the owner\n']);
  assert.deepEqual((await orch('builder', 'asks', 'w/A1')).out.trim().split('\n'), ['ask1. Should Start stay orange?', '  answered: Go quiet.',
    'ask2. Fold Done on a new device?', '  deferred: Not sure. Carry on with folded; I put it to the owner after review.']);
  // A deferred ask is a question for the owner: the build hands back for it, and the review puts it to the owner.
  assert.deepEqual(read(main).calls.map((c) => [c.kind, c.text]), [['question', 'Question: Fold Done on a new device? (deferred to the owner)']]);
  assert.match((await orch('builder', 'done', 'w/A1', '--summary', 'Built it.')).out, /handed back: Next "Answer the builder's questions"/);
  assert.match((await orch('builder', 'verified', 'w/A1')).err, /^ask2 on w\/A1 was deferred to the owner; add its question with "ask": "ask2" first\n$/);
  const q = (extra) => ({ id: 'gh-fold', topic: 'item:w/A1', question: 'Fold Done on a new device?', options: [{ id: 'yes', label: 'Folded', recommended: true }, { id: 'no', label: 'Open' }], ...extra });
  write(path.join(home, 'q.json'), q({ ask: 'ask1' }));
  assert.match((await orch('question', 'add', '--file', path.join(home, 'q.json'))).err, /question gh-fold\.ask names ask1, which the orchestrator answered; only a deferred ask goes to the owner/);
  write(path.join(home, 'q.json'), q({ ask: 'ask2' }));
  assert.equal((await orch('question', 'add', '--file', path.join(home, 'q.json'))).code, 0);
  assert.equal((await orch('builder', 'verified', 'w/A1')).code, 0);
});

// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
test("a builder's question, its answer and its deferral each keep the whole message and its summary, short or long", async () => {
  const orch = (...args) => board('--site', 'orch', ...args);
  launched('orch', 'w/A1');
  assert.equal((await orch('builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'opus')).code, 0);
  for (const summary of ['Stay orange?', 'y'.repeat(300)]) {
    const said = async (...args) => {
      const r = await orch(...args, '--summary', summary);
      assert.equal(r.code, 0, r.err);
      const line = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).filter((m) => m.ask).at(-1);
      assert.equal(line.summary, summary);
      return [line.ask, line.text];
    };
    const [id, asked] = await said('builder', 'ask', 'w/A1', 'Should Start stay orange while its build waits for a slot?');
    assert.equal(asked, 'Should Start stay orange while its build waits for a slot?');
    assert.equal(eventLog(site('orch')).at(-1).data.text, asked, 'the orchestrator is woken with the whole question');
    assert.deepEqual(await said('builder', 'answer', 'w/A1', id, '--text', 'Go quiet, as a paused one does.'), [id, 'Go quiet, as a paused one does.']);
    const [next] = await said('builder', 'ask', 'w/A1', 'Fold Done on a new device?');
    assert.deepEqual(await said('builder', 'defer', 'w/A1', next, '--text', 'Carry on with folded.'), [next, 'Carry on with folded.']);
  }
});

// docs/adr/2026-11-18-2000-builder-start-takes-up-a-launch.md
test("a build's builder start on a board takes up a launch: it refuses with none, and starts on a live launch, a dispatched record, a handed-back build or its own --dispatch", async () => {
  const main = at('waves', 'w', 'agents', 'A1.json');
  const card = () => read(at('waves', 'w', 'wave.json')).items[0];
  const before = card();
  for (const kind of ['build', 'claude']) {
    const refused = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', kind);
    assert.deepEqual([refused.code, refused.err], [1, "w/A1 has no launch to take up: a build's builder start is the first step of the agent the board launched. The pull launches a ready task's builder, and the board restarts an In Progress task with nothing building in place; a session launching its own builder runs builder start w/A1 --dispatch first\n"]);
  }
  assert.deepEqual([fs.existsSync(main), card()], [false, before], 'a refused start records no build and leaves the card in its lane');
  // Another agent beside the build and a start that is no build are no build's check-in.
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--label', 'Notes')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1')).code, 0);
  // A launch the board made, held while its process lives, is taken up.
  launched('orch', 'w/A1');
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--next', 'Check it')).code, 0);
  fs.rmSync(site('orch', 'data', 'launches'), { recursive: true });
  write(site('orch', 'data', 'launches', encodeURIComponent('w/A1~main')), { owner: 2 ** 22 + 7, pid: 2 ** 22 + 7 });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 1, "a launch whose process is gone is none");
  // A session's dispatch opens the record its agent's start takes up.
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'build')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  // A handed-back build's start resumes it.
  assert.equal((await board('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  assert.match((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Built it.')).out, /^handed back: /m);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal(read(main).calls.length, 1);
});

test('builder pick names the kind that builds now, builder start refuses the other, and --kind build takes the pick', async () => {
  const noCodex = (...args) => boardWith(args, { PATH: path.join(home, 'bin') });
  launched('orch', 'w/A1');
  launched('orch', 'w/A2');
  assert.deepEqual(await noCodex('builder', 'pick', 'w/A1', '--site', 'orch'), { code: 0, err: '', out: "claude opus: Codex isn't installed on the host. Claude model is Auto and the task isn't small.\n" });
  assert.equal((await noCodex('builder', 'pick', 'w/Z9', '--site', 'orch')).code, 1);
  const refused = await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'codex');
  assert.deepEqual([refused.code, refused.err], [1, "--kind codex: claude builds now. Codex isn't installed on the host. Claude model is Auto and the task isn't small. Pass --kind claude, or --kind build.\n"]);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1.json')), false);
  const picked = await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'build');
  assert.equal(picked.code, 0, picked.err);
  assert.match(picked.out, /^kind: claude\. Codex isn't installed on the host\. Claude model is Auto and the task isn't small\.\nmodel: Claude Opus$/m);
  assert.match(picked.out, /^ref: A1$/m);
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).kind, 'claude');
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).model, 'opus');
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'progress');
  write(at('waves', 'w', 'wave.json'), { ...read(at('waves', 'w', 'wave.json')), items: [...read(at('waves', 'w', 'wave.json')).items, { id: 'A2', title: 'feat: two', phase: 'ready', deps: ['A1'] }] });
  const blocked = await noCodex('builder', 'start', 'w/A2', '--site', 'orch', '--kind', 'claude');
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /A1/);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A2.json')), false);
});

// docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md
test("a build start records builder pick's choice, reason and inputs on the card's thread, which board.mjs audit <key> prints", async () => {
  const noCodex = (...args) => boardWith(args, { PATH: path.join(home, 'bin') });
  const file = site('orch', 'data', 'threads', 'w__A1.jsonl');
  const records = () => (fs.existsSync(file) ? lines(file) : []).filter((m) => m.kind === 'audit');
  assert.equal((await board('--site', 'orch', 'audit', 'w/A1')).out, 'No calls recorded on w/A1.\n');
  assert.equal((await noCodex('builder', 'pick', 'w/A1', '--site', 'orch')).code, 0);
  assert.deepEqual(records(), [], 'a pick that starts nothing records nothing');
  launched('orch', 'w/A1');
  const started = await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  const [entry, ...more] = records();
  const reason = "Codex isn't installed on the host. Claude model is Auto and the task isn't small.";
  assert.deepEqual([{ ...entry, ts: typeof entry.ts }, more], [{ ts: 'string', kind: 'audit', call: 'builder-pick', result: 'claude opus', reason, inputs: { codex: 'not installed', claudeModel: 'auto', size: null, cardModel: null }, actor: { role: 'orchestrator' } }, []]);
  const printed = await board('--site', 'orch', 'audit', 'w/A1');
  assert.equal(printed.code, 0, printed.err);
  assert.equal(printed.out, `${entry.ts} builder-pick by orchestrator: claude opus. ${reason}\n  inputs: {"codex":"not installed","claudeModel":"auto","size":null,"cardModel":null}\n`);
  assert.equal((await board('--site', 'orch', 'audit')).out, 'No calls in the last 30 days.\n', "the board's own log keeps only board-wide calls");
  assert.deepEqual(readAudit(site('orch', 'data', 'audit.jsonl')), []);
  assert.equal((await board('audit')).code, 1, 'audit reads a board, so it needs --site');
});

// docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md
test("a card's --size and --model feed builder pick's Claude model, and builder start refuses a --model the hub's Claude model rules out", async () => {
  const noCodex = (...args) => boardWith(args, { PATH: path.join(home, 'bin') });
  launched('orch', 'w/A1');
  const card = () => read(at('waves', 'w', 'wave.json')).items[0];
  const pick = async () => (await noCodex('builder', 'pick', 'w/A1', '--site', 'orch')).out;
  assert.deepEqual([(await board('item', 'set', 'w/A1', '--size', 'small')).code, card().size], [0, 'small']);
  assert.equal(await pick(), "claude sonnet: Codex isn't installed on the host. Claude model is Auto and the task is small.\n");
  assert.deepEqual([(await board('item', 'set', 'w/A1', '--model', 'opus')).code, card().model], [0, 'opus']);
  assert.equal(await pick(), "claude opus: Codex isn't installed on the host. Claude model is Auto and the task asks for Claude Opus.\n");
  assert.equal((await board('item', 'set', 'w/A1', '--model', '', '--size', '')).code, 0);
  assert.deepEqual(['size' in card(), 'model' in card()], [false, false]);
  assert.match((await board('item', 'set', 'w/A1', '--size', 'tiny')).err, /^--size takes small or large/);
  assert.match((await board('item', 'set', 'w/A1', '--model', 'haiku')).err, /^--model takes opus or sonnet/);
  const added = await board('item', 'add', 'w/A9', '--title', 'feat: nine', '--size', 'small', '--model', 'sonnet');
  assert.equal(added.code, 0, added.err);
  assert.deepEqual([read(at('waves', 'w', 'wave.json')).items.at(-1).size, read(at('waves', 'w', 'wave.json')).items.at(-1).model], ['small', 'sonnet']);
  assert.equal('phase' in read(at('waves', 'w', 'wave.json')).items.at(-1), false, 'a task added without --phase gets its grill from the board');
  // docs/adr/2026-11-07-0700-staging-then-ready.md: item add never files a card ready; it reaches ready through staging.
  const count = () => read(at('waves', 'w', 'wave.json')).items.length;
  const before = count();
  assert.match((await board('item', 'add', 'w/Q1', '--title', 'feat: quick', '--phase', 'planned')).err, /--phase takes ready, discussing, grilling, prototyping or reading/);
  write(at('waves', 'w', 'q1.md'), '# Quick\n');
  assert.match((await board('item', 'add', 'w/Q1', '--title', 'feat: quick', '--phase', 'ready', '--size', 'small')).err, /item add files a task discussing, grilling, prototyping or reading/);
  assert.equal(count(), before, 'a refused add writes no task');

  write(at('kickflip', 'settings.json'), { claudeModel: 'sonnet' });
  assert.equal(await pick(), "claude sonnet: Codex isn't installed on the host. Claude model is Sonnet.\n");
  const refused = await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude', '--model', 'opus');
  assert.deepEqual([refused.code, refused.err], [1, "--model opus: the hub's Claude model is Sonnet. Pass --model sonnet, or no --model.\n"]);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1.json')), false);
  // docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md: no board setting sets a model.
  for (const name of ['claude-model', 'max-land-tests']) assert.match((await board('settings', 'set', name, '2', '--site', 'orch')).err, new RegExp(`no board setting "${name}"`));
  assert.equal((await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'opus')).code, 1);
  const started = await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  assert.match(started.out, /^kind: claude\. Codex isn't installed on the host\. Claude model is Sonnet\.\nmodel: Claude Sonnet$/m);
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).model, 'sonnet');
  // A kind other than a build keeps its own model.
  assert.equal((await noCodex('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'p', '--kind', 'prototype', '--model', 'opus')).code, 0);
});

test("a build on a board makes its worktree in the board's own folder, worktrees/<route>/<id>", async () => {
  const repo = scratchRepo();
  const r = await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  const tree = at('kickflip', 'worktrees', 'orch', 'A1');
  assert.ok(r.out.split('\n').includes(`worktree: ${tree}`), r.out);
  assert.equal(record().worktree.path, tree);
  assert.ok(fs.existsSync(path.join(tree, '.git')));
  assert.equal(fs.existsSync(worktree()), false);
});

test('builder start --worktree makes a worktree on a new branch from main, keeps it on the record and prints it, and refuses a taken path or branch', async () => {
  const repo = scratchRepo();
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  commit(repo, 'landed.txt', 'locally landed');
  const r = await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `A1: builder started\nrecord: ${record().start_id}\nworktree: ${worktree()}\n`);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: worktree(), branch: 'A1', repo });
  assert.equal(git(worktree(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'A1');
  assert.equal(git(worktree(), 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
  const taken = await board('builder', 'start', 'w/A1', '--agent', 'two', '--worktree', '--repo', repo);
  assert.deepEqual([taken.code, taken.err], [1, `--worktree: ${worktree()} already exists and another open builder record uses it; land or remove it first\n`]);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1@two.json')), false);
  git(repo, 'worktree', 'remove', worktree());
  git(repo, 'branch', '-D', 'A1');
  git(repo, 'update-ref', 'refs/heads/A1', git(repo, 'commit-tree', '-m', 'work', '-p', 'main', git(repo, 'rev-parse', 'main^{tree}')));
  const branch = await board('builder', 'start', 'w/A1', '--agent', 'two', '--worktree', '--repo', repo);
  assert.deepEqual([branch.code, branch.err], [1, `--worktree: branch A1 already exists in ${repo} and holds 1 commit beyond main; land or remove it first\n`]);
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal((await board('builder', 'start', 'w/A1', '--repo', repo)).code, 2);
});

test("a build start on a board makes the card's worktree when its record keeps none, and the agent taking up a dispatched record keeps that one", async () => {
  const repo = scratchRepo();
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', site('orch')], owner: { repo } } } });
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), github_login: 'Me' });
  const dispatched =await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'claude');
  assert.equal(dispatched.code, 0, dispatched.err);
  assert.ok(dispatched.out.includes(`worktree: ${boardWorktree()}\n`), dispatched.out);
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
  const taken = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Opus implementer');
  assert.equal(taken.code, 0, taken.err);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: boardWorktree(), branch: 'me/orch/a1', repo });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'notes', '--label', 'Notes')).code, 0);
  assert.equal(read(at('waves', 'w', 'agents', 'A1@notes.json')).worktree, undefined);
  assert.deepEqual(branches(repo), ['main', 'me/orch/a1']);

  commit(boardWorktree(), 'work.txt', 'built');
  assert.equal((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--next', 'Check the build')).code, 0);
  launched('orch', 'w/A1');
  const again = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: boardWorktree(), branch: 'me/orch/a1', repo });
  assert.equal(fs.readFileSync(path.join(boardWorktree(), 'work.txt'), 'utf8'), 'built');
});

test('builder start --worktree remakes a leftover worktree that holds no work from current main, saying so, and refuses one holding commits or changes, naming them', async () => {
  const repo = scratchRepo();
  const leftover = () => git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', worktree(), 'main');
  leftover();
  write(path.join(worktree(), 'node_modules', 'x.js'), 'ignored\n');
  write(path.join(repo, '.git', 'info', 'exclude'), 'node_modules\n');
  commit(worktree(), 'ahead.txt', 'unlanded');
  const refused = await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.deepEqual([refused.code, refused.err], [1, `--worktree: ${worktree()} holds 1 commit beyond main; land or remove it first\n`]);
  write(path.join(worktree(), 'a.txt'), 'new\n');
  write(path.join(worktree(), 'shared', 'notes.md'), 'b\n');
  const both = await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.deepEqual([both.code, both.err], [1, `--worktree: ${worktree()} holds 1 commit beyond main and 2 changed files; land or remove it first\n`]);
  git(worktree(), 'reset', '--quiet', '--hard', 'main');
  const changed = await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.deepEqual([changed.code, changed.err], [1, `--worktree: ${worktree()} holds 1 changed file; land or remove it first\n`]);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1.json')), false);

  fs.rmSync(path.join(worktree(), 'a.txt'));
  commit(repo, 'landed.txt', 'main moved');
  const r = await board('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `A1: builder started\nrecord: ${record().start_id}\nworktree: ${worktree()}\nRemade the leftover worktree ${worktree()} from main: it held no commits or changes.\n`);
  assert.equal(git(worktree(), 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
  assert.equal(fs.existsSync(path.join(worktree(), 'node_modules')), false);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: worktree(), branch: 'A1', repo });
});

// #1285: a builder's own start takes up the record its launch opened and keeps the worktree that launch made, and a
// task whose worktree still holds its work on its branch gets that worktree back instead of a refusal.
const onBoardRepo = () => {
  const repo = scratchRepo();
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', site('orch')], owner: { repo } } } });
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), github_login: 'Me' });
  return repo;
};
const tree = (repo) => ({ path: boardWorktree(), branch: 'me/orch/a1', repo });
const skipOf = async () => (await store.landable(site('orch'))).find((c) => c.key === 'w/A1')?.skip;

test("an agent's own start with its kind and model keeps the worktree the tap or the session's dispatch made", async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'ready' }] });
  const repo = onBoardRepo();
  const tapped = await store.startTappedBuild(site('orch'), 'w/A1', (opts) => makeBoardWorktree(site('orch'), 'A1', opts));
  assert.equal(tapped?.worktree, boardWorktree(), JSON.stringify(tapped));
  const sonnet = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'sonnet');
  assert.equal(sonnet.code, 0, sonnet.err);
  assert.deepEqual(record().worktree, tree(repo));

  commit(boardWorktree(), 'work.txt', 'built');
  assert.equal((await board('--site', 'orch', 'builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  assert.match((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Built it.')).out, /^handed back: /m);
  assert.doesNotMatch((await board('--site', 'orch', 'builder', 'verified', 'w/A1')).out, /worktree is gone/);
  assert.equal(await skipOf(), null);

  for (const [dispatch, own] of [[['--kind', 'claude'], ['--kind', 'claude', '--model', 'opus']], [[], ['--kind', 'claude', '--model', 'opus']]]) {
    const opened = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', ...dispatch);
    assert.equal(opened.code, 0, opened.err);
    // The dispatch's own record keeps the worktree the build left, a --dispatch with no --kind included.
    assert.deepEqual(record().worktree, tree(repo), `--dispatch ${dispatch.join(' ')}`);
    const started = await board('--site', 'orch', 'builder', 'start', 'w/A1', ...own);
    assert.equal(started.code, 0, started.err);
    assert.deepEqual(record().worktree, tree(repo), dispatch.join(' '));
    assert.equal(fs.readFileSync(path.join(boardWorktree(), 'work.txt'), 'utf8'), 'built');
    assert.equal((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--next', 'Check the build')).code, 0);
  }
});

test("a rework on a task In Review re-attaches the worktree still on its branch, and the worktree-gone wait clears", async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] });
  const repo = onBoardRepo();
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'claude')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(boardWorktree(), 'work.txt', 'built');
  assert.equal((await board('--site', 'orch', 'builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  assert.match((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Built it.')).out, /^handed back: /m);
  // The record an earlier start left without its worktree, which is still on disk holding the build's commit.
  const { worktree: _, ...lost } = record();
  write(at('waves', 'w', 'agents', 'A1.json'), lost);
  assert.equal((await board('--site', 'orch', 'builder', 'verified', 'w/A1')).code, 0);
  assert.deepEqual(await skipOf(), { step: 'worktree-gone' });

  const opened = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch');
  assert.equal(opened.code, 0, opened.err);
  const started = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'opus');
  assert.equal(started.code, 0, started.err);
  assert.match(started.out, new RegExp(`^Re-attached the worktree ${boardWorktree()} on me/orch/a1: it holds 1 commit beyond main\\.$`, 'm'));
  assert.deepEqual(record().worktree, tree(repo));
  assert.equal(fs.readFileSync(path.join(boardWorktree(), 'work.txt'), 'utf8'), 'built');
  commit(boardWorktree(), 'more.txt', 'reworked');
  assert.equal((await board('--site', 'orch', 'builder', 'call', 'w/A1', 'Reworked the name')).code, 0);
  assert.match((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Reworked it.')).out, /^handed back: /m);
  assert.doesNotMatch((await board('--site', 'orch', 'builder', 'verified', 'w/A1')).out, /worktree is gone/);
  assert.equal(await skipOf(), null);
});

test("builder start stores the installed link for the kickflip fallback repo, and a local board builds from its own folder's local main", async () => {
  const clone = scratchRepo();
  const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  for (const dir of PACKAGE_DIRS) fs.cpSync(path.join(source, dir), path.join(clone, dir), { recursive: true, filter: (file) => !file.endsWith('.test.mjs') });
  git(clone, 'add', '-A');
  git(clone, 'commit', '--quiet', '-m', 'kickflip fixture');
  const { installLinks } = await import('../bin/install.mjs');
  const [{ link }] = installLinks({ home, cloneRoot: clone });
  // The clone it runs from is this test's own, so it runs as no test process does.
  const start = (...args) => spawnSync(process.execPath, [path.join(link, 'board', 'bin', 'board.mjs'), ...args, 'builder', 'start', 'w/A1', '--worktree'], { env: { ...process.env, KICKFLIP_TEST_HOME: undefined, HOME: home, KICKFLIP_HUB_PORT: '1' }, encoding: 'utf8' });
  const result = start();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: worktree(), branch: 'A1', repo: link });
  assert.equal(git(worktree(), 'rev-parse', 'HEAD'), git(clone, 'rev-parse', 'main'));

  git(clone, 'worktree', 'remove', worktree());
  git(clone, 'branch', '--quiet', '-D', 'A1');
  const project = path.join(home, 'project');
  fs.mkdirSync(project);
  git(project, 'init', '--quiet', '-b', 'main');
  git(project, 'config', 'user.name', 'Test');
  git(project, 'config', 'user.email', 'test@example.com');
  commit(project, 'project.txt', 'project');
  const manifest = read(at('kickflip', 'manifest.json'));
  Object.assign(manifest.sites.orch, { local: true, github: 'owner/project', branch: 'main', owner: { repo: project } });
  write(at('kickflip', 'manifest.json'), manifest);
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), github_login: 'Me' });
  const hub = start('--site', 'orch');
  assert.equal(hub.status, 0, hub.stderr);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: boardWorktree(), branch: 'me/orch/a1', repo: project });
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), git(project, 'rev-parse', 'main'));
  assert.deepEqual(branches(clone), ['main']);
});

test('a build start on a board gives the card its worktree, and a later build start keeps it', async () => {
  const repo = scratchRepo();
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', site('orch')], owner: { repo } } } });
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), github_login: 'Me' });
  launched('orch', 'w/A1');
  const first = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(first.code, 0, first.err);
  assert.equal(git(boardWorktree(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'me/orch/a1');
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: boardWorktree(), branch: 'me/orch/a1', repo });
  assert.equal(read(at('waves', 'w', 'wave.json')).items.find((i) => i.id === 'A1').lane, 'progress');
  commit(boardWorktree(), 'work.txt', 'built');
  const started = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(started.code, 0, started.err);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, { path: boardWorktree(), branch: 'me/orch/a1', repo });
  assert.equal(fs.readFileSync(path.join(boardWorktree(), 'work.txt'), 'utf8'), 'built');
});

test('a board builder uses its shared clone and selected remote branch without changing the clone checkout', async () => {
  const origin = scratchRepo();
  git(origin, 'checkout', '--quiet', '-b', 'develop');
  commit(origin, 'develop.txt', 'develop');
  const repo = path.join(home, 'clone');
  git(home, 'clone', '--quiet', '--branch', 'main', origin, repo);
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'checkout', '--quiet', '-b', 'develop', 'origin/develop');
  commit(repo, 'local.txt', 'local only');
  git(repo, 'checkout', '--quiet', 'main');
  commit(origin, 'pushed.txt', 'pushed after the clone');
  const head = git(origin, 'rev-parse', 'HEAD');
  const manifest = read(at('kickflip', 'manifest.json'));
  Object.assign(manifest.sites.orch, { github: 'owner/project', branch: 'develop', owner: { repo } });
  write(at('kickflip', 'manifest.json'), manifest);
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--worktree');
  assert.equal(r.code, 0, r.err);
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), head);
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).worktree.repo, repo);
});

test("builder start and progress on --site write each new status line to the item's thread as its phase and detail, named by a further agent's kind", async () => {
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--phase', 'reading', '--progress', 'the plan')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'claude', '--phase', 'checking', '--progress', 'the benchmark')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', 'the', 'benchmark', '--phase', 'checking', '--site', 'orch', '--agent', 'bench')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', '--phase', 'building', 'the', 'limiter', '--site', 'orch')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', '--site', 'orch', '--phase', 'checking', '--text', 'the page at phone width')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', 'Twice', '--phase', 'checking', '--site', 'orch', '--text', 'Twice')).code, 2);
  assert.equal((await board('builder', 'progress', 'w/A1', '--phase', 'checking', '--site', 'orch')).code, 2);
  assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch')).code, 0);
  const unseen = await board('builder', 'progress', 'w/A1', 'Unseen', '--phase', 'checking', '--agent', 'bench');
  assert.deepEqual([unseen.code, /needs --site/.test(unseen.err)], [1, true]);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'lint', '--phase', 'checking', '--progress', 'Unseen')).code, 1);
  // A build start's builder pick is a record beside these lines (cards.mjs appendRecord).
  const msgs = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).filter((m) => m.kind !== 'audit');
  assert.deepEqual(msgs.map(({ who, kind, phase, text }) => [who, kind, phase, text]), [
    ['claude', 'status', 'reading', 'Reading: the plan'],
    ['claude', 'status', 'checking', 'Claude Opus checking: the benchmark'],
    ['claude', 'status', 'building', 'Building: the limiter'],
    ['claude', 'status', 'checking', 'Checking: the page at phone width'],
  ]);
  assert.deepEqual(['progress' in read(at('waves', 'w', 'agents', 'A1.json')), 'progress_at' in read(at('waves', 'w', 'agents', 'A1@bench.json'))], [false, false]);
  assert.ok(msgs.every((m) => !Number.isNaN(Date.parse(m.ts))));
});

test("a status line drops a detail's repeat of its own phase label", async () => {
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', '--phase', 'landing', '--site', 'orch', '--text', 'Landing: x')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', '--phase', 'landing', '--site', 'orch', '--text', 'landing rebase')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'claude', '--phase', 'landing', '--progress', 'Landing: y')).code, 0);
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).filter((m) => m.kind !== 'audit').map((m) => m.text), ['Landing: x', 'Landing: rebase', 'Claude Opus landing: y']);
});

test('builder progress and start --progress refuse a missing or unknown phase, writing nothing, and show a detail whole at any length', async () => {
  for (const [args, err] of [
    [['builder', 'progress', 'w/A1', 'the plan', '--phase', 'waiting', '--site', 'orch'], /^--phase takes reading, building, checking or landing, not "waiting"$/],
    [['builder', 'progress', 'w/A1', 'the suite', '--phase', 'testing', '--site', 'orch'], /^--phase takes reading, building, checking or landing, not "testing"$/],
    [['builder', 'start', 'w/A1', '--site', 'orch', '--progress', 'the plan'], /^--progress needs --phase reading, building, checking or landing$/],
    [['builder', 'start', 'w/A1', '--site', 'orch', '--phase', 'reading'], /^--phase goes with --progress "<detail>"$/],
  ]) {
    const r = await board(...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err.trim(), err, args.join(' '));
  }
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')), false);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1.json')), false);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  const bare = await board('builder', 'progress', 'w/A1', 'the plan', '--site', 'orch');
  assert.deepEqual([bare.code, bare.err.trim()], [1, 'builder progress needs --phase reading, building, checking or landing']);
  for (const detail of ['the plan', 'x'.repeat(300)]) {
    assert.equal((await board('builder', 'progress', 'w/A1', detail, '--phase', 'landing', '--site', 'orch')).code, 0);
    assert.equal(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1).text, `Landing: ${detail}`);
  }
});

// What the builder start of the open record w/<id> printed.
const startSaid = (id) => `A1: builder started\nrecord: ${record(id).start_id}\n`;

test('the SubagentStop hook closes the builder records its agent started and left open, quietly and any number of times', async () => {
  boardsManifest();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench')).code, 0);
  assert.equal((await board('builder', 'start', 'audit/A1', '--site', 'audit')).code, 0);
  assert.equal((await board('builder', 'done', 'audit/A1', '--site', 'audit')).code, 0);
  const audit = read(site('audit', 'data', 'agents', 'A1.json'));
  // The transcript's times come from the records' own starts, so how long the commands above took can't move a start
  // out of its command's window. What each command printed, never its words, is what reaches its record.
  const main = record('A1').started;
  const minutesBefore = (iso, min) => new Date(Date.parse(iso) - min * 60_000).toISOString();
  const transcript = path.join(home, 'agent.jsonl');
  write(transcript, [
    'not json',
    toolUse('t1', './start-my-build.sh; ls', minutesBefore(main, 5)),
    toolResult('t1', main, startSaid('A1')),
    toolUse('t2', 'B="node board.mjs --site orch"; eval "$B builder start w/A1 --agent bench --kind codex"', record('A1@bench').started),
    toolResult('t2', record('A1@bench').started, startSaid('A1@bench')),
    toolUse('t3', '$B builder start audit/A1 --site audit', audit.started),
    toolResult('t3', audit.started, `A1: builder started\nrecord: ${audit.start_id}\n`),
  ].join('\n') + '\n');
  for (const _ of [1, 2]) {
    const r = stopHook({ agent_transcript_path: transcript });
    assert.deepEqual([r.code, r.out], [0, '']);
  }
  assert.equal(typeof read(at('waves', 'w', 'agents', 'A1.json')).done, 'string');
  assert.equal(typeof read(at('waves', 'w', 'agents', 'A1@bench.json')).done, 'string');
  assert.equal(read(site('audit', 'data', 'agents', 'A1.json')).done, audit.done);
});

test('the SubagentStop hook leaves a record another agent restarted on the card after its own start', async () => {
  boardsManifest();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'fix')).code, 0);
  const transcript = path.join(home, 'agent.jsonl');
  const own = startSaid('A1@fix');
  assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch', '--agent', 'fix')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'fix')).code, 0);
  assert.notEqual(startSaid('A1@fix'), own);
  write(transcript, [toolUse('t1', 'node board.mjs --site orch builder start w/A1 --agent fix', ago(10 * 60 * 1000)), toolResult('t1', ago(10 * 60 * 1000 - 500), own)].join('\n'));
  assert.equal(stopHook({ agent_transcript_path: transcript }).code, 0);
  assert.equal('done' in record('A1@fix'), false);
});

test('the SubagentStop hook leaves a record whose id the agent only read after it started', async () => {
  boardsManifest();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  const transcript = path.join(home, 'agent.jsonl');
  const later = new Date(Date.parse(record().started) + 60_000).toISOString();
  write(transcript, [toolUse('t1', 'cat agents/A1.json', later), toolResult('t1', later, JSON.stringify(record()))].join('\n'));
  assert.equal(stopHook({ agent_transcript_path: transcript }).code, 0);
  assert.equal('done' in record(), false);
});

test('the SubagentStop hook leaves the records open while background work the agent started still runs, and closes them on its real finish', async () => {
  boardsManifest();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch')).code, 0);
  const transcript = path.join(home, 'agent.jsonl');
  // The transcript's times come from the record's own start, so how long builder start took can't move it out of the window.
  const started = Date.parse(record().started);
  const after = (ms) => new Date(started + ms).toISOString();
  const launched = (id, toolUseResult) => JSON.stringify({ type: 'user', timestamp: after(500), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'started' }] }, toolUseResult });
  write(transcript, [
    toolUse('t1', 'node board.mjs --site orch builder start w/A1 --kind build', after(0)),
    toolResult('t1', after(100), startSaid('A1')),
    launched('t2', { stdout: '', stderr: '', backgroundTaskId: 'bsuite' }),
    launched('t3', { taskId: 'bmonitor', timeoutMs: 1800000, persistent: false }),
    launched('t4', { isAsync: true, status: 'async_launched', agentId: 'ahelper' }),
  ].join('\n') + '\n');
  const task = (id, type) => ({ id, type, status: 'running', description: id });
  const watcher = task('bwatcher', 'shell');
  for (const own of [task('bsuite', 'shell'), task('bmonitor', 'monitor'), task('ahelper', 'subagent')]) {
    assert.deepEqual(stopHook({ agent_transcript_path: transcript, background_tasks: [watcher, own] }).out, '');
    assert.equal('done' in read(at('waves', 'w', 'agents', 'A1.json')), false, own.id);
  }
  assert.equal(stopHook({ agent_transcript_path: transcript, background_tasks: [watcher] }).code, 0);
  assert.equal(typeof read(at('waves', 'w', 'agents', 'A1.json')).done, 'string');
});

test('the SubagentStop hook exits 0 with nothing on stdout when its input or transcript is missing', async () => {
  for (const input of [{ agent_transcript_path: path.join(home, 'gone.jsonl') }, {}, 'not json']) {
    const r = stopHook(input);
    assert.deepEqual([r.code, r.out, /builder-stop-hook: /.test(r.err)], [0, '', true]);
  }
});

test("a builder's builder start takes up the record the owner's Build tap started: same kind and worktree, its own start time, and no longer dispatched", async () => {
  const tapped = { label: 'Codex builder', kind: 'codex', started: '2026-11-03T10:00:00.000Z', dispatched: 'tap', worktree: { path: '/w/A1', branch: 'A1', repo: '/r' } };
  write(at('waves', 'w', 'agents', 'A1.json'), tapped);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Codex builder');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: builder started\nkind: codex\. The owner's Build tap picked it\.\nmodel: Codex\nref: A1\nrecord: \S+\nworktree: \/w\/A1\n/);
  const { started, start_id: _, ...record } = read(at('waves', 'w', 'agents', 'A1.json'));
  assert.deepEqual(record, { label: 'Codex builder', kind: 'codex', worktree: tapped.worktree });
  assert.ok(started > tapped.started);
  launched('orch', 'w/A1');
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).worktree, undefined);
});

// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
test("a builder's start keeps the session id its launch recorded since the record last started or closed, and drops an older one", async () => {
  const file = at('waves', 'w', 'agents', 'A1.json');
  const session = { id: 'sess-1', at: '2026-11-03T10:00:01.000Z' };
  write(file, { label: 'Builder', kind: 'claude', model: 'opus', started: '2026-11-03T10:00:00.000Z', dispatched: 'hub', session, worktree: { path: '/w/A1', branch: 'A1', repo: '/r' } });
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.deepEqual(read(file).session, session, 'the agent taking up its launch keeps its session');
  // A run launched on a closed record: its session was written after the close.
  const rerun = { id: 'sess-2', at: '2026-11-03T12:00:01.000Z' };
  write(file, { ...read(file), done: '2026-11-03T12:00:00.000Z', session: rerun });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.deepEqual(read(file).session, rerun);
  // A lander's first launch writes its session onto a record of its own that no run has started.
  const landerFile = at('waves', 'w', 'agents', 'A1@lander.json');
  const lander = { id: 'sess-3', at: '2026-11-03T12:30:00.000Z' };
  write(landerFile, { session: lander });
  const landing = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander');
  assert.equal(landing.code, 0, landing.err);
  assert.deepEqual(read(landerFile).session, lander);
  // A start with no launch since the record started has none to take up; one on a launch whose session isn't recorded
  // yet belongs to no session the record knows.
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 1);
  launched('orch', 'w/A1');
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal(read(file).session, undefined);
});

test("builder start --dispatch opens the record before the agent launches, for build, prototype and grill, and the agent's own start takes it up", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'ready' }, { id: 'A2', title: 'feat: two', lane: 'todo' }] });
  const dispatched = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'build', '--model', 'sonnet', '--label', 'Sonnet builder');
  assert.equal(dispatched.code, 0, dispatched.err);
  const open = read(at('waves', 'w', 'agents', 'A1.json'));
  assert.equal(open.dispatched, 'session');
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, 'progress');
  const taken = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Sonnet builder');
  assert.equal(taken.code, 0, taken.err);
  assert.match(taken.out, new RegExp(`kind: ${open.kind}\\. The session's dispatch picked it\\.`));
  assert.equal('start_id' in open, false, 'the dispatch is no start of an agent');
  const { started, start_id: _, ...record } = read(at('waves', 'w', 'agents', 'A1.json'));
  assert.deepEqual(record, { label: 'Sonnet builder', kind: open.kind, ...(open.model ? { model: open.model } : {}) });
  assert.ok(started >= open.started);
  for (const kind of ['prototype', 'grill']) {
    const r = await board('--site', 'orch', 'builder', 'start', 'w/A2', '--dispatch', '--kind', kind, '--model', 'opus', '--label', `${kind} agent`);
    assert.equal(r.code, 0, r.err);
    assert.equal(read(at('waves', 'w', 'agents', 'A2.json')).dispatched, 'session');
    assert.equal(read(at('waves', 'w', 'wave.json')).items[1].lane, 'todo');
    const own = await board('--site', 'orch', 'builder', 'start', 'w/A2', '--kind', kind, '--label', `${kind} agent`);
    assert.equal(own.code, 0, own.err);
    const after = read(at('waves', 'w', 'agents', 'A2.json'));
    assert.equal(after.dispatched, undefined);
    assert.equal(after.kind, kind);
  }
});

test('--dispatch on a record whose worktree the dispatch made keeps it through the agent\'s start, and a record already done is not taken up', async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const wt = { path: '/w/A1', branch: 'A1', repo: '/r' };
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Prototype', kind: 'claude', model: 'opus', started: '2026-11-03T10:00:00.000Z', dispatched: 'session', worktree: wt });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'prototype')).code, 0);
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')).worktree, wt);
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Old', kind: 'claude', started: '2026-11-03T10:00:00.000Z', dispatched: 'session', worktree: wt, done: '2026-11-03T11:00:00.000Z' });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'prototype')).code, 0);
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).worktree, undefined);
});

test("--dispatch on a record the Build tap opened leaves it alone and says it's already open", async () => {
  const tapped = { label: 'Builder', kind: 'codex', started: '2026-11-03T10:00:00.000Z', dispatched: 'tap', worktree: { path: '/w/A1', branch: 'A1', repo: '/r' } };
  write(at('waves', 'w', 'agents', 'A1.json'), tapped);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'build', '--worktree');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "A1: already open: the Start tap opened its record; launch the agent, whose own builder start takes it up\n");
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')), tapped);
});

test('--dispatch on a record the pull opened says the hub starts the builder and the session launches none', async () => {
  const pulled = { label: 'Builder', kind: 'claude', model: 'sonnet', started: '2026-11-03T10:00:00.000Z', dispatched: 'hub', worktree: { path: '/w/A1', branch: 'A1', repo: '/r' } };
  write(at('waves', 'w', 'agents', 'A1.json'), pulled);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'build');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: already open: the hub opened its record and is starting its headless builder; launch no agent\n');
  assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')), pulled);
});

test('builder start refuses a record a live headless builder holds, naming it, with or without --dispatch', async () => {
  const held = { label: 'Builder', kind: 'claude', model: 'sonnet', started: '2026-11-03T10:05:00.000Z', session: { id: 's1', pid: process.pid, log: null, at: '2026-11-03T10:00:00.000Z' }, worktree: { path: '/w/A1', branch: 'A1', repo: '/r' } };
  write(at('waves', 'w', 'agents', 'A1.json'), held);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  launched('orch', 'w/A1');
  for (const extra of [[], ['--dispatch']]) {
    const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build', ...extra);
    assert.equal(r.code, 1);
    assert.match(r.err, new RegExp(`w/A1's Builder \\(claude, sonnet\\) holds its record, the board's headless builder, pid ${process.pid}; start no second builder`));
    assert.deepEqual(read(at('waves', 'w', 'agents', 'A1.json')), held);
  }
});

test('builder start under another agent name refuses while the Build tap opened the main record and nobody took it up', async () => {
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Builder', kind: 'codex', started: '2026-11-03T10:00:00.000Z', dispatched: 'tap' });
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench');
  assert.equal(r.code, 1);
  assert.match(r.err, /the Start tap opened w\/A1's main builder record and no agent has taken it up; run builder start w\/A1 without --agent first/);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1@bench.json')), false);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench')).code, 0);
});

test('builder progress refuses without an open builder record, as builder call does', async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'todo' }] });
  const none = await board('--site', 'orch', 'builder', 'progress', 'w/A1', '--phase', 'reading', 'the notes');
  assert.equal(none.code, 1);
  assert.match(none.err, /builder progress needs an open builder record on w\/A1; run builder start first/);
  assert.equal(fs.existsSync(at('waves', 'w', 'agents', 'A1.json')), false);
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Builder', started: '2026-11-03T10:00:00.000Z', done: '2026-11-03T11:00:00.000Z' });
  assert.match((await board('--site', 'orch', 'builder', 'progress', 'w/A1', '--phase', 'reading', 'the notes')).err, /needs an open builder record/);
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).done, '2026-11-03T11:00:00.000Z');
});

test('builder start refuses a Claude pause before making records or a worktree, and runs while going or Off', async () => {
  const until = new Date(Date.now() + 3600_000).toISOString();
  const usage = { at: new Date().toISOString(), five_hour: { used_percentage: 91, resets_at: until }, seven_day: { used_percentage: 96, resets_at: until } };
  write(at('kickflip', 'usage.json'), { claude: usage });
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--worktree');
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`Work is paused: Claude's 5-hour usage is at 91%. Resumes at ${until}. The owner can tap Keep going on the Hub page.`));
  assert.equal(fs.existsSync(at('waves', 'w', 'agents')), false);
  write(at('kickflip', 'settings.json'), { keepGoing: { window: 'five_hour', until } });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1')).code, 0);
  write(at('kickflip', 'settings.json'), { pauseAt: 100 });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'two')).code, 0);
  write(at('kickflip', 'settings.json'), {});
  write(at('kickflip', 'usage.json'), { claude: { ...usage, five_hour: { ...usage.five_hour, used_percentage: 40 } } });
  assert.match((await board('--site', 'orch', 'builder', 'start', 'w/A1')).err, /Claude's weekly usage is at 96%/);
});

// docs/adr/2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md
test('builder start refuses a build of every kind while the host is busy, starts a planner, and starts the build once it eases', async () => {
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  launched('orch', 'w/A1');
  for (const kind of ['build', 'claude']) {
    const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', kind);
    assert.equal(r.code, 1);
    assert.match(r.err, /Work is paused: the host is busy \(load high\)\. It starts again when the host eases\./);
  }
  assert.equal(fs.existsSync(at('waves', 'w', 'agents')), false);
  for (const kind of ['grill', 'prototype', 'reader']) {
    const r = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', kind, '--kind', kind);
    assert.equal(r.code, 0, `${kind}: ${r.err}`);
  }
  write(at('kickflip', 'machine-state.json'), { state: 'normal', reason: null });
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1')).code, 0);
});

// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md
test("a bumped card's builder start passes a busy host, and an unbump puts the hold back", async () => {
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  launched('orch', 'w/A1');
  assert.equal((await board('--site', 'orch', 'item', 'bump', 'w/A1')).code, 0);
  // The owner's Unbump.
  await appendEvents(site('orch'), [['card-unbump', { key: 'w/A1' }]]);
  assert.match((await board('--site', 'orch', 'builder', 'start', 'w/A1')).err, /the host is busy/);
  assert.equal((await board('--site', 'orch', 'item', 'bump', 'w/A1')).code, 0);
  const r = await board('--site', 'orch', 'builder', 'start', 'w/A1');
  assert.equal(r.code, 0, r.err);
});

// docs/adr/2026-12-02-2210-a-bump-passes-only-a-busy-host-on-every-start.md: without the bump the run would wait out the test.
test("a bumped task's builder test run doesn't wait for a busy host", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await board('--site', 'orch', 'item', 'bump', 'w/A1')).code, 0);
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const r = await onOrch('test', '--dir', boardWorktree(), '--base', 'main');
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /host is busy/);
  assert.match(r.out, /^\.kickflip\/test passed/m);
});

// docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md
test('builder start on a record its dispatch already opened is not held, while a fresh start still is', async () => {
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--dispatch', '--kind', 'build')).code, 0);
  write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const taken = await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(taken.code, 0, taken.err);
  assert.match((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--agent', 'two', '--dispatch', '--kind', 'build')).err, /the host is busy/);
});

// docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md
test('builder start saves a planner\'s model, Sonnet for a prototype and Opus for a grill by default, and its status lines are marked planner, read its kind\'s word and keep no builder phase', async () => {
  const record = (agent) => read(at('waves', 'w', 'agents', agent === 'main' ? 'A1.json' : `A1@${agent}.json`));
  for (const [kind, model] of [['prototype', 'sonnet'], ['grill', 'opus']]) {
    const r = await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', kind, '--kind', kind);
    assert.equal(r.code, 0, r.err);
    assert.equal(record(kind).model, model);
    assert.match(r.out, new RegExp(`^model: Claude ${model === 'opus' ? 'Opus' : 'Sonnet'}$`, 'm'));
  }
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'prototype', '--kind', 'prototype', '--model', 'opus')).code, 0);
  assert.equal(record('prototype').model, 'opus');
  // A dispatched planner's model stays through the agent's own start.
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--dispatch', '--kind', 'grill', '--model', 'sonnet')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'grill', '--phase', 'reading', '--progress', 'the notes')).code, 0);
  assert.equal(record('main').model, 'sonnet');
  assert.equal((await board('builder', 'progress', 'w/A1', '--site', 'orch', '--agent', 'prototype', '--phase', 'building', 'the options')).code, 0);
  // A planner needs no --phase.
  const bare = await board('builder', 'progress', 'w/A1', '--site', 'orch', '--agent', 'prototype', 'option B');
  assert.equal(bare.code, 0, bare.err);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'fix', '--kind', 'claude', '--phase', 'checking', '--progress', 'the fix')).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', '--site', 'orch', '--agent', 'fix', 'no phase')).code, 1);
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).filter((m) => m.kind !== 'audit').map(({ text, planner, phase }) => [text, planner, phase]), [
    ['Grilling: the notes', true, undefined], ['Prototyping: the options', true, undefined], ['Prototyping: option B', true, undefined], ['Claude Opus checking: the fix', undefined, 'checking'],
  ]);
});

test('builder done on a record with judgment calls hands the card back, its records marked handed back, with the Next its calls ask for', async () => {
  const item = () => read(at('waves', 'w', 'wave.json')).items[0];
  const record = () => read(at('waves', 'w', 'agents', 'A1.json'));
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--label', 'Builder')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', '--site', 'orch', 'Kept the old label')).code, 0);
  const refused = await board('builder', 'done', 'w/A1', '--site', 'orch', '--next', 'Land it');
  assert.deepEqual([refused.code, refused.err], [1, "builder done sets w/A1's Next itself while its record has judgment calls; run it without --next\n"]);
  const done = await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch');
  assert.equal(done.code, 0, done.err);
  assert.equal(done.out, "A1: builder done\nhanded back: Next \"Verify the builder's judgment calls\"\n");
  assert.deepEqual([typeof record().handed_back, item().next, Boolean(record().done)], ['string', "Verify the builder's judgment calls", true]);

  assert.equal((await board('builder', 'verified', 'w/A1', '--site', 'orch')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--label', 'Builder')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', '--site', 'orch', 'keep the old label?', '--kind', 'question')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', '--site', 'orch', 'Kept the old colour')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch')).code, 0);
  assert.deepEqual([typeof record().handed_back, item().next], ['string', "Answer the builder's questions"]);
});

test("builder done --risk keeps the builder's risk on the card, and refuses any word but low, medium or high", async () => {
  const item = () => read(at('waves', 'w', 'wave.json')).items[0];
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--label', 'Builder')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', '--site', 'orch', 'Kept the old label')).code, 0);
  const refused = await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch', '--risk', 'huge');
  assert.deepEqual([refused.code, refused.err], [1, '--risk takes low, medium or high, not "huge"\n']);
  assert.equal('risk' in item(), false);
  const done = await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch', '--risk', 'medium');
  assert.equal(done.code, 0, done.err);
  assert.equal(item().risk, 'medium');
});

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
test('agent launch asks for a helper on an open card, which then starts, reports and hands back as its own agent; agent wait prints its hand-back and agent merge brings in its branch', async (t) => {
  const repo = scratchRepo();
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', site('orch')], owner: { repo } } } });
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), github_login: 'Me' });
  launched('orch', 'w/A1');
  const main = await onOrch('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(main.code, 0, main.err);
  const helperFile = at('waves', 'w', 'agents', 'A1@tests.json');

  for (const [args, err] of [
    [['--name', 'main', '--task', 'x'], /--name takes a short lowercase name/],
    [['--name', 'reader-1', '--task', 'x'], /--name takes a short lowercase name/],
    [['--name', 'Tests', '--task', 'x'], /--name takes a short lowercase name/],
    [['--name', 'tests'], /--task must be non-empty text/],
    [['--name', 'tests', '--task', 'x', '--model', 'haiku'], /--model takes opus or sonnet/],
  ]) {
    const r = await onOrch('agent', 'launch', 'w/A1', ...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, err);
  }
  const asked = await onOrch('agent', 'launch', 'w/A1', '--name', 'tests', '--task', 'Write the scroll tests', '--writes', '--model', 'sonnet');
  assert.equal(asked.code, 0, asked.err);
  assert.match(asked.out, /helper tests requested: the board launches it now/);
  const record = read(helperFile);
  assert.deepEqual([record.label, record.kind, record.task, record.writes, record.model, 'started' in record, typeof record.requested], ['tests', 'helper', 'Write the scroll tests', true, 'sonnet', false, 'string']);
  assert.equal(threadOf().at(-1).text, 'Asked for helper tests, which writes code');
  assert.match((await onOrch('agent', 'launch', 'w/A1', '--name', 'tests', '--task', 'Again')).err, /already has an agent named tests/);
  assert.match((await onOrch('agent', 'launch', 'w/ENG-1', '--name', 'tests', '--task', 'x', '--writes')).err, /branches from w\/ENG-1's worktree, and the task has none/);
  assert.equal((await onOrch('agent', 'launch', 'w/ENG-1', '--name', 'survey', '--task', 'Read the scroll code')).code, 0, 'a read-only helper needs no worktree');
  onHome(t);
  const { now, checked } = pollClock(t);
  const wait = store.waitHelper(site('orch'), 'w/ENG-1', { name: 'survey', now });
  await checked();
  t.mock.timers.tick(9 * 60_000);
  await assert.rejects(wait, { message: 'helper survey is still waiting to launch after 9 minutes; run agent wait again' });
  t.mock.timers.reset();

  // The board server opens the record in the helper's own worktree off the card's branch (store.mjs startHelper);
  // here the test stands in for it.
  const tree = at('kickflip', 'worktrees', 'A1-tests');
  git(boardWorktree(), 'worktree', 'add', '--quiet', '-b', 'A1-tests', tree, 'me/orch/a1');
  write(helperFile, { ...record, started: new Date().toISOString(), dispatched: 'hub', worktree: { path: tree, branch: 'A1-tests', repo } });
  const start = await onOrch('builder', 'start', 'w/A1', '--kind', 'helper', '--agent', 'tests');
  assert.equal(start.code, 0, start.err);
  const taken = read(helperFile);
  assert.deepEqual([taken.label, taken.task, taken.writes, taken.model, taken.worktree.path, 'dispatched' in taken], ['tests', 'Write the scroll tests', true, 'sonnet', tree, false]);
  assert.equal((await onOrch('builder', 'progress', 'w/A1', '--agent', 'tests', '--phase', 'building', 'the first test')).code, 0);
  assert.equal(threadOf().filter((m) => m.kind === 'status').at(-1).text, 'Tests building: the first test', 'its lines carry its name');
  commit(tree, 'scroll.test.mjs', 'test', 'feat: scroll tests\n\nRefs: #1');
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--agent', 'tests')).code, 2, 'a helper hands back with --text');
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--agent', 'tests', '--text', 'Added the scroll tests')).code, 0);
  assert.equal(typeof read(helperFile).done, 'string');
  assert.equal(read(at('waves', 'w', 'agents', 'A1.json')).done, undefined, "the task's build runs on");

  const done = await onOrch('agent', 'wait', 'w/A1', '--name', 'tests');
  assert.equal(done.code, 0, done.err);
  assert.equal(done.out, `helper tests done: Added the scroll tests\nbranch A1-tests in ${tree}: merge it with agent merge w/A1 --name tests\n`);
  assert.equal('waits' in read(at('waves', 'w', 'agents', 'A1.json')), false, 'the wait clears its mark');
  commit(boardWorktree(), 'card.txt', 'card', 'feat: the task\n\nRefs: A1');
  const merged = await onOrch('agent', 'merge', 'w/A1', '--name', 'tests');
  assert.equal(merged.code, 0, merged.err);
  assert.equal(merged.out, `merged A1-tests into me/orch/a1\nworktree removed: ${tree}\nbranch deleted: A1-tests\n`);
  // docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
  assert.equal(git(boardWorktree(), 'log', '-1', '--format=%B'), 'chore: merge the A1-tests helper branch\n\nRefs: A1');
  assert.equal(fs.readFileSync(path.join(boardWorktree(), 'scroll.test.mjs'), 'utf8'), 'test');
  assert.deepEqual(branches(repo), ['main', 'me/orch/a1']);
});

test("agent wait marks its spawner waiting while the helper is open, and closes the helper once its process is gone without its done", async (t) => {
  onHome(t);
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'claude')).code, 0);
  assert.equal((await onOrch('agent', 'launch', 'w/A1', '--name', 'look', '--task', 'Read the code')).code, 0);
  const helperFile = at('waves', 'w', 'agents', 'A1@look.json');
  // The helper's own builder start, after its launch recorded the session, keeps that session.
  const launchedAt = new Date(Date.now() - 2000).toISOString();
  write(helperFile, { ...read(helperFile), started: new Date().toISOString(), session: { id: 's', pid: 4242, at: launchedAt } });
  let running = true;
  const { now, checked } = pollClock(t);
  const waiting = store.waitHelper(site('orch'), 'w/A1', { name: 'look', now, alive: (pid) => pid === 4242 && running });
  await checked();
  assert.equal(record().waits, 'look', 'the spawner reads waiting on its helper');
  running = false;
  t.mock.timers.tick(2000);
  const exited = "helper look's process exited without builder done, so it is closed with nothing to merge; do its task yourself";
  assert.deepEqual((await waiting).lines, [exited]);
  assert.equal('waits' in record(), false);
  const closed = read(helperFile);
  assert.deepEqual([typeof closed.done, closed.exited], ['string', true]);
  assert.deepEqual((await store.waitHelper(site('orch'), 'w/A1', { name: 'look', alive: () => false })).lines, [exited], 'a later wait says the same');
});

// An exited write helper closes on agent wait, agent merge on it then merges nothing, and the card's stale wait goes.
test('agent merge on a write helper whose process exited merges nothing, and the stale wait its open record kept clears', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, cmd: [process.execPath, '/skill/board/server.mjs', site('orch')], owner: { repo } } } });
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), github_login: 'Me' });
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await onOrch('agent', 'launch', 'w/A1', '--name', 'cifix', '--task', 'Fix CI', '--writes')).code, 0);
  const helperFile = at('waves', 'w', 'agents', 'A1@cifix.json');
  const tree = at('kickflip', 'worktrees', 'A1-cifix');
  git(boardWorktree(), 'worktree', 'add', '--quiet', '-b', 'A1-cifix', tree, 'me/orch/a1');
  // The build has handed back, and the helper went silent an hour ago when its process ended on an API error.
  const mainFile = at('waves', 'w', 'agents', 'A1.json');
  write(mainFile, { ...read(mainFile), done: new Date().toISOString() });
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  write(helperFile, { ...read(helperFile), started: hourAgo, worktree: { path: tree, branch: 'A1-cifix', repo }, session: { id: 's', pid: 4242, at: hourAgo } });
  const staleOf = async () => orchestratorWaits(await builtBoard(site('orch'))).filter((w) => w.key === 'w/A1' && w.kind === 'stale');
  assert.equal((await staleOf()).length, 1, 'the open helper reads as a silent builder');
  assert.match((await onOrch('agent', 'merge', 'w/A1', '--name', 'cifix')).err, /helper cifix is still open/);

  assert.deepEqual((await store.waitHelper(site('orch'), 'w/A1', { name: 'cifix', alive: () => false })).lines,
    ["helper cifix's process exited without builder done, so it is closed with nothing to merge; do its task yourself"]);
  const merged = await onOrch('agent', 'merge', 'w/A1', '--name', 'cifix');
  assert.equal(merged.code, 0, merged.err);
  assert.equal(merged.out, `helper cifix exited without builder done, so there is nothing to merge; its worktree stays at ${tree}\n`);
  assert.deepEqual(branches(repo).includes('A1-cifix'), true, 'its branch stays for the work done by hand');
  assert.deepEqual(await staleOf(), []);
});

test('noteLoggedOut puts the login words in the thread once, and again after another status line', async () => {
  assert.equal((await board('builder', 'start', 'audit/A1', '--site', 'audit', '--label', 'Builder')).code, 0);
  await store.recordSession(site('audit'), 'audit/A1', 's1', 4242, 'main', 'builder.log');
  const said = () => lines(site('audit', 'data', 'threads', 'audit__A1.jsonl')).filter((l) => l.kind === 'status').map((l) => l.text);
  await store.noteLoggedOut(site('audit'), 'audit/A1');
  await store.noteLoggedOut(site('audit'), 'audit/A1');
  assert.deepEqual(said(), ['Claude is logged out: tap Reauth on the hub page']);
  assert.equal((await board('builder', 'progress', 'audit/A1', '--site', 'audit', '--phase', 'building', 'Back at it')).code, 0);
  await store.noteLoggedOut(site('audit'), 'audit/A1');
  assert.deepEqual(said(), ['Claude is logged out: tap Reauth on the hub page', 'Building: Back at it', 'Claude is logged out: tap Reauth on the hub page']);
});

// docs/adr/2026-11-12-1300-builder-done-posts-no-line-to-the-thread.md
test("builder done on a planner run takes no --text and posts no thread line; a helper's hand-back stays on its record only", async () => {
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'grill')).code, 0);
  const thread = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
  assert.equal((await board('builder', 'progress', 'w/A1', '--site', 'orch', '--phase', 'reading', 'Reading the task')).code, 0);
  assert.match((await board('builder', 'done', 'w/A1', '--site', 'orch', '--text', 'Asked which badge stays')).err, /takes no --text/);
  const before = thread().length;
  const done = await board('builder', 'done', 'w/A1', '--site', 'orch');
  assert.equal(done.code, 0, done.err);
  assert.equal(typeof read(at('waves', 'w', 'agents', 'A1.json')).done, 'string');
  assert.equal(thread().filter((l) => l.kind === 'status').length, thread().slice(0, before).filter((l) => l.kind === 'status').length);
  assert.equal(thread().some((l) => /Asked which badge stays/.test(l.text || '')), false);
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--label', 'Builder')).code, 0);
  assert.match((await board('builder', 'done', 'w/A1', '--site', 'orch', '--next', 'Review', '--text', 'x')).err, /--text goes on/);
});

// docs/adr/2026-11-11-1300-a-planner-that-ends-without-its-question-waits-on-the-orchestrator.md
test("a grill or prototype planner's builder done leaves a fault line when the card is still in its phase with no question open, and prints it", async () => {
  const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? lines(site('orch', 'data', 'threads', 'w__A1.jsonl')) : []);
  for (const [kind, phase] of [['grill', 'grilling'], ['prototype', 'prototyping']]) {
    write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'todo', phase }] });
    fs.rmSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), { force: true });
    fs.rmSync(site('orch', 'data', 'owner.json'), { force: true });
    assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', kind)).code, 0);
    const done = await board('builder', 'done', 'w/A1', '--site', 'orch');
    assert.equal(done.code, 0, done.err);
    assert.match(done.out, new RegExp(`Its ${kind} planner ended without posting a question, so it waits on the orchestrator`));
    const fault = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).find((l) => l.line === 'planner-unasked');
    assert.equal(fault.detail, kind);
    // A card already past the phase, or with a question it posted while it ran, gets no fault.
    fs.rmSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), { force: true });
    write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'todo', phase: 'ready' }] });
    assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', kind)).code, 0);
    assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch')).code, 0);
    assert.equal(thread().some((l) => l.line === 'planner-unasked'), false);
    write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'todo', phase }] });
    assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', kind)).code, 0);
    write(path.join(home, 'q.json'), question(`q-${kind}`, { topic: 'item:w/A1' }));
    assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
    assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch')).code, 0);
    assert.equal(thread().some((l) => l.line === 'planner-unasked'), false);
  }
});

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
test("a builder start over a finished record keeps that run as a past record with its label, kind, times, log and summary, and none of its calls, worktree or hand-back; an unfinished record and another agent's are not kept", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const main = at('waves', 'w', 'agents', 'A1.json');
  const pasts = () => fs.readdirSync(at('waves', 'w', 'agents')).filter((n) => n.startsWith('A1@past-'));
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Builder', '--kind', 'claude')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Again', '--kind', 'claude')).code, 0);
  assert.deepEqual(pasts(), []);
  assert.equal((await board('builder', 'call', 'w/A1', 'Kept the name')).code, 0);
  write(main, { ...read(main), worktree: { path: '/wt/A1', branch: 'A1', repo: '/repo' }, session: { id: 's', pid: 1, log: 'builder-A1.log', at: '2026-11-07T10:00:00Z' } });
  const first = read(main);
  assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch', '--summary', 'Built it.')).code, 0);
  const done = read(main).done;
  // A lander runs on a record of its own, so its start keeps the build's record as it is.
  const built = read(main);
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Lander', '--kind', 'claude')).code, 0);
  assert.deepEqual([pasts(), read(main)], [[], built]);
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Builder', '--kind', 'claude')).code, 0);
  const [past] = pasts();
  assert.equal(pasts().length, 1);
  assert.deepEqual(read(at('waves', 'w', 'agents', past)), { label: 'Again', kind: 'claude', model: first.model, started: first.started, done, session: { log: 'builder-A1.log' }, summary: 'Built it.' });
  assert.equal(read(main).label, 'Builder');
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--agent', 'bench')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench')).code, 0);
  assert.equal(pasts().length, 1);
});

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
test("a run launched over a finished record leaves that run's own log in its past record, not the next run's", async (t) => {
  onHome(t);
  const orch = (...args) => board('--site', 'orch', ...args);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const main = at('waves', 'w', 'agents', 'A1.json');
  launched('orch', 'w/A1');
  assert.equal((await orch('builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'opus')).code, 0);
  await store.recordSession(site('orch'), 'w/A1', 's1', 1, 'main', 'first.log');
  assert.equal((await orch('builder', 'call', 'w/A1', 'A call')).code, 0);
  const finished = await orch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(finished.code, 0, finished.err);
  const first = read(main);
  await store.recordSession(site('orch'), 'w/A1', null, 2, 'main', 'second.log');
  await store.recordSession(site('orch'), 'w/A1', 's2', 2, 'main', 'second.log');
  const again = await orch('builder', 'start', 'w/A1', '--kind', 'claude', '--model', 'opus');
  assert.equal(again.code, 0, again.err);
  const [past, ...more] = fs.readdirSync(at('waves', 'w', 'agents')).filter((n) => n.startsWith('A1@past-'));
  assert.deepEqual(more, []);
  assert.equal(read(at('waves', 'w', 'agents', past)).session.log, 'first.log');
  assert.equal(read(at('waves', 'w', 'agents', past)).started, first.started);
  assert.equal(read(main).session.log, 'second.log');
});

// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
test("a lander's start over a verified record keeps the verification it lands; another start over it doesn't", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const main = at('waves', 'w', 'agents', 'A1.json');
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Builder', '--kind', 'claude')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', 'Kept the name')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch')).code, 0);
  const verified = await board('builder', 'verified', 'w/A1', '--site', 'orch');
  assert.equal(verified.code, 0, verified.err);
  const { verified: was } = read(main);
  assert.ok(was?.at);
  const built = read(main);
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Lander', '--kind', 'claude')).code, 0);
  const lander = read(at('waves', 'w', 'agents', 'A1@lander.json'));
  assert.deepEqual(lander.verified, was, 'the lander keeps it, so a lander that stops partway hands the card back still verified');
  assert.equal(lander.done, undefined);
  assert.deepEqual(read(main), built, "the build's record stays as it closed");
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Builder', '--kind', 'claude')).code, 0);
  assert.equal(read(main).verified, undefined, 'a new build is checked again');
});

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
test("a past run's record is no agent of the card: builder list and a later done see only the live record", async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Builder', '--kind', 'claude')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', 'A call')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--summary', 'Built it.', '--site', 'orch')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Builder', '--kind', 'claude')).code, 0);
  assert.equal(fs.readdirSync(at('waves', 'w', 'agents')).filter((n) => n.startsWith('A1@past-')).length, 1);
  const out = await board('builder', 'list', 'w/A1', '--site', 'orch');
  assert.doesNotMatch(out.out + out.err, /past-/);
});

// [One line is an agent's whole run, from its brief to its end](../docs/adr/2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md)
test('one line marks where a build began: its move out of Todo, else one of its own', async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'ready' }] });
  const words = () => threadOf().filter((l) => l.kind !== 'audit').map((l) => l.text);
  const start = (pull) => store.startTappedBuild(site('orch'), 'w/A1', async () => ({ path: at('wt'), branch: 'A1', repo: 'r' }), 'hub', { pull });
  await start(true);
  assert.deepEqual(words(), ['Moved to In Progress: slot available']);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), done: new Date().toISOString() });
  await start(false);
  assert.deepEqual(words(), ['Moved to In Progress: slot available', 'Builder requested']);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), done: new Date().toISOString() });
  await startRebase(site('orch'), 'w/A1', { pr: 7, conflict: 'x@main', base: 'main' });
  assert.deepEqual(words().slice(2).map((w) => w.replace(/PR \S+/, 'PR 7')), ['Rebase requested: PR 7 conflicts with main']);
});

// docs/adr/2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md
test('a refused start returns the card to ready, and the pull leaves it until builder pick or a retitle clears the refusal', async (t) => {
  onHome(t);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'ready' }] });
  const refuse = () => Promise.reject(new store.BoardError('--worktree: …/A1 already exists; land or remove it first'));
  assert.equal(await store.startTappedBuild(site('orch'), 'w/A1', refuse, 'hub'), null);
  assert.deepEqual([itemOf().lane, itemOf().phase], ['todo', 'ready']);
  // The refusal line is the newest, so the pull skips the card; builder pick adds the line that clears it.
  assert.equal(threadOf().at(-1).line, 'build-refused');
  assert.equal((await onOrch('builder', 'pick', 'w/A1')).code, 0);
  assert.equal(threadOf().at(-1).line, 'refusal-cleared');
  const started = await store.startTappedBuild(site('orch'), 'w/A1', async () => ({ path: at('wt'), branch: 'A1', repo: 'r' }), 'hub');
  assert.equal(started.key, 'w/A1');
  assert.equal(itemOf().lane, 'progress');
});
