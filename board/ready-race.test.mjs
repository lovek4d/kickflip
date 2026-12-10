// docs/adr/2026-12-10-1310-a-ready-mark-checks-the-card-is-still-staged-under-the-item-files-lock.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, site, read, write, lines, board, wave } from './board-fixture.mjs';
import { withFileLock } from '../hub/locks.mjs';
import { lockWaited } from '../shared/test-helpers.mjs';

const file = () => at('waves', 'w', 'wave.json');
const card = () => read(file()).items[0];
const thread = () => { try { return lines(site('orch', 'data', 'threads', 'w__A1.jsonl')); } catch { return []; } };

// The owner's Cancel Implement holds the item file's lock while the ready mark waits for it, so it lands after the mark
// read the card staged: the mark reads the card again under that lock, refuses, and the cancel stands.
test("a ready mark refuses a card whose Implement was cancelled after its first read, and the cancel stands", async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  const staged = { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'staging', staged_at: '2026-12-10T09:10:34.244Z', size: 'small', plan: 'a1.md' }] };
  write(file(), staged);
  let marking;
  await withFileLock(file(), async () => {
    const waiting = lockWaited(file());
    marking = board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Checked.');
    await waiting;
    // The owner's Cancel, as store.mjs recordOwnerTap writes it.
    const { staged_at, ...rest } = staged.items[0];
    write(file(), { ...staged, items: [{ ...rest, phase: 'discussing', waits_on_owner: { on: 'implement', at: '2026-12-10T09:10:40.000Z', phase: 'discussing', lane: 'todo' } }] });
  });
  const refused = await marking;
  assert.equal(refused.code, 1);
  assert.equal(refused.err, "w/A1 reads discussing now, not staging: the owner's Cancel or another change came in while it was being marked ready, so it stays as it is\n");
  const after = card();
  assert.deepEqual([after.phase, after.ready_at, after.waits_on_owner?.on], ['discussing', undefined, 'implement']);
  assert.deepEqual(thread().filter((l) => l.command === 'readied'), []);
  assert.doesNotMatch(fs.readFileSync(at('waves', 'w', 'a1.md'), 'utf8'), /Ready \(orchestrator/);
});

test('a ready mark with no change in between marks the card ready', async () => {
  write(at('waves', 'w', 'a1.md'), '# A1\n');
  write(file(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'staging', size: 'small', plan: 'a1.md' }] });
  const ready = await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'ready', '--text', 'Checked.');
  assert.equal(ready.code, 0, ready.err);
  assert.equal(card().phase, 'ready');
});
