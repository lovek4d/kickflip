import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signed } from '../hub/pr-report.mjs';
import { ticketCli, boardsManifest, home, at, site, write, read, lines } from './board-fixture.mjs';
import fs from 'node:fs';
import path from 'node:path';

// docs/adr/2026-12-08-0500-a-board-files-a-ticket-in-another-boards-project-or-repo.md
const filingTask = () => {
  boardsManifest();
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: shared header', lane: 'todo', phase: 'discussing' }] });
};
const thread = () => !fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? [] : lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).map(({ ts, ...m }) => m);

test('ticket file creates an issue in the other board’s GitHub repo and names it in full on the filing task’s thread', async (t) => {
  const { main, saveBoardSettings, out, err, gh, linear } = await ticketCli(t);
  filingTask();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.audit.github = 'o/audit';
  write(at('kickflip', 'manifest.json'), manifest);
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  write(path.join(home, 'body.md'), 'The header is broken.');
  const run = async (cmd, argv) => { gh.push(argv); return { status: 0, stdout: 'https://github.com/o/audit/issues/42\n' }; };
  const code = await main(['--site', 'orch', 'ticket', 'file', 'w/A1', '--to', 'audit', '--title', 'fix: header', '--file', path.join(home, 'body.md')], { linearFetch: linear.fetch, run });
  assert.equal(code, 0, err.at(-1));
  assert.deepEqual(gh, [['issue', 'create', '--repo', 'o/audit', '--title', 'fix: header', '--body', signed('The header is broken.'), '--assignee', '@me']]);
  assert.equal(out.at(-1), 'filed o/audit#42 https://github.com/o/audit/issues/42');
  const [line] = thread();
  // docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md: the ticket stored as its ref.
  assert.deepEqual([line.line, line.text, line.refs, line.ticket], ['ticket-filed', 'Filed {ref1} on GitHub for /audit', [{ type: 'issue', project: 'o/audit', id: 42 }], { id: 'o/audit#42', url: 'https://github.com/o/audit/issues/42' }]);
});

test('ticket file creates an issue in the other board’s Linear project and names it by its team key', async (t) => {
  const { main, saveBoardSettings, out, err, linear, gh } = await ticketCli(t);
  filingTask();
  await saveBoardSettings(site('audit'), { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } });
  const code = await main(['--site', 'orch', 'ticket', 'file', 'w/A1', '--to', 'audit', '--title', 'fix: header'], { linearFetch: linear.fetch, run: async (c, argv) => { gh.push(argv); return { status: 1, stdout: '' }; } });
  assert.equal(code, 0, err.at(-1));
  assert.deepEqual(gh, []);
  assert.equal(out.at(-1), 'filed ENG-101 https://linear.app/acme/issue/ENG-101');
  const [line] = thread();
  assert.deepEqual([line.text, line.refs, line.ticket], ['Filed {ref1} on Linear for /audit', [{ type: 'linear', project: 'ENG', id: 101 }], { id: 'ENG-101', url: 'https://linear.app/acme/issue/ENG-101' }]);
});

test('ticket file refuses a board with no ticket source, this board, an unknown board and a missing title, filing nothing', async (t) => {
  const { main, err, gh, linear } = await ticketCli(t);
  filingTask();
  const run = async (c, argv) => { gh.push(argv); return { status: 0, stdout: '' }; };
  const file = async (...args) => main(['--site', 'orch', 'ticket', 'file', 'w/A1', ...args], { linearFetch: linear.fetch, run });
  assert.equal(await file('--to', 'audit', '--title', 'x'), 1);
  assert.match(err.at(-1), /audit has no ticket source/);
  assert.equal(await file('--to', 'orch', '--title', 'x'), 1);
  assert.match(err.at(-1), /that is this board/);
  assert.equal(await file('--to', 'nowhere', '--title', 'x'), 1);
  assert.match(err.at(-1), /no board at \/nowhere/);
  assert.equal(await file('--to', 'audit'), 2);
  assert.match(err.at(-1), /ticket file needs --title/);
  assert.deepEqual(gh, []);
  assert.deepEqual(thread(), []);
});

test('ticket file is a board MCP tool taking the task, the board and the title', async () => {
  const { TOOLS } = await import('./mcp-tools.mjs');
  assert.deepEqual(Object.keys(TOOLS.ticket_file.input.properties).sort(), ['file', 'key', 'text', 'title', 'to']);
  assert.deepEqual(TOOLS.ticket_file.input.required.sort(), ['key', 'title', 'to']);
});
