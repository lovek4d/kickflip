import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { machineState, pressureOf, checkMachine, readMachineState, readMachineSamples, readMachine, machineFile, vmStatSwapped, procSwapped, memoryStall, topHolder, procHolder, sizeWords } from './machine-gate.mjs';
import { hubAudit, readAudit } from './audit.mjs';
import { tempDir } from './temp-dir.mjs';

const reading = (load, pressure = 'warn', cores = 10, memory = {}) => ({ load, cores, pressure, swapped: null, stall: null, ...memory });
const noHolder = async () => { throw new Error('read a memory holder while memory was calm'); };

function fixture(t) {
  const home = tempDir('machine-gate-');
  return home;
}

test('sysctl pressure levels read normal, warn and critical, and anything else reads unknown', () => {
  assert.deepEqual([1, 2, 4, 0, NaN, null].map(pressureOf), ['normal', 'warn', 'critical', null, null, null]);
  const now = readMachine();
  assert.equal(typeof now.load, 'number');
  assert.equal(now.cores, os.cpus().length);
  assert.ok(['normal', 'warn', 'critical', null].includes(now.pressure));
  // This Mac reads its swapouts from vm_stat; Linux reads /proc/vmstat and its memory stalls from /proc/pressure/memory.
  assert.equal(typeof now.swapped, 'number');
  assert.equal(now.stall, process.platform === 'linux' ? now.stall : null);
});

test('the Mac turns busy at critical pressure or a 1-minute load of 4× its cores, and eases only at warn or lower and under 3×', () => {
  assert.equal(machineState('normal', reading(39.9)), 'normal');
  assert.equal(machineState('normal', reading(40)), 'busy');
  assert.equal(machineState('normal', reading(1, 'critical')), 'busy');
  assert.equal(machineState(undefined, reading(40)), 'busy', 'no earlier state reads as normal');
  // Once busy, it stays busy until pressure is off critical and load is under the release point.
  assert.equal(machineState('busy', reading(35)), 'busy');
  assert.equal(machineState('busy', reading(30)), 'busy');
  assert.equal(machineState('busy', reading(29.9, 'critical')), 'busy');
  assert.equal(machineState('busy', reading(29.9, 'warn')), 'normal');
  assert.equal(machineState('busy', reading(5, null)), 'normal', 'a Mac whose pressure reads unknown goes by load alone');
});

const swapping = (mb) => ({ swapping: mb });
test('memory thrashing turns the host busy: 200 MB a minute swapped out two readings running, or Linux memory stalls of 10%', () => {
  assert.equal(machineState('normal', reading(1, 'warn', 10, swapping(200)), reading(1, 'warn', 10, swapping(199))), 'normal', 'one reading over the line is a burst');
  assert.equal(machineState('normal', reading(1, 'warn', 10, swapping(200))), 'normal', 'no reading before is one reading');
  assert.equal(machineState('normal', reading(1, 'warn', 10, swapping(200)), reading(1, 'warn', 10, swapping(900))), 'busy');
  assert.equal(machineState('normal', reading(1, null, 10, { stall: 9.9 })), 'normal');
  assert.equal(machineState('normal', reading(1, null, 10, { stall: 10 })), 'busy', 'PSI is already a minute average');
  // Busy eases only once swapping is under 50 MB a minute and stalls under 5%, whatever turned it busy.
  assert.equal(machineState('busy', reading(1, 'warn', 10, swapping(50))), 'busy');
  assert.equal(machineState('busy', reading(1, 'warn', 10, swapping(49))), 'normal');
  assert.equal(machineState('busy', reading(1, null, 10, { stall: 5 })), 'busy');
  assert.equal(machineState('busy', reading(1, null, 10, { stall: 4.9 })), 'normal');
  // One critical pressure reading with no swapping under it eases at the next calm reading; a warn level alone never
  // holds, as this Mac reads warn on a normal day.
  assert.equal(machineState('busy', reading(1, 'critical', 10, swapping(0))), 'busy');
  assert.equal(machineState('busy', reading(1, 'warn', 10, swapping(0))), 'normal');
  assert.equal(machineState('busy', reading(1, 'warn', 10, swapping(null))), 'normal', 'unread swapping holds nothing');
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
  assert.deepEqual(readMachineState(home), { state: 'busy', reason: 'memory pressure critical, Activity Monitor holds 44 GB', since: at(2).toISOString() });
  await checkMachine({ home, reading: reading(35, 'warn'), now: at(3), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'busy', reason: 'load high', since: at(2).toISOString() }, 'since stays while it stays busy');
  await checkMachine({ home, reading: reading(35, 'warn'), now: at(13), holder: noHolder });
  await checkMachine({ home, reading: reading(20, 'warn'), now: at(14), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null });
  const file = JSON.parse(fs.readFileSync(machineFile(home), 'utf8'));
  assert.deepEqual(file.reading, { ...reading(20, 'warn'), swapping: null });
  assert.equal(file.at, at(14).toISOString());
  const log = readAudit(hubAudit(home), { now: at(15) });
  assert.deepEqual(log.map((e) => [e.at.slice(14, 16), e.call, e.result]), [
    ['00', 'machine-reading', 'normal'], ['02', 'machine-busy', 'busy'], ['13', 'machine-reading', 'busy'], ['14', 'machine-eased', 'normal'],
  ]);
  assert.match(log[1].reason, /memory pressure is critical/);
  assert.match(log[3].reason, /under 3× its 10 cores/);
  assert.deepEqual(log[1].inputs, {
    reading: { ...reading(41.2, 'critical'), swapping: null }, previous: 'normal', hold: 4, release: 3,
    swapping: { hold: 200, release: 50 }, stall: { hold: 10, release: 5 },
  });
});

