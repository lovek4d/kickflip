// docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md,
// docs/adr/2026-12-04-0305-a-minute-of-swapping-holds-work-and-the-reason-says-the-rate.md
// Whether this host is busy: its load is high or memory holds it. Busy turns on at a 1-minute load of HOLD_LOAD× its
// cores, macOS memory pressure critical, SWAP_READINGS readings running of HOLD_SWAPPING MB a minute or more swapped
// out, or Linux memory stalls of HOLD_STALL%. A busy host stays busy until load is under RELEASE_LOAD× its cores,
// pressure is off critical, a swap hold has read under RELEASE_SWAPPING for SWAP_READINGS readings and stalls are under
// RELEASE_STALL, so it doesn't flap. While memory holds it busy the reason labels it with the process holding the most
// memory. The hub's tick reads the host and keeps ~/.claude/kickflip/machine-state.json, which every other reader goes
// by: heavy work waits while it reads busy (../board/host-eases.mjs), and nothing else does
// ([A busy host holds only heavy work](../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)).
// HOLD_LOAD is where landings ran clearly slow in this Mac's logs, and a landing by itself reads under 1×.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { audit, hubAudit } from './audit.mjs';

const HOLD_LOAD = 2;
const RELEASE_LOAD = 1.5;
// MB a minute swapped out (macOS vm_stat Swapouts, Linux /proc/vmstat pswpout).
const HOLD_SWAPPING = 200;
const RELEASE_SWAPPING = 50;
// A minute of the hub's 15-second tick: the readings in a row that turn a swap hold on, or release it.
const SWAP_READINGS = 4;
// Linux PSI: the share of the last minute every runnable task stalled on memory (/proc/pressure/memory full avg60), %.
const HOLD_STALL = 10;
const RELEASE_STALL = 5;
const READING_EVERY = 10 * 60_000;
// How far back the load samples reach: the Host load sheet draws windows up to 24hr (board/public/ui-sidebar.js loadSheet).
const SAMPLES_FOR = 24 * 60 * 60_000;
// Linux counts pswpout in pages, and Node has no call for the page size; x86-64 and most arm64 kernels use 4 KB.
const LINUX_PAGE = 4096;
const MB = 1024 ** 2;
export const MACHINE_NORMAL = Object.freeze({ state: 'normal', reason: null });

// sysctl kern.memorystatus_vm_pressure_level's levels; null for none, as off macOS.
const PRESSURES = { 1: 'normal', 2: 'warn', 4: 'critical' };
export const pressureOf = (level) => PRESSURES[level] ?? null;

// vm_stat's text → bytes swapped out since boot, null without a Swapouts line.
export function vmStatSwapped(text) {
  const pages = text?.match(/^Swapouts:\s+(\d+)/m);
  const page = text?.match(/page size of (\d+) bytes/);
  return pages && page ? Number(pages[1]) * Number(page[1]) : null;
}

// /proc/vmstat's text → bytes swapped out since boot, null without a pswpout line.
export function procSwapped(text) {
  const pages = text?.match(/^pswpout (\d+)/m);
  return pages ? Number(pages[1]) * LINUX_PAGE : null;
}

// vm_stat's text → bytes in use as Activity Monitor's Memory Used counts them: app memory (anonymous pages less
// purgeable ones), wired and compressed, so the file cache macOS keeps in free memory isn't used; null without those lines.
export function vmStatUsed(text) {
  const page = Number(text?.match(/page size of (\d+) bytes/)?.[1]);
  const pages = (name) => Number(text?.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1] ?? NaN);
  const used = (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * page;
  return Number.isNaN(used) ? null : used;
}

// /proc/meminfo's text → bytes in use, MemTotal less MemAvailable; null without MemAvailable (a kernel before 3.14).
export function procUsed(text) {
  const kb = (field) => Number(text?.match(new RegExp(`^${field}:\\s+(\\d+) kB`, 'm'))?.[1] ?? NaN);
  const used = (kb('MemTotal') - kb('MemAvailable')) * 1024;
  return Number.isNaN(used) ? null : used;
}

