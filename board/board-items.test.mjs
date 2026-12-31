import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eventLog, eventLogText, until } from '../shared/test-helpers.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { home, at, site, write, read, lines, run, runAsync, board, closeTask, wave, launched, readied, question, recordPrototype, addPrototypeQuestion, git, commit, scratchRepo, boardsManifest, addEvents, STARTED } from './board-fixture.mjs';

test('item add records creation on a card placed in Todo, and refuses a taken id, an unknown dep, or a --summary', async () => {
  const before = Date.now();
  const withoutCreated = (item) => {
    const { created, lane_at, briefs, ...rest } = item;
    assert.deepEqual(briefs?.map((b) => b.kind), ['grill'], 'filed grilling, it owes the orchestrator its grill brief');
    const ts = Date.parse(created);
    assert.ok(ts >= before && ts <= Date.now());
    assert.equal(created, new Date(ts).toISOString());
    assert.equal(lane_at, created);
    return rest;
  };
  const summed = await board('item', 'add', 'w/B2', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: two', '--notes', 'Why', '--summary', 'Asked why.');
  assert.equal(summed.code, 2);
  assert.match(summed.err, /item add does not take --summary/);
  assert.equal((await board('item', 'add', 'w/B2', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: two', '--notes', 'Why')).code, 0);
  assert.deepEqual(withoutCreated(read(at('waves', 'w', 'wave.json')).items.at(-1)), { id: 'B2', title: 'feat: two', type: 'feat', lane: 'todo', parent: 'w/A1', phase: 'grilling', plan: 'b2-notes.md' });
  assert.equal((await board('item', 'add', 'w/C3', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: three', '--blocked-by', 'A1,B2')).code, 0);
  assert.deepEqual(withoutCreated(read(at('waves', 'w', 'wave.json')).items.at(-1)), { id: 'C3', title: 'feat: three', type: 'feat', lane: 'todo', deps: ['A1', 'B2'], parent: 'w/A1',phase: 'grilling', plan: 'c3-notes.md' });
  const taken = await board('item', 'add', 'w/A1', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: again');
  assert.equal(taken.code, 1);
  assert.match(taken.err, /already has an item "A1"/);
  const dep = await board('item', 'add', 'w/D4', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: four', '--blocked-by', 'Z9');
  assert.equal(dep.code, 1);
  assert.match(dep.err, /no item "Z9"/);
  assert.equal(read(at('waves', 'w', 'wave.json')).items.length, 4);
  assert.equal((await board('item', 'add', 'audit/E5', '--phase', 'grilling', '--site', 'audit', '--parent', 'audit/A1', '--title', 'feat: five')).code, 0);
  assert.deepEqual(withoutCreated(read(site('audit', 'data', 'items.json')).items.at(-1)), { id: 'E5', title: 'feat: five', type: 'feat', lane: 'todo', parent: 'audit/A1', phase: 'grilling', plan: 'e5-notes.md' });
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].created, undefined);
});

test('on a board whose repo is a plain git remote, item set --pushed records the branch In Review and closes the builder, settings refuse GitHub issues, and a GitHub board refuses --pushed', async () => {
  const cmd = [process.execPath, fileURLToPath(new URL('./server.mjs', import.meta.url))];
  write(at('kickflip', 'manifest.json'), { sites: { audit: { dir: site('audit'), cmd, remote: 'git@gitlab.com:acme/audit.git', branch: 'main' }, orch: { dir: site('orch'), cmd, github: 'o/r' } } });
  assert.equal((await board('builder', 'start', 'audit/A1', '--site', 'audit')).code, 0);
  const r = await board('item', 'set', 'audit/A1', '--site', 'audit', '--pushed', 'A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: pushed A1\n/);
  const { pushed, ...item } = read(site('audit', 'data', 'items.json')).items[0];
  assert.deepEqual([item.branch, item.lane, typeof Date.parse(pushed.at)], ['A1', 'review', 'number']);
  assert.equal(pushed.branch, 'A1');
  assert.ok(read(site('audit', 'data', 'agents', 'A1.json')).done);
  assert.match((await board('item', 'set', 'audit/A1', '--site', 'audit', '--pushed', 'bad..branch')).err, /branch you pushed/);
  assert.match((await board('item', 'set', 'w/A1', '--site', 'orch', '--pushed', 'A1')).err, /plain git remote; on GitHub, open a PR and pass --pr/);
  const tickets = await board('--site', 'audit', 'settings', 'set', 'tickets', '{"source":"github"}');
  assert.equal(tickets.code, 1);
  assert.match(tickets.err, /GitHub issues need the board’s repo on GitHub/);
  assert.equal((await board('--site', 'orch', 'settings', 'set', 'tickets', '{"source":"github"}')).code, 0);
});

test("item set --pr adds each PR, repeatable, in the board's repo or owner/repo#n, and never replaces one", async () => {
  const file = at('waves', 'w', 'wave.json');
  write(file, { ...wave(), repo: 'o/r', items: [{ id: 'A1', title: 'One', prs: [{ number: 6 }], lane: 'progress' }] });
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--pr', 'lovek4d/lovek4d.github.io#1')).code, 0);
  assert.deepEqual(read(file).items[0].prs, [{ number: 6 }, { repo: 'lovek4d/lovek4d.github.io', number: 1 }]);
  assert.equal('pr' in read(file).items[0], false);
  assert.equal(read(file).items[0].lane, 'review');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--pr', '6', '--pr', 'o/r#6', '--pr', 'o/api#9', '--pr', 'lovek4d/lovek4d.github.io#1')).code, 0);
  assert.deepEqual(read(file).items[0].prs, [{ number: 6 }, { repo: 'lovek4d/lovek4d.github.io', number: 1 }, { repo: 'o/api', number: 9 }]);
  const before = fs.readFileSync(file, 'utf8');
  for (const bad of ['abc', 'o/r#x', 'https://github.com/o/r/pull/3']) {
    const r = await board('item', 'set', 'w/A1', '--site', 'orch', '--pr', '7', '--pr', bad);
    assert.equal(r.code, 1, bad);
    assert.match(r.err, /--pr takes a PR number or owner\/repo#<n>/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('item set edits the item in a waves board and in a file board', async () => {
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'Run tests', '--pr', '42')).code, 0);
  const { lane_at: _w, review_since: arrived, handed_over_at: handed, next_at: nextAt, ...edited } = read(at('waves', 'w', 'wave.json')).items[0];
  assert.equal(typeof arrived, 'string');
  assert.equal(typeof handed, 'string');
  assert.equal(typeof nextAt, 'string');
  assert.deepEqual(edited, { id: 'A1', title: 'feat: one', lane: 'review', next: 'Run tests', prs: [{ number: 42 }], todo_phase: 'ready', ...STARTED });
  for (const [key, route, file] of [['w/A1', 'orch', at('waves', 'w', 'wave.json')], ['audit/A1', 'audit', site('audit', 'data', 'items.json')]]) {
    assert.equal((await board('item', 'set', key, '--site', route, '--blocked-until', 'the API ships')).code, 0);
    assert.equal(read(file).items[0].blocked_until, 'the API ships');
    assert.equal((await board('item', 'set', key, '--site', route, '--pr', '7')).code, 0);
    assert.deepEqual([read(file).items[0].lane, read(file).items[0].blocked_until], ['review', 'the API ships']);
    assert.equal((await board('item', 'set', key, '--site', route, '--blocked-until', '')).code, 0);
    assert.equal((await closeTask(route, key, { text: 'Done.' })).code, 0);
    assert.equal(read(file).items[0].lane, 'done');
  }
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--from-ask', 'e9', '--phase', 'ready', '--text', 'On it.')).code, 1);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--from-ask', 'e1', '--text', 'On it.')).code, 0);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].ticket, undefined);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--from-ask', 'e1', '--text', 'On it.')).code, 0);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].from_ask, 'e1');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', '')).code, 0);
  assert.deepEqual([read(at('waves', 'w', 'wave.json')).items[0].lane, 'next' in read(at('waves', 'w', 'wave.json')).items[0]], ['done', false]);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--clear-next')).code, 0);
  const { lane_at, closed_at, closed, review_since: _r, handed_over_at: _o, unblocked_at: _u, ...audit } = read(site('audit', 'data', 'items.json')).items[0];
  assert.equal(closed_at, lane_at);
  assert.equal(closed.by, 'land');
  assert.deepEqual(audit,{ id: 'A1', title: 'feat: one', lane: 'done', phase: 'closed', prs: [{ number: 7 }], ...STARTED });
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'audit', '--blocked-until', 'the API ships')).code, 1);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--phase', 'shipped')).code, 1);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--pr', 'abc')).code, 1);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit')).code, 1);
});

// docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md
test('item set --phase sets ready, grilling or prototyping, with --from-ask too, and refuses any other state and ready while a question is open', async () => {
  const state = () => read(at('waves', 'w', 'wave.json')).items[0].phase;
  // docs/adr/2026-11-07-0700-staging-then-ready.md: ready comes from staging, which only the board sets.
  const stage = () => { const w = read(at('waves', 'w', 'wave.json')); w.items[0].phase = 'staging'; write(at('waves', 'w', 'wave.json'), w); };
  const r = await board('item', 'set', 'w/A1', '--site', 'orch', '--from-ask', 'e1', '--text', 'On it.', '--phase', 'grilling');
  assert.deepEqual([r.code, state()], [0, 'grilling']);
  assert.match(r.out, /grilling/);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'prototyping')).code, 0);
  assert.equal(state(), 'prototyping');
  assert.deepEqual(await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'done'), { code: 1, out: '', err: '--phase takes ready, discussing, grilling, prototyping or reading\n' });
  write(path.join(home, 'card.json'), question('q1', { topic: 'item:w/A1' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'card.json'))).code, 0);
  stage();
  assert.deepEqual(await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready'), { code: 1, out: '', err: 'w/A1 has an open question q1; it is ready once the owner has answered it\n' });
  assert.equal(state(), 'staging');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'grilling')).code, 0);
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Settled')).code, 0);
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  stage();
  const named = read(at('waves', 'w', 'wave.json'));
  named.items[0].plan = 'a1.md';
  write(at('waves', 'w', 'wave.json'), named);
  // docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md: a ready card's Next never asks to mark it ready.
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'Mark ready')).code, 0);
  const refused = await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--size', 'small', '--text', 'Checked.');
  assert.deepEqual(refused, { code: 1, out: '', err: 'w/A1 would read ready with Next "Mark ready", which asks for the phase it is already in; pass --next with what happens next, or --clear-next\n' });
  assert.equal(state(), 'staging');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--size', 'small', '--clear-next', '--text', 'Checked.')).code, 0);
  assert.equal(state(), 'ready');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'mark it ready')).code, 1);
});

// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
test('ready refuses a card without a size, without a notes file, and resolves an answered question its notes never name', async () => {
  const state = () => read(at('waves', 'w', 'wave.json')).items[0].phase;
  const staged = read(at('waves', 'w', 'wave.json'));
  staged.items[0].phase = 'staging';
  write(at('waves', 'w', 'wave.json'), staged);
  assert.deepEqual(await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready'), { code: 1, out: '', err: 'w/A1 has no size; a builder starts from it, so pass --size small or large with --phase ready\n' });
  assert.deepEqual(await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--size', 'small'), { code: 1, out: '', err: 'w/A1 has no notes file; a builder starts from it, so add its notes with item notes w/A1 --heading "<heading>" --file <draft.md> before --phase ready\n' });
  assert.equal(state(), 'staging');
  write(path.join(home, 'keep.md'), 'Keep it.');
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Grill', '--file', path.join(home, 'keep.md'))).code, 0);
  write(path.join(home, 'card.json'), question('q1', { topic: 'item:w/A1' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'card.json'))).code, 0);
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A' } }) + '\n');
  // The question moved the card to grilling; the owner's Send stages it again.
  write(at('waves', 'w', 'wave.json'), staged);
  write(at('waves', 'w', 'wave.json'), { ...staged, items: [{ ...staged.items[0], plan: 'a1-notes.md' }, ...staged.items.slice(1)] });
  // The answer is in the thread, not the notes, so ready alone resolves it.
  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items[0], { size: 'small', phase: 'staging' });
  write(at('waves', 'w', 'wave.json'), wave);
  const ready = await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Checked.');
  assert.equal(ready.code, 0, ready.err);
  assert.match(ready.out, /resolved: q1/);
  assert.equal(state(), 'ready');
  assert.ok(read(site('orch', 'data', 'owner.json')).items.find((q) => q.id === 'q1').resolved);
  // There is no setting to turn the check off.
  assert.equal((await board('settings', 'set', 'headless-builders', 'off', '--site', 'orch')).code, 1);
});

