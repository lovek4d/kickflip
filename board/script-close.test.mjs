// Closing a task declines the Run card still waiting on its owner, so a Done card never reads Action needed
// (docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardWith, closeCard, onHome, at, site, write, wave, lines, threadOf } from './board-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import * as store from './store.mjs';
import { readScriptOffer } from './cards.mjs';

const onOrch = (...args) => boardWith(['--site', 'orch', ...args]);
const waveFile = () => at('waves', 'w', 'wave.json');
const events = () => eventLog(site('orch'));

test('closing a card declines the waiting script with a grey line, and a later offer waits again', async (t) => {
  onHome(t);
  write(waveFile(), { ...wave(), items: [{ id: 'A1', title: 'One', lane: 'progress' }] });
  const file = at('script.sh');
  fs.writeFileSync(file, 'echo hi\n');
  await store.appendMessage(site('orch'), 'w/A1', { text: 'Run this.', script: file });
  const offerId = threadOf().find((l) => l.script).script.id;
  assert.equal((await readScriptOffer(site('orch'), 'w/A1', offerId)).state, 'waiting');

  const r = await closeCard('orch', 'w/A1', { text: 'Done.' });
  assert.equal(r.code, 0, r.err);
  assert.equal((await readScriptOffer(site('orch'), 'w/A1', offerId)).state, 'declined');
  assert.deepEqual(events().filter((e) => e.kind === 'script-decline').map((e) => e.data), [{ key: 'w/A1', id: offerId }]);
  assert.ok(threadOf().some((l) => l.command === 'script-declined'));

  await store.appendMessage(site('orch'), 'w/A1', { text: 'Again.', script: file });
  const again = threadOf().filter((l) => l.script).at(-1).script.id;
  assert.equal((await readScriptOffer(site('orch'), 'w/A1', again)).state, 'waiting');
});
