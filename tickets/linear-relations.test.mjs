// [Linear's relations and a board's match, both ways](../docs/adr/2026-12-31-2210-linears-relations-and-a-boards-match-both-ways.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { eventLog, fakeLinear, linearWorld } from '../shared/test-helpers.mjs';

const home = tempDir('linear-relations-');
process.env.HOME = home;
process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
writeUser(home, { login: 'owner' });
const { checkGitHub } = await import('../hub/github.mjs');
const { setItem } = await import('../board/cards.mjs');

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// A board at route mirroring its Linear issues, T-n on ENG-n for each item, every issue open and the owner's.
async function mirrored(t, route, items, cfg = {}) {
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  process.env.KICKFLIP_LINEAR_URL = server.url;
  t.after(() => server.close());
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  const dir = path.join(home, route);
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' }, linear_mirror: true, ...cfg });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items: items.map((over, i) => ({ id: `T-${i + 1}`, title: `feat: ${i + 1}`, ticket: `ENG-${i + 1}`, lane: 'todo', phase: 'discussing', ...over })) });
  write(path.join(dir, 'data/owner.json'), { items: [] });
  const store = path.join(dir, 'data/linear-comments.json');
  write(store, { mirror: { since: '2026-12-01T00:00:00Z', at: {}, comments: {}, questions: {} } });
  items.forEach((_, i) => { world.issues[`ENG-${i + 1}`] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: world.viewer.id }; });
  const manifest = { sites: { [route]: { dir, port: 1, github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  const key = (n) => `${route}/T-${n}`;
  return {
    world, linear, dir, key, store,
    poll: async () => (await checkGitHub({ every: 15, manifest })).failed,
    set: (n, changes) => setItem(dir, key(n), changes),
    item: (n) => JSON.parse(fs.readFileSync(path.join(dir, 'data/items.json'), 'utf8')).items[n - 1],
    there: () => (world.relations || []).map((r) => `${r.from} ${r.type} ${r.to}`),
    said: (n) => {
      const file = path.join(dir, 'data/threads', `${route}__T-${n}.jsonl`);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((m) => (m.card ? `${m.command} ${m.card}` : fillRefs(m.text, m.refs))) : [];
    },
  };
}

test('links go both ways on the first poll, and one taken off either side then goes from the other', async (t) => {
  const b = await mirrored(t, 'rel-both', [{ related: ['T-2'] }, {}, { deps: ['T-1'] }, { parent: 'rel-both/T-1' }]);
  b.world.relations = [{ id: 'r-1', type: 'blocks', from: 'ENG-2', to: 'ENG-4' }, { id: 'r-2', type: 'similar', from: 'ENG-3', to: 'ENG-4' }];
  b.world.issues['ENG-3'].parent = 'ENG-2';
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(b.there(), ['ENG-2 blocks ENG-4', 'ENG-3 similar ENG-4', 'ENG-1 related ENG-2', 'ENG-1 blocks ENG-3']);
  assert.equal(b.world.issues['ENG-4'].parent, 'ENG-1');
  assert.deepEqual([b.item(4).deps, b.item(3).parent], [['T-2'], b.key(2)]);
  assert.deepEqual([b.said(4), b.said(2)], [[`blocked-by ${b.key(2)}`], [`unblocks ${b.key(4)}`, `followup ${b.key(3)}`]], 'a link read from Linear has its line on both tasks');
  assert.deepEqual(eventLog(b.dir), [], 'and wakes no one');

  const calls = b.linear.calls.length;
  assert.deepEqual(await b.poll(), []);
  assert.equal(b.linear.calls.slice(calls).filter((c) => c.query.startsWith('mutation')).length, 0, 'what matches is left alone');

  b.world.relations = b.world.relations.filter((r) => r.type !== 'related');
  b.world.issues['ENG-3'].parent = null;
  await b.set(3, { loseDeps: [b.key(1)] });
  await b.set(4, { parent: '' });
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual([b.item(1).related, b.item(3).parent], [undefined, undefined]);
  assert.deepEqual([b.there(), b.world.issues['ENG-4'].parent], [['ENG-2 blocks ENG-4', 'ENG-3 similar ENG-4'], null]);
  for (const n of [2, 3]) assert.ok(b.said(n).includes('Linear: ENG-3 is no longer a sub-issue of ENG-2'));
});

test("a circle of blockers is refused once on both tasks, and a read of Linear that fails changes nothing", async (t) => {
  const b = await mirrored(t, 'rel-circle', [{ deps: ['T-2'] }, { deps: ['T-3'] }, { related: ['T-1'] }]);
  b.world.relations = [{ id: 'r-1', type: 'blocks', from: 'ENG-1', to: 'ENG-3' }];
  const why = "Linear: ENG-1 blocks ENG-3, not changed here: ENG-1 already waits on ENG-3 (ENG-1 → ENG-2 → ENG-3), so it can't block it";
  await b.poll();
  await b.poll();
  for (const n of [1, 3]) assert.deepEqual(b.said(n).filter((l) => l.startsWith('Linear:')), [why]);
  assert.equal(b.item(3).deps, undefined);

  const before = fs.readFileSync(b.store, 'utf8');
  b.world.relations = [];
  b.world.failRelations = 'busy';
  await b.poll();
  assert.deepEqual([b.item(1).deps, b.item(2).deps, fs.readFileSync(b.store, 'utf8')], [['T-2'], ['T-3'], before]);
});

test('a duplicate in Linear waits for the orchestrator, woken once, and its closed issue leaves its task open', async (t) => {
  const b = await mirrored(t, 'rel-dup', [{}, {}]);
  b.world.relations = [{ id: 'r-1', type: 'duplicate', from: 'ENG-1', to: 'ENG-2' }];
  b.world.issues['ENG-1'].state = 's-cancel';
  b.world.failRelations = 'busy';
  await b.poll();
  assert.equal(b.item(1).lane, 'todo', 'a poll that could not read the relations closes nothing');
  delete b.world.failRelations;
  await b.poll();
  await b.poll();
  assert.equal(b.item(1).lane, 'todo');
  assert.deepEqual(eventLog(b.dir).map((e) => [e.kind, e.data]), [['linear-duplicate', { key: b.key(1), of: b.key(2) }]]);
  for (const n of [1, 2]) assert.deepEqual(b.said(n), ['Linear: ENG-1 is a duplicate of ENG-2, for the orchestrator to fold or keep']);
  b.world.relations = [];
  await b.poll();
  assert.equal(b.item(1).lane, 'done', 'with the mark gone it is a closed issue as any other');
});

test('nothing crosses with Mirror Linear issues off, and on Assigned nothing is written on an issue that is not yours', async (t) => {
  const off = await mirrored(t, 'rel-off', [{ related: ['T-2'] }, {}], { linear_mirror: false });
  await off.poll();
  assert.deepEqual([off.there(), off.linear.calls.some((c) => c.query.includes('inverseRelations'))], [[], false]);

  const b = await mirrored(t, 'rel-mine', [{ related: ['T-2', 'T-3'] }, {}, {}], { pull_issues: 'assigned' });
  write(b.store, { mirror: { since: '2026-12-01T00:00:00Z', at: {}, comments: {}, questions: {}, mine: { [b.key(1)]: true, [b.key(2)]: true, [b.key(3)]: false } } });
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(b.there(), ['ENG-1 related ENG-2']);
});

test("a link waits while a task's owner waits for the orchestrator's reply", async (t) => {
  const b = await mirrored(t, 'rel-reply', [{}, {}]);
  b.world.relations = [{ id: 'r-1', type: 'related', from: 'ENG-1', to: 'ENG-2' }];
  const waits = path.join(b.dir, 'data/orchestrator-waits.json');
  write(waits, { waits: [{ key: b.key(2), kind: 'reply', since: new Date().toISOString() }] });
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual([b.item(1).related, b.said(1)], [undefined, []]);
  write(waits, { waits: [] });
  await b.poll();
  assert.deepEqual(b.item(1).related, [b.key(2)]);
});