test('item set --next requires unfinished card ids and refs to be deps, and allows finished cards', async () => {
  write(site('audit', 'data', 'items.json'), { internal: true, items: [
    { id: 'A1', title: 'One', next: 'Old' },
    { id: 'INT-133', title: 'Blocker', lane: 'progress' },
    { id: 'INT-134', title: 'Other blocker', lane: 'todo' },
    { id: 'INT-140', title: 'Finished', lane: 'done' },
    { id: 'INT-141', title: 'Finished', lane: 'done', prs: [{ number: 5, merged_at: '2026-10-23T10:00:00Z' }] },
    { id: 'INT-142', title: 'Finished', lane: 'progress', reopened_at: '2026-10-23T10:00:00Z' },
  ] });
  const items = () => read(site('audit', 'data', 'items.json')).items;
  for (const name of ['INT-133', 'audit/INT-133', 'INT-134', 'audit/INT-134']) {
    const r = await board('item', 'set', 'audit/A1', '--site', 'audit', '--next', `Wait for (${name}).`, '--title', 'feat: changed');
    assert.equal(r.code, 1, name);
    assert.match(r.err, /audit\/INT-13[34].*--blocked-by/);
    assert.equal(r.err.trim().split('\n').length, 1);
    assert.deepEqual(items()[0], { id: 'A1', title: 'One', next: 'Old' });
  }
  for (const next of ['Follow INT-140, audit/INT-141 and INT-142.', 'Check INT-1330, other/INT-133 and A1.']) {
    assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--next', next)).code, 0);
    assert.equal(items()[0].next, next);
  }
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--next', 'After INT-133', '--blocked-by', 'INT-133')).code, 0);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--next', 'After audit/INT-133')).code, 0);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--next', 'After INT-133', '--blocked-by', '')).code, 1);
  assert.deepEqual(items()[0].deps, ['INT-133']);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'After audit/INT-133')).code, 0);
  write(at('waves', 'x', 'wave.json'), { internal: true, items: [{ id: 'INT-133', title: 'Blocker' }] });
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'After x/INT-133')).code, 1);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'After x/INT-133', '--blocked-by', 'x/INT-133')).code, 0);
});

// docs/adr/2026-11-09-1100-the-board-owns-a-cards-notes-file.md
const notesOf = (id) => at('waves', 'w', read(at('waves', 'w', 'wave.json')).items.find((it) => it.id === id).plan);
const readOnly = (file) => (fs.statSync(file).mode & 0o222) === 0;
// The notes item add writes for a task it relates to w/A1.
const filedAfterOne = (title, triage) => `# ${title}\n\n## Original task\nFrom w/A1: feat: one\n\n## Orchestrator triage\n${triage}\n\n## Working notes\n`;

