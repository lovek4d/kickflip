import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { home, site, board } from './board-fixture.mjs';

// docs/adr/2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md
test('a thread line naming a path the owner cannot open is refused, with the visual commands to use', async () => {
  const refused = [
    'report at /private/tmp/claude-501/scratch/report.md',
    'see /tmp/report.md',
    'see (/tmp/report.md).',
    'report in ~/.claude/jobs/abc/report.md',
    'report in /Users/someone/.claude/jobs/abc/report.md',
  ];
  for (const text of refused) {
    const r = await board('thread', 'w/A1', '--text', text, '--site', 'orch');
    assert.equal(r.code, 1, text);
    assert.match(r.err, /names a path the owner can't open/, text);
    assert.match(r.err, /visual add/, text);
    assert.match(r.err, /item_brief w\/A1 --kind visual|item_brief <task> --kind visual/, text);
  }
  for (const text of ['the /tmp folder is cleared nightly, see visuals/A1/report.html', 'a tmp/ dir and /temporary are fine', 'Summary: 3 findings.']) {
    const r = await board('thread', 'w/A1', '--text', text, '--site', 'orch');
    assert.equal(r.code, 0, `${text}: ${r.err}`);
  }
});

test('visual add takes only an HTML page: a Markdown file is refused, naming the thread message and the report as the places for a written answer', async () => {
  const add = (name, words) => {
    fs.writeFileSync(path.join(home, name), words);
    return board('--site', 'orch', 'visual', 'add', 'w/A1', '--file', path.join(home, name), '--title', 'X');
  };
  const report = await add('report.md', '# Findings\n');
  assert.equal(report.code, 1);
  assert.match(report.err, /takes an \.html page.*a written answer goes in the task's thread as a message: thread for the orchestrator's; a reader's or a skill's goes in its report, report post/);
  assert.match((await add('notes.txt', 'hi')).err, /takes an \.html page/);
  assert.match((await add('empty.html', '  \n')).err, /is empty/);
  assert.ok(!fs.existsSync(site('orch', 'public', 'visuals')), 'nothing is placed');
});
