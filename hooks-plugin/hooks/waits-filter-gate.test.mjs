import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../shared/temp-dir.mjs';

const hook = fileURLToPath(new URL('./waits-filter-gate.mjs', import.meta.url));
const tmp = tempDir('waits-gate-');
const write = (name, text) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, text);
  return file;
};
const watcher = write('abc.output', 'event data/events.jsonl {"kind":"ask"}\nwaits calls T-1 1 since x: verify\n');
const waitsOnly = write('waits.output', 'waits still waiting: calls T-373, T-368\n');
// A wake can open with the owner's signal lines, its waits below them.
const signalFirst = write('signal.output', 'new reply on T-2: inbox read hub/T-2\nwaits calls T-1 1 since x: verify\n');
const other = write('build.output', 'compiling\nthe build waits on a lock\ndone\n');

const run = (command, tool_name = 'Bash', hook_event_name = 'PreToolUse') => {
  const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ hook_event_name, tool_name, tool_input: { command }, cwd: tmp }), encoding: 'utf8', env: { ...process.env, HOME: tmp } });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};

test('a command that can drop waits lines from the watcher\'s output is denied, naming rg \'^waits\'', () => {
  for (const command of [
    "rg '^waits' $O | rg -v 'T-355|T-367'",
    "rg '^waits' $O | grep -v '#8(1|2)'",
    "rg '^waits' $O | head -5",
    `rg '^waits' ${watcher} | tail -3`,
    "cat $O | rg -v 'already shown'",
    "cat ${O} | head",
    `rg -v '^event' ${watcher}`,
    "rg T-373 $O",
    "tail -20 $O",
    `head -50 ${waitsOnly}`,
    `tail -5 ${signalFirst}`,
    'tail -5 abc.output',
    'tail -5 ./abc.output',
    'tail -5 ~/abc.output',
    'head -5 <abc.output',
    "awk '!/T-355/' $O",
    "sed '/T-355/d' $O",
    "rg '^waits' $O | rg 'calls'",
    "echo hi; rg '^waits' $O | sed -n 1,3p",
  ]) {
    const o = run(command);
    assert.equal(o?.permissionDecision, 'deny', command);
    assert.match(o.permissionDecisionReason, /rg '\^waits'/);
  }
});

test('reading waits whole, selecting events, cutting columns and unrelated commands pass', () => {
  for (const command of [
    "rg '^waits' $O",
    "rg '^waits' $O | cut -c1-150",
    "rg '^event' $O | rg -v 'already shown'",
    "rg '^event' $O | head -3",
    "cat $O | rg '^event' | tail -2",
    "rg -v foo src/file.txt | head",
    "git log | head -5",
    "ls | tail -1",
    // Reading the watcher's source is no read of its output.
    'sed -n 1,20p bin/wait-events.mjs',
    'head -40 bin/wait-events.test.mjs',
    "rg -n 'added' bin/wait-events.mjs | head",
  ]) assert.equal(run(command), null, command);
  assert.equal(run("rg -v x $O", 'Read'), null);
  assert.equal(run("rg -v x $O", 'Bash', 'PostToolUse'), null);
});

// docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md
test('a wake that tells standing words is read whole: any filter on it is denied, and none on a wake that tells none', () => {
  const quiet = "quiet The owner doesn't read this session's terminal.";
  const first = write('first.output', `new reply on T-2: inbox read hub/T-2\nrule hub Be plain\nsetting auto-merge on\n${quiet}\n`);
  const changed = write('changed.output', 'waits still waiting: calls T-1\nrule board New\nstanding: the other rules, settings and quiet line you were told still hold (whole again: x)\n');
  const later = write('later.output', 'waits still waiting: calls T-1\nstanding: the rules, settings and quiet line you were told still hold (whole again: x)\n');
  for (const command of [`rg '^waits' ${first}`, `cat ${first} | rg -v '^(rule|setting|quiet)'`, `cat ${changed} | cut -c1-300`, `rg '^event' ${changed}`]) {
    const o = run(command);
    assert.equal(o?.permissionDecision, 'deny', command);
    assert.match(o.permissionDecisionReason, /whole with cat/);
  }
  for (const command of [`cat ${first}`, `cat ${changed}; git log | head -3`, `rg '^waits' ${later}`, `cat ${later} | cut -c1-300`]) assert.equal(run(command), null, command);
});

test('another .output file, and a pattern or search that only contains .output, pass', () => {
  for (const command of [
    `tail -20 ${other}`,
    `rg error ${other} | head`,
    'head -5 missing.output',
    "git log --oneline | rg '\\.output' | head",
    "git log | grep -v .output",
    "rg -n '\\.output\\b' hooks-plugin | head -40",
    "rg 'process.output' src | tail -3",
    'ls *.output | head',
  ]) assert.equal(run(command), null, command);
});
