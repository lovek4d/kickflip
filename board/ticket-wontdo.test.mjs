// docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketCli, site, write, read, lines } from './board-fixture.mjs';
import { closeCard } from './close.mjs';
import { issueEditRun, issueEdits } from '../shared/fake-gh.mjs';
import { fillRefs } from '../shared/refs.mjs';

async function pulledBoard(t) {
  const { saveBoardSettings, ghAnswers, cli, err } = await ticketCli(t);
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const waveFile = site('audit', 'data', 'items.json');
  write(waveFile, { ...read(waveFile), repo: 'o/r' });
  ghAnswers.view = { state: 'OPEN', assignees: [] };
  assert.equal(await cli('item', 'add', 'audit/GH-61', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: crash on start', '--ticket', '#61', '--relate', 'audit/A1'), 0, err.join('\n'));
  const file = read(waveFile);
  file.items.find((it) => it.id === 'GH-61').ticket_pulled = true;
  write(waveFile, file);
  const calls = [];
  const run = async (cmd, argv) => {
    calls.push(argv);
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api'? 'love\n' : argv[1] === 'view' ? JSON.stringify(ghAnswers.view) : '' };
  };
  const thread = () => lines(site('audit', 'data', 'threads', 'audit__GH-61.jsonl')).filter((m) => /^ticket-/.test(m.line ?? '')).map((m) => fillRefs(m.text, m.refs));
  return { calls, run, thread };
}

test('a pulled task closed Done with no build closes its unassigned issue as not planned', async (t) => {
  const { calls, run, thread } = await pulledBoard(t);
  await closeCard(site('audit'), 'audit/GH-61', 'tap', { text: 'Not doing this.' }, { run });
  assert.deepEqual(issueEdits(calls), [['close', 61, 'NOT_PLANNED']]);
  assert.deepEqual(thread(), ['Closed o/r#61 as not planned on GitHub']);
});

test('a pulled task that landed a build keeps the usual assignee rule: an unassigned issue is left', async (t) => {
  const { calls, run, thread } = await pulledBoard(t);
  await closeCard(site('audit'), 'audit/GH-61', 'land', { landed: 'abc1234', text: 'Landed.' }, { run });
  assert.deepEqual(issueEdits(calls), []);
  assert.deepEqual(thread(), []);
});

test('a pulled Linear task closed Done with no build cancels its issue', async (t) => {
  const { saveBoardSettings, world, linear, cli } = await ticketCli(t);
  await saveBoardSettings(site('audit'), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } });
  world.issues['ENG-61'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null };
  assert.equal(await cli('item', 'add', 'audit/ENG-61', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: crash on start', '--ticket', 'ENG-61'), 0);
  const waveFile = site('audit', 'data', 'items.json');
  const file = read(waveFile);
  file.items.find((it) => it.id === 'ENG-61').ticket_pulled = true;
  write(waveFile, file);
  await closeCard(site('audit'), 'audit/ENG-61', 'tap', { text: 'Not doing this.' }, { linearFetch: linear.fetch });
  assert.equal(world.issues['ENG-61'].state, 's-cancel');
});
