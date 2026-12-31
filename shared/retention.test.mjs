import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RETENTION, appendDayLine, cursorAt, cursorPast, dayFile, endCursor, logParts, readDayLines, sweepDays, trimTimedLog, unseen } from './retention.mjs';
import { tempDir } from './temp-dir.mjs';

const DAY = 86400_000;
// Noon local time, so a day either way is another local day whatever the host's zone.
const now = new Date(2026, 11, 7, 12);
const ago = (days) => new Date(now.getTime() - days * DAY);

test('every hub log keeps 30 days but host-load, 7, and the logs folder, 7', () => {
  assert.deepEqual(RETENTION, { 'host-load': 7, 'run-logs': 7, 'script-logs': 30, audit: 30, 'auto-restarts': 30, events: 30, 'waits-history': 30, 'hub.log': 30, 'board-server': 30, 'try-serve': 30 });
});

test("a line log is one file per local day beside its name, and a read takes the days it asks for, oldest first", () => {
  const base = path.join(tempDir('retention-'), 'data', 'waits-history.jsonl');
  assert.deepEqual(readDayLines(base, { days: 30, now }), [], 'no folder reads empty');
  assert.equal(dayFile(base, now), path.join(path.dirname(base), 'waits-history-2026-12-07.jsonl'));
  appendDayLine(base, { n: 'old' }, { now: ago(31) });
  appendDayLine(base, { n: 'kept' }, { now: ago(30) });
  appendDayLine(base, { n: 'today' }, { now });
  fs.appendFileSync(dayFile(base, now), '{"cut short\n');
  appendDayLine(base, { n: 'later' }, { now });
  fs.writeFileSync(path.join(path.dirname(base), 'waits-history-x.jsonl'), '{"n":"not a day"}\n');
  assert.deepEqual(fs.readdirSync(path.dirname(base)).sort(), ['waits-history-2026-11-06.jsonl', 'waits-history-2026-11-07.jsonl', 'waits-history-2026-12-07.jsonl', 'waits-history-x.jsonl']);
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

  fs.writeFileSync(base, '{"was":"single"}\n');
  assert.deepEqual(await sweepDays(base, 30, now, { adopt: false }), []);
  assert.equal(fs.readFileSync(base, 'utf8'), '{"was":"single"}\n', 'adopt false leaves the single file to its own migration');
});

test('a log read as its parts is the single file, then each day file oldest first, the raw lines a filter matches', () => {
  const base = path.join(tempDir('retention-'), 'events.jsonl');
  assert.deepEqual(logParts(base), []);
  appendDayLine(base, { n: 2 }, { now });
  appendDayLine(base, { n: 1 }, { now: ago(1) });
  fs.writeFileSync(base, '{"n":0}\n{"n":"skip"}\n');
  assert.deepEqual(logParts(base, /"n":\d/).map((p) => [p.day, p.lines]), [[null, ['{"n":0}']], ['2026-12-06', ['{"n":1}']], ['2026-12-07', ['{"n":2}']]]);
});

test('a last line still being written is left out of the parts and the cursor until it is whole, newline or not', () => {
  const base = path.join(tempDir('retention-'), 'events.jsonl');
  for (const [file, cursor] of /** @type {[string, (line: number) => any][]} */ ([[base, (line) => line], [dayFile(base, now), (line) => ({ day: '2026-12-07', line })]])) {
    const read = () => { const parts = logParts(base); return [parts.at(-1).lines, cursorAt(parts)]; };
    fs.writeFileSync(file, '{"n":1}\n{"n":');
    assert.deepEqual(read(), [['{"n":1}'], cursor(1)]);
    fs.appendFileSync(file, '2}');
    assert.deepEqual(read(), [['{"n":1}', '{"n":2}'], cursor(2)]);
    fs.appendFileSync(file, '\n');
    assert.deepEqual(read(), [['{"n":1}', '{"n":2}'], cursor(2)]);
  }
});

test("a log's end cursor is its parts' own, read from the newest day's file alone and only once that moved", (t) => {
  const base = path.join(tempDir('retention-'), 'events.jsonl');
  const same = (re = null) => { const end = endCursor(base, re); assert.deepEqual(end, cursorAt(logParts(base, re))); return end; };
  assert.equal(same(), 0, 'no log yet');
  fs.writeFileSync(base, '{"n":0}\n');
  assert.equal(same(), 1);
  appendDayLine(base, { n: 1 }, { now: ago(1) });
  appendDayLine(base, { n: 2 }, { now });
  appendDayLine(base, { skip: 2 }, { now });
  assert.deepEqual(same(), { day: '2026-12-07', line: 2 });
  assert.deepEqual(same(/"n":/), { day: '2026-12-07', line: 1 }, 'each filter has its own');
  const read = t.mock.method(fs, 'readFileSync');
  for (let n = 0; n < 5; n++) endCursor(base);
  assert.equal(read.mock.callCount(), 0, 'nothing moved');
  appendDayLine(base, { n: 3 }, { now });
  assert.deepEqual([endCursor(base), endCursor(base)], [{ day: '2026-12-07', line: 3 }, { day: '2026-12-07', line: 3 }]);
  assert.deepEqual(read.mock.calls.map((c) => c.arguments[0]), [dayFile(base, now)], 'an older day is not read');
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

// docs/adr/2026-12-08-0300-a-boards-event-log-and-waits-records-are-day-files.md
test("a watcher's cursor names the day file and line it read to, and a count is the cursor on a log of one file", () => {
  const single = { day: null, lines: ['s1', 's2'] };
  const d6 = { day: '2026-12-06', lines: ['a', 'b'] };
  const d7 = { day: '2026-12-07', lines: ['c'] };
  assert.deepEqual(unseen([single], 1), ['s2']);
  assert.deepEqual(cursorAt([single]), 2);
  assert.deepEqual(cursorAt([]), 0);
  assert.deepEqual(unseen([d6, d7], 0), ['a', 'b', 'c'], 'a count on a log with no single file counts its day files in turn');
  assert.deepEqual(unseen([single, d6, d7], 2), [], 'a count reads the single file alone while it is there');
  assert.deepEqual(unseen([single, d6, d7], { day: '2026-12-06', line: 1 }), ['b', 'c'], "the rest of the cursor's day, then the next day whole");
  assert.deepEqual(unseen([d7], { day: '2026-12-06', line: 2 }), ['c'], 'a day swept from under the cursor changes nothing');
  assert.deepEqual(cursorAt([single, d6, d7]), { day: '2026-12-07', line: 1 });
  assert.equal(cursorPast({ day: '2026-12-07', line: 0 }, { day: '2026-12-06', line: 9 }), true);
  assert.equal(cursorPast({ day: '2026-12-06', line: 2 }, { day: '2026-12-06', line: 2 }), false);
  assert.equal(cursorPast(3, 2), true);
  assert.equal(cursorPast({ day: '2026-12-06', line: 0 }, 40), true, 'a cursor on day files is past a count on the file split into them');
  assert.equal(cursorPast(40, { day: '2026-12-06', line: 0 }), false);
});
