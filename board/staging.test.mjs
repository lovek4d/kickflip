import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, at, site, write, read, lines, board, question, addEvents } from './board-fixture.mjs';
import { orchestratorWaits } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';

// docs/adr/2026-11-07-0700-staging-then-ready.md
const item = (id = 'A1') => read(at('waves', 'w', 'wave.json')).items.find((i) => i.id === id);
const setState = (fields, id = 'A1') => {
  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items.find((i) => i.id === id), fields);
  write(at('waves', 'w', 'wave.json'), wave);
};

test('only the board stages a card: item set and item add refuse --phase staging', async () => {
  const refused = '--phase staging is set by the board, on an owner action, or with --parent --split on item add for a split; pass ready or discussing\n';
  assert.deepEqual(await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'staging'), { code: 1, out: '', err: refused });
  assert.deepEqual(await board('item', 'add', 'w/B1', '--site', 'orch', '--parent', 'w/A1', '--title', 'B', '--phase', 'staging'), { code: 1, out: '', err: refused });
  assert.equal(item().phase, 'ready', 'left as it was');
  assert.equal(item('B1'), undefined);
});

test('ready comes only from staging, or a card already ready; staging to ready clears when it was staged', async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  setState({ plan: 'a1.md' });
  const ready = () => board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', ...(item().phase === 'staging' ? [] : ['--size', 'small']), ...(item().phase === 'staging' ? ['--text', 'No other task covers it.'] : []));
  for (const from of [undefined, 'backlog', 'discussing']) {
    setState({ phase: from });
    assert.deepEqual(await ready(), { code: 1, out: '', err: `w/A1 reads ${from || 'new'}, not staging; a task goes ready only from staging, which the board sets on the owner's Start\n` });
    assert.equal(item().phase, from);
  }
  setState({ phase: 'staging', staged_at: '2026-11-06T10:00:00.000Z', size: 'large' });
  const r = await ready();
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([item().phase, item().staged_at], ['ready', undefined]);
  assert.equal((await ready()).code, 0, 'a ready task can be set ready again');
  // docs/adr/2026-11-08-0900-ready-and-staging-moves-are-bare-status-lines.md: only the move to ready writes the line.
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map((m) => [m.who, m.command, m.text]), [['claude', 'readied', 'Marked as ready · No other task covers it.']]);
});

// docs/adr/2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md
test("staging to ready needs the orchestrator's judgment as --text, which goes into the card's notes; a ready card takes none", async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  setState({ plan: 'a1.md', phase: 'staging', staged_at: '2026-11-06T10:00:00.000Z', size: 'small' });
  const set = (...more) => board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', ...more);
  assert.deepEqual(await set(), { code: 1, out: '', err: 'w/A1 goes ready from staging on your judgment: pass --text "<what you checked it against on the board>", which goes into its notes\n' });
  assert.equal(item().phase, 'staging');
  const r = await set('--text', 'No open task overlaps it; A2 lands first and touches other files.');
  assert.equal(r.code, 0, r.err);
  assert.equal(item().phase, 'ready');
  assert.match(fs.readFileSync(at('waves', 'w', 'a1.md'), 'utf8'), /\n## Ready \(orchestrator, \d\d\/\d\d \d\d:\d\d\)\nNo open task overlaps it; A2 lands first and touches other files\.\n$/);
  assert.deepEqual(await set('--text', 'Again.'), { code: 1, out: '', err: 'w/A1 reads ready, not staging, so there is no judgment for --text to record\n' });
  assert.equal((await set()).code, 0);
  assert.match((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'x', '--text', 'y')).err, /--text goes with --from-ask, --phase ready on a staging task, or --phase discussing on a staged or ready one/);
});