// /proc/pressure/memory's text → its full avg60, null without one (a kernel without PSI).
export function memoryStall(text) {
  const full = text?.match(/^full .*\bavg60=([\d.]+)/m);
  return full ? Number(full[1]) : null;
}

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const execFileAsync = promisify(execFile);
const run = (command, args) => execFileAsync(command, args, { encoding: 'utf8', timeout: 2000 }).then(({ stdout }) => stdout, () => null);

// → a promise of {load: the 1-minute load average, cores, pressure: normal | warn | critical | null, swapped: bytes swapped out since
// boot or null, stall: Linux's memory stall share or null, used and total: memory bytes, used null when unread}. Linux
// reads /proc in-process; macOS runs sysctl and vm_stat.
export async function readMachine({ platform = process.platform } = {}) {
  const base = { load: os.loadavg()[0], cores: os.cpus().length, total: os.totalmem() };
  if (platform === 'linux') return { ...base, pressure: null, swapped: procSwapped(readText('/proc/vmstat')), stall: memoryStall(readText('/proc/pressure/memory')), used: procUsed(readText('/proc/meminfo')) };
  const [level, vmStat] = await Promise.all([run('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']), run('vm_stat', [])]);
  return { ...base, pressure: pressureOf(level === null ? null : Number(level.trim())), swapped: vmStatSwapped(vmStat), stall: null, used: vmStatUsed(vmStat) };
}

const UNITS = { B: 1, K: 1024, M: MB, G: 1024 ** 3, T: 1024 ** 4 };

// `top -l 1 -o mem -n 1 -stats pid,mem`'s text → {pid, bytes} of its one process row, null without one. top's MEM is
// the footprint Activity Monitor shows, swapped and compressed pages included.
export function topHolder(text) {
  const row = text.split('\n').map((line) => line.match(/^\s*(\d+)\s+([\d.]+)([BKMGT])[+-]?\s*$/)).findLast(Boolean);
  return row ? { pid: Number(row[1]), bytes: Number(row[2]) * UNITS[row[3]] } : null;
}

// [{status: /proc/<pid>/status, cmdline: /proc/<pid>/cmdline}] → {name, bytes} of the process with the most VmRSS +
// VmSwap, named by its program's file name, else its status Name; null with none.
export function procHolder(procs) {
  let best = null;
  for (const { status, cmdline } of procs) {
    const kb = (field) => Number(status.match(new RegExp(`^${field}:\\s+(\\d+) kB`, 'm'))?.[1] ?? 0);
    const bytes = (kb('VmRSS') + kb('VmSwap')) * 1024;
    if (!bytes || (best && bytes <= best.bytes)) continue;
    const program = cmdline.split('\0')[0];
    best = { name: program ? path.basename(program) : status.match(/^Name:\s+(.*)$/m)[1], bytes };
  }
  return best;
}

const HOLDER_TIMEOUT = 15_000;

// → {name, bytes} of the process holding the most memory, or null when it can't be read. macOS's top takes about 3 s,
// so the hub's tick reads it only while memory holds the host busy, once every READING_EVERY.
async function readMemoryHolder({ platform = process.platform } = {}) {
  if (platform === 'linux') {
    const pids = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name));
    return procHolder(pids.flatMap((pid) => {
      const status = readText(`/proc/${pid}/status`);
      return status ? [{ status, cmdline: readText(`/proc/${pid}/cmdline`) ?? '' }] : [];
    }));
  }
  try {
    const { stdout } = await execFileAsync('top', ['-l', '1', '-o', 'mem', '-n', '1', '-stats', 'pid,mem'], { timeout: HOLDER_TIMEOUT });
    const top = topHolder(stdout);
    if (!top) return null;
    const { stdout: comm } = await execFileAsync('ps', ['-p', String(top.pid), '-o', 'comm='], { timeout: HOLDER_TIMEOUT });
    return comm.trim() ? { name: path.basename(comm.trim()), bytes: top.bytes } : null;
  } catch { return null; }
}

