// [An agent a failed read kept from launching stays due](../docs/adr/2026-12-23-0157-an-agent-a-failed-read-kept-from-launching-stays-due.md):
// a planner, an agent beside the work and a helper each launch on the next check, once, and any other failure is given up.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as runs from './runs.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { requestHelper } from './helpers.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { threadFile } from './store.mjs';
import { sureRead } from '../shared/sure-read.mjs';

const at = '2026-12-01T10:00:00.000Z';
const brief = (kind) => ({ kind, at, brief: { text: `Do the ${kind}.`, at } });

// A board with the one task G1. pass(launch) is one Auto check, as the server runs it, over the board as it is by then.
function board(item) {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  const site = path.join(home, 'site');
  const repo = path.join(home, 'repo');
  const data = (...p) => path.join(site, 'data', ...p);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '--quiet', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'base');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', owner: { repo } } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items: [{ id: 'G1', title: 'feat: one', ...item }] });
  fs.mkdirSync(data('agents'));
  const launched = [];
  const launch = async ({ log, prompt, onSpawn }) => {
    launched.push(prompt);
    onSpawn(process.pid);
    return { pid: process.pid, sessionId: `s${launched.length}`, log };
  };
  const due = async () => {
    const items = buildBoard(await readSnapshot(site, await outsideData(site), { items: true })).items;
    return { items, due: launchesDue(items, await runs.launchState(site)) };
  };
  const pass = async (by = launch, starting = () => {}) => {
    const now = await due();
    return sureRead('this check waits for its next try', () => runs.tick(site, now.items, { launch: by, log: starting, stale: starting }, now.due));
  };
  return {
    site, data, launched, launch, pass,
    // A pass whose agent records can't be read from the moment it starts the agent.
    unreadPass: async () => {
      try { return await pass(launch, () => fs.chmodSync(data('agents'), 0o000)); } finally { fs.chmodSync(data('agents'), 0o755); }
    },
    faults: () => { try { return fs.readFileSync(threadFile(site, 't/G1'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).line).filter((l) => /-failed$/.test(l)); } catch { return []; } },
    records: () => fs.readdirSync(data('agents')).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(fs.readFileSync(data('agents', n), 'utf8'))),
    items: () => JSON.parse(fs.readFileSync(data('items.json'), 'utf8')).items,
  };
}
const emfile = async () => { throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE', syscall: 'open' }); };

/** @type {[string, any, (b: any) => any, RegExp][]} */
const agents = [
  ['a planner', { lane: 'todo', phase: 'grilling', briefs: [brief('grill')] }, () => {}, /Do the grill\./],
  ['a queued planner', { lane: 'todo', phase: 'grilling' }, (b) => fs.writeFileSync(b.data('queued-planners.json'), JSON.stringify({ 't/G1#grill': { kind: 'grill', kept: brief('grill') } })), /Do the grill\./],
  ['an agent beside the work', { lane: 'todo', phase: 'discussing', briefs: [brief('visual')] }, () => {}, /Do the visual\./],
  ['a helper', { lane: 'todo', phase: 'discussing' }, (b) => requestHelper(b.site, 't/G1', { name: 'scan', task: 'Scan the files.' }), /Scan the files\./],
];
for (const [name, item, ask, says] of agents) {
  test(`${name} whose start a failed read stopped launches on the next check, saying nothing`, async () => {
    const b = board(item);
    await ask(b);
    assert.equal((await b.unreadPass()).refused, true, "the minute's check is brought in");
    assert.deepEqual([b.launched.length, b.faults()], [0, []]);
    await b.pass();
    await b.pass();
    assert.equal(b.launched.length, 1);
    assert.match(b.launched[0], says);
  });

  test(`${name} whose launch a failed read stopped launches on the next check, saying nothing`, async () => {
    const b = board(item);
    await ask(b);
    assert.equal((await b.pass(emfile)).refused, true, "the minute's check is brought in");
    assert.equal((await b.pass(emfile)).refused, true);
    assert.deepEqual([b.faults(), b.records().map((r) => Boolean(r.done))], [[], [false]]);
    await b.pass();
    await b.pass();
    assert.equal(b.launched.length, 1);
    assert.match(b.launched[0], says);
    assert.deepEqual([b.records().length, b.items()[0].briefs], [1, undefined]);
  });

  test(`${name} whose process started before the read failed is launched no second time`, async () => {
    const b = board(item);
    await ask(b);
    let record;
    await b.pass(async (args) => {
      record = b.data('agents', fs.readdirSync(b.data('agents')).find((n) => n.endsWith('.json')));
      fs.chmodSync(record, 0o000);
      return b.launch(args);
    });
    fs.chmodSync(record, 0o600);
    await b.pass();
    assert.deepEqual([b.launched.length, b.faults()], [1, []]);
  });

  test(`${name} whose launch fails any other way is given up, with its line`, async () => {
    const b = board(item);
    await ask(b);
    await b.pass(async () => { throw new Error('claude: not found'); });
    await b.pass();
    assert.deepEqual([b.launched.length, b.faults().length, Boolean(b.records()[0].done)], [0, 1, true]);
  });
}
