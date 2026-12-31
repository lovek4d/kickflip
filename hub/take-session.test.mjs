// [A board's session is taken away one way](../docs/adr/2026-12-31-1510-a-boards-session-is-taken-away-one-way.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('take-session-'));
process.env.HOME = home;
const { exitOrchestrator } = await import('./exit-orchestrator.mjs');
const { closeBoard } = await import('./close-board.mjs');
const { renameBoard, renameCheck } = await import('./rename-board.mjs');

const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const manifest = () => read(web('manifest.json'));
const boardServer = fileURLToPath(new URL('../board/server.mjs', import.meta.url));
const SESSION = '12345678-1234-1234-1234-123456789abc';

// /shop, and /blog beside it when its session is shared, both with `owner`.
function boards(owner, { shared = false } = {}) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = (route, title, port) => {
    const dir = web('sites', route);
    write(path.join(dir, 'board.json'), { title, items: 'data/cards.json' });
    write(path.join(dir, 'data', 'cards.json'), { items: [] });
    return { dir, port, title, cmd: ['node', boardServer], watch: ['data/events.jsonl'], owner };
  };
  write(web('manifest.json'), { version: 1, sites: { shop: site('shop', 'The Shop', 49001), ...(shared ? { blog: site('blog', 'Blog', 49002) } : {}) } });
}

// The host's sessions: SESSION running with `status`, or none with no status. → {io: live and stop, stopped}
function host(status) {
  let up = new Map(status ? [[SESSION, { sessionId: SESSION, jobId: SESSION.slice(0, 8), pid: 1, kind: 'bg', status }]] : []);
  const stopped = [];
  return { stopped, io: { live: () => up, stop: async (record) => { stopped.push(record.sessionId); up = new Map(); } } };
}

const hooks = { whileTriesStopped: async (_dir, fn) => fn(), whileStopped: async (_route, fn) => fn(), serverUp: async () => true };
// Each way a session is taken away: take runs it on /shop, and record is where the board's owner is after it.
const WAYS = {
  exit: { take: (io) => exitOrchestrator('shop', io), record: () => manifest().sites.shop.owner },
  close: { take: (io) => closeBoard('shop', 'The Shop', io), record: () => manifest().closed.shop.site.owner },
  rename: { take: (io) => renameBoard('shop', 'store', { ...hooks, ...io }), record: () => manifest().sites.store.owner },
};
// An exit takes the session off the board; a close and a rename keep it recorded, to resume.
const kept = (act) => (act === 'exit' ? undefined : SESSION);

for (const [act, { take, record }] of Object.entries(WAYS)) {
  for (const status of ['idle', 'busy']) {
    test(`${act} stops a running session, ${status === 'busy' ? 'mid-turn too' : 'idle'}`, async () => {
      boards({ session: SESSION, repo: home });
      const { io, stopped } = host(status);
      await take(io);
      assert.deepEqual(stopped, [SESSION]);
      assert.equal(record().session, kept(act));
    });
  }

  test(`${act} goes ahead with a session already gone, stopping nothing`, async () => {
    boards({ session: SESSION, repo: home });
    const { io, stopped } = host();
    await take(io);
    assert.deepEqual(stopped, []);
    assert.equal(record().session, kept(act));
  });

  test(`${act} refuses a session two boards share, stopping and changing nothing`, async () => {
    boards({ session: SESSION, repo: home }, { shared: true });
    const { io, stopped } = host('idle');
    const before = manifest();
    await assert.rejects(take(io), { status: 409, message: `This session is also recorded by Blog (/blog); ${act} refused.` });
    assert.deepEqual(stopped, []);
    assert.deepEqual(manifest(), before);
  });

  test(`${act} takes up a start still pending that runs by now, and stops it`, async () => {
    boards({ repo: home, pending: SESSION.slice(0, 8) });
    const { io, stopped } = host('busy');
    await take(io);
    assert.deepEqual(stopped, [SESSION]);
    assert.equal(record().pending, undefined);
  });
}

test('the rename check names a session two boards share before any tap', async () => {
  boards({ session: SESSION, repo: home }, { shared: true });
  assert.equal((await renameCheck('shop', 'Store')).refused, 'This session is also recorded by Blog (/blog); rename refused.');
});

test('a close refused for its name stops nothing, a start still pending included', async () => {
  boards({ repo: home, pending: SESSION.slice(0, 8) });
  const { io, stopped } = host('idle');
  const before = manifest();
  await assert.rejects(closeBoard('shop', 'Shop', io), /Type the board’s name exactly/);
  assert.deepEqual(stopped, []);
  assert.deepEqual(manifest(), before);
});
