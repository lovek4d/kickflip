// [An agent ps couldn't look for is kept and stopped once it answers](../docs/adr/2026-12-25-0059-an-agent-ps-couldnt-look-for-is-kept-and-stopped-once-it-answers.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { startBoard } from '../shared/start-board.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { stopAgents, stopUnstopped } from './headless.mjs';

const at = '2026-11-05T10:00:00.000Z';
const before = Date.parse(at) - 5000;
const noAnswer = () => null;
// ps's answer: each asked pid started 5 s before at, but for those in since, which started when it says.
const started = (since = {}) => (pids) => new Map(pids.map((p) => [p, since[p] ?? before]));
const stops = () => {
  const asked = [];
  return { asked, stop: async (leaders) => { asked.push(leaders); return []; } };
};

test('a tap ps gave no answer to stops the agent once a later look is answered, and only once', async () => {
  const site = tempDir('unstopped-');
  const { asked, stop } = stops();
  await stopAgents(site, [{ pid: 1, at }, { pid: null, at: null }], { starts: noAnswer, stop });
  await stopUnstopped(site, { starts: noAnswer, stop });
  assert.deepEqual(asked, [], 'nothing is stopped with no answer');
  // The list is on disk, so a server that restarted meanwhile reads it.
  await stopUnstopped(site, { starts: started(), stop });
  await stopUnstopped(site, { starts: started(), stop });
  assert.deepEqual(asked, [[1]]);
});

test('a pid reused since the tap is not stopped', async () => {
  const site = tempDir('unstopped-');
  const { asked, stop } = stops();
  await stopAgents(site, [{ pid: 1, at }, { pid: 2, at }], { starts: noAnswer, stop });
  await stopUnstopped(site, { starts: started({ 2: Date.parse(at) + 30_000 }), stop });
  assert.deepEqual(asked, [[1]]);
});

test('agents of a later tap are kept beside those still waiting', async () => {
  const site = tempDir('unstopped-');
  const { asked, stop } = stops();
  await stopAgents(site, [{ pid: 1, at }], { starts: noAnswer, stop });
  await stopAgents(site, [{ pid: 2, at }], { starts: noAnswer, stop });
  await stopUnstopped(site, { starts: started(), stop });
  assert.deepEqual(asked, [[1, 2]]);
});

test("the board server stops a kept agent as it starts and at the minute's check", async (t) => {
  const site = path.join(home, 'site');
  const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v)); };
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(path.join(site, 'data', 'items.json'), { items: [] });
  write(path.join(site, 'data', 'owner.json'), { items: [] });
  const agent = async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} });
    const exited = once(child, 'exit');
    await once(child, 'spawn');
    await stopAgents(site, [{ pid: child.pid, at: new Date().toISOString() }], { starts: noAnswer });
    // In an object, so awaiting agent() doesn't wait for the exit.
    return { exited };
  };

  const atStart = await agent();
  const board = await startBoard(t, { site });
  await board.settled();
  assert.equal((await atStart.exited)[1], 'SIGTERM');

  const atMinute = await agent();
  board.minute();
  await board.settled();
  assert.equal((await atMinute.exited)[1], 'SIGTERM');
});
