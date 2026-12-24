// [One table says which waits and events wake the orchestrator](../docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WAIT_KINDS } from './wait-kinds.mjs';
import { PR_COMMENT } from './pr-waits.mjs';
import { needsOrchestrator, REWAKE_AFTER, waitsStep } from './domain.mjs';

const base = Date.parse('2026-12-23T10:00:00Z');
const at = (min) => new Date(base + min * 60000);
const iso = (min) => at(min).toISOString();
const wait = (kind, o = {}) => ({ key: 'w/A1', ref: 'A1', title: 'One', kind, since: iso(0), owed: iso(0), picked: null, next: 'Do it', ...o });
const kinds = (list) => list.map((w) => w.kind);

test('the table has a row for each kind the code makes a wait of, and no other', () => {
  // Every module of the board is read, so a wait made in a new one needs its row too. with-hub.mjs's board-ask only
  // marks which question reads waking up: that question's wait is an ask. pr-waits.mjs names its kind by a constant. An event's wait (domain.mjs
  // eventWaits) takes the event's kind, its waitOf key.
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const modules = fs.readdirSync(new URL('.', import.meta.url)).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'with-hub.mjs');
  const literals = modules.flatMap((f) => [...read(f).matchAll(/kind: '([\w-]+)',(?: from: [^,]+,)?\s+since/g)]);
  const made = new Set([PR_COMMENT, ...[...literals, ...read('domain.mjs').matchAll(/^ {4}'([\w-]+)': \(e\) =>/gm)].map((m) => m[1])]);
  assert.deepEqual([...made].sort(), Object.keys(WAIT_KINDS).sort());
});

test('a wait opens waking when its row says at once, quietly when it says if it lasts, and either way joins the reminder unless its row says once', () => {
  for (const [kind, row] of Object.entries(WAIT_KINDS)) {
    const step = waitsStep([], [wait(kind)], at(0));
    assert.deepEqual([kinds(step.waking), kinds(step.quiet)], row.wakes === 'at once' ? [[kind], []] : [[], [kind]], kind);
    assert.equal(step.waits[0].step, row.step, kind);
    assert.deepEqual(kinds(waitsStep(step.waits, [wait(kind)], new Date(base + REWAKE_AFTER)).again), row.once ? [] : [kind], `${kind} is reminded of, or not`);
  }
  assert.equal(WAIT_KINDS.investigate.wakes, 'if it lasts');
});

test('a wait picked up, or in another\'s hands, opens quietly whatever its row says', () => {
  for (const more of [{ picked: iso(0) }, { owed: null }]) {
    const step = waitsStep([], [wait('calls', more)], at(0));
    assert.deepEqual([kinds(step.waking), kinds(step.quiet)], [[], ['calls']]);
  }
});

test('a wait of a kind with no row throws', () => {
  assert.throws(() => waitsStep([], [wait('nonesuch')], at(0)), /no row in WAIT_KINDS .* for a nonesuch wait/);
});

test('a stored wait of a kind the table dropped clears on the next check, and starts no orchestrator meanwhile', () => {
  const stored = { ...wait('limbo'), bumped: iso(0) };
  assert.equal(needsOrchestrator(stored), false);
  assert.deepEqual(kinds(waitsStep([stored], [], at(1)).cleared), ['limbo']);
});