test('the hub tick turns busy on swapping kept up across two readings, names the memory holder and reads it again every 10 minutes', async (t) => {
  const home = fixture(t);
  const at = (seconds) => new Date(Date.parse('2026-11-30T05:00:00Z') + seconds * 1000);
  const GB = 1024 ** 3;
  const holders = [];
  const holder = async () => { holders.push(holders.length); return { name: 'Activity Monitor', bytes: (43 + holders.length) * GB }; };
  // Swapped-out bytes since boot, read every 15 seconds: 100 MB is 400 MB a minute.
  const swappedAt = (mb) => reading(20, 'warn', 10, { swapped: mb * 1024 ** 2 });
  await checkMachine({ home, reading: swappedAt(1000), now: at(0), holder: noHolder });
  await checkMachine({ home, reading: swappedAt(1100), now: at(15), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null }, 'one reading over the line');
  assert.equal(JSON.parse(fs.readFileSync(machineFile(home), 'utf8')).reading.swapping, 400);
  await checkMachine({ home, reading: swappedAt(1200), now: at(30), holder });
  assert.deepEqual(readMachineState(home), { state: 'busy', reason: 'memory thrashing, Activity Monitor holds 44 GB', since: at(30).toISOString() });
  await checkMachine({ home, reading: swappedAt(1300), now: at(45), holder });
  assert.equal(holders.length, 1, 'the holder is kept between readings');
  await checkMachine({ home, reading: swappedAt(5300), now: at(30 + 600), holder });
  assert.deepEqual(readMachineState(home).reason, 'memory thrashing, Activity Monitor holds 45 GB', 'read again after 10 minutes');
  await checkMachine({ home, reading: swappedAt(5310), now: at(645), holder: noHolder });
  assert.deepEqual(readMachineState(home), { state: 'normal', reason: null }, '40 MB a minute is under the release line');
  // A reboot resets the counter: the drop reads as unread, not as a rate.
  await checkMachine({ home, reading: swappedAt(5), now: at(660), holder: noHolder });
  assert.equal(JSON.parse(fs.readFileSync(machineFile(home), 'utf8')).reading.swapping, null);
  const log = readAudit(hubAudit(home), { now: at(700) });
  assert.match(log.find((e) => e.call === 'machine-busy').reason, /memory is thrashing: 400 MB a minute swapped out/);
  assert.match(log.find((e) => e.call === 'machine-eased').reason, /40 MB a minute swapped out/);
});

test('a holder that gives no answer leaves the reason bare and is not read again until 10 minutes pass', async (t) => {
  const home = fixture(t);
  const at = (seconds) => new Date(Date.parse('2026-11-30T05:00:00Z') + seconds * 1000);
  let reads = 0;
  const holder = async () => { reads++; return null; };
  await checkMachine({ home, reading: reading(1, 'critical'), now: at(0), holder });
  await checkMachine({ home, reading: reading(1, 'critical'), now: at(15), holder });
  assert.deepEqual(readMachineState(home), { state: 'busy', reason: 'memory pressure critical', since: at(0).toISOString() });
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