test("item add makes the card's own read-only <id>-notes.md, from --notes-from or --notes, and --notes-file and --plan are gone", async () => {
  write(path.join(home, 'draft.md'), '# Two\n\nWhy it matters.\n');
  assert.equal((await board('item', 'add', 'w/B2', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: two', '--notes-from', path.join(home, 'draft.md'))).code, 0);
  const two = read(at('waves', 'w', 'wave.json')).items.at(-1);
  assert.deepEqual([two.plan, two.notes], ['b2-notes.md', undefined]);
  assert.equal(fs.readFileSync(notesOf('B2'), 'utf8'), filedAfterOne('feat: two', 'Why it matters.'));
  assert.ok(readOnly(notesOf('B2')));
  assert.throws(() => fs.appendFileSync(notesOf('B2'), 'more'), { code: 'EACCES' });
  assert.throws(() => fs.writeFileSync(notesOf('B2'), 'over'), { code: 'EACCES' });
  assert.equal((await board('item', 'add', 'w/C3', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: three', '--notes', 'Short note')).code, 0);
  assert.equal(fs.readFileSync(notesOf('C3'), 'utf8'), filedAfterOne('feat: three', 'Short note'));
  // docs/adr/2026-11-16-0200-item-add-refuses-a-task-with-no-notes.md
  const bare = run('board.mjs', ['--site', 'orch', 'item', 'add', 'w/D4', '--phase', 'grilling', '--parent', 'w/A1', '--title', 'feat: four']);
  assert.equal(bare.code, 1);
  assert.match(bare.err, /item add files a task with notes: pass --notes "<text>" or --notes-from <draft.md>/);
  assert.equal(read(at('waves', 'w', 'wave.json')).items.some((it) => it.id === 'D4'), false);
  const blank = run('board.mjs', ['--site', 'orch', 'item', 'add', 'w/D4', '--phase', 'grilling', '--parent', 'w/A1', '--title', 'feat: four', '--blocked-until', 'the API ships', '--notes', '  ']);
  assert.equal(blank.code, 1);
  assert.equal((await board('item', 'add', 'w/E5', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: five', '--notes', 'x', '--notes-from', path.join(home, 'draft.md'))).code, 2);
  for (const flag of ['--notes-file', '--plan']) {
    const added = await board('item', 'add', 'w/E5', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: five', flag, 'draft.md');
    assert.equal(added.code, 2);
    assert.match(added.err, new RegExp(`${flag} is gone: the board names a task's notes file.*item add --notes-from <draft.md>`));
    const set = await board('item', 'set', 'w/A1', '--site', 'orch', flag, 'draft.md');
    assert.equal(set.code, 2);
    assert.match(set.err, new RegExp(`${flag} is gone: the board names a task's notes file.*item notes w/A1 --heading`));
  }
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].plan, undefined);
});

test('item notes appends a section, starting the notes of a card that has none, and resolves the answered questions waiting on Claude', async () => {
  write(path.join(home, 'grill.md'), 'Settled: keep it.\n\n');
  const r = await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Grill (11/06)', '--file', path.join(home, 'grill.md'));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: notes section "Grill \(11\/06\)" added to a1-notes\.md\n$/);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].plan, 'a1-notes.md');
  assert.equal(fs.readFileSync(notesOf('A1'), 'utf8'), '# feat: one\n\n## Grill (11/06)\nSettled: keep it.\n');
  write(path.join(home, 'more.md'), 'Later: drop the strip.');
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Answers (owner, 11/07 09:00)', '--file', path.join(home, 'more.md'))).code, 0);
  assert.equal(fs.readFileSync(notesOf('A1'), 'utf8'), '# feat: one\n\n## Grill (11/06)\nSettled: keep it.\n\n## Answers (owner, 11/07 09:00)\nLater: drop the strip.\n');
  assert.ok(readOnly(notesOf('A1')));
  for (const args of [['--file', path.join(home, 'more.md')], ['--heading', 'H'], ['--heading', 'H', '--file', path.join(home, 'more.md'), '--from', 'w/ENG-1']]) {
    assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', ...args)).code, 2, args.join(' '));
  }
  write(path.join(home, 'empty.md'), '\n  \n');
  assert.match((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'H', '--file', path.join(home, 'empty.md'))).err, /empty\.md is empty/);
  // A notes heading is one line.
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Two\nlines', '--file', path.join(home, 'more.md'))).code, 1);
});

// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
test("item thread prints the owner's message with its event id and the board's lines in order, which no notes section carries", async () => {
  addEvents({ id: 'm1', ts: '2026-11-19T10:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Use the blue' } });
  fs.mkdirSync(site('orch', 'data', 'threads'), { recursive: true });
  fs.writeFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), JSON.stringify({ ts: '2026-11-19T10:05:00Z', who: 'claude', text: 'Blue it is.' }) + '\n');
  const r = await board('item', 'thread', 'w/A1', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  const out = r.out.trim().split('\n');
  assert.deepEqual(out.map((l) => l.replace(/^\S+ /, '')), ['love (m1): Use the blue', 'claude: Blue it is.']);
  assert.equal((await board('item', 'thread', 'w/A1')).code, 2, 'it needs --site');
  // It prints the reply to the message, and stamps the message delivered.
  fs.mkdirSync(site('orch', 'data', 'replies'), { recursive: true });
  fs.writeFileSync(site('orch', 'data', 'replies', 'm1.md'), 'Blue, done.');
  const again = await board('item', 'thread', 'w/A1', '--site', 'orch');
  assert.ok(again.out.split('\n').some((l) => l.endsWith('claude: Blue, done.')), again.out);
  assert.ok(read(site('orch', 'data', 'delivered.json')).events.m1);
});

test('item notes --file - and item add --notes-from - read the draft from stdin', async () => {
  const notes = run('board.mjs', ['item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Piped', '--file', '-'], 'From stdin.\n');
  assert.equal(notes.code, 0, notes.err);
  assert.equal(fs.readFileSync(notesOf('A1'), 'utf8'), '# feat: one\n\n## Piped\nFrom stdin.\n');
  const added = run('board.mjs', ['item', 'add', 'w/B2', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: two', '--notes-from', '-'], '# Two\n\nPiped seed.\n');
  assert.equal(added.code, 0, added.err);
  assert.equal(fs.readFileSync(notesOf('B2'), 'utf8'), filedAfterOne('feat: two', 'Piped seed.'));
  assert.match(run('board.mjs', ['item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'H', '--file', '-'], '\n \n').err, /- is empty/);
});

test("a draft that is any card's notes file, live, done or archived, is refused naming the card, and --from folds another card's notes but never its own", async () => {
  assert.equal((await board('item', 'add', 'w/B2', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: two', '--notes', 'Why two.')).code, 0);
  const taken = await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'H', '--file', notesOf('B2'));
  assert.equal(taken.code, 1);
  assert.match(taken.err, /is the notes file of B2 "feat: two".*item notes w\/A1 --from w\/B2/);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].plan, undefined);
  assert.match((await board('item', 'notes', 'w/B2', '--site', 'orch', '--heading', 'H', '--file', notesOf('B2'))).err, /is the notes file of B2 "feat: two".*holding only the new section$/m);
  write(at('waves', 'w', 'z9-old.md'), '# Gone\n');
  write(site('orch', 'data', 'done-archive.json'), { cards: [{ key: 'w/Z9', file: 'w', closed_at: '2026-10-01T00:00:00Z', item: { id: 'Z9', title: 'Gone', lane: 'done', plan: 'z9-old.md' } }] });
  fs.symlinkSync(at('waves', 'w', 'z9-old.md'), path.join(home, 'link.md'));
  for (const draft of [at('waves', 'w', 'z9-old.md'), path.join(home, 'link.md')]) {
    const archived = await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'H', '--file', draft);
    assert.match(archived.err, /is the notes file of Z9 "Gone"/);
    assert.match((await board('item', 'add', 'w/C3', '--phase', 'grilling', '--site', 'orch', '--parent', 'w/A1', '--title', 'feat: three', '--notes-from', draft)).err, /is the notes file of Z9 "Gone"/);
  }
  assert.equal(read(at('waves', 'w', 'wave.json')).items.length, 3);

  const own = await board('item', 'notes', 'w/B2', '--site', 'orch', '--from', 'w/B2');
  assert.equal(own.code, 1);
  assert.match(own.err, /w\/B2 can't fold its own notes into itself/);
  const folded = await board('item', 'notes', 'w/A1', '--site', 'orch', '--from', 'w/B2');
  assert.equal(folded.code, 0, folded.err);
  // B2's lead sections fold in below the section's heading, so A1's notes don't read as led by them.
  const nestedTwo = filedAfterOne('feat: two', 'Why two.').replace(/^#+ /gm, '##$&');
  assert.equal(fs.readFileSync(notesOf('A1'), 'utf8'), `# feat: one\n\n## Folded from B2 "feat: two"\n${nestedTwo}`);
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--from', 'w/B2', '--heading', 'Merged in')).code, 0);
  assert.ok(fs.readFileSync(notesOf('A1'), 'utf8').endsWith(`\n## Merged in\n${nestedTwo}`));
  // Two cards that still name one file (from before the board named them) can't fold into each other.
  const items = read(at('waves', 'w', 'wave.json'));
  items.items[1].plan = 'b2-notes.md';
  write(at('waves', 'w', 'wave.json'), items);
  assert.match((await board('item', 'notes', 'w/B2', '--site', 'orch', '--from', 'w/ENG-1')).err, /w\/ENG-1 and w\/B2 name one notes file, .+, so there is nothing to fold$/m);
});

test("appends from several commands at once each survive, under the card's lock", async () => {
  const drafts = [1, 2, 3, 4].map((n) => { const f = path.join(home, `d${n}.md`); write(f, `Line ${n}.`); return f; });
  // No lock deadline: load decides how long each waits for the card's lock, not whether it fails.
  const runs = await Promise.all(drafts.map((f, i) => runAsync('board.mjs', ['item', 'notes', 'w/A1', '--site', 'orch', '--heading', `Part ${i + 1}`, '--file', f], { KICKFLIP_RENDER_CHECK: 'off', KICKFLIP_LOCK_TIMEOUT_MS: 'Infinity' })));
  assert.deepEqual(runs.map((r) => r.code), [0, 0, 0, 0], runs.map((r) => r.err).join(''));
  const notes = fs.readFileSync(notesOf('A1'), 'utf8');
  for (const n of [1, 2, 3, 4]) assert.match(notes, new RegExp(`## Part ${n}\nLine ${n}\.\n`));
  assert.deepEqual(fs.readdirSync(at('waves', 'w')).filter((f) => !['wave.json', 'a1-notes.md'].includes(f)), []);
});

test("item notes resolves a prototype pick with a note, whose note is the build's guidance", async () => {
  await recordPrototype();
  write(path.join(home, 'picked.md'), 'Picked A.');
  const file = site('orch', 'data', 'owner.json');
  assert.equal((await addPrototypeQuestion('prototype-site.html?q=q1', { topic: 'item:w/A1' })).code, 0);
  addEvents({ id: 'answer-q1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A', note: 'Bigger' } });
  const r = await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Pick', '--file', path.join(home, 'picked.md'));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.trim().split('\n').slice(1), ['resolved: q1']);
  assert.equal(read(file).items[0].resolved, "Recorded in the task's notes");
  assert.equal((await board('question', 'confirm', 'q1', '--site', 'orch')).code, 2);
});

test('item notes resolves only answered questions', async () => {
  write(path.join(home, 'settled.md'), 'Settled.');
  const file = site('orch', 'data', 'owner.json');
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  const original = [on('answered'), on('open'), on('replied'), on('resolved', { resolved: 'Settled', resolved_at: '2026-10-24T00:00:00Z' }), question('declared', { topic: 'site' }), on('other-card', { topic: 'item:w/ENG-1' })];
  write(file, { topics: [{ id: 'site', title: 'Site' }], items: original });
  addEvents(...['answered', 'replied', 'resolved', 'declared', 'other-card'].map((id) =>
    ({ id: `answer-${id}`, ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id, choice: 'A' } })));
  assert.equal((await board('reply', 'answer-replied', '--site', 'orch', '--text', 'Acted on it.')).code, 0);
  const r = await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Grill', '--file', path.join(home, 'settled.md'));
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.trim().split('\n').slice(1), ['resolved: answered']);
  const items = read(file).items;
  assert.equal(items[0].resolved, "Recorded in the task's notes");
  assert.ok(Date.parse(items[0].resolved_at) <= Date.now());
  assert.deepEqual(items.slice(1), original.slice(1));
});

test("a reply, a build's start and a later builder start each resolve the answered questions they act on, leaving the rest", async () => {
  const on = (id, topic) => question(id, { topic });
  const answer = (id) => ({ id: `answer-${id}`, ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id, choice: 'A' } });
  // Ask e1 is card w/T-1, sorted discussing (a New card takes no reply), so a reply to it acts on that card's questions.
  const w = wave();
  w.items.push({ id: 'T-1', title: 'Asked', lane: 'todo', phase: 'discussing', from_ask: 'e1' });
  write(at('waves', 'w', 'wave.json'), w);
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [on('ask-q', 'item:w/T-1'), on('card-q', 'item:w/A1'), on('open-q', 'item:w/A1')] });
  addEvents(answer('ask-q'), answer('card-q'));
  const notes = () => Object.fromEntries(read(site('orch', 'data', 'owner.json')).items.map((q) => [q.id, q.resolved ?? null]));
  assert.match((await board('reply', 'e1', '--site', 'orch', '--text', 'Done.')).out, /^resolved: ask-q$/m);
  launched('orch', 'w/A1');
  const building = await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude');
  assert.equal(building.code, 0, building.err);
  assert.match(building.out, /^resolved: card-q$/m);
  assert.deepEqual(notes(), { 'ask-q': 'Acted on: replied', 'card-q': 'Acted on: build started', 'open-q': null });
  addEvents(answer('open-q'));
  assert.match((await board('builder', 'start', 'w/A1', '--site', 'orch')).out, /^resolved: open-q$/m);
  assert.equal(notes()['open-q'], 'Acted on: builder started');
});

test('item set --install records a device build with when it was built, takes only https or an iOS manifest link, and --clear-install removes it', async () => {
  const before = Date.now();
  const ios = 'itms-services://?action=download-manifest&url=https://mac.ts.net/orch/installs/w-A1/manifest.plist';
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--install', ios, '--install-sha', 'ABCDEF1234', '--install-label', 'Install beta')).code, 0);
  const { built_at, ...install } = read(at('waves', 'w', 'wave.json')).items[0].install;
  assert.deepEqual(install, { url: ios, label: 'Install beta', sha: 'abcdef1234' });
  assert.ok(Date.parse(built_at) >= before && Date.parse(built_at) <= Date.now());
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--install', 'https://mac.ts.net/audit/installs/audit-A1/app.apk')).code, 0);
  assert.deepEqual(Object.keys(read(site('audit', 'data', 'items.json')).items[0].install), ['url', 'built_at']);
  for (const [args, err] of [
    [['--install', 'http://mac.ts.net/app.apk'], /^--install takes an https:\/\/ or itms-services:\/\/ URL/],
    [['--install', 'javascript:alert(1)'], /^--install takes /],
    [['--install', 'itms-services://?action=download-manifest&url=http://x/manifest.plist'], /^--install: an itms-services/],
    [['--install', ios, '--install-sha', 'main'], /^--install-sha takes a commit sha/],
    [['--install-sha', 'abcdef1'], /^--install-sha and --install-label go with --install/],
    [['--install', ios, '--clear-install'], /^pass --install or --clear-install, not both/],
  ]) {
    const r = await board('item', 'set', 'w/A1', '--site', 'orch', ...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, err, args.join(' '));
  }
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].install.url, ios);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--clear-install')).code, 0);
  assert.equal('install' in read(at('waves', 'w', 'wave.json')).items[0], false);
});

// docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md
test('item set sets or clears a Parent and replaces Related to on both sides; item add --ask --parent refuses a missing Parent', async () => {
  const item = (id) => read(site('audit', 'data', 'items.json')).items.find((i) => i.id === id);
  assert.equal((await board('item', 'add', 'audit/ENG-7', '--phase', 'grilling', '--site', 'audit', '--parent', 'audit/A1', '--title', 'feat: tidy')).code, 0);
  const added = await board('item', 'set', 'audit/ENG-7', '--site', 'audit', '--parent', 'A1');
  assert.deepEqual([added.code, added.err], [0, '']);
  assert.deepEqual([item('ENG-7').parent, item('ENG-7').lane], ['audit/A1', 'todo']);
  for (const [args, err] of [
    [['item', 'add', 'audit', '--ask', 'feat: x', '--by', 'builder', '--parent', 'NOPE'], /^item file "audit" has no item "NOPE"/],
    [['item', 'set', 'audit/ENG-7', '--parent', 'ENG-7'], /^--parent: a task can't be its own Parent/],
    [['item', 'set', 'audit/A1', '--parent', 'ENG-7'], /^--parent: audit\/ENG-7 is a child of audit\/A1, so it can't be its Parent/],
    [['item', 'set', 'audit/A1', '--related', 'A1'], /^--related: a task can't be related to itself/],
  ]) {
    const r = await board(...args, '--site', 'audit');
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, err, args.join(' '));
  }
  assert.equal(item('X1'), undefined);
  const linked = await board('item', 'set', 'audit/A1', '--site', 'audit', '--related', 'ENG-7,audit/ENG-1');
  assert.deepEqual([linked.code, linked.out], [0, 'A1: related to ENG-7, audit/ENG-1\n']);
  assert.deepEqual(item('A1').related, ['audit/ENG-7', 'audit/ENG-1']);
  // Clearing ENG-7's Related to takes it off A1 too, since a link shows on both cards.
  assert.equal((await board('item', 'set', 'audit/ENG-7', '--site', 'audit', '--related', '')).code, 0);
  assert.deepEqual(item('A1').related, ['audit/ENG-1']);
  assert.equal((await board('item', 'set', 'audit/ENG-1', '--site', 'audit', '--related', '')).code, 0);
  assert.equal('related' in item('A1'), false);
  const cleared = await board('item', 'set', 'audit/ENG-7', '--site', 'audit', '--parent', '');
  assert.deepEqual([cleared.code, cleared.out, 'parent' in item('ENG-7')], [0, 'ENG-7: parent cleared\n', false]);
  assert.equal((await board('item', 'set', 'audit/ENG-7', '--site', 'audit', '--parent', 'audit/ENG-1')).out, 'ENG-7: parent audit/ENG-1\n');
});

// docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md
test('item set --relate adds links and --unrelate removes them on both sides, keeping the rest; neither goes with --related', async () => {
  const item = (id) => read(site('audit', 'data', 'items.json')).items.find((i) => i.id === id);
  for (const id of ['R1', 'R2', 'R3']) assert.equal((await board('item', 'add', `audit/${id}`, '--site', 'audit', '--parent', 'audit/A1', '--title', `feat: ${id.toLowerCase()}`, '--phase', 'grilling')).code, 0);
  assert.equal((await board('item', 'set', 'audit/A1', '--site', 'audit', '--related', 'R1')).code, 0);
  const added = await board('item', 'set', 'audit/A1', '--site', 'audit', '--relate', 'R2,audit/R1');
  assert.deepEqual([added.code, added.out], [0, 'A1: related to R2, audit/R1 added\n']);
  assert.deepEqual(item('A1').related, ['audit/R1', 'audit/R2']);
  // R3 stores its own link to A1; --unrelate takes it off R3 as well as A1's own list.
  assert.equal((await board('item', 'set', 'audit/R3', '--site', 'audit', '--relate', 'A1')).code, 0);
  const removed = await board('item', 'set', 'audit/A1', '--site', 'audit', '--unrelate', 'R1,R3');
  assert.deepEqual([removed.code, removed.out], [0, 'A1: unrelated from R1, R3\n']);
  assert.deepEqual([item('A1').related, 'related' in item('R3')], [['audit/R2'], false]);
  for (const [args, err] of [
    [['--relate', 'A1'], /^--relate: a task can't be related to itself/],
    [['--relate', 'NOPE'], /^item file "audit" has no item "NOPE"/],
    [['--relate', 'R1', '--related', 'R2'], /^pass --related, or --relate and --unrelate, not both/],
  ]) {
    const r = await board('item', 'set', 'audit/A1', '--site', 'audit', ...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, err, args.join(' '));
  }
  assert.deepEqual(item('A1').related, ['audit/R2']);
});

// docs/adr/2026-11-06-1700-a-boards-lessons-live-in-the-product.md
test("item add on a board refuses a card with no --phase, naming grilling and prototyping; --phase files it at once, linked with --relate, and --blocked blocks it as it is filed", async () => {
  const item = (id) => read(site('audit', 'data', 'items.json')).items.find((i) => i.id === id);
  const events = () => eventLog(site('audit')).filter((e) => e.kind === 'card-added');
  const before = events().length;
  const stateless = await board('item', 'add', 'audit/F1', '--site', 'audit', '--parent', 'audit/A1', '--title', 'feat: follow it up');
  assert.deepEqual([stateless.code, stateless.err, item('F1')], [1, 'item add files a task on a board: pass --phase discussing, grilling, prototyping or reading, or --blocked-until "<condition>"|<time> or --blocked-by to file it for later\n', undefined]);
  const filed = await board('item', 'add', 'audit/F1', '--site', 'audit', '--title', 'feat: follow it up', '--phase', 'grilling', '--parent', 'A1');
  assert.deepEqual([filed.code, filed.err], [0, '']);
  assert.deepEqual([item('F1').phase, 'unfiled' in item('F1'), item('F1').parent], ['grilling', false, 'audit/A1']);
  assert.deepEqual([item('F1').briefs?.map((b) => b.kind)], [['grill']], 'filed grilling, it owes the orchestrator its grill brief');
  const held = await board('item', 'add', 'audit/F2', '--site', 'audit', '--title', 'feat: filed', '--phase', 'prototyping', '--parent', 'A1', '--relate', 'F1', '--blocked-until', 'the API ships');
  assert.deepEqual([held.code, held.err, item('F2').phase, item('F2').blocked_until, item('F2').related], [0, '', 'prototyping', 'the API ships', ['audit/F1']]);
  assert.equal(events().length, before, 'a task filed with its state wakes nobody');
  // docs/adr/2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md: so does one added with no phase, for later.
  const thread = (id) => lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).map((m) => m.line).filter(Boolean);
  const later = await board('item', 'add', 'audit/F4', '--site', 'audit', '--parent', 'audit/A1', '--title', 'feat: later', '--blocked-by', 'F1');
  assert.deepEqual([later.code, later.err, item('F4').phase, item('F4').deps, item('F4').filed_held, thread('F4')], [0, '', 'backlog', ['F1'], undefined, []]);
  assert.equal((await board('item', 'set', 'audit/F4', '--site', 'audit', '--phase', 'grilling')).code, 0);
  assert.deepEqual([item('F4').phase, item('F4').briefs?.map((b) => b.kind)], ['grilling', ['grill']]);
  const bad = await board('item', 'add', 'audit/F3', '--site', 'audit', '--parent', 'audit/A1', '--title', 'feat: x', '--phase', 'done');
  assert.deepEqual([bad.code, /^--phase takes ready, discussing, grilling, prototyping or reading/.test(bad.err), item('F3')], [1, true, undefined]);
});

test('--parent works when an ancestor of the new Parent no longer exists', async () => {
  const file = site('audit', 'data', 'items.json');
  const data = read(file);
  data.items.push({ id: 'ORPHAN', title: 'Orphan', parent: 'audit/GONE' }, { id: 'KID', title: 'Kid', parent: 'audit/ORPHAN' }, { id: 'NEW', title: 'New' });
  write(file, data);
  const set = await board('item', 'set', 'audit/NEW', '--site', 'audit', '--parent', 'audit/KID');
  assert.deepEqual([set.code, set.err, set.out], [0, '', 'NEW: parent audit/KID\n']);
  const cycle = await board('item', 'set', 'audit/ORPHAN', '--site', 'audit', '--parent', 'audit/KID');
  assert.match(cycle.err, /^--parent: audit\/KID is a child of audit\/ORPHAN/);
});

test("closing a card resolves its answered questions, refuses while one has no answer, changing nothing, and force closes it anyway", async () => {
  await board('item', 'add', 'w/A2', '--phase', 'grilling', '--parent', 'w/A1', '--title', 'feat: two', '--site', 'orch');
  const on = (key) => ({ topic: `item:${key}` });
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'site', title: 'Site' }], items: [
    question('q1', on('w/A1')),
    question('q2', { ...on('w/A1'), resolved: 'Kept.', resolved_at: '2026-10-23T10:00:00Z' }),
    question('q3', { ...on('w/A1'), resolved: 'Old.', resolved_at: '2026-10-23T12:00:00Z' }),
    question('q4', { topic: 'site' }),
    question('q5', on('w/A2')), question('q6', on('w/A2')), question('q7', on('w/A2')),
    question('q8', on('w/ENG-1')), question('q9', on('w/ENG-1')),
  ] });
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), ['q1', 'q2', 'q3', 'q4', 'q5', 'q8'].map((id) =>
    JSON.stringify({ id: `a-${id}`, ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id, choice: 'A' } }) + '\n').join(''));
  const owner = () => Object.fromEntries(read(site('orch', 'data', 'owner.json')).items.map((q) => [q.id, q]));
  const notes = () => Object.fromEntries(Object.values(owner()).map((q) => [q.id, q.resolved ?? null]));

  const done = await closeTask('orch', 'w/A1', { text: 'Done.' });
  assert.equal(done.code, 0, done.err);
  assert.deepEqual(done.out.split('\n').filter((l) => l.startsWith('resolved')), ['resolved: q1', 'resolved: q2']);
  assert.deepEqual(notes(), { q1: 'Closed with the task', q2: 'Closed with the task', q3: 'Old.', q4: null, q5: null, q6: null, q7: null, q8: null, q9: null });
  assert.ok(owner().q2.resolved_at > '2026-10-23T11:00:00Z');

  const before = [fs.readFileSync(at('waves', 'w', 'wave.json'), 'utf8'), fs.readFileSync(site('orch', 'data', 'owner.json'), 'utf8')];
  const unchanged = () => assert.deepEqual([fs.readFileSync(at('waves', 'w', 'wave.json'), 'utf8'), fs.readFileSync(site('orch', 'data', 'owner.json'), 'utf8')], before);
  for (const [key, text, err] of [
    ['w/A2', 'Dropped.', /^close: w\/A2 has open questions q6, q7 with no answer yet; the owner's Done resolves them with the task/],
    ['w/ENG-1', 'Done.', /^close: w\/ENG-1 has an open question q9 with no answer yet; the owner's Done resolves it with the task/],
  ]) {
    const r = await closeTask('orch', key, { text });
    assert.equal(r.code, 1, key);
    assert.match(r.err, err, key);
    assert.equal(r.err.trim().split('\n').length, 1, key);
    unchanged();
  }

  assert.equal((await closeTask('orch', 'w/A2', { by: 'tap', text: 'Dropped.' })).code, 0);
  const forced = await closeTask('orch', 'w/ENG-1', { by: 'tap', text: 'Done.' });
  assert.equal(forced.code, 0, forced.err);
  assert.deepEqual(forced.out.split('\n').filter((l) => l.startsWith('resolved')), ['resolved: q8', 'resolved: q9']);
  const wave = read(at('waves', 'w', 'wave.json'));
  assert.deepEqual(['A2', 'ENG-1'].map((id) => wave.items.find((i) => i.id === id).lane), ['done', 'done']);
  assert.deepEqual(['q5', 'q6', 'q7', 'q8', 'q9'].map((id) => notes()[id]), Array(5).fill('Closed with the task'));
});

