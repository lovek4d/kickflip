// docs/adr/2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ticketCli, site, write, read, lines } from './board-fixture.mjs';
import { closeCard } from './close.mjs';
import { serverWork } from './server-work.mjs';
import { issueEdit, issueEditRun, issueEdits } from '../shared/fake-gh.mjs';

test("a card's failed ticket close is kept and retried by the hub's poll until it goes through, saying nothing more while it fails", async (t) => {
  const { saveBoardSettings, ghAnswers, cli } = await ticketCli(t);
  const { runTicketRetries } = await import('../hub/ticket-retry.mjs');
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const waveFile = site('audit', 'data', 'items.json');
  write(waveFile, { ...read(waveFile), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'add', 'audit/R1', '--phase', 'discussing', '--text', 'First.', '--relate', 'audit/A1', '--title', 'feat: R1', '--ticket', '#60'), 0);
  const calls = [];
  let down = true;
  const run = async (cmd, argv) => {
    calls.push(argv);
    if (down && issueEdit(argv)) return { status: 1, stderr: 'TLS handshake timeout' };
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'love\n' : argv[1] === 'view' ? JSON.stringify(ghAnswers.view) : '' };
  };
  const item = () => read(waveFile).items.find((it) => it.id === 'R1');
  const thread = () => lines(site('audit', 'data', 'threads', 'audit__R1.jsonl')).filter((m) => /^ticket-/.test(m.line ?? ''));
  await closeCard(site('audit'), 'audit/R1', 'tap', { text: 'Done.' }, { run });
  assert.equal(item().ticket_retry, 'done');
  assert.deepEqual(thread().map((m) => m.line), ['ticket-failed']);
  const board = () => ({ route: 'audit', dir: site('audit'), files: [{ slug: 'audit', itemFile: read(waveFile) }] });
  const failed = [];
  await runTicketRetries([board()], failed, { run });
  assert.equal(item().ticket_retry, 'done', 'still failing, so kept');
  assert.equal(thread().length, 1, 'no second failure line');
  down = false;
  await runTicketRetries([board()], failed, { run });
  assert.equal(item().ticket_retry, undefined);
  assert.deepEqual(thread().map((m) => m.line), ['ticket-failed', 'ticket-closed']);
  assert.equal(issueEdits(calls).length, 3);
  const before = calls.length;
  await runTicketRetries([board()], failed, { run });
  assert.equal(calls.length, before, 'a card with its move done is not tried again');
  assert.deepEqual(failed, []);
});

// docs/adr/2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md
test("a close killed inside its ticket's close is Done, with the rest of the close written, and the hub's poll closes the ticket", async (t) => {
  const { saveBoardSettings, ghAnswers, cli } = await ticketCli(t);
  const { runTicketRetries } = await import('../hub/ticket-retry.mjs');
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const waveFile = site('audit', 'data', 'items.json');
  write(waveFile, { ...read(waveFile), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'add', 'audit/R1', '--phase', 'discussing', '--text', 'First.', '--relate', 'audit/A1', '--title', 'feat: R1', '--ticket', '#60'), 0);
  assert.equal(await cli('item', 'set', 'audit/A1', '--blocked-by', 'R1'), 0);
  const record = site('audit', 'data', 'agents', 'R1.json');
  write(record, { kind: 'claude', started: '2026-11-01T10:00:00.000Z' });
  const item = () => read(waveFile).items.find((it) => it.id === 'R1');
  const thread = (id) => lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).map((m) => m.line);
  const answer = async (cmd, argv) => issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'love\n' : argv[1] === 'view' ? JSON.stringify(ghAnswers.view) : '' };
  // GitHub never answers the close, as for a process killed inside it.
  let closing;
  const reached = new Promise((resolve) => { closing = resolve; });
  const hung = (cmd, argv) => (issueEdit(argv) ? new Promise(() => closing()) : answer(cmd, argv));
  closeCard(site('audit'), 'audit/R1', 'tap', { text: 'Done.' }, { run: hung });
  await reached;
  assert.deepEqual([item().lane, item().ticket_retry, typeof read(record).done], ['done', 'done', 'string']);
  assert.ok(thread('A1').includes('unblocked-closed'), 'its dependents are freed');
  // The killed process's claim on the move goes with it.
  fs.rmSync(site('audit', 'data', 'ticket-moves'), { recursive: true });
  const failed = [];
  await runTicketRetries([{ route: 'audit', dir: site('audit'), files: [{ slug: 'audit', itemFile: read(waveFile) }] }], failed, { run: answer });
  assert.deepEqual([failed, item().ticket_retry, thread('R1').filter((l) => l?.startsWith('ticket-'))], [[], undefined, ['ticket-closed']]);
});

// docs/adr/2027-01-01-1700-done-and-reopen-answer-before-the-ticket-moves.md
test("a server's request answers while GitHub hangs, one try at a time, and the ticket closes after", async (t) => {
  const { saveBoardSettings, ghAnswers, cli } = await ticketCli(t);
  const { runTicketRetries } = await import('../hub/ticket-retry.mjs');
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const waveFile = site('audit', 'data', 'items.json');
  write(waveFile, { ...read(waveFile), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'add', 'audit/R1', '--phase', 'discussing', '--text', 'First.', '--relate', 'audit/A1', '--title', 'feat: R1', '--ticket', '#60'), 0);
  const calls = [];
  let answerClose;
  const closed = new Promise((resolve) => { answerClose = resolve; });
  const run = async (cmd, argv) => {
    calls.push(argv);
    if (issueEdit(argv)) await closed;
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'love\n' : argv[1] === 'view' ? JSON.stringify(ghAnswers.view) : '' };
  };
  const item = () => read(waveFile).items.find((it) => it.id === 'R1');
  const thread = () => lines(site('audit', 'data', 'threads', 'audit__R1.jsonl')).map((m) => m.line).filter((l) => l?.startsWith('ticket-'));
  const work = serverWork();
  await work.request({ method: 'POST', url: '/_claude/send' }, {}, () => closeCard(site('audit'), 'audit/R1', 'tap', { text: 'Done.' }, { run }));
  assert.deepEqual([item().lane, item().ticket_retry, thread()], ['done', 'done', []]);
  await runTicketRetries([{ route: 'audit', dir: site('audit'), files: [{ slug: 'audit', itemFile: read(waveFile) }] }], [], { run });
  answerClose();
  await work.settled();
  assert.deepEqual([item().ticket_retry, thread(), issueEdits(calls).length], [undefined, ['ticket-closed'], 1]);
});
