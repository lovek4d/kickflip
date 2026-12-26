// [The system says whether a run is alive](../docs/adr/2026-12-25-0621-the-system-says-whether-a-run-is-alive.md)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { isHeld, takeHold } from './hold.mjs';
import { tempDir } from './temp-dir.mjs';

const HOLD = new URL('./hold.mjs', import.meta.url).href;
function home(t) {
  const dir = tempDir('hold-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  return path.join(dir, '.claude', 'kickflip', 'held');
}
// A process of its own that runs script, given takeHold and isHeld, and says one line. → {child, said: that line}
async function other(t, script) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { spawn } from 'node:child_process'; import { isHeld, takeHold } from '${HOLD}'; ${script}`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { child.kill('SIGKILL'); });
  const [said] = await once(child.stdout, 'data');
  return { child, said: String(said).trim() };
}
const killed = async (child) => { child.kill('SIGKILL'); await once(child, 'exit'); };
const HOLDS_ON = 'const { name } = await takeHold(); console.log(name); setInterval(() => {}, 1e6);';

test('a hold is held until it is let go, by its own process and by any other', async (t) => {
  home(t);
  const hold = await takeHold();
  const look = async () => (await other(t, `console.log(await isHeld('${hold.name}'));`)).said;
  assert.deepEqual([await isHeld(hold.name), await look()], [true, 'true']);
  hold.letGo();
  assert.deepEqual([await isHeld(hold.name), await look()], [false, 'false']);
});

test('a hold ends with its process, killed outright, and the file it left, as a restart leaves one, reads as gone', async (t) => {
  const dir = home(t);
  const { child, said: name } = await other(t, HOLDS_ON);
  assert.equal(await isHeld(name), true);
  await killed(child);
  assert.deepEqual([fs.existsSync(path.join(dir, name)), await isHeld(name)], [true, false]);
  assert.equal(await isHeld('no-such-hold'), false);
});

test('a holder that is stopped, so it answers nothing, still holds, however often it is asked', async (t) => {
  home(t);
  const { child, said: name } = await other(t, HOLDS_ON);
  child.kill('SIGSTOP');
  const looks = process.platform === 'darwin' ? 1000 : 150;
  for (let i = 0; i < looks; i++) assert.equal(await isHeld(name), true);
});

test('a look never reads as a holder, nor keeps a taker from its hold, with processes looking all the while', async (t) => {
  const dir = home(t);
  const over = await takeHold();
  over.letGo();
  // Each looks at every hold there is, over and over, and at the free one, which must never read as held.
  const looker = `import fs from 'node:fs'; console.log('up'); for (;;) { for (const name of fs.readdirSync('${dir}')) await isHeld(name); if (await isHeld('${over.name}')) { process.exit(3); } }`;
  const lookers = await Promise.all([1, 2, 3].map(() => other(t, looker)));
  for (let i = 0; i < (process.platform === 'darwin' ? 300 : 40); i++) {
    const hold = await takeHold();
    assert.equal(await isHeld(hold.name), true);
    hold.letGo();
    assert.equal(await isHeld(hold.name), false);
  }
  assert.deepEqual(lookers.map(({ child }) => child.exitCode), [null, null, null]);
});

test('a child holds on only when it is given the open file', async (t) => {
  home(t);
  const { child, said } = await other(t, `const { name, fd } = await takeHold();
    const start = (stdio) => spawn('sleep', ['600'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', ...stdio] }).pid;
    console.log(name, start([fd]), start([])); setInterval(() => {}, 1e6);`);
  const [name, given, plain] = said.split(' ');
  t.after(() => { process.kill(Number(plain), 'SIGKILL'); });
  await killed(child);
  assert.equal(await isHeld(name), true, 'the one given it holds on');
  process.kill(Number(given), 'SIGKILL');
  while (await isHeld(name)) await new Promise(setImmediate);
  process.kill(Number(plain), 0);
});

test('off macOS, with no flock to ask, taking a hold and asking after one both fail, naming it', { skip: process.platform === 'darwin' }, async (t) => {
  home(t);
  const hold = await takeHold();
  const { PATH } = process.env;
  process.env.PATH = '/nowhere';
  t.after(() => { process.env.PATH = PATH; });
  await assert.rejects(isHeld(hold.name), /^Error: flock, .*Install util-linux$/);
  await assert.rejects(takeHold(),/^Error: flock, .*Install util-linux$/);
  hold.letGo();
});

test('taking a hold clears the files of those that are over, and no other', async (t) => {
  const dir = home(t);
  const { child, said: dead } = await other(t, HOLDS_ON);
  await killed(child);
  const live = await takeHold();
  assert.equal(fs.existsSync(path.join(dir, dead)), false);
  const next = await takeHold();
  assert.deepEqual(fs.readdirSync(dir).sort(), [live.name, next.name].sort());
  live.letGo();
  next.letGo();
});
