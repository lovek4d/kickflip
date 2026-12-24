import { home, web, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { HELPER_QUIET, restartStops } = await import('./restart-stops.mjs');

const session = '12345678-1234-1234-1234-123456789abc';
const repo = path.join(home, 'repo');
const site = path.join(web, 'sites', 'shop');
const transcripts = path.join(home, '.claude', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
const now = Date.now();
const record = { sessionId: session, pid: 1, kind: 'bg', status: 'busy', startedAt: now - 3 * HELPER_QUIET };
const live = (over = {}) => () => new Map([[session, { ...record, ...over }]]);
const read = (over) => restartStops('shop', { live: live(over), now });

// A helper as Claude Code records one beside the session's transcript; wrote: its transcript's last write.
function helper(id, meta, wrote = now) {
  const dir = path.join(transcripts, session, 'subagents');
  write(path.join(dir, `agent-${id}.meta.json`), meta);
  write(path.join(dir, `agent-${id}.jsonl`), '');
  fs.utimesSync(path.join(dir, `agent-${id}.jsonl`), wrote / 1000, wrote / 1000);
}
/** @param {object} [topic] */
function setup(topic = { key: 'work/A1', since: new Date(now).toISOString() }) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  write(path.join(web, 'manifest.json'), { version: 1, sites: { shop: { dir: site, port: 1, cmd: ['node', 'board/server.mjs', site], title: 'The Shop', owner: { session, repo } } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/work.json' });
  write(path.join(site, 'data', 'work.json'), { items: [{ id: 'A1', title: 'Sell <socks>', lane: 'progress' }] });
  write(path.join(site, 'data', 'topic.json'), topic);
  write(path.join(transcripts, `${session}.jsonl`), '');
}

test("a restart stops the task the orchestrator's turn is on and each helper still running", async () => {
  setup();
  helper('a', { description: 'Find the callers', finished: true });
  helper('b', { description: 'Read the logs' });
  helper('c', { agentType: 'Explore' });
  assert.deepEqual(await read(), { busy: true, task: { key: 'work/A1', ref: 'A1', lane: 'progress', title: 'Sell <socks>' }, helpers: ['Read the logs', 'Explore'] });
});

test('an idle turn lists no task; a busy one with no task still reads busy', async () => {
  setup();
  assert.deepEqual(await read({ status: 'shell' }), { busy: false, task: null, helpers: [] });
  setup({});
  assert.deepEqual(await read(), { busy: true, task: null, helpers: [] });
});

test("a helper whose end was never recorded drops once it goes quiet, or when it belongs to the session's earlier process", async () => {
  setup();
  helper('quiet', { description: 'Gone quiet' }, now - HELPER_QUIET - 1000);
  helper('before', { description: 'Cut off by the last restart' }, now - 60_000);
  helper('running', { description: 'Still going' }, now);
  assert.deepEqual((await read({ startedAt: now - 30_000 })).helpers, ['Still going']);
});

test('nothing is listed with no live session, and a read that fails throws rather than reading as nothing', async () => {
  setup();
  helper('b', { description: 'Read the logs' });
  assert.deepEqual(await restartStops('shop', { live: () => new Map(), now }), { busy: false, task: null, helpers: [] });
  await assert.rejects(restartStops('shop', { live: () => null, now }), /ps gave no answer/);
  await assert.rejects(restartStops('nowhere', { live: live(), now }), /not open/);
  fs.rmSync(path.join(site, 'data', 'topic.json'));
  fs.mkdirSync(path.join(site, 'data', 'topic.json'));
  await assert.rejects(read(), /topic\.json can't be read/);
});
