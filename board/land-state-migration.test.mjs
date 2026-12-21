// [A card holds one land state](../docs/adr/2026-12-18-1230-a-card-holds-one-land-state.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardName } from './cards.mjs';
import { landingAlone } from './land-marker.mjs';
import { settleLand } from './land-moves.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { landable } from './store.mjs';
import { at, onHome, read, scratchRepo, site, write } from './board-fixture.mjs';

const migrate = (id) => MIGRATIONS.find((m) => m.id === id).run({ site: site('orch') });
const wave = () => read(at('waves', 'w', 'wave.json'));
const VERIFIED = { started: '2026-12-18T08:00:00.000Z', done: '2026-12-18T09:00:00.000Z', kind: 'claude', verified: { at: '2026-12-18T09:30:00.000Z' } };
const HANDED = { ...VERIFIED, handed_back: '2026-12-18T09:00:00.000Z' };

// The board's one item file with a card for each of cards, {id: {item, record}}.
function cardsOf(cards) {
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: Object.entries(cards).map(([id, { item }]) => ({ id, title: `fix: ${id}`, lane: 'progress', ...item })) });
  for (const [id, { record }] of Object.entries(cards)) if (record) write(at('waves', 'w', 'agents', `${id}.json`), { ...record, worktree: { path: at('waves'), branch: id } });
}

test('each open card whose verified build waits to land gets its land, verified, and a second run changes nothing', async (t) => {
  onHome(t);
  scratchRepo();
  cardsOf({
    handed: { record: HANDED },
    stopped: { record: VERIFIED },
    merge: { item: { lane: 'review', merge_ready: { sha: 'f00' } }, record: VERIFIED },
    unverified: { record: { ...HANDED, calls: [{ at: '2026-12-18T09:40:00.000Z', text: 'Late call' }] } },
    building: { record: { ...VERIFIED, done: undefined } },
    reviewed: { item: { lane: 'review', handed_over_at: '2026-12-18T10:00:00.000Z', prs: [{ number: 7 }] }, record: VERIFIED },
    closed: { item: { lane: 'done' }, record: HANDED },
    plain: {},
  });
  assert.deepEqual(await migrate('land-state'), ['wave.json: stored the land of handed, stopped, merge']);
  const after = wave();
  assert.deepEqual(after.items.filter((i) => i.land).map((i) => [i.id, i.land.state]), [['handed', 'verified'], ['stopped', 'verified'], ['merge', 'verified']]);
  assert.deepEqual(await migrate('land-state'), []);
  assert.deepEqual(wave(), after);
});

test('a card mid-land as the new code starts reads landing, and waits to land once that land stops', async (t) => {
  onHome(t);
  scratchRepo();
  cardsOf({ A1: { record: HANDED } });
  await landingAlone(await cardName(site('orch'), 'w/A1'), async () => {
    assert.deepEqual(await migrate('land-state'), ['wave.json: stored the land of A1']);
    assert.deepEqual([wave().items[0].land.state, wave().items[0].land.run], ['landing', { pid: process.pid }]);
    assert.deepEqual(await landable(site('orch')), []);
  });
  await settleLand(site('orch'), 'w/A1');
  assert.deepEqual((await landable(site('orch'))).map((c) => [c.key, c.skip]), [['w/A1', null]]);
});

test("main's recorded fixes move under their ask with the board's base branch, once", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const file =site('orch', 'data', 'main-fixes.json');
  write(file, { 'a.test.mjs': 'e1', 'b.test.mjs': 'e1', 'c.test.mjs': 'e2' });
  assert.deepEqual(await migrate('main-fix-bases'), ['main-fixes.json: stored main with each fix']);
  const moved = { e1: { base: 'main', files: ['a.test.mjs', 'b.test.mjs'] }, e2: { base: 'main', files: ['c.test.mjs'] } };
  assert.deepEqual(read(file), moved);
  assert.deepEqual(await migrate('main-fix-bases'), []);
  assert.deepEqual(read(file), moved);
});

test('a board with no recorded fixes writes no file', async (t) => {
  onHome(t);
  scratchRepo();
  assert.deepEqual(await migrate('main-fix-bases'), []);
  assert.throws(() => read(site('orch', 'data', 'main-fixes.json')), /ENOENT/);
});
