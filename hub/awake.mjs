// Keep awake (docs/adr/2026-11-09-1200-keep-awake-is-a-toggle-that-holds-the-mac-awake-only-on-ac-power.md): while settings.json's
// keep_awake is true, the hub runs `caffeinate -s`, which holds the Mac awake only while it is on AC power and holds nothing
// on battery, and it keeps running through a hub restart
// (docs/adr/2026-12-02-0145-caffeinate-outlives-the-hub-and-the-next-hub-takes-it-over.md). Only macOS has caffeinate.
import { spawn as spawnChild } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ps as psAnswer } from './live.mjs';
import { read as readSettingsFile, update as updateSettings } from '../shared/hub-settings.mjs';

const OS_NAMES = { linux: 'Linux', win32: 'Windows', freebsd: 'FreeBSD' };
// null on macOS, else why Keep awake can't run on this host.
export const awakeUnsupported = (platform = process.platform) => (platform === 'darwin' ? null
  : `macOS only · this host runs ${OS_NAMES[platform] || platform}`);

// Holds the Mac from idle sleep, half asleep (DarkWake) included, until release is called or process pid ends, whichever
// comes first: the host's turn holds it for as long as a heavy job runs (../board/turn-line.mjs). Apart from Keep awake's
// -s, which it leaves as it is. → release(); off macOS it holds nothing.
export function holdAwake(pid = process.pid, { platform = process.platform, spawn = spawnChild } = {}) {
  if (awakeUnsupported(platform)) return () => {};
  const c = spawn('caffeinate', ['-i', '-w', String(pid)], { stdio: 'ignore' });
  c.on('error', (e) => console.error(`awake: caffeinate failed: ${e.message}`));
  c.unref();
  return () => { c.kill(); };
}

// Whether Keep awake is on.
export const awakeOn = (file = readSettingsFile()) => file.keep_awake === true;

// Turns Keep awake on or off. Throws {status: 409} off macOS.
export async function setKeepAwake(on, { platform = process.platform } = {}) {
  const unsupported = awakeUnsupported(platform);
  if (unsupported) throw Object.assign(new Error(`Keep awake runs caffeinate, ${unsupported}.`), { status: 409 });
  await updateSettings(({ keep_awake: _, keep_awake_until: __, ...rest }) => (on ? { ...rest, keep_awake: true } : rest), undefined, {}, ['keep-awake']);
}

// The pid of the caffeinate that holds the Mac awake, saved while Keep awake is on.
const pidFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'caffeinate.pid');
const COMMAND = 'caffeinate -s';

// The host's one caffeinate. It is detached and outlives the hub that started it, so a hub's restart leaves no gap: the
// next hub's apply() finds it by its saved pid. apply() starts or ends it to match the setting, and starts another when
// it has died; end() ends it whatever the setting. Both act on the saved pid only while ps lists it as caffeinate -s, since
// pids get reused, and while ps gives no answer they leave everything as it is, for the next apply().
// Each runs once the one before it has ended, so two never start two caffeinates.
// spawn(command, args, options) → the child process; ps(argv) → ps's answer (live.mjs ps); kill(pid, signal).
/** @param {{log?: (line: string) => void, platform?: NodeJS.Platform, spawn?: any, ps?: any, kill?: any}} [options] */
export function caffeinate({ log = () => {}, platform = process.platform, spawn = spawnChild, ps = psAnswer, kill = process.kill } = {}) {
  // {pid: the saved one, or null with none saved, runs: whether it is caffeinate -s, or null when ps gave no answer}
  async function saved() {
    let pid;
    try { pid = Number(fs.readFileSync(pidFile(), 'utf8')); } catch { return { pid: null, runs: false }; }
    const answer = await ps(['-o', 'command=', '-p', String(pid)]);
    return { pid, runs: answer === null ? null : answer.trim() === COMMAND };
  }
  async function end() {
    const { pid, runs } = await saved();
    if (pid === null) return;
    if (runs === null) { log(`keep awake: ps gave no answer, so caffeinate (pid ${pid}) is left as it is`); return; }
    if (runs) {
      log(`keep awake: stopping caffeinate (pid ${pid})`);
      try { kill(pid, 'SIGTERM'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    }
    fs.rmSync(pidFile(), { force: true });
  }
  async function apply() {
    const file = readSettingsFile();
    if ('keep_awake_until' in file) {
      // The old timed setting: only forever carries over, as on.
      await updateSettings(({ keep_awake_until: old, ...rest }) => (old === 'forever' ? { ...rest, keep_awake: true } : rest));
      return apply();
    }
    if (awakeUnsupported(platform) || !awakeOn(file)) return end();
    if ((await saved()).runs !== false) return;
    const [command, ...args] = COMMAND.split(' ');
    const c = spawn(command, args, { stdio: 'ignore', detached: true });
    c.on('error', (e) => log(`keep awake: caffeinate failed: ${e.message}`));
    c.unref();
    if (!c.pid) return;
    fs.writeFileSync(pidFile(), String(c.pid));
    log(`keep awake: caffeinate -s (pid ${c.pid}) until turned off`);
  }
  let last = Promise.resolve();
  const inTurn = (step) => () => (last = last.catch(() => {}).then(step));
  return { apply: inTurn(apply), end: inTurn(end) };
}
