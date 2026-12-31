// What a test's Chrome was doing when a call on one of its pages went unanswered, as lines for that call's failure
// (docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md). Every question has a
// limit of its own and answers with how it failed, so none holds the failure back or takes its place.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect, UnansweredError } from './devtools.mjs';
import { readMachine } from './machine-gate.mjs';
import { runDir } from './run-dir.mjs';

const run = promisify(execFile);
const EXIT_WAIT_MS = 1000;
const ASK_WAIT_MS = 5000;
const FRAME_WAIT_MS = 2000;
// A sample of one second takes a few more to write, and the power log is tens of megabytes.
const SAMPLE_WAIT_MS = 20000;
const POWER_WAIT_MS = 15000;
const POWER_BEFORE_MS = 2 * 60000;

const how = (e, limit) => (e instanceof UnansweredError ? `no answer within ${limit}ms` : `refused, ${e.message}`);
const evaluate = async (link, expression, limit) => {
  const answer = await link.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, limit);
  return answer.result.value;
};
const PAGE = `[document.visibilityState, document.hasFocus() ? 'focused' : 'not focused', document.readyState].join(', ')`;
const FRAME = `new Promise((resolve) => requestAnimationFrame(() => resolve('drawn')))`;

// → whether the page behind link still answers and draws.
async function pageLines(link, crashed) {
  const page = await evaluate(link, PAGE, ASK_WAIT_MS).catch((e) => how(e, ASK_WAIT_MS));
  if (crashed()) return ["the page's process crashed"];
  const frame = await evaluate(link, FRAME, FRAME_WAIT_MS).catch((e) => how(e, FRAME_WAIT_MS));
  return [`the page, asked again without a frame: ${page}`, `a frame asked for now: ${frame}`];
}

const socketLine = (link) => {
  const closed = link.closed();
  return `the page's socket: ${closed ? `closed with code ${closed.code} at ${closed.at.toISOString()}` : 'open'}`;
};

async function secondLine(url) {
  let link;
  try {
    link = await connect(url, ASK_WAIT_MS);
    return `the page, asked on a second connection: ${await evaluate(link, PAGE, ASK_WAIT_MS)}`;
  } catch (e) { return `the page, asked on a second connection: ${how(e, ASK_WAIT_MS)}`; }
  finally { link?.close(); }
}

