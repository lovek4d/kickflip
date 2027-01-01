import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { busyCause, pressureOf, checkMachine, readMachineState, readMachineHold, readMachineSamples, readMachine, machineFile, vmStatSwapped, vmStatUsed, procUsed, procSwapped, memoryStall, topHolder, procHolder, sizeWords } from './machine-gate.mjs';
import { hubAudit, readAudit } from './audit.mjs';
import { tempDir } from './temp-dir.mjs';

const reading = (load, pressure = 'warn', cores = 10, memory = {}) => ({ load, cores, pressure, swapped: null, stall: null, ...memory });
const noHolder = async () => { throw new Error('read a memory holder while memory was calm'); };
// The host's state after one reading, from the state was alone.
const machineState = (was, now) => (busyCause({ state: was }, now) ? 'busy' : 'normal');
const GB = 1024 ** 3;

function fixture(t) {
  const home = tempDir('machine-gate-');
  return home;
}

test('sysctl pressure levels read normal, warn and critical, and anything else reads unknown', async () => {
  assert.deepEqual([1, 2, 4, 0, NaN, null].map(pressureOf), ['normal', 'warn', 'critical', null, null, null]);
  const now = await readMachine();
  assert.equal(typeof now.load, 'number');
  assert.equal(now.cores, os.cpus().length);
  assert.ok(['normal', 'warn', 'critical', null].includes(now.pressure));
  // This Mac reads its swapouts from vm_stat; Linux reads /proc/vmstat and its memory stalls from /proc/pressure/memory.
  assert.equal(typeof now.swapped, 'number');
  assert.equal(now.stall, process.platform === 'linux' ? now.stall : null);
  assert.equal(now.total, os.totalmem(), 'memory used of the total, both read');
  assert.ok(now.used > 0 && now.used < now.total);
});

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                6207.
Pages active:                            240829.
Pages wired down:                        151866.
Pages purgeable:                           2677.
File-backed pages:                       163798.
Anonymous pages:                         317225.
Pages occupied by compressor:            367927.
Swapouts:                                107428.
`;

test('memory used reads as Activity Monitor counts it on macOS, app memory, wired and compressed, and as MemTotal less MemAvailable on Linux', () => {
  assert.equal(vmStatUsed(VM_STAT), (317225 - 2677 + 151866 + 367927) * 16384, 'file-backed cache and free pages are not used');
  assert.equal(vmStatUsed(VM_STAT.replace(/^Anonymous pages.*$/m, '')), null);
  assert.equal(vmStatUsed(null), null);
  const meminfo = 'MemTotal:       32768000 kB\nMemFree:         1000000 kB\nMemAvailable:   12288000 kB\nBuffers:          200000 kB\n';
  assert.equal(procUsed(meminfo), (32768000 - 12288000) * 1024);
  assert.equal(procUsed('MemTotal:       32768000 kB\n'), null, 'a kernel without MemAvailable');
  assert.equal(procUsed(null), null);
});

test('the Mac turns busy at critical pressure or a 1-minute load of 2× its cores, and eases only at warn or lower and under 1.5×', () => {
  assert.equal(machineState('normal', reading(19.9)), 'normal');
  assert.equal(machineState('normal', reading(20)), 'busy');
  assert.equal(machineState('normal', reading(8, 'warn', 4)), 'busy', 'by the cores it has');
  assert.equal(machineState('normal', reading(1, 'critical')), 'busy');
  assert.equal(machineState(undefined, reading(20)), 'busy', 'no earlier state reads as normal');
  // Once busy, it stays busy until pressure is off critical and load is under the release point.
  assert.equal(machineState('busy', reading(15)), 'busy');
  assert.equal(machineState('busy', reading(14.9, 'critical')), 'busy');
  assert.equal(machineState('busy', reading(14.9, 'warn')), 'normal');
  assert.equal(machineState('busy', reading(5, null)), 'normal', 'a Mac whose pressure reads unknown goes by load alone');
});

const largest = async () => ({ name: 'fseventsd', bytes: 12 * GB });
const LABEL = '(largest process: fseventsd, 12 GB)';
const held = (rate, pressure = 'memory pressure warn') => `swapping ${rate}/min, ${pressure} ${LABEL}`;
// A host the hub's tick reads every 15 seconds. tick(rate) takes the next reading, rate the MB a minute swapped out
// since the one before, or null when the swap count can't be read; → why the gate then holds work, null when it doesn't.
function ticking(t, { pressure = 'warn', stall = null, holder = largest } = {}) {
  const home = fixture(t);
  let swapped = 1000 * 1024 ** 2;
  let n = 0;
  const tick = async (rate, now = {}) => {
    swapped += ((rate ?? 0) / 4) * 1024 ** 2;
    await checkMachine({ home, reading: { load: 1, cores: 10, pressure, stall, swapped: rate === null ? null : swapped, ...now }, now: new Date(Date.parse('2026-12-04T05:00:00Z') + n++ * 15_000), holder });
    return readMachineState(home).reason;
  };
  const ticks = async (rates, now) => {
    const reasons = [];
    for (const rate of rates) reasons.push(await tick(rate, now));
    return reasons;
  };
  return { tick, ticks };
}

test('swapping at 200 MB a minute or more for a minute, 4 readings, holds work', async (t) => {
  const burst = ticking(t, { holder: noHolder });
  assert.deepEqual(await burst.ticks([0, 900, 900, 900, 199, 900, 900, 900]), Array(8).fill(null), 'under a minute holds nothing');
  const { tick, ticks } = ticking(t);
  assert.deepEqual(await ticks([0, 200, 200, 200]), Array(4).fill(null));
  assert.equal(await tick(420), held('420 MB'));
  assert.equal(await tick(null), `swapping, memory pressure warn ${LABEL}`, 'one failed swap read releases nothing');
  const unread = ticking(t, { holder: noHolder });
  assert.deepEqual(await unread.ticks([0, 400, 400, null, 400, 400, 400]), Array(7).fill(null), 'nor counts toward a hold');
});

test('a minute under 50 MB a minute, 4 readings, releases the swap hold', async (t) => {
  const { tick, ticks } = ticking(t);
  await ticks([0, 400, 400, 400, 400]);
  assert.deepEqual(await ticks([49, 0, 49]), [held('49 MB'), held('0 MB'), held('49 MB')], 'held through a calm under a minute, reading the rate now');
  assert.equal(await tick(50), held('50 MB'), 'a reading at the release line starts the minute over');
  assert.deepEqual(await ticks([0, 0, 0]), Array(3).fill(held('0 MB')));
  assert.equal(await tick(0), null);
  assert.deepEqual(await ticks([900, 900, 900]), [null, null, null], 'and the next hold takes its own minute');
});

test('the swap rate reads in GB from 1 GB a minute, beside the pressure, and alone when nothing else is read', async (t) => {
  const mac = ticking(t, { pressure: 'normal' });
  assert.equal((await mac.ticks([0, 6600, 6600, 6600, 6600])).at(-1), held('6.4 GB', 'memory pressure normal'));
  const bare = ticking(t, { pressure: null, holder: async () => null });
  assert.equal((await bare.ticks([0, 420, 420, 420, 420])).at(-1), 'swapping 420 MB/min');
});

test('Linux words swapping with its memory stalls, and stalls of 10% hold at once until under 5%', async (t) => {
  const swap = ticking(t, { pressure: null, stall: 3 });
  assert.equal((await swap.ticks([0, 420, 420, 420, 420])).at(-1), held('420 MB', 'memory stalls 3%'));
  const { tick } = ticking(t, { pressure: null, stall: 0 });
  assert.equal(await tick(0, { stall: 9.9 }), null);
  assert.equal(await tick(0, { stall: 10 }), `memory stalls 10% ${LABEL}`, 'PSI is already a minute average');
  assert.equal(await tick(0, { stall: 5 }), `memory stalls 5% ${LABEL}`);
  assert.equal(await tick(0, { stall: 4.9 }), null);
});

test('critical pressure holds at once and eases off critical, or after a calm minute when swapping went on under it', async (t) => {
  // A warn level alone never holds, as this Mac reads warn on a normal day.
  const calm = ticking(t);
  assert.equal(await calm.tick(0), null);
  assert.equal(await calm.tick(0, { pressure: 'critical' }), `memory pressure critical ${LABEL}`);
  assert.equal(await calm.tick(0), null);
  const busy = ticking(t);
  await busy.tick(0);
  assert.equal(await busy.tick(900, { pressure: 'critical' }), `memory pressure critical ${LABEL}`);
  assert.deepEqual(await busy.ticks([0, 0, 0]), Array(3).fill(held('0 MB')));
  assert.equal(await busy.tick(0), null);
});

test('a host busy on load is not kept busy by a swap burst', async (t) => {
  const { tick } = ticking(t, { holder: noHolder });
  await tick(0);
  assert.equal(await tick(900, { load: 41 }), 'load high');
  assert.equal(await tick(100, { load: 35 }), 'load high');
  assert.equal(await tick(100), null);
});

test('vm_stat, /proc/vmstat and /proc/pressure/memory read as bytes swapped out and the stall share', () => {
  assert.equal(vmStatSwapped('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  3569.\nSwapins:  395688531.\nSwapouts:  408999872.\n'), 408999872 * 16384);
  assert.equal(vmStatSwapped('Mach Virtual Memory Statistics: (page size of 4096 bytes)\nSwapouts: 10.\n'), 40960);
  assert.equal(vmStatSwapped('nothing'), null);
  assert.equal(vmStatSwapped(null), null);
  assert.equal(procSwapped('pswpin 12\npswpout 1000\npgpgin 5\n'), 1000 * 4096);
  assert.equal(procSwapped('pgpgin 5\n'), null);
  assert.equal(memoryStall('some avg10=31.20 avg60=22.75 avg300=4.10 total=1\nfull avg10=12.00 avg60=10.50 avg300=2.00 total=2\n'), 10.5);
  assert.equal(memoryStall(null), null, 'a kernel without PSI reads none');
});

test('the memory holder is the process with the largest footprint: top on macOS, VmRSS and VmSwap on Linux', () => {
  assert.deepEqual(topHolder('Processes: 812 total\nPhysMem: 15G used\n\nPID   MEM  \n2631  44G+ \n'), { pid: 2631, bytes: 44 * 1024 ** 3 });
  assert.deepEqual(topHolder('PID   MEM\n360   1688M\n'), { pid: 360, bytes: 1688 * 1024 ** 2 });
  assert.equal(topHolder('PID MEM\n'), null);
  const status = (name, rss, swap) => `Name:\t${name}\nUmask:\t0022\nVmRSS:\t ${rss} kB\nVmSwap:\t ${swap} kB\n`;
  assert.deepEqual(procHolder([
    { status: status('node', 900_000, 0), cmdline: '/usr/bin/node\0server.js\0' },
    { status: status('chrome', 400_000, 3_000_000), cmdline: '/opt/google/chrome/chrome\0--type=renderer\0' },
    { status: 'Name:\tkthreadd\n', cmdline: '' },
  ]), { name: 'chrome', bytes: 3_400_000 * 1024 }, 'swapped pages count, which RSS alone leaves out');
  assert.deepEqual(procHolder([{ status: status('long-kernel-nam', 10, 0), cmdline: '' }]), { name: 'long-kernel-nam', bytes: 10240 });
  assert.equal(procHolder([]), null);
  assert.deepEqual([44 * 1024 ** 3, 2.5 * 1024 ** 3, 1688 * 1024 ** 2, 512 * 1024 ** 2].map(sizeWords), ['44 GB', '2.5 GB', '1.6 GB', '512 MB']);
});

test('the hub tick keeps the state file and audits each change and a reading every 10 minutes', async (t) => {
  const home = fixture(t);
  const at = (minutes) => new Date(Date.parse('2026-11-06T01:00:00Z') + minutes * 60_000);
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null }, 'no file reads normal');
  const holder = async () => ({ name: 'Activity Monitor', bytes: 44 * 1024 ** 3 });
  await checkMachine({ home, reading: reading(15), now: at(0), holder: noHolder });
  await checkMachine({ home, reading: reading(16), now: at(1), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null });
  await checkMachine({ home, reading: reading(41.2, 'critical'), now: at(2), holder });
  assert.deepEqual(readMachineState(home), { state: 'busy', cause: 'memory pressure critical', reason: 'memory pressure critical (largest process: Activity Monitor, 44 GB)', since: at(2).toISOString() });
  await checkMachine({ home, reading: reading(35, 'warn'), now: at(3), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'busy', cause: 'load high', reason: 'load high', since: at(2).toISOString() }, 'since stays while it stays busy');
  await checkMachine({ home, reading: reading(35, 'warn'), now: at(13), holder: noHolder });
  await checkMachine({ home, reading: reading(14, 'warn'), now: at(14), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null });
  const file = JSON.parse(fs.readFileSync(machineFile(home), 'utf8'));
  assert.deepEqual(file.reading, { ...reading(14, 'warn'), swapping: null });
  assert.equal(file.at, at(14).toISOString());
  const log = readAudit(hubAudit(home), { now: at(15) });
  assert.deepEqual(log.map((e) => [e.at.slice(14, 16), e.call, e.result]), [
    ['00', 'machine-reading', 'normal'], ['02', 'machine-busy', 'busy'], ['13', 'machine-reading', 'busy'], ['14', 'machine-eased', 'normal'],
  ]);
  assert.match(log[1].reason, /memory pressure is critical/);
  assert.match(log[3].reason, /under 1\.5× its 10 cores/);
  assert.deepEqual(log[1].inputs, {
    reading: { ...reading(41.2, 'critical'), swapping: null }, previous: 'normal', hold: 2, release: 1.5,
    swaps: [null, null, null], swapping:{ hold: 200, release: 50, readings: 4 }, stall: { hold: 10, release: 5 },
  });
});

test('the hub tick reads the memory holder while swapping holds the host busy, again every 10 minutes, and audits why', async (t) => {
  const home = fixture(t);
  const at = (seconds) => new Date(Date.parse('2026-11-30T05:00:00Z') + seconds * 1000);
  const holders = [];
  const holder = async () => { holders.push(holders.length); return { name: 'Activity Monitor', bytes: (43 + holders.length) * GB }; };
  // Swapped-out bytes since boot, read every 15 seconds: 100 MB is 400 MB a minute.
  const swappedAt = (mb) => reading(10, 'warn', 10, { swapped: mb * 1024 ** 2 });
  for (let i = 0; i < 4; i++) await checkMachine({ home, reading: swappedAt(1000 + i * 100), now: at(i * 15), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null }, 'three readings over the line');
  assert.equal(JSON.parse(fs.readFileSync(machineFile(home), 'utf8')).reading.swapping, 400);
  await checkMachine({ home, reading: swappedAt(1400), now: at(60), holder });
  assert.deepEqual(readMachineState(home), { state: 'busy', cause: 'swapping', reason: 'swapping 400 MB/min, memory pressure warn (largest process: Activity Monitor, 44 GB)', since: at(60).toISOString() });
  await checkMachine({ home, reading: swappedAt(1500), now: at(75), holder: noHolder });
  assert.equal(holders.length, 1, 'the holder is kept between readings');
  await checkMachine({ home, reading: swappedAt(5500), now: at(660), holder });
  assert.match(readMachineState(home).reason, /\(largest process: Activity Monitor, 45 GB\)$/, 'read again after 10 minutes');
  for (let i = 1; i <= 4; i++) await checkMachine({ home, reading: swappedAt(5500 + i * 10), now: at(660 + i * 15), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null }, '40 MB a minute is under the release line');
  // A reboot resets the counter: the drop reads as unread, not as a rate.
  await checkMachine({ home, reading: swappedAt(5), now: at(735), holder: noHolder });
  assert.equal(JSON.parse(fs.readFileSync(machineFile(home), 'utf8')).reading.swapping, null);
  const log = readAudit(hubAudit(home), { now: at(800) });
  const busy = log.find((e) => e.call === 'machine-busy');
  assert.equal(busy.reason, 'The host is busy: swapping has been 200 MB a minute or more for a minute, now 400 MB a minute (largest process: Activity Monitor, 44 GB), so heavy work waits.');
  assert.deepEqual(busy.inputs.swaps, [400, 400, 400, 400]);
  assert.match(log.find((e) => e.call === 'machine-eased').reason, /40 MB a minute swapped out/);
});

test('a holder that gives no answer leaves the reason bare and is not read again until 10 minutes pass', async (t) => {
  const home = fixture(t);
  const at = (seconds) => new Date(Date.parse('2026-11-30T05:00:00Z') + seconds * 1000);
  let reads = 0;
  const holder = async () => { reads++; return null; };
  await checkMachine({ home, reading: reading(1, 'critical'), now: at(0), holder });
  await checkMachine({ home, reading: reading(1, 'critical'), now: at(15), holder });
  assert.deepEqual(readMachineState(home), { state: 'busy', cause: 'memory pressure critical', reason: 'memory pressure critical', since: at(0).toISOString() });
  assert.equal(reads, 1);
});

// docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md
test('the hub tick keeps one load sample a minute for the last 24 hours', async (t) => {
  const home = fixture(t);
  const start = Date.parse('2026-11-06T01:00:10Z');
  const at = (seconds) => new Date(start + seconds * 1000);
  // Four ticks a minute, as the hub's 15-second tick runs: one sample each wall-clock minute.
  for (let s = 0; s < 3 * 60; s += 15) await checkMachine({ home, reading: reading(s / 10), now: at(s) });
  const samples = () => readMachineSamples(home);
  assert.deepEqual(samples().map((x) => [x.at.slice(11, 19), x.load]), [['01:00:10', 0], ['01:01:10', 6], ['01:02:10', 12]]);
  for (let m = 3; m <= 75; m++) await checkMachine({ home, reading: reading(m), now: at(m * 60) });
  assert.equal(samples().length, 76, 'an hour and a quarter, all kept');
  assert.equal(samples()[0].load, 0);
  const DAY = 24 * 60;
  for (let m = 76; m <= DAY + 15; m++) await checkMachine({ home, reading: reading(m), now: at(m * 60) });
  assert.equal(samples().length, DAY, 'the last 24 hours alone');
  assert.equal(samples()[0].load, 16);
  assert.equal(samples().at(-1).load, DAY + 15);
  assert.deepEqual(readMachineSamples(fixture(t)), [], 'no file has no samples');
});

test('a clock set back drops the samples dated after it, so the kept ones stay in time order', async (t) => {
  const home = fixture(t);
  const at = (minute) => new Date(Date.parse('2026-11-06T01:00:00Z') + minute * 60_000);
  const tick = (minute, load) => checkMachine({ home, reading: reading(load), now: at(minute) });
  for (let m = 0; m <= 5; m++) await tick(m, m);
  // Set back into minute 2, which has its sample: the ones after it go, and minute 3 gets a new one.
  await tick(2.5, 20);
  assert.deepEqual(readMachineSamples(home).map((s) => s.load), [0, 1, 2]);
  await tick(3.5, 21);
  assert.deepEqual(readMachineSamples(home).map((s) => s.load), [0, 1, 2, 21]);
});

test('each sample keeps the memory used beside the load, null when it was not read', async (t) => {
  const home = fixture(t);
  const at = (minutes) => new Date(Date.parse('2026-12-04T01:00:00Z') + minutes * 60_000);
  await checkMachine({ home, reading: reading(2, 'normal', 10, { used: 12 * GB, total: 16 * GB }), now: at(0) });
  await checkMachine({ home, reading: reading(3, 'normal'), now: at(1) });
  assert.deepEqual(readMachineSamples(home), [{ at: at(0).toISOString(), load: 2, used: 12 * GB }, { at: at(1).toISOString(), load: 3, used: null }]);
});

test('the hold says which rows hold the host busy: load, memory or both, each releasing by its own line', async (t) => {
  const home = fixture(t);
  const at = (minutes) => new Date(Date.parse('2026-12-04T01:00:00Z') + minutes * 60_000);
  const holder = async () => ({ name: 'node', bytes: 3 * GB });
  const step = async (m, load, pressure) => { await checkMachine({ home, reading: reading(load, pressure), now: at(m), holder }); return readMachineHold(home); };
  const memory = 'memory pressure critical (largest process: node, 3 GB)';
  assert.deepEqual(readMachineHold(home), { busy: null, reason: null }, 'no file is not busy');
  assert.deepEqual(await step(0, 5, 'warn'), { busy: null, reason: null });
  assert.deepEqual(await step(1, 41, 'warn'), { busy: 'load', reason: 'load high' });
  assert.deepEqual(await step(2, 35, 'critical'), { busy: 'both', reason: memory }, 'load over its release line still holds beside memory');
  assert.deepEqual(await step(3, 14, 'critical'), { busy: 'memory', reason: memory }, 'load under 1.5× its cores no longer holds');
  assert.deepEqual(await step(4, 19, 'critical'), { busy: 'memory', reason: memory }, 'and holds again only at 2×');
  assert.deepEqual(await step(5, 20,'critical'), { busy: 'both', reason: memory });
  assert.deepEqual(await step(6, 2, 'warn'), { busy: null, reason: null });
});
