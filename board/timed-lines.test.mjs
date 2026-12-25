// docs/adr/2026-12-25-0400-activity-and-build-output-share-timed-lines.md
// The page's one list of timed lines (ui-timed-lines.js), a build's terminal output as its lines (ui-try.js outputLines),
// and an agent's activity drawn with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-timed-lines.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-run-activity.js', 'ui-threads.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const rows = (html) => [...html.matchAll(/<div class="tl-row ?([^"]*)">(?:<span class="tl-at" data-at="([^"]*)"><\/span>)?(.*?)<\/div>/g)].map(([, cls, at, inner]) => [at ?? null, inner, cls]);
const width = (html) => /class="tlines( timed)?" style="--at:(\d+)"/.exec(html).slice(1).map((v) => (v === undefined ? false : v));
const local = (h, m) => new Date(2026, 11, 21, h, m).getTime();

test('clockTime shows the time of day, in a column as wide as "12:00 pm" whatever the hour', () => {
  const html = ui.timedLines([{ at: local(14, 52), html: 'a', cls: 'x' }, { at: null, html: 'b' }, { at: local(0, 3), html: '' }], { mode: 'clockTime' });
  assert.deepEqual(rows(html), [['2:52 pm', 'a', 'x'], [null, 'b', ''], ['12:03 am', '<br>', '']]);
  assert.deepEqual(width(html), [' timed', '8']);
});

test('wallTime shows the time since the start, 5 wide, and 7 for every row past an hour', () => {
  const start = 1_000_000;
  const short = ui.timedLines([{ at: start + 3000, html: 'a' }, { at: start + 370_000, html: 'b' }], { mode: 'wallTime', start });
  assert.deepEqual([rows(short).map((r) => r[0]), width(short)], [['0:03', '6:10'], [' timed', '5']]);
  const long = ui.timedLines([{ at: 3000, html: 'a' }, { at: 3_723_000, html: 'b' }], { mode: 'wallTime' });
  assert.deepEqual([rows(long).map((r) => r[0]), width(long)], [['0:03', '1:02:03'], [' timed', '7']]);
});

test('a list with no times has no column', () => {
  const html = ui.timedLines([{ at: null, html: 'a' }], { mode: 'wallTime' });
  assert.deepEqual([rows(html), width(html)], [[[null, 'a', '']], [false, '0']]);
});

const drawn = (lines, times) => ui.outputLines(lines, times).map((l) => l.html);

test('a line rewritten with \\r is its latest writing, at the time of its line', () => {
  assert.deepEqual(drawn(['10%\r50%\r100%', 'done\r', '\r']), ['100%', 'done', '']);
  assert.deepEqual(ui.outputLines(['a\rb', 'c'], [5]).map((l) => l.at), [5, null]);
});

test('colour codes are spans, their state carried across lines, and every other escape is dropped', () => {
  assert.deepEqual(drawn(['\x1b[31mred <b>', 'still\x1b[0m plain', '\x1b[1;32mok\x1b[22m green\x1b[39m.', '\x1b[2K\x1b[1Gx\x1b]8;;http://a\x07y']), [
    '<span class="ansi-red">red &lt;b&gt;</span>',
    '<span class="ansi-red">still</span> plain',
    '<span class="ansi-green ansi-bold">ok</span><span class="ansi-green"> green</span>.',
    'xy',
  ]);
  // A colour set in a part of a line that was rewritten over still holds.
  assert.deepEqual(drawn(['\x1b[33mold\rnew']), ['<span class="ansi-yellow">new</span>']);
  assert.deepEqual(drawn(['\x1b[94mb\x1b[90mg\x1b[97mw\x1b[2md\x1b[m.']), ['<span class="ansi-blue">b</span><span class="ansi-muted">g</span>w<span class="ansi-dim">d</span>.']);
});

test('256 colours and truecolour are read, and a background’s numbers are not taken for colours', () => {
  const rgb = (r, g, b) => `style="color:color-mix(in srgb, rgb(${r},${g},${b}) 75%, var(--text))"`;
  assert.deepEqual(drawn(['\x1b[38;5;1ma\x1b[38;5;208mb\x1b[38;5;244mc\x1b[38;2;10;20;30md']),
    [`<span class="ansi-red">a</span><span ${rgb(255, 135, 0)}>b</span><span ${rgb(128, 128, 128)}>c</span><span ${rgb(10, 20, 30)}>d</span>`]);
  assert.deepEqual(drawn(['\x1b[48;5;31ma\x1b[48;2;31;1;2mb\x1b[41mc']), ['abc']);
});

test("every row of an agent's activity has its time, and a Codex run's none", () => {
  const at = new Date(2026, 11, 21, 14, 52).toISOString();
  const later = new Date(2026, 11, 21, 15, 12).toISOString();
  const { steps } = ui.runActivity([{ at, tool: 'Bash', arg: 'ls' }, { at: later, lane: 'a', end: 'done', tokens: 1, tools: 1, ms: 1, text: 'Done.' }], [{ lane: 'a', state: 'done', description: 'x' }]);
  assert.deepEqual(rows(steps).map(([time, , cls]) => [time, cls]), [['2:52 pm', 'act-step act-tool'], ['3:12 pm', 'act-step act-sub'], ['3:12 pm', 'act-step act-text']]);
  const codex = ui.runActivity([{ at: null, text: 'Building.' }], []).steps;
  assert.deepEqual([rows(codex), width(codex)], [[[null, 'Building.', 'act-step act-text']], [false, '0']]);
});
