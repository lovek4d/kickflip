// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// Tests past their limit on the board: the first of the orchestrator's waits, the thread's line and the owner's Stop.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { startBoard } from '../shared/start-board.mjs';
import { markPast, pastRun } from './test-limits.mjs';
import { threadOf } from './domain.mjs';
import { landingOf } from './landing-line.mjs';
import { ownerKind } from './sign-in-paths.mjs';
import { EVENT_KINDS } from '../bin/event-lines.mjs';

const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const line = (more = {}) => ({ ts: '2026-12-22T07:00:00.000Z', who: 'claude', kind: 'hub', line: 'tests-past-limit', text: 'Tests past their 5 minute limit, still running: orchestrator asked', pid: process.pid, ...more });

test("the thread's line takes the owner's Stop while the tests run, and none once they ended", () => {
  const drawn = (more) => context.BoardUI.threadMessages(threadOf('w/A1', { lines: [line(more)] }));
  assert.match(drawn({}), /tone-orange[^]*still running: orchestrator asked[^]* · <button type="button" class="link-text" data-tests-stop>stop<\/button>/);
  assert.doesNotMatch(drawn({ over: true }), /data-tests-stop|tone-orange/);
});

test("a landing task's live line says its tests are past their limit, until they end", () => {
  assert.deepEqual(landingOf([line()], null, null), { word: 'Verifying', words: `Verifying · ${line().text}`, at: line().ts });
  assert.equal(landingOf([line({ over: true })], null, null), null);
});

test("Stop is the owner's alone, and tells the session nothing", () => {
  assert.equal(ownerKind('tests-stop', {}), true);
  assert.equal(EVENT_KINDS['tests-stop'].wakes, false);
});

test("tests past their limit are the first of the orchestrator's waits, and the owner's Stop answers them once", async (t) => {
  const site = path.join(home, 'stops');
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  const at = '2026-12-08T00:00:00Z';
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'S1', title: 'fix: two', lane: 'todo', phase: 'staging', staged_at: at, created: at },{ id: 'A1', title: 'feat: one', lane: 'progress', created: at }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  const id = await markPast({ repo: 'o/r', suite: 'land', site, key: 't/A1', name: 'A1', minutes: 5, running: ['a.test.mjs'], last: [], grew: [], tail: '' });
  const { base, minute, settled } = await startBoard(t, { site });
  const waits = () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'orchestrator-waits.json'), 'utf8')).waits;
  minute();
  await settled();
  assert.deepEqual([waits()[0].key, waits()[0].kind, waits()[0].title], ['t/A1', 'tests', 'feat: one']);
  assert.ok(waits().length > 1, 'ahead of another');

  const stop = () => fetch(`${base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'tests-stop', key: 't/A1' }) });
  const r = await stop();
  assert.equal(r.status, 200, await r.clone().text());
  assert.deepEqual([pastRun(id).answer.choice, pastRun(id).answer.reason], ['stop', 'the owner tapped Stop']);
  const thread = await (await fetch(`${base}/api/thread?key=t%2FA1`)).json();
  assert.equal((thread.messages || thread).at(-1).text, 'Stopped its tests past their limit: the owner tapped Stop');
  const again = await stop();
  assert.equal(again.status, 400);
  assert.match((await again.json()).error, /A1's tests are being stopped already/);
  minute();
  await settled();
  assert.deepEqual(waits().filter((w) => w.kind === 'tests'), []);
});
