import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RETENTION, appendDayLine, dayFile, readDayLines, sweepDays, trimTimedLog } from './retention.mjs';
import { tempDir } from './temp-dir.mjs';

const DAY = 86400_000;
// Noon local time, so a day either way is another local day whatever the host's zone.
const now = new Date(2026, 11, 7, 12);
const ago = (days) => new Date(now.getTime() - days * DAY);

test('every hub log keeps 30 days but host-load, 7, the agent and land logs, 7, and the update logs, 7', () => {
  assert.deepEqual(RETENTION, { 'host-load': 7, 'run-logs': 7, 'kickflip-update': 7, 'script-logs': 30, audit: 30, 'auto-restarts': 30, 'limbo-waits': 30, 'hub.log': 30 });
});

test("a line log is one file per local day beside its name, and a read takes the days it asks for, oldest first", () => {
  const base = path.join(tempDir('retention-'), 'data', 'limbo-waits.jsonl');
  assert.deepEqual(readDayLines(base, { days: 30, now }), [], 'no folder reads empty');
  assert.equal(dayFile(base, now), path.join(path.dirname(base), 'limbo-waits-2026-12-07.jsonl'));
  appendDayLine(base, { n: 'old' }, { now: ago(31) });
  appendDayLine(base, { n: 'kept' }, { now: ago(30) });
  appendDayLine(base, { n: 'today' }, { now });
  fs.appendFileSync(dayFile(base, now), '{"cut short\n');
  appendDayLine(base, { n: 'later' }, { now });
  fs.writeFileSync(path.join(path.dirname(base), 'limbo-waits-x.jsonl'), '{"n":"not a day"}\n');
  assert.deepEqual(fs.readdirSync(path.dirname(base)).sort(), ['limbo-waits-2026-11-06.jsonl', 'limbo-waits-2026-11-07.jsonl', 'limbo-waits-2026-12-07.jsonl', 'limbo-waits-x.jsonl']);
  assert.deepEqual(readDayLines(base, { days: 30, now }).map((e) => e.n), ['kept', 'today', 'later']);
  assert.deepEqual(readDayLines(base, { days: 1, now }).map((e) => e.n), ['today', 'later']);
});

test("the sweep deletes the day files past the log's days, and makes the single file the log was the day file of its last write", async () => {
  const dir = tempDir('retention-');
  const base = path.join(dir, 'audit.jsonl');
  for (const days of [31, 30, 2]) appendDayLine(base, { days }, { now: ago(days) });
  fs.writeFileSync(base, '{"was":"single"}\n');
  fs.utimesSync(base, ago(2), ago(2));
  assert.deepEqual(await sweepDays(base, 30, now), ['audit-2026-11-06.jsonl']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['audit-2026-11-07.jsonl', 'audit-2026-12-05.jsonl']);
  assert.deepEqual(readDayLines(base, { days: 30, now }), [{ days: 30 }, { was: 'single' }, { days: 2 }]);

  fs.writeFileSync(base, '{"was":"single"}\n');
  fs.utimesSync(base, ago(40), ago(40));
  assert.deepEqual(await sweepDays(base, 30, now), ['audit-2026-10-28.jsonl'], 'a single file older than the days goes');
  assert.deepEqual(await sweepDays(path.join(dir, 'none', 'audit.jsonl'), 30, now), [], 'a log never written sweeps nothing');
});

test('the trim of hub.log drops the lines older than its days in place, an untimed line going with the timed line before it', () => {
  const file = path.join(tempDir('retention-'), 'hub.log');
  const at = (days) => ago(days).toISOString();
  fs.writeFileSync(file, [
    'untimed before any time',
    `${at(31)} old`, 'build /b main: started; log of the old line',
    `${at(29)} kept`, 'build /b main: started; log of the kept line',
    `${at(1)} recent`, '',
  ].join('\n'));
  assert.equal(trimTimedLog(file, 30, now), 3);
  assert.equal(fs.readFileSync(file, 'utf8'), [`${at(29)} kept`, 'build /b main: started; log of the kept line', `${at(1)} recent`, ''].join('\n'));
  assert.equal(trimTimedLog(file, 30, now), 0, 'nothing older is left to drop');
  fs.writeFileSync(file, `${at(40)} old\nall of it old\n`);
  assert.equal(trimTimedLog(file, 30, now), 2, 'a log with no line that recent is emptied');
  assert.equal(fs.readFileSync(file, 'utf8'), '');
  fs.writeFileSync(file, 'no time\nanywhere\n');
  assert.equal(trimTimedLog(file, 30, now), 0, 'a log with no timed line stays whole');
  assert.equal(trimTimedLog(path.join(path.dirname(file), 'none.log'), 30, now), 0);
});
