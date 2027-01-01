// docs/adr/2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketCli, site, write, read, lines } from './board-fixture.mjs';
import { closeCard } from './close.mjs';
import { serverWork } from './server-work.mjs';
import { issueEdit, issueEditRun, issueEdits } from '../shared/fake-gh.mjs';
import { fillRefs } from '../shared/refs.mjs';

const waveFile = () => site('audit', 'data', 'items.json');
const item = (id) => read(waveFile()).items.find((it) => it.id === id);
const thread = (id) => lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).filter((m) => /^(ticket-|issue-)/.test(m.line ?? '')).map((m) => fillRefs(m.text, m.refs));
const board = () => ({ kind: 'file', route: 'audit', dir: site('audit'), tickets: { source: 'github' }, files: [{ slug: 'audit', itemFile: read(waveFile()) }] });

// A board on GitHub whose card R1 holds issue #60, assigned to assignee, the fake gh keeping the issue's state.
async function githubCard(t, { assignee = 'love' } = {}) {
  const { saveBoardSettings, ghAnswers, cli, err } = await ticketCli(t);
  const { recordOwnerTap } = await import('./cards.mjs');
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  write(waveFile(), { ...read(waveFile()), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'add', 'audit/R1', '--phase', 'discussing', '--text', 'First.', '--relate', 'audit/A1', '--title', 'feat: R1', '--ticket', '#60'), 0, err.join('\n'));
  // Built, so its reopen takes it to In Review.
  write(waveFile(), { ...read(waveFile()), items: read(waveFile()).items.map((it) => (it.id === 'R1' ? { ...it, branch: 'me/r1' } : it)) });
  const gh = { state: 'OPEN', assignee, down: false, calls: [] };
  const run = async (cmd, argv) => {
    gh.calls.push(argv);
    const edit = issueEdit(argv)?.[0];
    if (edit === 'reopen' && gh.down) return { status: 1, stderr: 'TLS handshake timeout' };
    if (edit) gh.state = edit === 'reopen' ? 'OPEN' : 'CLOSED';
    const edited = issueEditRun(argv);
    if (edited) return edited;
    if (argv[0] === 'api') return { status: 0, stdout: 'love\n' };
    return { status: 0, stdout: JSON.stringify({ state: gh.state, assignees: [{ login: gh.assignee }] }) };
  };
  const close = () => closeCard(site('audit'), 'audit/R1', 'tap', { text: 'Done.' }, { run });
  const reopen = () => recordOwnerTap(site('audit'), 'card-reopen', { key: 'audit/R1' }, { run });
  // The next poll: the repo's open issues, as GitHub lists them now.
  const poll = async () => {
    const { closeGone } = await import('../tickets/issue-pull.mjs');
    const nodes = gh.state === 'OPEN' ? [{ number: 60 }] : [];
    const failed = [];
    await closeGone(board(), { 'o/r': { total: nodes.length, nodes } }, failed);
    assert.deepEqual(failed, []);
  };
  return { gh, run, close, reopen, poll };
}

test('a Reopen reopens the closed GitHub issue, and the next poll posts nothing', async (t) => {
  const { gh, close, reopen, poll } = await githubCard(t);
  await close();
  assert.equal(gh.state, 'CLOSED');
  await reopen();
  assert.deepEqual(issueEdits(gh.calls), [['close', 60, 'COMPLETED'], ['reopen', 60]]);
  assert.deepEqual([item('R1').lane, item('R1').ticket_retry, gh.state], ['review', undefined, 'OPEN']);
  await poll();
  assert.deepEqual(thread('R1'), ['Closed o/r#60 on GitHub', 'Reopened o/r#60 on GitHub']);
});

test("a failed issue reopen leaves the card reopened with a line, and the hub's poll retries it", async (t) => {
  const { gh, run, close, reopen } = await githubCard(t);
  const { runTicketRetries } = await import('../hub/ticket-retry.mjs');
  await close();
  gh.down = true;
  await reopen();
  assert.deepEqual([item('R1').lane, item('R1').ticket_retry], ['review', 'reopen']);
  assert.deepEqual(thread('R1'), ['Closed o/r#60 on GitHub', "Couldn't reopen o/r#60 on GitHub: TLS handshake timeout"]);
  gh.down = false;
  const failed = [];
  await runTicketRetries([board()], failed, { run });
  assert.deepEqual([failed, item('R1').ticket_retry, gh.state], [[], undefined, 'OPEN']);
  assert.equal(thread('R1').at(-1), 'Reopened o/r#60 on GitHub');
});

