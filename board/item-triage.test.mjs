// docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md: item triage is the
// orchestrator's first move on a new task, from what it knows of the board, and the intake wait names the cards the
// task likely relates to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startAsk } from './ask-tap.mjs';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { relatedCandidates } from './likeness.mjs';
import { board, home, site, read, write, lines, STARTED, ticketCli } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const auditEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
const ask = (id, text = 'Fix the header\nIt jumps on scroll', data = {}) => ({ id, ts: '2026-11-15T07:00:00Z', kind: 'ask', data: { text, ...data } });
// Files the ask as the board server does the one it just wrote, whose Start it checked.
async function fileAsk(id) {
  process.env.HOME = home;
  const store = await import('./store.mjs');
  return store.fileAsk(audit(), id, lines(audit('data', 'events.jsonl')).find((e) => e.id === id));
}
const item = (id) => read(audit('data', 'items.json')).items.find((i) => i.id === id);
const messages = (id) => (!fs.existsSync(audit('data', 'threads', `audit__${id}.jsonl`)) ? [] : lines(audit('data', 'threads', `audit__${id}.jsonl`))).filter((m) => !m.kind && !m.command).map((m) => m.text);

test('item triage sorts a New task in one call: its title, phase, links and ticket, and and nothing in its thread', async () => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  const r = await board('item', 'triage', key, '--title', 'fix(board): the header jumps on scroll', '--phase', 'discussing', '--relate', 'A1', '--blocked-by', 'ENG-1', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /T-1: triaged discussing/);
  const t = item('T-1');
  assert.deepEqual([t.title, t.phase, t.related, t.deps, t.triaged.phase], ['fix(board): the header jumps on scroll', 'backlog', ['audit/A1'], ['ENG-1'], 'backlog']);
  assert.ok(t.sorted_at, 'the New strip reads it ingested');
  assert.deepEqual(messages('T-1'), [], 'the owner\'s message is alone in the thread');
  assert.match((await board('item', 'triage', key, '--title', 'fix: x', '--phase', 'discussing', '--text', 'hello', '--site', 'audit')).err, /sorted/);
  // Sorted, it reads as a task, and nothing waits on its intake.
  const b = buildBoard({ now: Date.parse('2026-11-15T07:01:00Z'), events: [ask('a1')], files: [{ slug: 'audit', agents: {}, itemFile: read(audit('data', 'items.json')) }], prs: {}, owner: {} });
  const card = b.items.find((i) => i.key === key);
  assert.deepEqual([Boolean(card.isNew), card.phase], [false, 'backlog']);
  assert.equal(orchestratorWaits(b).some((w) => w.kind === 'intake'), false);
  // A sorted task has nothing left to triage.
  assert.match((await board('item', 'triage', key, '--title', 'fix: x', '--phase', 'discussing', '--site', 'audit')).err, /audit\/T-1 is sorted \(backlog\)/);
});

test('item triage needs a title and a phase it can give, and --fold-into goes alone', async () => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  assert.match((await board('item', 'triage', key, '--phase', 'discussing', '--site', 'audit')).err, /needs --title/);
  assert.match((await board('item', 'triage', key, '--title', 'fix: x', '--site', 'audit')).err, /needs --title/);
  assert.match((await board('item', 'triage', key, '--title', 'fix: x', '--phase', 'ready', '--site', 'audit')).err, /--phase takes discussing; ready follows the investigation/);
  assert.match((await board('item', 'triage', key, '--fold-into', 'audit/A1', '--phase', 'discussing', '--site', 'audit')).err, /--fold-into .* takes only --text/);
  assert.deepEqual([item('T-1').phase, fs.existsSync(audit('data', 'threads', 'audit__T-1.jsonl'))], [undefined, false], 'a refusal writes nothing');
});

// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
test('a phase that names an agent is refused by triage, set and add, which say to write its brief instead', async () => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  for (const [phase, kind] of [['grilling', 'grill'], ['prototyping', 'prototype'], ['reading', 'reader']]) {
    const says = (of) => `--phase takes no ${phase}: a task's briefs and agents say who it is with. Pass --phase discussing, then write its brief with item brief ${of} --kind ${kind} --file <draft.md>\n`;
    const tries = {
      triage: [key, await board('item', 'triage', key, '--title', 'fix: x', '--summary', 'It jumps.', '--phase', phase, '--site', 'audit')],
      set: ['audit/A1', await board('item', 'set', 'audit/A1', '--phase', phase, '--site', 'audit')],
      add: ['<task>', await board('item', 'add', 'audit', '--title', 'fix: x', '--parent', 'audit/A1', '--notes', 'N.', '--phase', phase, '--site', 'audit')],
    };
    for (const [command, [of, r]] of Object.entries(tries)) assert.deepEqual([r.code, r.err], [1, says(of)], `${command} ${phase}`);
  }
  assert.deepEqual([item('T-1').phase, item('T-2')], [undefined, undefined], 'a refusal writes nothing');
});

test('item triage --phase visual is refused, and discussing leaves the task to arrive', async () => {
  auditEvents(ask('a1'), ask('a2', 'Try a darker header'));
  const k1 = await fileAsk('a1');
  const k2 = await fileAsk('a2');
  assert.equal((await board('item', 'triage', k1, '--title', 'feat(board): sketch the header', '--phase', 'visual', '--site', 'audit')).code, 1);
  assert.deepEqual([item('T-1').phase, messages('T-1')], [undefined, []]);
  assert.equal((await board('item', 'triage', k2, '--title', 'feat(board): a darker header', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.deepEqual([item('T-2').phase, messages('T-2')], ['backlog', []]);
});

test('item triage --parent --split sets the Parent and copies its gates', async () => {
  const items = read(audit('data', 'items.json'));
  items.items.find((i) => i.id === 'A1').gates = { prototype: 'Option B' };
  write(audit('data', 'items.json'), items);
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  assert.equal((await board('item', 'triage', key, '--title', 'feat(board): the header half', '--phase', 'discussing', '--parent', 'A1', '--split', '--site', 'audit')).code, 0);
  assert.deepEqual([item('T-1').parent, item('T-1').gates], ['audit/A1', { prototype: 'Option B' }]);
  assert.deepEqual(messages('T-1'), []);
});

test("an onboarding ask's task keeps which onboarding task it is through its triage", async () => {
  auditEvents(ask('a1', 'chore(kickflip): test script for App', { asked: { by: 'onboarding' }, onboarding: 'test' }));
  const key = await fileAsk('a1');
  assert.equal(item('T-1').onboarding, 'test');
  assert.equal((await board('item', 'triage', key, '--title', 'test(board): run the suite', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.deepEqual([item('T-1').onboarding, item('T-1').type], ['test', 'test']);
});

test('item triage --no-ticket marks a task to get none', async () => {
  auditEvents(ask('a1', 'chore(kickflip): change a setting'));
  const key = await fileAsk('a1');
  assert.equal((await board('item', 'triage', key, '--title', 'chore(kickflip): change a setting', '--phase', 'discussing', '--no-ticket', '--site', 'audit')).code, 0);
  assert.equal(item('T-1').no_ticket, true);
});

test('item triage --fold-into merges a duplicate New task into the other task, with a line on both', async () => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  const r = await board('item', 'triage', key, '--fold-into', 'audit/A1', '--text', 'same as the header work', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal(item('T-1'), undefined);
  assert.deepEqual(read(audit('data', 'ask-links.json')), { links: { a1: 'audit/A1' } });
  assert.deepEqual(lines(audit('data', 'threads', 'ask__a1.jsonl')).map((m) => [m.line, m.into]), [['card-merged', 'audit/A1']]);
  assert.deepEqual(messages('A1'), ['Triaged: folded in T-1 "Fix the header"; same as the header work']);
  assert.equal(lines(audit('data', 'threads', 'audit__A1.jsonl')).find((m) => m.text.startsWith('Triaged:')).triaged, true);
});

// docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: the owner's Start on a New task is one path to
// staging, kept through triage, and the orchestrator then judges it as any staged task, at any size.
const thread = (id) => (!fs.existsSync(audit('data', 'threads', `audit__${id}.jsonl`)) ? [] : lines(audit('data', 'threads', `audit__${id}.jsonl`)));
test("item triage on a Quick build ask refuses any phase but staging, and lands it staging with the owner's Start kept", async () => {
  auditEvents(ask('a1', 'Pin the header', { quick: true }));
  const key = await fileAsk('a1');
  for (const phase of ['discussing', 'grilling', 'prototyping', 'ready']) {
    const r = await board('item', 'triage', key, '--title', 'fix(board): pin the header', '--phase', phase, '--site', 'audit');
    assert.equal(r.code, 1, phase);
    assert.equal(r.err, `${key} came with the owner's Start, which stages it: run item triage ${key} --title "<type>(<scope>): <summary>" --summary "<your understanding of the task>" with its links and no --phase, then judge it as any staged task: item set ${key} --phase ready --text "<what you checked>", or --phase discussing --text "<why>", then a grill's or prototype's brief\n`, phase);
  }
  assert.deepEqual([item('T-1').phase, thread('T-1')], [undefined, []], 'a refusal writes nothing');
  const r = await board('item', 'triage', key, '--title', 'fix(board): pin the header', '--relate', 'A1', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /T-1: triaged staging/);
  const t = item('T-1');
  assert.deepEqual([t.title, t.phase, t.related, t.triaged.phase], ['fix(board): pin the header', 'staging', ['audit/A1'], 'staging']);
  assert.ok(t.staged_at && t.sorted_at);
  // It owes the staging wait, the judgment any staged task gets, not the investigate wait of a triaged discussion.
  const b = buildBoard({ now: Date.now(), events: [ask('a1', 'Pin the header', { quick: true })], files: [{ slug: 'audit', agents: {}, itemFile: read(audit('data', 'items.json')) }], threads: { 'audit/T-1': thread('T-1') }, prs: {}, owner: {} });
  assert.deepEqual(orchestratorWaits(b).filter((w) => w.key === key).map((w) => w.kind), ['staging']);
  assert.deepEqual(thread('T-1').map((m) => [m.command, m.text]), [['staged', 'Marked as staged'], ['related', 'Related to']]);
  // Staged, it goes ready on the orchestrator's judgment at any size, as any staged task does.
  const notes = path.join(home, 'n.md');
  fs.writeFileSync(notes, 'Pin the header with position sticky.');
  assert.equal((await board('item', 'notes', key, '--heading', 'Scope', '--file', notes, '--site', 'audit')).code, 0);
  const ready = await board('item', 'set', key, '--phase', 'ready', '--size', 'large', '--text', 'No other task covers it.', '--site', 'audit');
  assert.deepEqual([ready.code, ready.err], [0, '']);
  assert.equal(item('T-1').phase, 'ready');
});

test('item triage takes --phase staging on a Quick build ask, and a Start on its New card stages it the same way; a Slack ask and a Discuss ask take a phase as before', async () => {
  const routed = { reason: 'the header is this board', via: 'slack', by: 'Ann', at: '2026-11-15T06:59:00Z', slack: { channel: 'D1', thread_ts: '1.1', ts: '1.1' } };
  auditEvents(ask('a1', 'Pin the header', { quick: true }), ask('a2', 'Pin the footer'), { id: 'i2', ts: '2026-11-15T07:01:00Z', kind: 'item-message', data: { key: 'ask:a2', text: '', intent: 'build' } },
    ask('a3', 'Ann: @kickflip pin the sidebar', { routed }), { id: 'i3', ts: '2026-11-15T07:01:00Z', kind: 'item-message', data: { key: 'ask:a3', text: '', intent: 'build' } }, ask('a4', 'Pin the nav'));
  const [k1, k2, k3, k4] = [await fileAsk('a1'), await fileAsk('a2'), await fileAsk('a3'), await fileAsk('a4')];
  for (const id of ['a2', 'a3']) await startAsk(audit(), `ask:${id}`);
  assert.equal((await board('item', 'triage', k1, '--title', 'fix(board): pin the header', '--phase', 'staging', '--site', 'audit')).code, 0);
  assert.match((await board('item', 'triage', k2, '--title', 'fix(board): pin the footer', '--phase', 'discussing', '--site', 'audit')).err, /came with the owner's Start, which stages it/);
  assert.equal((await board('item', 'triage', k2, '--title', 'fix(board): pin the footer', '--site', 'audit')).code, 0);
  assert.deepEqual([item('T-1').phase, item('T-2').phase], ['staging', 'staging']);
  // docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md: a Slack ask discusses first.
  assert.match((await board('item', 'triage', k3, '--title', 'fix(board): pin the sidebar', '--site', 'audit')).err, /needs --title .* and --phase/);
  assert.equal((await board('item', 'triage', k3, '--title', 'fix(board): pin the sidebar', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.match((await board('item', 'triage', k4, '--title', 'fix(board): pin the nav', '--phase', 'staging', '--site', 'audit')).err, /--phase takes discussing;/);
  assert.deepEqual([item('T-3').phase, item('T-4').phase], ['backlog', undefined]);
});

const card = (key, title, extra = {}) => ({ kind: 'work', key, title, lane: 'todo', ...extra });
// [The board lists the older tasks a new one may replace, at filing and each night](../docs/adr/2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md)
test('the related candidates are the open cards most like the new one, by title and by the words each was filed with, at most ten', () => {
  const it = card('w/T-9', 'Fix the header jumping on scroll');
  const items = [
    it,
    card('w/T-1', 'feat(board): the header stays pinned on scroll'),
    card('w/T-2', 'fix(hub): avatar colours'),
    card('w/T-3', 'fix(board): headers jump while scrolling', { lane: 'done' }),
    card('w/T-4', 'fix(board): a header that jumps on scroll'),
    card('w/T-5', 'fix(board): the header jumps on scroll', { unsorted: true }),
    card('w/T-6', 'fix(board): sticky top bar'),
  ];
  assert.deepEqual(relatedCandidates(items, it).map((c) => c.key), ['w/T-4', 'w/T-1']);
  const filed = (words, working = '') => `# T\n\n## Original task\n${words}\n\n## Orchestrator triage\n\n## Working notes\n${working}\n`;
  const notes = { 'w/T-6': filed('The header jumping on every scroll is annoying'), 'w/T-2': filed('Pick a palette', 'The header jumping on scroll') };
  assert.deepEqual(relatedCandidates(items, it, notes).map((c) => c.key).sort(), ['w/T-1', 'w/T-4', 'w/T-6'], "a title that shares nothing is found by its description, never by its working notes");
  const child = (triage) => `# T\n\n## Original task\nFrom w/T-0: chore: publish the changelog\n\n## Orchestrator triage\n${triage}\n\n## Working notes\n`;
  const siblings = [card('w/T-7', 'perf(hub): cache avatars'), card('w/T-8', 'docs: a new guide')];
  assert.deepEqual(relatedCandidates(siblings, siblings[0], { 'w/T-7': child('Pictures download twice'), 'w/T-8': child('Explain setup') }), [], 'the parent both quote makes neither like the other');
  const many = Array.from({ length: 12 }, (_, n) => card(`w/M${n}`, `the header jumps ${n}`));
  assert.equal(relatedCandidates([it, ...many], it).length, 10);
});

test("a New task's intake wait asks for item triage first, then investigation, and names its likely related cards", () => {
  const b = buildBoard({
    now: Date.parse('2026-11-15T07:01:00Z'), events: [ask('a1')], prs: {}, owner: {},
    files: [{ slug: 'w', agents: {}, itemFile: { items: [
      { id: 'T-1', title: 'Fix the header jumping on scroll', created: '2026-11-15T07:00:01Z', lane: 'todo', from_ask: 'a1' },
      { id: 'T-2', title: 'feat(board): the header stays pinned on scroll', lane: 'todo', phase: 'discussing' },
    ] } }],
  });
  const wait = orchestratorWaits(b).find((w) => w.kind === 'intake');
  assert.equal(wait.key, 'w/T-1');
  assert.match(wait.next, /^Triage the new task first, from what you know of the board, reading no code: item triage w\/T-1 --title "<type>\(<scope>\): <summary>" --phase discussing .*--fold-into <task> for a duplicate\. On a board whose repo isn't kickflip's own, [^.]* takes --no-ticket\. Then investigate/);
  assert.match(wait.next, /Likely related \(check them, don't hunt\): w\/T-2 "feat\(board\): the header stays pinned on scroll"\. Fold w\/T-1 into an unstarted one of the same feature or fix, or one it makes unnecessary into w\/T-1: read both, move what is worth keeping with item notes, then item replace <dropped> --with <kept> --text "<why>"\. Else say why w\/T-1 stands alone\.$/);
});

test("a New task's intake wait carries the ask's whole text in place of a title", () => {
  const text = 'Fix the header\nIt jumps on scroll\n\nAlso prototype a pinned variant';
  const b = buildBoard({
    now: Date.parse('2026-11-15T07:01:00Z'), events: [ask('a1', text)], prs: {}, owner: {},
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'T-1', title: 'Fix the header', created: '2026-11-15T07:00:01Z', lane: 'todo', from_ask: 'a1' }] } }],
  });
  assert.equal(orchestratorWaits(b).find((w) => w.kind === 'intake').title, text);
});

test("a Quick build ask's intake wait asks for item triage with no phase, which stages it, then the staged task's checks", () => {
  const b = buildBoard({
    now: Date.parse('2026-11-15T07:01:00Z'), events: [ask('a1', 'Pin the header', { quick: true })], prs: {}, owner: {},
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'T-1', title: 'Pin the header', created: '2026-11-15T07:00:01Z', lane: 'todo', from_ask: 'a1', ...STARTED }] } }],
  });
  const wait = orchestratorWaits(b).find((w) => w.kind === 'intake');
  assert.match(wait.next, /^Triage the new task first, from what you know of the board, reading no code: the owner tapped Start, so item triage w\/T-1 --title "<type>\(<scope>\): <summary>" --summary "<your understanding of the task>" \[--relate <keys>\] \[--parent <key>\] \[--blocked-by <keys>\] \[--ticket <id>\] stages it, taking no --phase\. On a board whose repo isn't kickflip's own, [^.]* takes --no-ticket\. Then judge it as any staged task: item notes, then the checks a staged task gets \(check that no open or merged task/);
  assert.match(wait.next, /\), then item set w\/T-1 --phase ready --text "<what you checked>" at any size, or --phase discussing --text "<why>", then a grill's or prototype's brief \(item_brief\)\. Where something goes wrong and why isn't confirmed, send a reader first: [^.]*\.$/);
  assert.doesNotMatch(wait.next, /--phase discussing --summary/);
});

const investigate = (key = 'audit/T-1') => {
  process.env.HOME = home;
  const b = buildBoard({ now: Date.now(), events: [ask('a1')], files: [{ slug: 'audit', agents: {}, itemFile: read(audit('data', 'items.json')) }], threads: { 'audit/T-1': fs.existsSync(audit('data', 'threads', 'audit__T-1.jsonl')) ? lines(audit('data', 'threads', 'audit__T-1.jsonl')) : [] }, prs: {}, owner: {} });
  return orchestratorWaits(b).find((w) => w.kind === 'investigate' && w.key === key);
};
const triage = async (phase = 'discussing') => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  assert.equal((await board('item', 'triage', key, '--title', 'fix(board): the header jumps on scroll', '--phase', phase, '--site', 'audit')).code, 0);
  return key;
};

// docs/adr/2026-11-15-1030-a-triaged-task-owes-an-investigate-wait-until-its-notes-are-written.md
test('a triaged task owes an investigate wait that item notes ends', async () => {
  const key = await triage();
  const { next } = investigate(key);
  assert.match(next, /^Investigate audit\/T-1: write its notes \(item notes\), then reply; a build or fix reply opens with how you'd solve it\./);
  // docs/adr/2026-12-23-0132-a-reader-is-optional-for-a-new-task-and-a-build-reply-opens-with-its-solution.md
  assert.match(next, /If reading would help you take it in .*, you may first send a reader \(item_brief audit\/T-1 --kind reader, --model sonnet suggested\); none when what you know is enough\.$/);
  const notes = path.join(home, 'n.md');
  fs.writeFileSync(notes, 'The header is sticky.');
  assert.equal((await board('item', 'notes', key, '--heading', 'Scope', '--file', notes, '--site', 'audit')).code, 0);
  assert.equal(investigate(key), undefined);
});

test("a reply in the thread ends the investigate wait, the triage's own line does not", async () => {
  const key = await triage();
  assert.ok(investigate(key));
  const said = { ts: new Date().toISOString(), who: 'claude', text: 'Folded in T-9.' };
  const thread = audit('data', 'threads', 'audit__T-1.jsonl');
  write(thread, `${JSON.stringify({ ...said, triaged: true })}\n`);
  assert.ok(investigate(key), 'a line marked triaged is no reply');
  write(thread, `${JSON.stringify({ ...said, text: 'Triaged: it is the sticky header.' })}\n`);
  assert.equal(investigate(key), undefined, 'a reply is one whatever its words');
  fs.rmSync(thread);
  assert.equal((await board('reply', key, '--site', 'audit', '--text', 'It is the sticky header.')).code, 0);
  assert.equal(investigate(key), undefined);
});

test('a fold owes no investigate wait, and a task sorted past its triage phase owes none', async () => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  assert.equal((await board('item', 'triage', key, '--fold-into', 'audit/A1', '--site', 'audit')).code, 0);
  assert.equal(investigate(key), undefined);
  auditEvents(ask('a2'));
  const k2 = await fileAsk('a2');
  assert.equal((await board('item', 'triage', k2, '--title', 'fix(board): x y', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.ok(investigate(k2));
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Which phones?');
  assert.equal((await board('item', 'brief', k2, '--kind', 'grill', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal(investigate(k2), undefined);
});

// docs/adr/2026-11-16-2000-an-ask-places-every-issue-it-names.md: on a GitHub board an ask naming an issue of its repo
// is triaged only once the issue is the card's ticket or held by a task the card links.
async function githubBoard(t) {
  const world = await ticketCli(t);
  await world.saveBoardSettings(audit(), { tickets: { source: 'github' } });
  const file = audit('data', 'items.json');
  write(file, { ...read(file), repo: 'o/audit', items: [...read(file).items, { id: 'GH-43', ticket: '#43', title: 'fix: the other', lane: 'todo', phase: 'discussing' }] });
  return world;
}

test('item triage refuses an ask naming an issue it does not place, and takes it as --ticket or through a link to the task holding it', async (t) => {
  const { cli, err, item: stored } = await githubBoard(t);
  auditEvents(
    ask('a1', 'https://github.com/o/audit/issues/674'),
    ask('a2', 'See GH-43, which this extends'),
    ask('a3', 'Like "#99, said by someone", and https://github.com/other/repo/issues/5'),
    ask('a4', 'Is #674 and #675 the same?'),
  );
  const [k1, k2, k3, k4] = [await fileAsk('a1'), await fileAsk('a2'), await fileAsk('a3'), await fileAsk('a4')];
  const triage = (key, ...more) => cli('item', 'triage', key, '--title', 'fix(board): x y', '--phase', 'discussing', ...more);
  assert.equal(await triage(k1), 1);
  assert.match(err.at(-1), /the ask names issue #674 without placing it: if it is the ask's direct topic, add --ticket 674 so the owner's Done closes it; otherwise link the task that holds it as --relate, --parent or --blocked-by/);
  assert.equal(stored('T-1').phase, undefined);
  assert.equal(await triage(k1, '--ticket', '#674'), 0);
  assert.equal(stored('T-1').ticket, '#674');
  // A link to the card holding the issue places it; another repo's issue and quoted words name nothing here.
  assert.equal(await triage(k2), 1);
  assert.match(err.at(-1), /names issue #43 without placing it/);
  assert.equal(await triage(k2, '--relate', 'GH-43'), 0);
  assert.equal(await triage(k3), 0);
  // Of several issues, placing one leaves the rest.
  assert.equal(await triage(k4, '--ticket', '674'), 1);
  assert.match(err.at(-1), /names issue #675 without placing it/);
});

test('a PR is never an issue: a /pull/<n> URL and a #N the GitHub state knows as a PR need no placing', async (t) => {
  const { cli } = await githubBoard(t);
  write(path.join(home, '.claude', 'kickflip', 'github-state.json'), { prs: { 'o/audit#899': { state: 'OPEN' }, 'other/repo#7': { state: 'OPEN' } } });
  auditEvents(ask('a1', 'Review https://github.com/o/audit/pull/899 and #899, GH-899'), ask('a2', 'Is #7 the one?'));
  const [k1, k2] = [await fileAsk('a1'), await fileAsk('a2')];
  const triage = (key) => cli('item', 'triage', key, '--title', 'fix(board): x y', '--phase', 'discussing');
  assert.equal(await triage(k1), 0);
  // Another repo's PR number is no PR of this one, so #7 is an issue here.
  assert.equal(await triage(k2), 1);
});

test('item add --ask refuses words naming an issue no linked task holds', async (t) => {
  const { cli, err } = await githubBoard(t);
  const issue = (id) => ['--ref', JSON.stringify({ type: 'issue', project: 'o/audit', id })];
  const builders = ['--by', 'builder', '--parent', 'GH-43'];
  assert.equal(await cli('item', 'add', 'audit', '--ask', 'Follow up on {ref1} and {ref2}', ...issue(43), ...issue(50), ...builders), 1);
  assert.match(err.at(-1), /the request names issue #50 without placing it: link the task that holds it as --relate, --parent or --blocked-by/);
  assert.equal(await cli('item', 'add', 'audit', '--ask', 'Follow up on {ref1}', ...issue(43), ...builders), 0);
  // A number of six digits is a colour, and names no issue.
  assert.equal(await cli('item', 'add', 'audit', '--ask', 'Tint it #232323', ...builders), 0);
  assert.equal(await cli('item', 'add', 'audit', '--ask', 'Follow up on #43', ...builders), 1);
  assert.match(err.at(-1), /pass #43 as --ref/);
});

test('item triage --text is refused unless it folds, and the refusal writes nothing', async () => {
  auditEvents(ask('a1'));
  const key = await fileAsk('a1');
  assert.match((await board('item', 'triage', key, '--title', 'fix: x', '--phase', 'discussing', '--text', 'hello', '--site', 'audit')).err, /--text goes only with --fold-into/);
  assert.deepEqual([item('T-1').phase, fs.existsSync(audit('data', 'threads', 'audit__T-1.jsonl'))], [undefined, false]);
});