// → whether the browser itself answers, and whether a tab opened now, in a window of its own so it takes nothing from
// the stuck one, answers and draws.
async function browserLines(port) {
  let browser, page, targetId;
  let version = null;
  try {
    const at = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(ASK_WAIT_MS) })).json();
    browser = await connect(at.webSocketDebuggerUrl, ASK_WAIT_MS);
    version = (await browser.send('Browser.getVersion', {}, ASK_WAIT_MS)).product;
    ({ targetId } = await browser.send('Target.createTarget', { url: 'about:blank', newWindow: true }, ASK_WAIT_MS));
    page = await connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`, ASK_WAIT_MS);
    await evaluate(page, '1', ASK_WAIT_MS);
    const frame = await evaluate(page, FRAME, FRAME_WAIT_MS).then(() => 'a frame drawn', (e) => `a frame ${how(e, FRAME_WAIT_MS)}`);
    return [`the browser, asked its version: ${version}`, `a new tab: answers, ${frame}`];
  } catch (e) {
    return version ? [`the browser, asked its version: ${version}`, `a new tab: ${how(e, ASK_WAIT_MS)}`]
      : [`the browser, asked its version: ${how(e, ASK_WAIT_MS)}`];
  } finally {
    page?.close();
    if (targetId) await browser.send('Target.closeTarget', { targetId }, ASK_WAIT_MS).catch(() => {});
    browser?.close();
  }
}

// → the processes of the group pgid, each {type, pid, state, cpu, mb}.
async function processes(pgid) {
  const { stdout } = await run('/bin/ps', ['-A', '-o', 'pgid=,pid=,stat=,%cpu=,rss=,args='], { timeout: ASK_WAIT_MS });
  return stdout.split('\n').flatMap((row) => {
    const [, group, pid, state, cpu, rss, args] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(row) ?? [];
    // Chrome runs no shell on an inline script: the one in its group is what ties it to its starter (chrome.mjs).
    if (group !== String(pgid) || args.startsWith('/bin/sh -c ')) return [];
    const type = /--utility-sub-type=(\S+)/.exec(args)?.[1] ?? /--type=(\S+)/.exec(args)?.[1] ?? 'browser';
    return [{ type, pid, state, cpu, mb: Math.round(Number(rss) / 1024) }];
  });
}

// The error output in file, a line logged over and over once, as last logged, with how often. Chrome opens a line it
// logs with [pid:thread:time:level:source], which differs each time.
function errorOutput(file) {
  const lines = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const text = line.replace(/^\[[^\]]*\] /, '');
    lines.set(text, { line, times: (lines.get(text)?.times ?? 0) + 1 });
  }
  return [...lines.values()].map(({ line, times }) => (times > 1 ? `${line} (${times} times)` : line));
}

// → whether the Chrome {pid, exited} ended, and how, with the Mac's memory pressure now. Its exit is told a moment after
// its connections close, so one still running is given EXIT_WAIT_MS.
export async function endLine({ pid, exited }) {
  const timer = new AbortController();
  const end = await Promise.race([exited, sleep(EXIT_WAIT_MS, null, { signal: timer.signal }).catch(() => null)]);
  timer.abort();
  const how = !end ? 'still running, so only the connection went' : end.signal ? `ended by ${end.signal}` : `exited with code ${end.code}`;
  return `Chrome (pid ${pid}): ${how}; memory pressure: ${(await readMachine()).pressure ?? 'unread'}`;
}

// → the lines saying what the Chrome of group pgid is running, listed, and what it wrote to its error output.
export async function processLines(pgid, errors, listed = null) {
  try {
    const all = listed ?? await processes(pgid);
    return ['processes:', ...(all.length ? all.map((p) => `  ${p.type}: pid ${p.pid}, state ${p.state}, ${p.cpu}% CPU, ${p.mb} MB in memory`) : ['  none']),
      "Chrome's error output:", ...errorOutput(errors)];
  } catch (e) { return [`processes: unread, ${e.message}`]; }
}

// The main and compositor threads of a sample's call graph, without the addresses, which the offsets already give.
function ownThreads(report) {
  let keep = false;
  return report.split('\n').filter((line) => {
    if (/^ {4}\d+ Thread_/.test(line)) keep = /com\.apple\.main-thread|Compositor/.test(line);
    else if (!line.startsWith('    ')) keep = false;
    return keep;
  }).map((line) => line.replace(/\s+\[0x[^\]]*\]$/, ''));
}

async function sampleLines({ type, pid }) {
  const file = path.join(runDir(), `sample-${pid}-${Date.now()}.txt`);
  const name = `sample of ${type} (pid ${pid})`;
  try {
    await run('/usr/bin/sample', [pid, '1', '-mayDie', '-file', file], { timeout: SAMPLE_WAIT_MS, killSignal: 'SIGKILL' });
    return [`${name}, main and compositor threads:`, ...ownThreads(fs.readFileSync(file, 'utf8'))];
  } catch (e) { return [`${name}: failed, ${e.killed ? `not done within ${SAMPLE_WAIT_MS}ms` : e.message.trim()}`]; }
  finally { fs.rmSync(file, { force: true }); }
}

// → the display's and the Mac's sleeps and wakes the power log holds from two minutes before sent.
async function powerLines(sent) {
  const name = 'power log, display and sleep lines since two minutes before the call';
  try {
    const { stdout } = await run('/usr/bin/pmset', ['-g', 'log'], { timeout: POWER_WAIT_MS, killSignal: 'SIGKILL', maxBuffer: 512 * 1024 * 1024 });
    const lines = stdout.split('\n').flatMap((line) => {
      const [, day, time, zone, kind, text] = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d{4}) (Sleep|Wake|DarkWake|Notification)\s+(.*)$/.exec(line) ?? [];
      if (!day || (kind === 'Notification' && !text.startsWith('Display is'))) return [];
      if (Date.parse(`${day}T${time}${zone.slice(0, 3)}:${zone.slice(3)}`) < sent.getTime() - POWER_BEFORE_MS) return [];
      return [`  ${day} ${time} ${zone} ${kind}: ${text.trim().replace(/\s+/g, ' ')}`];
    });
    return [`${name}:`, ...(lines.length ? lines : ['  none'])];
  } catch (e) { return [`${name}: unread, ${e.killed ? `not done within ${POWER_WAIT_MS}ms` : e.message.trim()}`]; }
}

// → every line for a call sent at sent and never answered, on the page behind link (its second address url) in the
// Chrome on port. chrome is this process's record of it {pid, errors}, or null when another process started it.
export async function unansweredLines({ link, url, port, chrome, crashed, sent }) {
  const mac = process.platform === 'darwin';
  const listed = chrome ? await processes(chrome.pid).catch(() => null) : null;
  // Sampled as the page is asked, while it is still as the call found it.
  const stacks = mac ? Promise.all((listed ?? []).filter((p) => p.type === 'renderer' || p.type === 'gpu-process').map(sampleLines)) : [];
  const power = mac ? powerLines(sent) : [];
  const [page, second] = await Promise.all([pageLines(link, crashed), secondLine(url)]);
  return [
    `sent at ${sent.toISOString()}`,
    socketLine(link),
    ...page,
    second,
    ...await browserLines(port),
    ...(chrome ? await processLines(chrome.pid, chrome.errors, listed) : ['this process has no Chrome running on that port, so its processes and error output are unknown']),
    ...(await stacks).flat(),
    ...await power,
  ];
}