// docs/adr/2026-11-03-0237-an-in-progress-card-always-has-a-builder-line-or-a-next.md
test('a write that would leave a built card In Progress with nothing building and no Next is refused, naming --next, and writes nothing', async () => {
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'One' }, { id: 'A2', title: 'Two' }] });
  const items = () => read(at('waves', 'w', 'wave.json')).items;
  const main = at('waves', 'w', 'agents', 'A1.json');
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Opus builder')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A1', '--agent', 'bench', '--kind', 'bench')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A1', '--agent', 'bench')).code, 0);
  const refused = await board('builder', 'done', 'w/A1', '--site', 'orch');
  assert.deepEqual([refused.code, refused.err.trim()], [1, 'builder done closes w/A1\'s last open builder, which leaves it In Progress with no Next; pass --next "<what happens next>", or record a judgment call with builder call w/A1 or land']);
  assert.equal('done' in read(main), false);
  assert.equal((await board('builder', 'done', 'w/A1', '--site', 'orch', '--next', 'Land it')).code, 0);
  assert.deepEqual([typeof read(main).done, items()[0].next], ['string', 'Land it']);

  // Clearing the Next is allowed: the board's restart takes a card owing one (domain.mjs launchesDue's restart).
  for (const args of [['--clear-next'], ['--next', '']]) {
    assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', ...args)).code, 0, args.join(' '));
    assert.equal('next' in items()[0], false, args.join(' '));
    assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--next', 'Land it')).code, 0);
  }
  assert.equal(items()[0].next, 'Land it');
  // A handed-back card waits on the orchestrator's check, so it needs no Next of its own.
  assert.equal((await board('builder', 'start', 'w/A1', '--label', 'Opus builder')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A1', 'Kept the old header')).code, 0);
  assert.match((await board('builder', 'done', 'w/A1', '--site', 'orch', '--summary', 'Built it.')).out, /^handed back: Next "Verify the builder's judgment calls"$/m);
  assert.equal(typeof read(main).handed_back, 'string');
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--clear-next')).code, 0);
  assert.equal('next' in items()[0], false);

  // A card only grilled stays in Todo, a handed-back card reads Orchestrator review, and a held one isn't In Progress.
  assert.equal((await board('builder', 'start', 'w/A2', '--kind', 'grill')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A2', '--site', 'orch')).code, 0);
  assert.equal((await board('builder', 'start', 'w/A2')).code, 0);
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: items().map((it) => (it.id === 'A2' ? { ...it, held: true } : it)) });
  assert.equal((await board('builder', 'done', 'w/A2', '--site', 'orch')).code, 0, 'the owner blocked it');
  assert.equal((await board('builder', 'start', 'w/A2')).code, 0);
  assert.equal((await board('item', 'set', 'w/A2', '--site', 'orch', '--unblocked')).code, 0);
  assert.equal((await board('builder', 'call', 'w/A2', 'keep the header?', '--kind', 'question')).code, 0);
  assert.equal((await board('builder', 'done', 'w/A2', '--site', 'orch', '--summary', 'Built it.')).code, 0, 'handed back');
});

