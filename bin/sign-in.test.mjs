// docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';
import { terminalArgv } from '../hub/claude-reauth.mjs';
import { SIGN_IN_COOKIE, blockedClients, devicesOf, makePin, redeemPin, signInFile, signedIn } from '../shared/owner-sign-in.mjs';

const KICKFLIP = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
const envOf = (home, PATH = '/usr/bin:/bin') => ({ ...process.env, HOME: home, PATH, KICKFLIP_HUB_PORT: '4599', KICKFLIP_LINK_TICK_MS: '0', KICKFLIP_TAILSCALE: path.join(home, 'no-tailscale') });
const kickflip = (home, args, PATH) => spawnSync(process.execPath, [KICKFLIP, ...args], { cwd: home, encoding: 'utf8', env: envOf(home, PATH) });
const signIn = async (home, client) => (await redeemPin((await makePin({ home })).pin, client, { home })).device;
const phone = { key: 'node:pixel-8', name: 'pixel-8', ip: '100.64.0.31' };
const laptop = { key: 'ip:192.168.1.9', name: 'Safari on Mac', ip: '192.168.1.9' };
// An fzf on PATH that picks the line its FZF_PICK names (counting from 1) and logs its arguments, or picks none at 0.
function fakeFzf(home) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'fzf'), `#!/bin/sh\necho "$@" > "${home}/fzf.args"\n[ "$FZF_PICK" = 0 ] && cat > /dev/null && exit 130\nsed -n "\${FZF_PICK}p"\n`, { mode: 0o755 });
  return `${bin}:/usr/bin:/bin`;
}
// kickflip run with no name, in what it takes for a terminal at both ends.
const inTerminal = (home, args, env) => spawnSync(process.execPath, ['--import', 'data:text/javascript,process.stdin.isTTY=true;process.stdout.isTTY=true', KICKFLIP, ...args], { cwd: home, encoding: 'utf8', env });

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// kickflip link run in a terminal of its own, the one `script` gives it, read until its first PIN line. script reads
// its input through cat, since node's pipes are sockets, which BSD's script refuses: typing into it types into the
// terminal, and close() closes the terminal. → {pid, pin, type(keys), close(), lines(), ended(), exit()}: ended()
// resolves once the command and all that ran it are gone, since each holds the pipe at fd 3 open until then; exit()
// also → its exit status
async function link(t, home, env = envOf(home)) {
  const pidFile = path.join(home, 'link.pid');
  const argv = terminalArgv(['/bin/sh', '-c', 'echo $$ > "$0"; exec "$@"', pidFile, process.execPath, KICKFLIP, 'link']);
  const child = spawn('/bin/sh', ['-c', '{ cat; kill 0; } | { "$@"; echo "exit $?"; kill 0; }', 'sh', ...argv], { cwd: home, env, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  /** @type {import('node:stream').Readable} */ (child.stdio[3]).resume();
  const closed = once(child, 'close');
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (c) => { text += c; });
  t.after(() => {
    for (const pid of [-child.pid, fs.existsSync(pidFile) && Number(fs.readFileSync(pidFile, 'utf8'))]) if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  });
  while (!/PIN: \d{4} \d{4} \(expires/.test(text)) await once(child.stdout, 'data');
  // What the terminal was sent, a redraw of a line counting as a line of its own.
  const lines = () => text.replaceAll('\x1b[2K', '').split(/[\r\n]+/).filter(Boolean);
  return {
    pid: Number(fs.readFileSync(pidFile, 'utf8')),
    pin: /PIN: (\d{4}) (\d{4})/.exec(text).slice(1).join(''),
    type: (keys) => child.stdin.write(keys),
    close: () => child.stdin.end(),
    lines,
    ended: () => closed,
    async exit() {
      await closed;
      return Number(/^exit (\d+)$/.exec(lines().at(-1))?.[1]);
    },
  };
}
const spaced = (pin) => `${pin.slice(0, 4)} ${pin.slice(4)}`;
const livePins = (home) => JSON.parse(fs.readFileSync(signInFile(home), 'utf8')).pins.length;

test('kickflip link off a terminal makes no PIN and exits 2, saying where a signed-in device shows one', () => {
  const home = tempDir('sign-in-cli-');
  const piped = kickflip(home, ['link']);
  assert.deepEqual([piped.status, piped.stdout, piped.stderr.trim()],
    [2, '', 'kickflip: kickflip link is for a person at a terminal; a signed-in device can show a PIN at Hub settings › Devices › Show PIN']);
  assert.equal(fs.existsSync(signInFile(home)), false, 'no PIN was made');
});

test('kickflip link prints just the address and the PIN line, and Ctrl-C voids the PIN', async (t) => {
  const home = tempDir('sign-in-cli-');
  const run = await link(t, home);
  assert.deepEqual(run.lines().slice(0, 2), ['http://127.0.0.1:4599/', `PIN: ${spaced(run.pin)} (expires in 60 s)`],
    'with the tailnet off, this host\'s address, then the PIN');
  assert.equal(livePins(home), 1, 'the PIN is live');
  run.type('\x03');
  assert.equal(await run.exit(), 0);
  assert.equal(run.lines().at(-2), `PIN: ${spaced(run.pin)} (voided)`);
  assert.deepEqual(await redeemPin(run.pin, phone, { home }), { left: 2 }, 'a stopped kickflip link voids its PIN');
});

test('kickflip link exits once its PIN signs a device in, naming the device', async (t) => {
  const home = tempDir('sign-in-cli-');
  const run = await link(t, home);
  assert.ok((await redeemPin(run.pin, phone, { home })).device);
  assert.equal(await run.exit(), 0);
  assert.equal(run.lines().at(-2), `PIN: ${spaced(run.pin)} (used by pixel-8)`);
  assert.doesNotMatch(run.lines().join('\n'), /fresh PIN/);
});

test('kickflip link voids its PIN and ends on SIGHUP', async (t) => {
  const home = tempDir('sign-in-cli-');
  const run = await link(t, home);
  process.kill(run.pid, 'SIGHUP');
  assert.equal(await run.exit(), 0);
  assert.equal(run.lines().at(-2), `PIN: ${spaced(run.pin)} (voided)`);
  assert.equal(livePins(home), 0);
});

// At the real tick the SIGHUP ends it; redrawing without a wait, a failed write gets there first.
test('kickflip link voids its PIN and ends when its terminal closes', async (t) => {
  for (const tick of ['1000', '0']) {
    const home = tempDir('sign-in-cli-');
    const run = await link(t, home, { ...envOf(home), KICKFLIP_LINK_TICK_MS: tick });
    run.close();
    await run.ended();
    assert.equal(livePins(home), 0, `tick ${tick}: the PIN is voided`);
  }
});

test('kickflip devices lists the signed-in devices; unlink signs one out, named or picked with fzf; sign-out signs every one out', async () => {
  const home = tempDir('sign-in-cli-');
  assert.equal(kickflip(home, ['devices']).stdout.trim(), 'No device is signed in. Sign one in with kickflip link.');
  const first = await signIn(home, phone);
  const second = await signIn(home, laptop);
  const third = await signIn(home, { key: 'ip:x', name: 'Chrome on Android', ip: '100.64.0.44' });
  const listed = kickflip(home, ['devices']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(listed.stdout.trim().split('\n').sort(), [
    'Chrome on Android  100.64.0.44  signed in just now · seen just now',
    'Safari on Mac  192.168.1.9  signed in just now · seen just now',
    'pixel-8  100.64.0.31  signed in just now · seen just now',
  ]);

  const named = kickflip(home, ['unlink', 'pixel-8']);
  assert.deepEqual([named.status, named.stdout.trim()], [0, 'Removed pixel-8.'], named.stderr);
  assert.equal(signedIn({ headers: { cookie: `${SIGN_IN_COOKIE}=${first}` } }, home), false);
  assert.equal(kickflip(home, ['unlink', 'nobody']).status, 2);

  const PATH = fakeFzf(home);
  const pick = devicesOf(home).findIndex((d) => d.name === 'Safari on Mac') + 1;
  const picked = inTerminal(home, ['unlink'], { ...envOf(home, PATH), FZF_PICK: String(pick) });
  assert.deepEqual([picked.status, picked.stdout.trim()], [0, 'Removed Safari on Mac.'], picked.stderr);
  assert.match(fs.readFileSync(path.join(home, 'fzf.args'), 'utf8'), /--with-nth 2\.\. --prompt unlink >  --header enter removes the device · esc cancels/);
  assert.equal(signedIn({ headers: { cookie: `${SIGN_IN_COOKIE}=${second}` } }, home), false);
  const cancelled = inTerminal(home, ['unlink'], { ...envOf(home, PATH), FZF_PICK: '0' });
  assert.equal(cancelled.stdout.trim(), 'Nothing removed.');
  assert.equal(signedIn({ headers: { cookie: `${SIGN_IN_COOKIE}=${third}` } }, home), true);

  const out = kickflip(home, ['sign-out']);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), 'Signed out 1 device. Each needs a new PIN from kickflip link.');
  assert.equal(signedIn({ headers: { cookie: `${SIGN_IN_COOKIE}=${third}` } }, home), false);
});

test('kickflip unblock lets a blocked device in again, named or picked with fzf', async () => {
  const home = tempDir('sign-in-cli-');
  assert.equal(kickflip(home, ['unblock']).stdout.trim(), 'No device is blocked.');
  for (const client of [phone, laptop]) for (let i = 0; i < 3; i++) await redeemPin('nope', client, { home });
  assert.equal(blockedClients(home).length, 2);
  const noFzf = kickflip(home, ['unblock']);
  assert.equal(noFzf.status, 2);
  assert.match(noFzf.stderr, /kickflip unblock <device>\n(pixel-8\nSafari on Mac|Safari on Mac\npixel-8)\n/);
  const named = kickflip(home, ['unblock', '100.64.0.31']);
  assert.deepEqual([named.status, named.stdout.trim()], [0, 'Unblocked pixel-8 (100.64.0.31).'], named.stderr);
  const picked = inTerminal(home, ['unblock'], { ...envOf(home, fakeFzf(home)), FZF_PICK: '1' });
  assert.deepEqual([picked.status, picked.stdout.trim()], [0, 'Unblocked Safari on Mac (192.168.1.9).'], picked.stderr);
  assert.deepEqual(blockedClients(home), []);
  assert.deepEqual(await redeemPin('nope', phone, { home }), { left: 2 });
});