test('a Reopen tapped while the close is in flight answers without waiting and leaves the ticket open', async (t) => {
  const { gh, run, reopen } = await githubCard(t);
  let answerClose;
  const held = new Promise((resolve) => { answerClose = resolve; });
  const slow = async (cmd, argv) => {
    if (issueEdit(argv)?.[0] === 'close') await held;
    return run(cmd, argv);
  };
  const work = serverWork();
  const request = (fn) => work.request({ method: 'POST', url: '/_claude/send' }, {}, fn);
  await request(() => closeCard(site('audit'), 'audit/R1', 'tap', { text: 'Done.' }, { run: slow }));
  await request(reopen);
  assert.deepEqual([item('R1').lane, item('R1').ticket_retry], ['review', 'reopen']);
  answerClose();
  await work.settled();
  assert.deepEqual([item('R1').ticket_retry, gh.state], [undefined, 'OPEN']);
  assert.deepEqual(thread('R1'), ['Closed o/r#60 on GitHub', 'Reopened o/r#60 on GitHub']);
});

test("a start's or handover's move leaves a reopen still owed", async (t) => {
  await githubCard(t);
  const { keepTicketRetry } = await import('./task-ticket.mjs');
  write(waveFile(), { ...read(waveFile()), items: read(waveFile()).items.map((it) => (it.id === 'R1' ? { ...it, ticket_retry: 'reopen' } : it)) });
  await keepTicketRetry(site('audit'), 'audit/R1', null);
  await keepTicketRetry(site('audit'), 'audit/R1', 'started');
  assert.equal(item('R1').ticket_retry, 'reopen');
});

test('a Reopen leaves an open issue alone, and one assigned to someone else closed with a line', async (t) => {
  const { gh, close, reopen } = await githubCard(t);
  await close();
  gh.state = 'OPEN';
  await reopen();
  assert.equal(issueEdits(gh.calls).some(([edit]) => edit === 'reopen'), false);
  assert.deepEqual(thread('R1'), ['Closed o/r#60 on GitHub']);
  await close();
  Object.assign(gh, { state: 'CLOSED', assignee: 'someone' });
  await reopen();
  assert.equal(issueEdits(gh.calls).some(([edit]) => edit === 'reopen'), false);
  assert.equal(thread('R1').at(-1), 'Left o/r#60 as it is on GitHub: assigned to someone else');
});

test("a reopen whose work starts puts the card's Linear issue in In Progress, a closed one or one already in review", async (t) => {
  const { saveBoardSettings, world, linear, cli, err } = await ticketCli(t);
  const { reopenCardTicket } = await import('./task-ticket.mjs');
  await saveBoardSettings(site('audit'), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } });
  world.issues['ENG-61'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: world.viewer.id };
  assert.equal(await cli('item', 'add', 'audit/ENG-61', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: crash on start', '--ticket', 'ENG-61', '--relate', 'audit/A1'), 0, err.join('\n'));
  await closeCard(site('audit'), 'audit/ENG-61', 'tap', { text: 'Done.' }, { linearFetch: linear.fetch });
  const restart = () => reopenCardTicket(site('audit'), 'audit/ENG-61', { linearFetch: linear.fetch }, 'restart');
  await restart();
  assert.equal(world.issues['ENG-61'].state, 's-prog');
  assert.equal(thread('ENG-61').at(-1), 'Reopened ENG-61: moved to In Progress on Linear');
  world.issues['ENG-61'].state = 's-rev';
  await restart();
  assert.equal(world.issues['ENG-61'].state, 's-prog');
  assert.equal(thread('ENG-61').at(-1), 'Moved ENG-61 to In Progress on Linear');
});

test("a Reopen moves the card's closed Linear issue back to In Review", async (t) => {
  const { saveBoardSettings, world, linear, cli, err } = await ticketCli(t);
  const { recordOwnerTap } = await import('./cards.mjs');
  await saveBoardSettings(site('audit'), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } });
  world.issues['ENG-61'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: world.viewer.id };
  assert.equal(await cli('item', 'add', 'audit/ENG-61', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: crash on start', '--ticket', 'ENG-61', '--relate', 'audit/A1'), 0, err.join('\n'));
  await closeCard(site('audit'), 'audit/ENG-61', 'tap', { text: 'Done.' }, { linearFetch: linear.fetch });
  assert.equal(world.issues['ENG-61'].state, 's-done');
  await recordOwnerTap(site('audit'), 'card-reopen', { key: 'audit/ENG-61' }, { linearFetch: linear.fetch });
  assert.equal(world.issues['ENG-61'].state, 's-rev');
  assert.equal(thread('ENG-61').at(-1), 'Reopened ENG-61: moved to In Review on Linear');
});