test('item set refuses to start a blocked item, and finishing a dep prints, threads and emits each unblocking once', async () => {
  write(at('waves', 'd', 'wave.json'), { items: [
    { id: 'A1', title: 'feat: one', lane: 'progress' },
    { id: 'A2', title: 'feat: two', phase: 'ready', deps: ['A1'] },
    { id: 'A3', title: 'feat: three', phase: 'ready', deps: ['A1', 'A2'] },
    { id: 'A4', title: 'feat: four', lane: 'done', deps: ['A1'] },
    { id: 'A5', title: 'feat: five', deps: ['d/A3'] },
  ] });
  const lanes = () => read(at('waves', 'd', 'wave.json')).items.map((it) => it.lane);
  const events = () => eventLog(site('orch')).filter((e) => e.kind === 'card-unblocked');
  for (const id of ['A2', 'A3']) launched('orch', `d/${id}`);
  const blocked = await board('builder', 'start', 'd/A3', '--site', 'orch', '--kind', 'claude');
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /d\/A1.*d\/A2|d\/A2.*d\/A1/);
  assert.deepEqual(lanes(), ['progress', undefined, undefined, 'done', undefined]);
  assert.equal(fs.existsSync(at('waves', 'd', 'agents', 'A3.json')), false);
  assert.deepEqual(events(), []);
  const done = await closeTask('orch', 'd/A1', { text: 'Done.' });
  assert.equal(done.code, 0);
  assert.deepEqual(done.out.split('\n').filter((l) => l.startsWith('unblocked')), ['unblocked: d/A2']);
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'd__A2.jsonl')).map(({ ts, ...m }) => m), [{ who: 'claude', kind: 'hub', line: 'unblocked-closed', text: 'Unblocked: A1 closed without merging', actor: { role: 'board' } }]);
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'd__A3.jsonl')), false);
  assert.deepEqual(events().map((e) => e.data), [{ key: 'd/A2' }]);
  assert.ok(events()[0].id);
  assert.ok(Date.parse(events()[0].ts));
  for (const again of ['Again.', 'Still done.']) {
    const repeated = await closeTask('orch', 'd/A1', { text: again });
    assert.equal(repeated.code, 0);
    assert.doesNotMatch(repeated.out, /unblocked:/);
  }
  assert.equal(events().length, 1);
  assert.equal(lines(site('orch', 'data', 'threads', 'd__A2.jsonl')).length, 1);
  assert.equal((await board('builder', 'start', 'd/A2', '--site', 'orch', '--kind', 'claude')).code, 0);
  assert.equal(lanes()[1], 'progress');
  const merged = await closeTask('orch', 'd/A2', { text: 'Merged.' });
  assert.deepEqual(merged.out.split('\n').filter((l) => l.startsWith('unblocked')), ['unblocked: d/A3']);
  assert.deepEqual(events().map((e) => e.data.key), ['d/A2', 'd/A3']);
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'd__A2.jsonl')).filter((m) => m.kind !== 'audit').map((m) => m.text), ['Unblocked: A1 closed without merging', 'Merged.']);
  const dropped = await closeTask('orch', 'd/A3', { text: 'Dropped: A5 covers it.' });
  assert.equal(dropped.code, 0);
  assert.match(dropped.out, /unblocked: d\/A5/);
  assert.equal(lines(site('orch', 'data', 'threads', 'd__A3.jsonl')).at(-1).text, 'Dropped: A5 covers it.');
  assert.deepEqual(events().map((e) => e.data.key), ['d/A2', 'd/A3', 'd/A5']);
  write(site('audit', 'data', 'items.json'), { items: [
    { id: 'A1', lane: 'progress' }, { id: 'A2', lane: 'review' },
    { id: 'A3', deps: ['A1', 'audit/A2'] },
  ] });
  assert.equal((await closeTask('audit', 'audit/A1', { text: 'Done.' })).code, 0);
  assert.equal(eventLogText(site('audit')), '');
  assert.equal((await closeTask('audit', 'audit/A2', { text: 'Merged.' })).code, 0);
  assert.deepEqual(eventLog(site('audit')).map((e) => [e.kind, e.data]), [['card-unblocked', { key: 'audit/A3' }]]);
});

test('a hand-back unblocks nothing, and closing a handed-back card unblocks as usual', async () => {
  write(at('waves', 'd', 'wave.json'), { items: [
    { id: 'A1', title: 'feat: one', lane: 'progress' },
    { id: 'A2', title: 'feat: two', phase: 'ready', deps: ['A1'] },
  ] });
  const unblocked = (r) => r.out.split('\n').filter((l) => l.startsWith('unblocked'));
  for (const id of ['A1', 'A2']) launched('orch', `d/${id}`);
  assert.equal((await board('builder', 'start', 'd/A1', '--site', 'orch', '--kind', 'claude')).code, 0);
  assert.equal((await board('builder', 'call', 'd/A1', 'Kept the old header', '--site', 'orch')).code, 0);
  const handedBack = await board('builder', 'done', 'd/A1', '--summary', 'Built it.', '--site', 'orch');
  assert.equal(handedBack.code, 0, handedBack.err);
  assert.match(handedBack.out, /^handed back: Next/m);
  assert.deepEqual(unblocked(handedBack), []);
  assert.equal(eventLog(site('orch')).some((e) => e.kind === 'card-unblocked'), false);
  assert.equal(typeof read(at('waves', 'd', 'agents', 'A1.json')).handed_back, 'string');
  assert.equal(read(at('waves', 'd', 'wave.json')).items[0].lane, 'progress');
  assert.equal((await board('builder', 'start', 'd/A2', '--site', 'orch', '--kind', 'claude')).code, 1);
  assert.deepEqual(unblocked(await closeTask('orch', 'd/A1', { text: 'Done.' })), ['unblocked: d/A2']);
});

// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: the owner's
// block holds what any block holds, so a dep's Done leaves an owner-blocked card blocked, and its --unblocked ends it.
test('an owner-blocked item stays blocked when its dep finishes, and never starts until --unblocked unblocks it', async () => {
  write(at('waves', 'd', 'wave.json'), { items: [
    { id: 'A1', title: 'feat: one', lane: 'progress' },
    { id: 'A2', title: 'feat: two', phase: 'ready', held: true, deps: ['A1'] },
    { id: 'A3', title: 'feat: three', phase: 'ready', held: true, deps: ['A1'] },
  ] });
  const start = (key) => { launched('orch', key); return board('builder', 'start', key, '--site', 'orch', '--kind', 'claude'); };
  const items = () => read(at('waves', 'd', 'wave.json')).items;
  const done = await closeTask('orch', 'd/A1', { text: 'Done.' });
  assert.deepEqual(done.out.split('\n').filter((l) => l.startsWith('unblocked')), []);
  const unblocked = () => eventLog(site('orch')).filter((e) => e.kind === 'card-unblocked').map((e) => e.data.key);
  assert.deepEqual(unblocked(), []);
  const refused = await start('d/A2');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /d\/A2 is blocked by the owner.*--unblocked/);
  assert.equal(items()[1].lane, undefined);
  assert.equal((await start('d/A3')).code, 1);
  const lifted = await board('item', 'set', 'd/A2', '--unblocked', '--site', 'orch');
  assert.equal(lifted.code, 0, lifted.err);
  assert.match(lifted.out, /unblocked: d\/A2/);
  assert.deepEqual(unblocked(), ['d/A2']);
  assert.equal((await board('item', 'set', 'd/A3', '--unblocked', '--site', 'orch')).code, 0);
  assert.deepEqual(items().map((it) => [it.lane, Boolean(it.held)]), [['done', false], [undefined, false], [undefined, false]]);
  assert.equal((await start('d/A2')).code, 0);
  assert.equal(items()[1].lane, 'progress');
});

