// A ticket closes only when every card sharing it is done, on any board the hub lists: the board's close path leaves it
// open otherwise (board/shared-ticket.mjs sharedOpen), where the hub's poll already waits for every card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForDone } from './close.mjs';
import { ticketCli, closeTask, site, at, write, read, lines } from './board-fixture.mjs';
import { issueEditRun, issueEdits } from '../shared/fake-gh.mjs';

test('a done card leaves a ticket another open card shares, and the last card to finish closes it', async (t) => {
  const { saveBoardSettings, out, gh, ghAnswers, cli } = await ticketCli(t);
  const close = async (id, text) => {
    const run = async (cmd, argv) => { gh.push(argv); return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'love\n' : argv[1] === 'view' ? JSON.stringify(ghAnswers.view) : '' }; };
    const r = await closeTask('audit', `audit/${id}`, { text, options: { run } });
    out.push(...r.out.split('\n').filter(Boolean));
    return r.code;
  };
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const waveFile = site('audit', 'data', 'items.json');
  write(waveFile, { ...read(waveFile), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'add', 'audit/S1', '--phase', 'discussing', '--text', 'First.', '--relate', 'audit/A1', '--title', 'feat: S1', '--ticket', '#50'), 0);
  // A link is refused while another open task holds the ticket, so S2 shares it as a card from before that did.
  write(waveFile, { ...read(waveFile), items: [...read(waveFile).items, { id: 'S2', title: 'feat: S2', lane: 'todo', phase: 'discussing', ticket: '#50' }] });
  const closes = () => issueEdits(gh);
  const thread = (id) => lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).filter((m) => /^ticket-/.test(m.line ?? ''));
  assert.equal(await close('S1', 'Done.'), 0);
  assert.deepEqual([closes().length, thread('S1').length], [0, 0]);
  assert.equal(await close('S2', 'Done.'), 0);
  assert.deepEqual(closes(), [['close', 50, 'COMPLETED']]);
  assert.equal(out.at(-1), 'Closed o/r#50 on GitHub');
});

test("a card whose PR closed unmerged leaves its ticket open while it waits, and the owner's Done closes both", async (t) => {
  const { saveBoardSettings, gh, ghAnswers, cli } = await ticketCli(t);
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const waveFile = site('audit', 'data', 'items.json');
  write(waveFile, { ...read(waveFile), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'add', 'audit/U1', '--phase', 'discussing', '--text', 'First.', '--relate', 'audit/A1', '--title', 'feat: U1', '--ticket', '#51'), 0);
  const lane = () => read(waveFile).items.find((it) => it.id === 'U1').lane;
  await waitForDone(site('audit'), 'audit/U1', ['prs-unmerged', { prs: '#9' }]);
  assert.deepEqual([lane(), issueEdits(gh)], ['review', []]);
  const run = async (cmd, argv) => { gh.push(argv); return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'love\n' : argv[1] === 'view' ? JSON.stringify(ghAnswers.view) : '' }; };
  assert.equal((await closeTask('audit', 'audit/U1', { by: 'tap', text: 'Done.', options: { run } })).code, 0);
  assert.deepEqual([lane(), issueEdits(gh)], ['done', [['close', 51, 'COMPLETED']]]);
});

test("a Linear ticket two boards' cards share stays open when the first closes, and the last card on any board closes it", async (t) => {
  const { world, linear } = await ticketCli(t);
  const tickets = { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' };
  const board = (route, items, source = tickets) => {
    write(site(route, 'board.json'), { title: route, items: 'data/items.json', slug: route, tickets: source });
    write(site(route, 'data', 'items.json'), { title: route, repo: `o/${route}`, items });
  };
  board('audit', [{ id: 'L1', title: 'feat: here', ticket: 'ENG-60', lane: 'progress' }]);
  board('beta', [{ id: 'L2', title: 'feat: there', ticket: 'ENG-60', lane: 'progress' }]);
  // Another workspace's ENG-60 is another issue: its open card holds nothing.
  board('gamma', [{ id: 'L3', title: 'feat: elsewhere', ticket: 'ENG-60', lane: 'progress' }], { ...tickets, workspace: 'other' });
  const entry = (route) => ({ dir: site(route), port: 1, cmd: ['node', '/x/board/server.mjs'] });
  write(at('kickflip', 'manifest.json'), { sites: { audit: entry('audit'), beta: entry('beta'), gamma: entry('gamma') } });
  world.issues['ENG-60'] = { team: 'ENG', assignee: world.viewer.id, state: 's-rev' };
  const close = async (route, id) => assert.equal((await closeTask(route, `${route}/${id}`, { text: 'Done.', options: { linearFetch: linear.fetch } })).code, 0);
  await close('audit', 'L1');
  assert.equal(world.issues['ENG-60'].state, 's-rev', "beta's open card keeps the ticket");
  await close('beta', 'L2');
  assert.equal(world.issues['ENG-60'].state, 's-done');
});