// The readied line is "Marked as ready · <--text>", a status line: one line, whole at any length.
test('staging to ready refuses a --text of several lines and changes nothing, and the readied line says a long one whole', async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  setState({ plan: 'a1.md', phase: 'staging', staged_at: '2026-11-06T10:00:00.000Z', size: 'small' });
  const set = (said) => board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', said);
  assert.deepEqual(await set('Checked.\nAnd more.'), { code: 1, out: '', err: '--text is the status line "Marked as ready · <text>", one line; rewrite it as one\n' });
  assert.deepEqual([item().phase, fs.readFileSync(at('waves', 'w', 'a1.md'), 'utf8')], ['staging', '# A1\n']);
  assert.equal((await set('x'.repeat(300))).code, 0);
  assert.equal(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1).text, `Marked as ready · ${'x'.repeat(300)}`);
});

// docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: a filing goes ready from no phase, and a Quick build
// ask's card is staged by item triage alone.
test('item add files a card discussing, never ready, with --from-ask too', async () => {
  addEvents({ id: 'ed', ts: '2026-11-06T10:01:00Z', kind: 'ask', data: { text: 'Rethink the footer' } });
  const refused = "item add files a task discussing; a task goes ready only from staging, which the board sets on the owner's Start\n";
  assert.deepEqual(await board('item', 'add', 'w/Q1', '--site', 'orch', '--parent', 'w/A1', '--title', 'fix: quick', '--phase', 'ready', '--size', 'small'), { code: 1, out: '', err: refused });
  assert.deepEqual(await board('item', 'add', 'w/Q1', '--site', 'orch', '--title', 'fix: q1', '--from-ask', 'ed', '--text', 'Filed.', '--phase', 'ready', '--size', 'small', '--notes', 'Fit it.'), { code: 1, out: '', err: refused });
  assert.equal(item('Q1'), undefined);
  assert.equal((await board('item', 'add', 'w/Q1', '--site', 'orch', '--parent', 'w/A1', '--title', 'fix: quick', '--phase', 'discussing', '--text', 'First.')).code, 0);
  const discuss = await board('item', 'add', 'w/D1', '--site', 'orch', '--title', 'feat: d1', '--from-ask', 'ed', '--text', 'Filed.', '--phase', 'discussing');
  assert.equal(discuss.code, 0, discuss.err);
  assert.deepEqual([item('D1').phase, item('D1').from_ask], ['backlog', 'ed']);
  assert.ok(lines(site('orch', 'data', 'threads', 'w__D1.jsonl')).some((m) => m.text === 'Filed.'));
});

test("item add and item set --from-ask refuse a Quick build ask, or one with a Start on its New card, at any phase: item triage stages its card", async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  addEvents({ id: 'eq', ts: '2026-11-06T10:00:00Z', kind: 'ask', data: { text: 'Fix the header', quick: true } },
    { id: 'eb', ts: '2026-11-06T10:01:00Z', kind: 'ask', data: { text: 'Fix the footer' } },
    { id: 'ei', ts: '2026-11-06T10:02:00Z', kind: 'item-message', data: { key: 'ask:eb', text: '', intent: 'build' } });
  const refused = (ask) => `ask "${ask}" came with the owner's Start, which stages its task: item triage stages its New card, never a --from-ask filing\n`;
  for (const phase of ['ready', 'discussing']) {
    assert.deepEqual(await board('item', 'add', 'w/Q1', '--site', 'orch', '--title', 'fix: q1', '--from-ask', 'eq', '--text', 'Filed.', '--phase', phase, '--size', 'small', '--notes', 'Fit it.'), { code: 1, out: '', err: refused('eq') });
    assert.deepEqual(await board('item', 'set', 'w/A1', '--site', 'orch', '--from-ask', 'eb', '--text', 'Filed.', '--phase', phase, '--size', 'small'), { code: 1, out: '', err: refused('eb') });
  }
  assert.deepEqual([item('Q1'), item().phase, item().from_ask], [undefined, 'ready', undefined], 'nothing filed, the task left as it was');
});

// docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md
test('an ask routed from a Slack @kickflip always discusses first, even with a Start on it, until the owner stages it', async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  const routed = { reason: 'the header is this board', via: 'slack', by: 'Ann', at: '2026-11-06T09:59:00Z', slack: { channel: 'D1', thread_ts: '1.1', ts: '1.1' } };
  addEvents({ id: 'es', ts: '2026-11-06T10:00:00Z', kind: 'ask', data: { text: 'Ann: @kickflip fix the header', routed } },
    { id: 'ei', ts: '2026-11-06T10:01:00Z', kind: 'item-message', data: { key: 'ask:es', text: '', intent: 'build' } });
  write(at('waves', 'w', 'wave.json'), { items: [{ id: 'A1', title: 'fix: header', plan: 'a1.md', from_ask: 'es' }] });
  // docs/adr/2026-11-16-0900-a-card-in-new-takes-no-writes-until-it-is-triaged.md: a New card takes item triage first.
  assert.match((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--size', 'small')).err, /w\/A1 is still in New/);
  assert.equal(item().phase, undefined);
  assert.equal((await board('item', 'triage', 'w/A1', '--site', 'orch', '--title', 'fix(board): header', '--phase', 'discussing')).code, 0);
  assert.match((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--size', 'small')).err, /reads backlog, not staging/);
  setState({ phase: 'staging', staged_at: '2026-11-06T10:05:00.000Z', size: 'small' });
  const r = await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Discussed with Ann.');
  assert.equal(r.code, 0, r.err);
  assert.equal(item().phase, 'ready');
});

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
test("a staged or ready card takes a round's brief once it is discussing again, and that move owes none itself", async () => {
  const draft = path.join(home, 'brief.md');
  write(draft, 'Which phones?');
  const brief = (kind) => board('item', 'brief', 'w/A1', '--site', 'orch', '--kind', kind, '--file', draft);
  for (const [phase, kind] of [['staging', 'grill'], ['ready', 'prototype']]) {
    setState({ phase, staged_at: phase === 'staging' ? '2026-11-06T10:00:00.000Z' : undefined, briefs: undefined });
    assert.notEqual((await brief(kind)).code, 0, `refused while ${phase}`);
    const back = (...why) => board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'discussing', ...why);
    assert.match((await back()).err, /has its Start, which this cancels: pass --text "<why>"/);
    assert.equal((await back('--text', 'Its phones are open.')).code, 0);
    assert.deepEqual([item().staged_at, item().briefs], [undefined, undefined]);
    assert.equal((await brief(kind)).code, 0);
    assert.deepEqual([item().phase, item().briefs.map((b) => [b.kind, b.brief.text])], ['discussing', [[kind, 'Which phones?']]]);
  }
});

// [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
test('a question added on a ready card stages it with its Start kept, where its check waits for the last answer, and it goes ready with no second Start', async () => {
  process.env.HOME = home;
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  const start = { by: 'tap', at: '2026-11-06T10:00:00.000Z' };
  const waits = async () => orchestratorWaits(await builtBoard(site('orch'))).filter((w) => w.key === 'w/A1' && w.kind === 'staging');
  const cli = async (...args) => { const r = await board(...args, '--site', 'orch'); assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`); };
  setState({ plan: 'a1.md', phase: 'ready', staged_at: undefined, go_ahead: start, briefs: undefined, size: 'small' });
  const marks = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map((m) => m.line ?? m.command);
  for (const id of ['hold1', 'hold2']) {
    write(path.join(home, 'q.json'), question(id, { topic: 'item:w/A1' }));
    await cli('question', 'add', '--file', path.join(home, 'q.json'));
  }
  assert.deepEqual([item().phase, item().go_ahead], ['staging', start]);
  assert.deepEqual(marks().slice(-3), ['questions-added', 'staged', 'questions-added'], 'it is staged once');
  await cli('question', 'resolve', 'hold1', '--note', 'Settled.');
  assert.deepEqual(await waits(), [], 'one is still open');
  await cli('question', 'resolve', 'hold2', '--note', 'Settled.');
  const [wait] = await waits();
  assert.equal(wait.since, item().staged_at);
  assert.ok(wait.owed > wait.since, 'owed from the last answer');
  await cli('item', 'set', 'w/A1', '--phase', 'ready', '--text', 'Both are answered.');
  assert.deepEqual([item().phase, item().go_ahead], ['ready', start]);
});