// [A block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)
test('a bare --blocked is refused on item set, item add and item triage, each naming what to pass instead, and changes nothing', async () => {
  const file = site('audit', 'data', 'items.json');
  const before = fs.readFileSync(file, 'utf8');
  const gone = '--blocked is gone: a block says what ends it, so pass --blocked-by <task or PR>, or ';
  for (const [args, or] of /** @type {[string[], string][]} */ ([
    [['set', 'audit/A1'], '--blocked-until "<condition>" or a time'],
    [['add', 'audit', '--parent', 'audit/A1', '--title', 'feat: later', '--notes', 'x'], '--blocked-until "<condition>" or a time'],
    [['triage', 'audit/A1', '--title', 'feat: later', '--phase', 'discussing'], 'after this, item set --blocked-until "<condition>" or a time'],
  ])) {
    const refused = await board('item', ...args, '--site', 'audit', '--blocked');
    assert.equal(refused.code, 2, args[0]);
    assert.ok(refused.err.startsWith(gone + or), refused.err);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('--blocked-until takes a time, read as local time without an offset and stored as UTC, a block of its own and not the owner\'s; a past time is refused, any other words stay a condition, and "" clears it', async () => {
  write(at('waves', 'd', 'wave.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'ready' }] });
  const item = (id = 'A1') => read(at('waves', 'd', 'wave.json')).items.find((it) => it.id === id);
  const later = new Date(Date.now() + 2 * 86_400_000);
  const pad = (n) => String(n).padStart(2, '0');
  const local = `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}T09:00`;
  const nine = new Date(later.getFullYear(), later.getMonth(), later.getDate(), 9, 0).toISOString();
  assert.equal((await board('item', 'set', 'd/A1', '--blocked-until', local, '--site', 'orch')).code, 0);
  assert.deepEqual([item().blocked_until, item().held, item().pick_up_at], [nine, undefined, undefined]);
  launched('orch', 'd/A1');
  const refused = await board('builder', 'start', 'd/A1', '--site', 'orch', '--kind', 'claude');
  assert.equal(refused.code, 1);
  assert.match(refused.err, new RegExp(`d/A1 is blocked until ${nine}`));
  for (const bad of ['2020-01-01T09:00', '2026-13-45T09:00']) {
    const r = await board('item', 'set', 'd/A1', '--blocked-until', bad, '--site', 'orch');
    assert.equal(r.code, 1, bad);
    assert.match(r.err, /--blocked-until/);
  }
  assert.equal(item().blocked_until, nine, 'a refused time leaves the block as it was');
  assert.equal((await board('item', 'set', 'd/A1', '--blocked-until', later.toISOString(), '--site', 'orch')).code, 0);
  assert.equal(item().blocked_until, later.toISOString());
  assert.equal((await board('item', 'set', 'd/A1', '--blocked-until', 'Wed 9am', '--site', 'orch')).code, 0);
  assert.equal(item().blocked_until, 'Wed 9am', 'words that are no ISO time are a condition');
  assert.equal((await board('item', 'set', 'd/A1', '--blocked-until', '', '--site', 'orch')).code, 0);
  assert.equal(item().blocked_until, undefined);
  const gone = await board('item', 'set', 'd/A1', '--pick-up-at', local, '--site', 'orch');
  assert.equal(gone.code, 2, gone.err);
  assert.equal((await board('item', 'add', 'd/A2', '--parent', 'w/A1', '--title', 'feat: two', '--phase', 'discussing', '--text', 'Later.', '--notes', 'x', '--blocked-until', local, '--site', 'orch')).code, 0);
  assert.deepEqual([item('A2').blocked_until, item('A2').held], [nine, undefined]);
});

test('--blocked-until takes a date and time with a space as with a T, and a date alone as that day at 09:00, printing when the block ends; a past one is refused and a date among other words stays words', async () => {
  write(at('waves', 'd', 'wave.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'ready' }] });
  const item = (id = 'A1') => read(at('waves', 'd', 'wave.json')).items.find((it) => it.id === id);
  const later = new Date(Date.now() + 2 * 86_400_000);
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}`;
  const clock = (h, m) => new Date(later.getFullYear(), later.getMonth(), later.getDate(), h, m);
  const printed = (time) => time.toLocaleString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const set = (value) => board('item', 'set', 'd/A1', '--blocked-until', value, '--site', 'orch');

  const forms = /** @type {[string, Date][]} */ ([[`${day} 17:00`, clock(17, 0)], [`${day}  17:15`, clock(17, 15)], [day, clock(9, 0)], [` ${day} 17:30 `, clock(17, 30)], [`${day}T17:00`, clock(17, 0)]]);
  for (const [value, time] of forms) {
    const r = await set(value);
    assert.deepEqual([r.code, item().blocked_until], [0, time.toISOString()], `${value}: ${r.err}`);
    assert.ok(r.out.startsWith(`A1: blocked until ${printed(time)}\n`), r.out);
  }
  for (const past of ['2020-01-01 09:00', '2020-01-01']) {
    const r = await set(past);
    assert.equal(r.code, 1, past);
    assert.match(r.err, /has passed/);
  }
  assert.equal(item().blocked_until, clock(17, 0).toISOString(), 'a refused date leaves the block as it was');
  for (const words of [`the release after ${day} ships`, `${day} at 5pm`, `${day} 17:00, if CI is green`]) {
    const r = await set(words);
    assert.deepEqual([r.code, item().blocked_until], [0, words], words);
    assert.ok(r.out.startsWith(`A1: blocked until ${words}\n`), r.out);
  }

  const added = await board('item', 'add', 'd/A2', '--parent', 'w/A1', '--title', 'feat: two', '--phase', 'discussing', '--text', 'Later.', '--notes', 'x', '--blocked-until', day, '--site', 'orch');
  assert.deepEqual([added.code, item('A2').blocked_until], [0, clock(9, 0).toISOString()], added.err);
  assert.ok(added.out.startsWith(`A2 added as d/A2, blocked until ${printed(clock(9, 0))}\n`), added.out);
});

test("a build's start takes any answer to the card's prototypes, a pick or a note alone, and refuses while a prototype the owner asked for isn't drawn", async () => {
  const card = (id, url, extra = {}) => question(id, { topic: 'item:w/A1', ...(url ? { url: `${url}?q=${id}` } : {}), ...extra });
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'site', title: 'Site' }], items: [
    card('q1', 'prototype-old.html'), card('q2', 'prototype-old.html'), card('q3', ''), card('q4', 'prototype-old.html', { topic: 'site' }),
  ] });
  let n = 0;
  const answer = (id, choice, note) => addEvents({ id: `a${++n}`, ts: `2026-11-01T10:${String(n).padStart(2, '0')}:00Z`, kind: 'owner-answer', data: { id, ...(choice ? { choice } : {}), ...(note === undefined ? {} : { note }) } });
  launched('orch', 'w/A1');
  const start = (...extra) => board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude', ...extra);
  const lane = () => read(at('waves', 'w', 'wave.json')).items[0].lane;

  answer('q1', 'A', 'B, but with the moon on the left');
  answer('q3', null, 'Not this one');
  answer('q4', null, 'Nor this');
  answer('q2', null, 'Neither: try a darker moon');
  assert.equal((await start()).code, 0);
  assert.equal(lane(), 'progress');
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).filter((m) => m.kind !== 'audit'), [], 'the start writes only its records');

  // Back in Todo at Ready, unstarted, as a launch that failed leaves it.
  const back = read(at('waves', 'w', 'wave.json'));
  back.items[0].lane = 'todo';
  write(at('waves', 'w', 'wave.json'), back);
  readied('w/A1');
  fs.rmSync(at('waves', 'w', 'agents', 'A1.json'));
  const owner = read(site('orch', 'data', 'owner.json'));
  write(site('orch', 'data', 'owner.json'), { ...owner, items: [...owner.items, card('q5', 'prototype-old.html')] });
  addEvents({ id: 'r5', ts: '2026-11-01T11:00:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'q5', note: 'A darker moon', choice: null } });
  assert.match((await start()).err, /^w\/A1 reads prototyping, not ready, so no build starts on it/);
  assert.equal(lane(), 'todo');
  assert.equal((await start('--confirmed', 'try a darker moon')).code, 2);
});

// docs/adr/2026-11-07-0115-the-orchestrator-sorts-new-tasks-itself.md
test('intake handoff is gone: the orchestrator sorts new tasks itself', async () => {
  const r = await board('intake', 'handoff', 'e1', '--site', 'orch', '--text', 'Not sure which task it belongs to');
  assert.equal(r.code, 2, r.err);
  assert.equal(eventLog(site('orch')).some((e) => e.kind === 'intake-handoff'), false);
});

test('item relate-ask folds an ask into an item with one summary line, ask unfold and item set --from-ask move it back out', async () => {
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one' }] });
  const r = await board('item', 'relate-ask', 'e1', 'w/A1', '--summary', 'Asked to keep the header spacing', '--site', 'orch');
  assert.equal(r.code, 0);
  assert.deepEqual(read(site('orch', 'data', 'ask-links.json')), { links: { e1: 'w/A1' } });
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map(({ ts, ...m }) => m), [{ who: 'claude', text: 'Asked to keep the header spacing', actor: { role: 'orchestrator' } }]);
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'm1', ts: '2026-10-23T10:00:00Z', kind: 'item-message', data: { key: 'w/A1' } }) + '\n');
  assert.match((await board('item', 'relate-ask', 'm1', 'w/A1', '--summary', 'x', '--site', 'orch')).err, /no ask "m1"/);
  assert.match((await board('item', 'relate-ask', 'e1', 'w/A9', '--summary', 'x', '--site', 'orch')).err, /no item "A9"/);
  assert.equal((await board('ask', 'unfold', 'e1', '--site', 'orch')).code, 0);
  assert.deepEqual(read(site('orch', 'data', 'ask-links.json')), { links: {} });
  assert.match((await board('ask', 'unfold', 'e1', '--site', 'orch')).err, /ask "e1" is not folded into a task/);
  await board('item', 'relate-ask', 'e1', 'w/A1', '--summary', 'Back in', '--site', 'orch');
  const stateless = await board('item', 'set', 'w/A1', '--from-ask', 'e1', '--site', 'orch', '--text', 'Building it.');
  assert.deepEqual([stateless.code, stateless.err], [1, '--from-ask files a task, which reads New until it has a phase: pass --phase discussing, grilling, prototyping or reading, or --blocked-until "<condition>"|<time> or --blocked-by to file it for later\n']);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].from_ask, undefined);
  assert.equal((await board('item', 'set', 'w/A1', '--from-ask', 'e1', '--phase', 'grilling', '--site', 'orch', '--text', 'Building it.')).code, 0);
  assert.deepEqual([read(site('orch', 'data', 'ask-links.json')), read(at('waves', 'w', 'wave.json')).items[0].from_ask], [{ links: {} }, 'e1']);
  assert.equal(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1).text, 'Building it.');
  assert.match((await board('item', 'set', 'w/A1', '--from-ask', 'e1', '--phase', 'ready', '--site', 'orch')).err, /^--from-ask needs --text/);
});

// docs/adr/2026-11-09-2000-old-asks-migrate-into-cards-and-the-ask-only-records-retire.md
test('reply --title titles only the task an ask became, sorted by item triage, and item relate-ask takes no --title', async () => {
  const w = wave();
  w.items.push({ id: 'T-1', title: 'Header', lane: 'todo', phase: 'discussing', from_ask: 'e1' }, { id: 'T-2', title: 'and the footer', lane: 'todo', from_ask: 'e2' });
  write(at('waves', 'w', 'wave.json'), w);
  addEvents({ id: 'e2', ts: '2026-10-23T10:05:00Z', kind: 'ask', data: { text: 'and the footer' } },
    { id: 'm2', ts: '2026-10-23T10:07:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'on a task' } });
  assert.match((await board('reply', 'e1', '--site', 'orch', '--text', 'x', '--title', ' ')).err, /--title/);
  assert.equal((await board('reply', 'e1', '--site', 'orch', '--text', 'Done.', '--title', 'fix: header keeps its spacing')).code, 0);
  assert.equal(read(at('waves', 'w', 'wave.json')).items.find((i) => i.id === 'T-1').title, 'fix: header keeps its spacing');
  assert.deepEqual(await board('reply', 'm2', '--site', 'orch', '--text', 'x', '--title', 'feat: x'),
    { code: 1, out: '', err: 'reply --title titles the New or answered task an ask became; "m2" is not one\n' });
  assert.match((await board('item', 'relate-ask', 'e2', 'w/A1', '--summary', 'Footer too', '--title', 'Footer spacing', '--site', 'orch')).err, /--title/);
  const merged = await board('item', 'relate-ask', 'e2', 'w/A1', '--summary', 'Footer too', '--site', 'orch');
  assert.equal(merged.code, 0, merged.err);
  assert.equal(lines(site('orch', 'data', 'threads', 'ask__e2.jsonl')).at(-1).title, 'and the footer');
  assert.equal(fs.existsSync(site('orch', 'data', 'ask-titles.json')), false);
});

test("ask move sends a New ask to another board with the owner's latest text, its attachments and its edits' and where it came from, and leaves a line here linking there", async () => {
  boardsManifest();
  write(site('orch', 'data', 'uploads', '1700-shot.png'), 'png bytes');
  write(site('orch', 'data', 'uploads', '.meta', '1700-shot.png.json'), { name: 'shot.png', type: 'image/png', size: 9, at: '2026-10-23T09:00:00Z' });
  const shot = { name: 'shot.png', url: 'uploads/1700-shot.png', path: site('orch', 'data', 'uploads', '1700-shot.png'), type: 'image/png', size: 9 };
  write(site('orch', 'data', 'uploads', '1701-more.pdf'), 'pdf bytes');
  const more = { name: 'more.pdf', url: 'uploads/1701-more.pdf', path: site('orch', 'data', 'uploads', '1701-more.pdf'), type: 'application/pdf', size: 9 };
  addEvents({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Fix the audit header', files: [shot], request: 'grill', quick: true } },
    { id: 'e3', ts: '2026-10-23T11:05:00Z', kind: 'ask-edited', data: { id: 'e2', text: 'Fix the audit header spacing', files: [more] } });
  const r = await board('ask', 'move', 'e2', '--to', 'audit', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  const [moved, ...others] = eventLog(site('audit'));
  assert.equal(others.length, 0);
  const [file, edited] = moved.data.files;
  assert.deepEqual([edited.name, fs.readFileSync(site('audit', 'data', edited.url), 'utf8')], ['more.pdf', 'pdf bytes']);
  assert.deepEqual([moved.kind, moved.data.text, moved.data.from, file.name, file.type], ['ask', 'Fix the audit header spacing', { route: 'orch', title: 'Orch', id: 'e2' }, 'shot.png', 'image/png']);
  assert.deepEqual([moved.data.request, moved.data.quick], ['grill', true], 'its intent goes with it');
  assert.match(file.url, /^uploads\/\d+-shot\.png$/);
  assert.equal(file.path, site('audit', 'data', file.url));
  assert.equal(fs.readFileSync(site('audit', 'data', file.url), 'utf8'), 'png bytes');
  assert.equal(read(site('audit', 'data', 'uploads', '.meta', `${file.url.slice(8)}.json`)).name, 'shot.png');
  const link = `/audit/#selectedCard=ask%3A${moved.id}`;
  assert.match(r.out, new RegExp(`moved to ${link.replace(/[/#%]/g, '\\$&')}`));
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'ask__e2.jsonl')).map(({ ts, ...m }) => m), [{ who: 'claude', kind: 'hub', line: 'ask-moved', text: 'Moved to Audit', link, actor: { role: 'orchestrator' } }]);

  assert.match((await board('ask', 'move', 'e2', '--to', 'audit', '--site', 'orch')).err, /ask "e2" was already moved to \/audit/);
  assert.match((await board('item', 'set', 'w/A1', '--from-ask', 'e2', '--phase', 'ready', '--site', 'orch', '--text', 'On it.')).err, /ask "e2" was moved to \/audit/);
  assert.equal(eventLog(site('audit')).length, 1);
});

test('ask move refuses a route that is not another board, and an ask that is not New, changing nothing', async () => {
  boardsManifest();
  addEvents({ id: 'e4', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Folded' } }, { id: 'e5', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Deleted' } },
    { id: 'e6', ts: '2026-10-23T11:01:00Z', kind: 'ask-withdrawn', data: { id: 'e5' } }, { id: 'e7', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Talked' } },
    { id: 'm1', ts: '2026-10-23T11:00:00Z', kind: 'item-message', data: { key: 'w/A1', text: 'Not an ask' } });
  // e1's card is answered and e7's started, so neither moves.
  const w = wave();
  w.items.push({ id: 'T-1', title: 'Answered', lane: 'todo', phase: 'discussing', from_ask: 'e1' }, { id: 'T-2', title: 'Talked', lane: 'progress', next: 'Building', from_ask: 'e7' });
  write(at('waves', 'w', 'wave.json'), w);
  await board('item', 'relate-ask', 'e4', 'w/A1', '--summary', 'Folded in', '--site', 'orch');
  const refusals = [
    [['e7', '--to', 'nope'], /--to nope: no board at \/nope in the hub's manifest; the boards are orch, audit/],
    [['e7', '--to', 'notes'], /no board at \/notes/],
    [['e7', '--to', 'orch'], /--to orch: that is this board/],
    [['e7'], /ask move needs --to <route>/],
    [['m1', '--to', 'audit'], /no ask "m1"/],
    [['e1', '--to', 'audit'], /ask "e1" became w\/T-1, which has started or been answered/],
    [['e7', '--to', 'audit'], /ask "e7" became w\/T-2, which has started or been answered/],
    [['e4', '--to', 'audit'], /ask "e4" is folded into w\/A1; run ask unfold e4 first/],
    [['e5', '--to', 'audit'], /ask "e5" was deleted by the owner/],
  ];
  for (const [args, err] of refusals) {
    const r = await board('ask', 'move', ...args, '--site', 'orch');
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, err);
    assert.equal(r.err.trim().split('\n').length, 1);
  }
  assert.equal(eventLogText(site('audit')), '');
});

test('ask move drops the card an ask became when it has not started, and refuses one that has', async () => {
  boardsManifest();
  // A build's start runs from the board's session folder.
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo: scratchRepo() };
  write(at('kickflip', 'manifest.json'), manifest);
  addEvents({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Filed first' } }, { id: 'e3', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Started' } });
  await board('item', 'set', 'w/A1', '--from-ask', 'e2', '--phase', 'grilling', '--site', 'orch', '--text', 'Filed.');
  await board('item', 'add', 'w/A2', '--phase', 'grilling', '--parent', 'w/A1', '--title', 'feat: two', '--site', 'orch');
  await board('item', 'set', 'w/A2', '--from-ask', 'e3', '--phase', 'grilling', '--site', 'orch', '--text', 'Building it.');
  readied('w/A2');
  launched('orch', 'w/A2');
  const started = await board('builder', 'start', 'w/A2', '--site', 'orch', '--kind', 'claude');
  assert.equal(started.code, 0, started.err);
  assert.match((await board('ask', 'move', 'e3', '--to', 'audit', '--site', 'orch')).err, /ask "e3" became w\/A2, which has started or been answered/);
  const r = await board('ask', 'move', 'e2', '--to', 'audit', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^dropped: w\/A1$/m);
  assert.deepEqual(read(at('waves', 'w', 'wave.json')).items.filter((i) => i.id !== 'ENG-1').map((i) => [i.id, i.lane]), [['A2', 'progress']]);
  assert.deepEqual(eventLog(site('audit')).map((e) => e.data.text), ['Filed first']);
  assert.equal(lines(site('orch', 'data', 'threads', 'ask__e2.jsonl'))[0].text, 'Moved to Audit');
});

// docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md
test('handoff files a ticket on another board as a New task naming its source with the note, and leaves a grey Handed to line on the ticket, which stays open', async () => {
  boardsManifest();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: shared header', lane: 'todo', phase: 'discussing', plan: 'a1-notes.md' }] });
  write(at('waves', 'w', 'a1-notes.md'), '# feat: shared header\n');
  const r = await board('handoff', 'w/A1', '--to', 'audit', '--note', 'Audit owns the header now', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  const [handed, ...others] = eventLog(site('audit'));
  assert.equal(others.length, 0);
  assert.deepEqual([handed.kind, handed.data], ['ask', { text: 'feat: shared header\n\nNotes: /orch/notes.html?item=w%2FA1', from: { route: 'orch', title: 'Orch', key: 'w/A1', ref: 'A1' }, asked: { by: 'orchestrator', route: 'orch' }, note: 'Audit owns the header now' }]);
  // The new task is filed on the target as the handoff runs, so the line here names its ref.
  const made = read(site('audit', 'data', 'items.json')).items.find((i) => i.from_ask === handed.id);
  assert.equal(made.title, 'feat: shared header');
  const link = `/audit/#selectedCard=${encodeURIComponent(`audit/${made.id}`)}`;
  assert.match(r.out, new RegExp(`handed to ${link.replace(/[/#%]/g, '\\$&')}`));
  assert.deepEqual(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map(({ ts, ...m }) => m), [{ who: 'claude', kind: 'hub', line: 'handed-to', text: 'Handed to {ref1}', refs: [{ type: 'task', route: 'audit', key: `audit/${made.id}`, ref: made.id, board: 'Audit' }], actor: { role: 'orchestrator' } }]);
  assert.deepEqual(read(at('waves', 'w', 'wave.json')).items.map((i) => [i.id, i.lane]), [['A1', 'todo']]);
});

test('a handoff leaves the ticket open with only its Handed to line, and handoff --done is refused as an unknown flag', async () => {
  boardsManifest();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'fix: footer', lane: 'todo', phase: 'discussing' }] });
  assert.notEqual((await board('handoff', 'w/A1', '--to', 'audit', '--done', '--site', 'orch')).code, 0);
  assert.equal(eventLogText(site('audit')), '');
  const r = await board('handoff', 'w/A1', '--to', 'audit', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  const [handed] = eventLog(site('audit'));
  assert.deepEqual(handed.data, { text: 'fix: footer', from: { route: 'orch', title: 'Orch', key: 'w/A1', ref: 'A1' }, asked: { by: 'orchestrator', route: 'orch' } });
  const item = read(at('waves', 'w', 'wave.json')).items[0];
  assert.equal(item.lane, 'todo');
  const thread = lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
  assert.deepEqual(thread.map((m) => m.line), ['handed-to']);
  assert.match(fillRefs(thread[0].text, thread[0].refs), /^Handed to Audit T-\d+$/);
});