// Bytes as the reason words them: GB from 1 GB (a decimal under 10), else MB.
export function sizeWords(bytes) {
  const gb = bytes / 1024 ** 3;
  if (gb >= 10) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${Math.round(gb * 10) / 10} GB`;
  return `${Math.round(bytes / MB)} MB`;
}

// MB a minute swapped out between two readings taken ms apart; null when either is unread or the counter went back (a reboot).
function swappingRate(before, now, ms) {
  if (before?.swapped == null || now.swapped == null || ms <= 0 || now.swapped < before.swapped) return null;
  return Math.round(((now.swapped - before.swapped) / MB) * (60_000 / ms));
}

// The swap rates of the last SWAP_READINGS readings, now's last; an unread one is null.
const recentSwaps = (kept, now) => [...(kept?.swaps ?? []), now.swapping ?? null].slice(-SWAP_READINGS);

// The causes under which memory holds the host busy.
const MEMORY_CAUSES = ['memory pressure critical', 'swapping', 'memory stalls'];

// Why the host is busy after reading now (with its swapping), from kept, what the state file held before it ({state,
// cause, swaps}, null without a file): memory pressure critical | swapping | memory stalls | load high, or null for
// normal. An unread swap rate is neither at HOLD_SWAPPING nor at RELEASE_SWAPPING.
export function busyCause(kept, now) {
  if (now.pressure === 'critical') return 'memory pressure critical';
  const swaps = recentSwaps(kept, now);
  // Critical pressure releases by the swap line too: swapping that went on under it holds until it has been calm.
  const swapping = kept?.cause === 'swapping' || kept?.cause === 'memory pressure critical'
    ? swaps.some((rate) => rate >= RELEASE_SWAPPING)
    : swaps.length === SWAP_READINGS && swaps.every((rate) => rate >= HOLD_SWAPPING);
  if (swapping) return 'swapping';
  if ((now.stall ?? 0) >= (MEMORY_CAUSES.includes(kept?.cause) ? RELEASE_STALL : HOLD_STALL)) return 'memory stalls';
  return now.load >= (kept?.state === 'busy' ? RELEASE_LOAD : HOLD_LOAD) * now.cores ? 'load high' : null;
}

// A cause as the reason words it: swapping says its rate now, then the memory pressure, or Linux's memory stalls.
function causeWords(cause, { swapping, pressure, stall }) {
  if (cause === 'memory stalls') return `memory stalls ${stall}%`;
  if (cause !== 'swapping') return cause;
  const rate = swapping == null ? '' : ` ${sizeWords(swapping * MB)}/min`;
  const beside = pressure ? `, memory pressure ${pressure}` : stall == null ? '' : `, memory stalls ${stall}%`;
  return `swapping${rate}${beside}`;
}

export const machineFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'machine-state.json');
const readFile = (home) => { try { return JSON.parse(fs.readFileSync(machineFile(home), 'utf8')); } catch { return null; } };

// The state the hub's tick last kept: {state: busy, cause (busyCause), reason, its words, since: when it turned
// busy} or MACHINE_NORMAL, also without a file.
export function readMachineState(home = os.homedir()) {
  const kept = readFile(home);
  return kept?.state === 'busy' ? { state: 'busy', cause: kept.cause, reason: kept.reason, since: kept.since } : MACHINE_NORMAL;
}

// Which of the Host load sheet's rows hold the host busy, each turning orange for its own cause: busy load | memory |
// both, null while normal, with the reason the tick kept. Load holds beside memory from HOLD_LOAD× its cores until it is
// under RELEASE_LOAD×, as it would alone.
export function readMachineHold(home = os.homedir()) {
  const kept = readFile(home);
  if (kept?.state !== 'busy') return { busy: null, reason: null };
  const memory = MEMORY_CAUSES.includes(kept.cause);
  return { busy: memory && kept.load_high ? 'both' : memory ? 'memory' : 'load', reason: kept.reason };
}

// The 1-minute load and the memory used (bytes, null when unread) the hub's tick sampled once a minute over the last 24
// hours, oldest first: [{at, load, used}], [] without a file (docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md).
export const readMachineSamples = (home = os.homedir()) => readFile(home)?.samples ?? [];

const memoryWords = (r) => `Memory pressure is ${r.pressure ?? 'unread'}, ${r.swapping == null ? 'swapping is unread' : `${r.swapping} MB a minute swapped out`}${r.stall == null ? '' : `, memory stalls ${r.stall}%`}`;

// The hub's tick: reads the host, keeps the state file with its first reading of each minute over the last 24 hours as
// samples, and puts each change and one reading every 10 minutes in the hub's audit log (shared/audit.mjs), so the
// thresholds can be checked against what this host reads. While memory holds it busy it reads holder() once every
// READING_EVERY and labels the reason with it.
/** @param {{home?: string, reading?: any, now?: Date, holder?: () => Promise<{name: string, bytes: number} | null>}} [options] */
export async function checkMachine({ home = os.homedir(), reading: read = readMachine(), now = new Date(), holder = readMemoryHolder } = {}) {
  const reading = await read;
  const previous = readFile(home);
  const was = previous?.state ?? 'normal';
  const current = { ...reading, swapping: swappingRate(previous?.reading, reading, now.getTime() - Date.parse(previous?.at)) };
  const cause = busyCause(previous, current);
  const swaps = recentSwaps(previous, current);
  const state = cause ? 'busy' : 'normal';
  const memory = MEMORY_CAUSES.includes(cause);
  // Whether load holds the host busy, beside memory or alone (readMachineHold).
  const loadHigh = cause === 'load high' || (memory && current.load >= (previous?.load_high ? RELEASE_LOAD : HOLD_LOAD) * current.cores);
  const keptHolder = memory && previous?.holder && now.getTime() - Date.parse(previous.holder.at) < READING_EVERY ? previous.holder : null;
  const held = memory ? keptHolder ?? { ...(await holder()), at: now.toISOString() } : null;
  const label = held?.name ? ` (largest process: ${held.name}, ${sizeWords(held.bytes)})` : '';
  const reason = cause && `${causeWords(cause, current)}${label}`;
  const inputs = { reading: current, previous: previous?.state ?? null, hold: HOLD_LOAD, release: RELEASE_LOAD, swaps, swapping: { hold: HOLD_SWAPPING, release: RELEASE_SWAPPING, readings: SWAP_READINGS }, stall: { hold: HOLD_STALL, release: RELEASE_STALL } };
  const load = `1-minute load ${current.load.toFixed(1)}`;
  const changed = state !== was;
  const due = !previous?.logged_at || now.getTime() - Date.parse(previous.logged_at) >= READING_EVERY;
  if (changed && state === 'busy') {
    const why = cause === 'memory pressure critical' ? 'memory pressure is critical'
      : cause === 'swapping' ? `swapping has been ${HOLD_SWAPPING} MB a minute or more for a minute, now ${current.swapping} MB a minute`
        : cause === 'memory stalls' ? `memory stalls are ${current.stall}%, at least ${HOLD_STALL}%`
          : `${load} is at least ${HOLD_LOAD}× its ${current.cores} cores`;
    audit(hubAudit(home), { call: 'machine-busy', result: state, reason: `The host is busy: ${why}${label}, so heavy work waits.`, inputs }, { now });
  } else if (changed) {
    audit(hubAudit(home), { call: 'machine-eased', result: state, reason: `${memoryWords(current)} and ${load} is under ${RELEASE_LOAD}× its ${current.cores} cores, so heavy work starts again.`, inputs }, { now });
  } else if (due) {
    audit(hubAudit(home), { call: 'machine-reading', result: state, reason: `${memoryWords(current)} and ${load} on ${current.cores} cores.`, inputs }, { now });
  }
  const since = state === 'busy' ? (was === 'busy' && previous.since) || now.toISOString() : null;
  const minute = (at) => Math.floor(Date.parse(at) / 60_000);
  // One dated after now was taken before the clock was set back, and goes, so the kept ones stay in time order.
  const kept = (previous?.samples ?? []).filter((s) => { const age = now.getTime() - Date.parse(s.at); return age >= 0 && age < SAMPLES_FOR; });
  const samples = kept.at(-1) && minute(kept.at(-1).at) === minute(now.toISOString()) ? kept : [...kept, { at: now.toISOString(), load: current.load, used: current.used ?? null }];
  const next = { state, cause, load_high: loadHigh, reason, since, at: now.toISOString(), reading: current, swaps, holder: held, logged_at: changed || due ? now.toISOString() : previous.logged_at, samples };
  const file = machineFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next) + '\n');
  fs.renameSync(tmp, file);
  return next;
}
