import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audit, readAudit, auditLines, boardAudit, hubAudit, AUDIT_DAYS } from './audit.mjs';
import { dayFile } from './retention.mjs';
import { tempDir } from './temp-dir.mjs';

const DAY = 86400_000;
const now = new Date('2026-11-05T12:00:00Z');
const ago = (days) => new Date(now.getTime() - days * DAY);

function fixture(t) {
  const dir = tempDir('audit-');
  return { dir, file: path.join(dir, 'data', 'audit.jsonl') };
}
// The log's lines for now's day.
const lines = (file) => fs.readFileSync(dayFile(file, now), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('a board keeps its audit beside data/audit.jsonl and the hub beside ~/.claude/kickflip/audit.jsonl', () => {
  assert.equal(boardAudit('/sites/b'), '/sites/b/data/audit.jsonl');
  assert.equal(hubAudit('/home/me'), '/home/me/.claude/kickflip/audit.jsonl');
});

test('each call is one line with its time, call, result, reason and the inputs it read', (t) => {
  const { file } = fixture(t);
  audit(file, { call: 'triage', result: 'sent', reason: 'Auto triage is on.', inputs: { cards: ['w/A1'] } }, { now });
  audit(file, { call: 'usage-pause', result: 'paused', reason: 'Five-hour usage is at 91%.', inputs: { used: 91 } }, { now });
  assert.deepEqual(lines(file), [
    { at: now.toISOString(), call: 'triage', result: 'sent', reason: 'Auto triage is on.', inputs: { cards: ['w/A1'] } },
    { at: now.toISOString(), call: 'usage-pause', result: 'paused', reason: 'Five-hour usage is at 91%.', inputs: { used: 91 } },
  ]);
});

// docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md
test("a call that names a task is refused: it is a record on the task's thread", (t) => {
  const { file } = fixture(t);
  assert.throws(() => audit(file, { call: 'builder-pick', key: 'w/A1', result: 'claude opus', reason: 'Auto.', inputs: {} }, { now }), /the builder-pick call names task w\/A1/);
  assert.deepEqual(readAudit(file, { now }), []);
});

test(`each day's calls go in that day's file, never rewritten, and a read shows the last ${AUDIT_DAYS} days`, (t) => {
  const { file } = fixture(t);
  const entry = (call) => ({ call, result: 'r', reason: 'why', inputs: {} });
  audit(file, entry('old'), { now: ago(AUDIT_DAYS + 1) });
  audit(file, entry('recent'), { now: ago(AUDIT_DAYS - 1) });
  audit(file, entry('new'), { now });
  assert.equal(fs.readdirSync(path.dirname(file)).length, 3, 'one file a day');
  assert.deepEqual(lines(file).map((e) => e.call), ['new']);
  assert.deepEqual(readAudit(file, { now }).map((e) => e.call), ['recent', 'new']);
  assert.deepEqual(readAudit(file, { now: ago(AUDIT_DAYS - 1) }).map((e) => e.call), ['old', 'recent', 'new']);
});

test('a call logged once is skipped while its newest entry says the same', (t) => {
  const { file } = fixture(t);
  const held = { call: 'session-restart', result: 'held', reason: 'A builder is open.', inputs: {} };
  audit(file, held, { now, once: true });
  audit(file, held, { now, once: true });
  audit(file, { ...held, call: 'compact' }, { now, once: true });
  audit(file, { ...held, result: 'restarted', reason: 'Nothing holds it.' }, { now, once: true });
  audit(file, held, { now, once: true });
  audit(file, held, { now });
  assert.deepEqual(lines(file).map((e) => [e.call, e.result]), [['session-restart', 'held'], ['compact', 'held'], ['session-restart', 'restarted'], ['session-restart', 'held'], ['session-restart', 'held']]);
});

test('a read skips a line a crash cut short, and a missing log reads empty', (t) => {
  const { file } = fixture(t);
  assert.deepEqual(readAudit(file, { now }), []);
  audit(file, { call: 'triage', result: 'sent', reason: 'a', inputs: {} }, { now });
  fs.appendFileSync(dayFile(file, now), '{"at":"2026-11-05T12:00:00.000Z","call":"pu');
  fs.appendFileSync(dayFile(file, now), '\n');
  audit(file, { call: 'triage', result: 'sent', reason: 'b', inputs: {} }, { now });
  assert.deepEqual(readAudit(file, { now }).map((e) => e.reason), ['a', 'b']);
});

test('the CLI lines name each call, the task an older line kept and who acted on a record, then the inputs it read', () => {
  assert.deepEqual(auditLines([
    { at: '2026-11-05T12:00:00.000Z', call: 'builder-pick', key: 'w/A1', result: 'claude sonnet', reason: 'Claude model is Auto and the task is small.', inputs: { size: 'small' } },
    { at: '2026-11-05T12:01:00.000Z', call: 'usage-resume', result: 'resumed', reason: 'Five-hour usage fell under the line.', inputs: {} },
    { at: '2026-11-05T12:02:00.000Z', call: 'pull', by: 'board', result: 'started', reason: 'A slot was free.', inputs: {} },
  ]), [
    '2026-11-05T12:00:00.000Z builder-pick w/A1: claude sonnet. Claude model is Auto and the task is small.',
    '  inputs: {"size":"small"}',
    '2026-11-05T12:01:00.000Z usage-resume: resumed. Five-hour usage fell under the line.',
    '  inputs: {}',
    '2026-11-05T12:02:00.000Z pull by board: started. A slot was free.',
    '  inputs: {}',
  ]);
  assert.deepEqual(auditLines([]), ['No calls in the last 30 days.']);
});