test('handoff of a New ask, by its event id or by its card, moves it as ask move does, with the note', async () => {
  boardsManifest();
  addEvents({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Fix the audit header' } }, { id: 'e3', ts: '2026-10-23T11:01:00Z', kind: 'ask', data: { text: 'Fix the audit footer' } });
  await board('item', 'set', 'w/A1', '--from-ask', 'e3', '--phase', 'grilling', '--site', 'orch', '--text', 'Filed.');
  const byId = await board('handoff', 'e2', '--to', 'audit', '--note', 'Theirs', '--site', 'orch');
  assert.equal(byId.code, 0, byId.err);
  const byCard = await board('handoff', 'w/A1', '--to', 'audit', '--site', 'orch');
  assert.equal(byCard.code, 0, byCard.err);
  assert.match(byCard.out, /^dropped: w\/A1$/m);
  assert.deepEqual(eventLog(site('audit')).map((e) => e.data), [
    { text: 'Fix the audit header', from: { route: 'orch', title: 'Orch', id: 'e2' }, note: 'Theirs' },
    { text: 'Fix the audit footer', from: { route: 'orch', title: 'Orch', id: 'e3' } },
  ]);
  assert.deepEqual(['e2', 'e3'].map((id) => lines(site('orch', 'data', 'threads', `ask__${id}.jsonl`)).at(-1).line), ['ask-moved', 'ask-moved']);
  assert.match((await board('handoff', 'w/A9', '--to', 'audit', '--site', 'orch')).err, /no item "A9"/);
  assert.match((await board('handoff', 'e2', '--site', 'orch')).err, /handoff needs --to <route>/);
});

test("moving a session's handoff keeps it an external session's, and item thread prints its author by name", async () => {
  boardsManifest();
  addEvents({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Fix the audit header', routed: { reason: 'checkout fix named this board', via: 'handoff', by: 'checkout fix', at: '2026-10-23T11:00:00Z' } } });
  await board('item', 'set', 'w/A1', '--from-ask', 'e2', '--phase', 'grilling', '--site', 'orch', '--text', 'Filed.');
  const said = await board('item', 'thread', 'w/A1', '--site', 'orch');
  assert.match(said.out, /^\S+ External session · checkout fix: Fix the audit header$/m);
  assert.doesNotMatch(said.out, /love[^:]*: Fix the audit header/);
  const r = await board('ask', 'move', 'e2', '--to', 'audit', '--site', 'orch');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(eventLog(site('audit'))[0].data.routed, { via: 'handoff', by: 'checkout fix' });
});

test('moving an ask the orchestrator filed keeps it the orchestrator\'s, from this board; an owner\'s ask stays the owner\'s', async () => {
  boardsManifest();
  addEvents({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'Filed by me', asked: { by: 'orchestrator', from: 'w/A1', ref: 'A1' } } }, { id: 'e3', ts: '2026-10-23T11:01:00Z', kind: 'ask', data: { text: 'Owner words' } });
  for (const id of ['e2', 'e3']) assert.equal((await board('handoff', id, '--to', 'audit', '--site', 'orch')).code, 0);
  assert.deepEqual(eventLog(site('audit')).map((e) => e.data.asked), [{ by: 'orchestrator', route: 'orch' }, undefined]);
});

test('item set --from-ask on a card that came from another ask refuses and points to relate-ask; the same ask again stays fine', async () => {
  addEvents({ id: 'e2', ts: '2026-10-23T11:00:00Z', kind: 'ask', data: { text: 'A second ask' } });
  assert.equal((await board('item', 'set', 'w/A1', '--from-ask', 'e1', '--phase', 'grilling', '--site', 'orch', '--text', 'On it.')).code, 0);
  const r = await board('item', 'set', 'w/A1', '--from-ask', 'e2', '--phase', 'grilling', '--site', 'orch', '--text', 'Also this.');
  assert.equal(r.code, 1);
  assert.match(r.err, /w\/A1 came from ask "e1".*item relate-ask e2 w\/A1 --summary/);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].from_ask, 'e1');
  assert.equal((await board('item', 'set', 'w/A1', '--from-ask', 'e1', '--phase', 'grilling', '--site', 'orch', '--text', 'Again.')).code, 0);
});

test('a card records when its lane last changed, and only then', async () => {
  launched('orch', 'w/A1');
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude')).code, 0);
  const first = read(at('waves', 'w', 'wave.json')).items[0].lane_at;
  assert.ok(Date.parse(first));
  await board('item', 'set', 'w/A1', '--next', 'Later', '--site', 'orch');
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane_at, first);
  await closeTask('orch', 'w/A1', { text: 'Done.' });
  const closed = read(at('waves', 'w', 'wave.json')).items[0];
  assert.ok(closed.lane_at > first);
  assert.equal(closed.closed_at, closed.lane_at);
});

// docs/adr/2026-11-14-1200-waves-are-dropped-deps-and-related-carry-order-and-grouping.md
test('there is no wave command, no wave:<slug> dep or split target, and no wave, item-file or board topic for questions', async () => {
  const file = site('audit', 'data', 'items.json');
  write(file, { title: 'W', items: [{ id: 'A1', title: 'One' }, { id: 'A2', title: 'Two' }] });
  for (const sub of ['create', 'add', 'set', 'remove', 'finish']) assert.match((await board('--site', 'audit', 'wave', sub, 'mon')).err, /^unknown command "wave /, sub);
  assert.notEqual((await board('--site', 'audit', 'item', 'set', 'audit/A2', '--blocked-by', 'wave:mon')).code, 0);
  assert.equal(read(file).items[1].deps, undefined);
  assert.notEqual((await closeTask('audit', 'audit/A1', { by: 'split', splitInto: 'wave:mon' })).code, 0);
  assert.equal(read(file).items[0].lane, undefined);
  const q = path.join(home, 'q.json');
  // docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'plan', title: 'Plan' }], items: [] });
  for (const [route, topic] of [['audit', 'wave:mon'], ['orch', 'file:w'], ['orch', 'plan']]) {
    write(q, question('t1', { topic }));
    assert.equal((await board('--site', route, 'question', 'add', '--file', q)).err, `question t1.topic "${topic}" is not a task's; every question sits on a task: item:<file>/<id>\n`, topic);
  }
  assert.match((await board('--site', 'orch', 'topic', 'add', 'plan', '--title', 'Plan')).err, /^unknown command "topic /);
});


// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: past Todo the
// owner's block holds what any block holds, so only a close clears it.
test('a close clears the owner\'s block and pick-up time; a hand-back or a PR keeps it', async () => {
  const nine = new Date(Date.now() + 864e5).toISOString();
  write(at('waves', 'd', 'wave.json'), { items: ['A1', 'A2', 'A3', 'A4', 'A5'].map((id) => ({ id, title: id, held: true, pick_up_at: nine })) });
  const items = () => read(at('waves', 'd', 'wave.json')).items;
  assert.equal((await closeTask('orch', 'd/A1', { text: 'Dropped.' })).code, 0);
  // A builder still open on the held card hands it back.
  write(at('waves', 'd', 'agents', 'A2.json'), { label: 'Builder', kind: 'claude', started: new Date().toISOString() });
  assert.equal((await board('builder', 'call', 'd/A2', 'Kept the old header', '--site', 'orch')).code, 0);
  assert.match((await board('builder', 'done', 'd/A2', '--summary', 'Built it.', '--site', 'orch')).out, /^handed back: Next/m);
  assert.equal((await board('item', 'set', 'd/A3', '--pr', '7', '--site', 'orch')).code, 0);
  assert.equal((await closeTask('orch', 'd/A4', { text: 'Done.' })).code, 0);
  assert.deepEqual(items().map((it) => [it.held, it.pick_up_at]), [[undefined, undefined], [true, nine], [true, nine], [undefined, undefined], [true, nine]]);
});

test("a Next set while the card has an open question clears once its questions are all acted on, and any Next clears once a build starts", async () => {
  const item = (id) => read(at('waves', 'w', 'wave.json')).items.find((it) => it.id === id);
  const ownerFile = site('orch', 'data', 'owner.json');
  const ok = async (...args) => { const r = await board(...args, '--site', 'orch'); assert.equal(r.code, 0, r.err); return r; };
  await ok('item', 'set', 'w/ENG-1', '--next', 'Merge when CI is green');
  for (const key of ['w/ENG-1', 'w/A1']) launched('orch', key);
  await ok('builder', 'start', 'w/ENG-1', '--kind', 'claude');
  assert.deepEqual([item('ENG-1').next, item('ENG-1').next_on_questions], [undefined, undefined]);

  write(ownerFile, { topics: [], items: [question('pick', { topic: 'item:w/A1' })] });
  await ok('builder', 'start', 'w/A1', '--kind', 'claude');
  await ok('builder', 'done', 'w/A1', '--next', 'Owner picks a tagline on #1');
  assert.equal(item('A1').next_on_questions, true);
  addEvents({ id: 'answer-pick', ts: new Date().toISOString(), kind: 'owner-answer', data: { id: 'pick', choice: 'A' } });
  assert.equal(item('A1').next, 'Owner picks a tagline on #1');
  await ok('question', 'resolve', 'pick', '--note', 'Took A');
  assert.deepEqual([item('A1').next, item('A1').next_on_questions], [undefined, undefined]);

  write(ownerFile, { ...read(ownerFile), items: [...read(ownerFile).items, question('tone', { topic: 'item:w/A1' })] });
  await ok('item', 'set', 'w/A1', '--next', 'Owner picks a tone');
  await ok('builder', 'start', 'w/A1', '--agent', 'grill', '--kind', 'grill');
  assert.equal(item('A1').next, 'Owner picks a tone');
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--kind', 'claude');
  assert.deepEqual([item('A1').next, item('A1').next_on_questions], [undefined, undefined]);
});

test('closing a done card with a message on it succeeds', async () => {
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'One', lane: 'done', lane_at: '2026-10-23T10:00:00Z', closed_at: '2026-10-23T10:00:00Z' }] });
  assert.equal((await closeTask('orch', 'w/A1', { text: 'Still done.' })).code, 0);
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'm1', ts: new Date(Date.now() + 1000).toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' } }) + '\n');
  assert.equal((await closeTask('orch', 'w/A1', { text: 'Answered.' })).code, 0);
});

test('item set --done is refused as an unknown flag, and closes nothing', async () => {
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'One' }] });
  const r = await board('item', 'set', 'w/A1', '--done', '--text', 'x', '--site', 'orch');
  assert.notEqual(r.code, 0);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].lane, undefined);
});

// docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md
test('item set blocks a card until a condition with a reason, refuses its start while it holds, and clearing it threads and emits card-unblocked once', async () => {
  write(at('waves', 'd', 'wave.json'), { items: [
    { id: 'A1', title: 'feat: one', lane: 'progress' },
    { id: 'A2', title: 'feat: two', phase: 'ready' },
    { id: 'A3', title: 'feat: three', deps: ['A1'] },
  ] });
  const item = (id) => read(at('waves', 'd', 'wave.json')).items.find((i) => i.id === id);
  const events = () => eventLog(site('orch')).filter((e) => e.kind === 'card-unblocked');
  const thread = (id) => (fs.existsSync(site('orch', 'data', 'threads', `d__${id}.jsonl`)) ? lines(site('orch', 'data', 'threads', `d__${id}.jsonl`)) : []).map((m) => m.text);

  const lonely = await board('item', 'set', 'd/A2', '--site', 'orch', '--block-reason', 'why');
  assert.equal(lonely.code, 1);
  assert.match(lonely.err, /--block-reason goes with a block: --blocked-by or --blocked-until/);
  assert.equal((await board('item', 'set', 'd/A2', '--site', 'orch', '--blocked-until', 'the CI run on main is green', '--block-reason', 'the suite is red on main')).code, 0);
  assert.deepEqual([item('A2').blocked_until, item('A2').block_reason], ['the CI run on main is green', 'the suite is red on main']);
  launched('orch', 'd/A2');
  const start = await board('builder', 'start', 'd/A2', '--site', 'orch', '--kind', 'claude');
  assert.equal(start.code, 1);
  assert.match(start.err, /d\/A2 is blocked until the CI run on main is green; start it once that holds and the block is cleared with --blocked-until ""/);

  // A dep finishing leaves a card its condition still blocks blocked: no unblocking.
  assert.equal((await board('item', 'set', 'd/A3', '--site', 'orch', '--blocked-until', 'the API is deployed')).code, 0);
  assert.doesNotMatch((await closeTask('orch', 'd/A1', { text: 'Done.' })).out, /unblocked/);
  assert.deepEqual(events(), []);

  const cleared = await board('item', 'set', 'd/A2', '--site', 'orch', '--blocked-until', '');
  assert.equal(cleared.code, 0);
  assert.match(cleared.out, /^unblocked: d\/A2$/m);
  assert.deepEqual([item('A2').blocked_until, item('A2').block_reason], [undefined, undefined], 'the reason goes with the block');
  assert.deepEqual(thread('A2'), ['Unblocked: the CI run on main is green']);
  assert.deepEqual(events().map((e) => e.data), [{ key: 'd/A2' }]);
  assert.equal((await board('item', 'set', 'd/A2', '--site', 'orch', '--blocked-until', '')).code, 0);
  assert.equal(events().length, 1, 'clearing nothing emits nothing');

  // A reason rides a dep block too, and goes when the deps are cleared.
  assert.equal((await board('item', 'set', 'd/A2', '--site', 'orch', '--blocked-by', 'A3', '--block-reason', 'shares the send bar')).code, 0);
  assert.deepEqual([item('A2').deps, item('A2').block_reason], [['A3'], 'shares the send bar']);
  assert.equal((await board('item', 'set', 'd/A2', '--site', 'orch', '--blocked-by', '')).code, 0);
  assert.equal(item('A2').block_reason, undefined);
  // docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md
  assert.equal(events().length, 2, 'clearing deps by hand ends the block too');
  assert.equal(thread('A2').at(-1), 'Unblocked: no task blocks it now');
});

const autoCloseOn = () => write(site('audit', 'board.json'), { ...read(site('audit', 'board.json')), auto_close: true });

test('a split moves every open card waiting on the card onto the cards it split into, with a line in each thread, and writes the Split into line', async () => {
  autoCloseOn();
  const file = site('audit', 'data', 'items.json');
  write(file, { title: 'W', items: [
    { id: 'A1', title: 'Big' }, { id: 'N1', title: 'Part one', parent: 'A1' }, { id: 'N2', title: 'Part two', parent: 'A1' },
    { id: 'B1', title: 'Waiter', deps: ['A1', 'B3'] }, { id: 'B2', title: 'Closed', lane: 'done', deps: ['A1'] }, { id: 'B3', title: 'Other' },
    { id: 'C1', title: 'Second big' }, { id: 'C2', title: 'C waiter', deps: ['audit/C1'] }, { id: 'M1', title: 'Part' },
  ] });
  const b = (...args) => board('--site', 'audit', ...args);
  const deps = () => Object.fromEntries(read(file).items.map((it) => [it.id, it.deps || []]));

  assert.notEqual((await closeTask('audit', 'audit/A1', { by: 'split', splitInto: 'N9' })).code, 0);
  assert.match((await closeTask('audit', 'audit/A1', { by: 'split', splitInto: 'A1,N1' })).err, /audit\/A1 can't be split into itself/);
  assert.equal(read(file).items[0].lane, undefined);

  const split = await closeTask('audit', 'audit/A1', { by: 'split', splitInto: 'N1,N2' });
  assert.equal(split.code, 0, split.err);
  assert.doesNotMatch(split.out, /unblocked/);
  assert.equal(read(file).items[0].lane, 'done');
  assert.deepEqual(deps().B1, ['B3', 'N1', 'N2']);
  assert.deepEqual(deps().B2, ['A1']);
  const splitLine = (id) => lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).find((m) => m.text?.startsWith('Split into')).text;
  assert.equal(splitLine('A1'), 'Split into N1, N2');
  assert.deepEqual(lines(site('audit', 'data', 'threads', 'audit__B1.jsonl')).map(({ ts, ...m }) => m), [{ who: 'claude', kind: 'hub', line: 'split-moved', text: 'Split: A1 became N1, N2, so it waits on those now', actor: { role: 'board' } }]);

  assert.match((await closeTask('audit', 'audit/A1', { by: 'split', splitInto: 'N1,N2' })).err, /A1 is already Done/);

  // Into cards by key, stored as bare ids in the waiting card's own item file.
  const keys = await closeTask('audit', 'audit/C1', { by: 'split', splitInto: 'M1,audit/N2' });
  assert.equal(keys.code, 0, keys.err);
  assert.deepEqual(deps().C2, ['M1', 'N2']);
  assert.equal(splitLine('C1'), 'Split into M1, N2');
  assert.equal(lines(site('audit', 'data', 'threads', 'audit__C2.jsonl')).at(-1).text, 'Split: C1 became M1, N2, so it waits on those now');
});

test('a split refuses when a card waiting on it is one of the tasks it splits into', async () => {
  autoCloseOn();
  const file = site('audit', 'data', 'items.json');
  write(file, { title: 'W', items: [{ id: 'A1', title: 'Big' }, { id: 'N1', title: 'Part', deps: ['A1'] }, { id: 'N2', title: 'Part two' }] });
  const r = await closeTask('audit', 'audit/A1', { by: 'split', splitInto: 'N1,N2' });
  assert.match(r.err, /audit\/N1 waits on audit\/A1 and is one of the tasks it splits into, so it would wait on itself/);
  assert.equal(read(file).items[0].lane, undefined);
});

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md
test("an orchestrator command on a card records when it acted on it, which ends the card's working; a builder's progress line doesn't", async () => {
  const acted = () => { try { return read(site('orch', 'data', 'acted-on.json')).cards; } catch { return {}; } };
  const before = new Date().toISOString();
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--dir', home)).code, 0);
  assert.equal((await board('builder', 'progress', 'w/A1', 'Reading', '--phase', 'reading', '--site', 'orch', '--dir', home)).code, 0);
  assert.equal(acted()['w/A1'], undefined, 'a builder command is not the orchestrator acting');
  write(path.join(home, 'acted.md'), 'Settled.');
  assert.equal((await board('item', 'notes', 'w/A1', '--site', 'orch', '--heading', 'Build notes', '--file', path.join(home, 'acted.md'))).code, 0);
  assert.ok(acted()['w/A1'] >= before, 'a notes write acts on the card');
});
