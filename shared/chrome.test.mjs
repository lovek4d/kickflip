// docs/adr/2026-11-18-0900-test-chrome-starts-no-crash-helpers-and-ends-with-its-group.md
// Needs a real headless Chrome, so a test is skipped where none is installed, but for one that runs a stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { CHROME_LOST, openTab, startChrome } from './chrome.mjs';
import { backgroundArgv } from '../board/background.mjs';
import { tempDir } from './temp-dir.mjs';
import { chromeInstalled, ended, written } from './test-helpers.mjs';

const skip = !chromeInstalled && 'no Chrome';
// Every process whose command line names the profile dir: Chrome, its children and any crash helper.
const withProfile = (dir) => {
  try { return execFileSync('pgrep', ['-f', dir], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number); } catch { return []; }
};
// A started Chrome leads a process group of its own, with every helper in it. → the group's pids
const inGroup = (pgid) => execFileSync('ps', ['-A', '-o', 'pgid=,pid='], { encoding: 'utf8' }).split('\n')
  .map((row) => row.trim().split(/\s+/).map(Number)).filter(([group]) => group === pgid).map(([, pid]) => pid);
const childOf = (pid) => Number(execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).trim());
const endGroup = (pgid) => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } };

test('a started Chrome has no crash helper, none holds the worktree as its cwd, and stop ends them all', { skip }, async () => {
  const dir = fs.realpathSync(tempDir('chrome-group-'));
  const chrome = await startChrome(dir);
  const leader = childOf(process.pid);
  try {
    const pids = withProfile(dir);
    assert.ok(pids.length > 0, 'Chrome runs against the profile');
    const all = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
    assert.ok(!/crashpad_handler|--crash-handler/.test(all.split('\n').filter((l) => l.includes(dir)).join('\n')), 'no crash helper names the profile');
    // Not execFileSync: lsof exits 1 when a listed helper has exited since pgrep, and still prints the others.
    const cwds = spawnSync('lsof', ['-a', '-d', 'cwd', '-Fn', '-p', pids.join(',')], { encoding: 'utf8' }).stdout;
    assert.ok(cwds.includes(dir), 'lsof reads the Chrome processes, whose cwd is the profile');
    assert.ok(!cwds.includes(process.cwd()), 'no Chrome process has its cwd in the worktree');
  } finally { await chrome.stop(); }
  assert.deepEqual(withProfile(dir), [], 'no process of the profile outlives stop');
  assert.deepEqual(inGroup(leader), [], 'nor anything else of its group');
  fs.rmSync(dir, { recursive: true, force: true });
});

// docs/adr/2026-11-18-0400-builds-run-at-background-priority.md
// The starter runs as a builder or a Background test run does. macOS shows a process in background priority at pri 4.
test('a Chrome started by a process in background priority runs at normal priority', { skip: skip || (process.platform !== 'darwin' && 'only macOS lifts Chrome') }, async () => {
  const dir = fs.realpathSync(tempDir('chrome-priority-'));
  const code = `import { execFileSync } from 'node:child_process';
    import { openTab, startChrome } from ${JSON.stringify(new URL('./chrome.mjs', import.meta.url).href)};
    // getpriority(PRIO_DARWIN_PROCESS, 0), by syscall number as background.mjs's LIFT does setpriority: 1 in background priority. A child inherits the flag.
    const background = Number(execFileSync('/usr/bin/perl', ['-e', 'print syscall(100, 4, 0)'], { encoding: 'utf8' }));
    const chrome = await startChrome(${JSON.stringify(dir)});
    const tab = await openTab(chrome.port);
    await tab.cdp('Runtime.evaluate', { expression: '1' });
    const rows = execFileSync('ps', ['-axo', 'pid=,pri=,command='], { encoding: 'utf8' }).split('\\n').map((row) => row.trim());
    const pri = (row) => Number(row.split(/\\s+/)[1]);
    const own = pri(rows.find((row) => row.startsWith(process.pid + ' ')));
    const chromes = rows.filter((row) => row.includes(${JSON.stringify(`--user-data-dir=${dir}`)}));
    const renderer = (row) => row.includes('--type=renderer');
    const renderers = chromes.filter(renderer).map(pri);
    const others = chromes.filter((row) => !renderer(row)).map(pri);
    await tab.close();
    await chrome.stop();
    console.log(JSON.stringify({ own, background, renderers, others }));`;
  const [command, ...args] = await backgroundArgv([process.execPath, '--input-type=module', '-e', code]);
  const { own, background, renderers, others } = JSON.parse(execFileSync(command, args, { encoding: 'utf8' }));
  // The flag, not ps's pri: pri is the scheduler's current priority, which a momentary boost can raise above 4 under load.
  assert.equal(background, 1, `the starter is in background priority (ps pri ${own})`);
  assert.ok(others.length > 0, 'Chrome runs against the profile');
  assert.deepEqual(others.filter((n) => n <= 4), [], `the browser and its helpers are out of background priority: ${others}`);
  // Chrome itself puts a spare or hidden renderer in background priority, so only the tab's has to be out of it.
  assert.ok(renderers.some((n) => n > 4), `the tab's renderer is out of background priority: ${renderers}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

// A promise the page never settles is a call Chrome never answers. The limit passed in stands for openTab's own.
test('a call Chrome never answers fails by its method and parameters once its limit passes, and the tab answers the next', { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-silent-')));
  try {
    const tab = await openTab(chrome.port);
    const { message } = await unanswered(tab, 'new Promise(() => {})');
    assert.equal(message.split('\n')[0], 'Chrome did not answer Runtime.evaluate within 50ms: {"expression":"new Promise(() => {})","awaitPromise":true}');
    assert.equal((await tab.cdp('Runtime.evaluate', { expression: '1', returnByValue: true })).result.value, 1);
    await tab.close();
  } finally { await chrome.stop(); }
});

// docs/adr/2026-12-25-0240-a-test-chrome-keeps-drawing-while-the-display-sleeps.md
// Reads the flag Chrome runs with: showing what it does takes putting the Mac's display to sleep.
test('a started Chrome keeps the pages of a covered window visible, as every window is while the display sleeps', { skip }, async () => {
  const dir = fs.realpathSync(tempDir('chrome-covered-'));
  const chrome = await startChrome(dir);
  try {
    const browser = execFileSync('ps', ['-axo', 'command='], { encoding: 'utf8' }).split('\n').find((row) => row.includes(`--user-data-dir=${dir}`) && !row.includes('--type='));
    assert.match(browser, / --disable-backgrounding-occluded-windows /);
  } finally { await chrome.stop(); }
});

// The error of a call on tab that evaluates expression and is left unanswered for 50 ms.
const unanswered = (tab, expression) => tab.cdp('Runtime.evaluate', { expression, awaitPromise: true }, 50).then(() => assert.fail('answered'), (e) => e);

test("an unanswered call's failure says the page is visible, answers and draws, and names Chrome's processes and its error output", { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-state-')));
  try {
    const tab = await openTab(chrome.port);
    const { message } = await unanswered(tab, 'new Promise(() => {})');
    assert.match(message, /\nthe page, asked again without a frame: visible, (not )?focused, complete\n/);
    assert.match(message, /\na frame asked for now: drawn\n/);
    assert.match(message, /\nprocesses:\n(  .+\n)*  gpu-process: /);
    assert.equal(message.match(/\n  browser: /g)?.length, 1, "only Chrome's own processes are listed");
    assert.match(message, /\n  renderer: /);
    assert.match(message, /\nChrome's error output:\n(.*\n)*.*DevTools listening on/);
    await tab.close();
  } finally { await chrome.stop(); }
});

test("an unanswered call's failure says a page whose frames have stopped still answers, and that no frame came", { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-frames-')));
  try {
    const tab = await openTab(chrome.port);
    // Stands for a page Chrome has stopped drawing: its scripts run and no frame comes.
    await tab.cdp('Runtime.evaluate', { expression: 'window.requestAnimationFrame = () => 0' });
    const { message } = await unanswered(tab, 'new Promise((resolve) => requestAnimationFrame(resolve))');
    assert.match(message, /\nthe page, asked again without a frame: visible, /);
    assert.match(message, /\na frame asked for now: no answer within 2000ms\n/);
    await tab.close();
  } finally { await chrome.stop(); }
});

test("an unanswered call's failure says a page whose script is stuck answers nothing", { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-stuck-')));
  try {
    const tab = await openTab(chrome.port);
    const { message } = await unanswered(tab, 'for (;;);');
    assert.match(message, /\nthe page, asked again without a frame: no answer within 5000ms\n/);
  } finally { await chrome.stop(); }
});

test("an unanswered call's failure says the page's process crashed", { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-crashed-')));
  try {
    const tab = await openTab(chrome.port);
    const failed = unanswered(tab, 'new Promise(() => {})');
    tab.cdp('Page.crash').catch(() => {});
    assert.match((await failed).message, /\nthe page's process crashed\n/);
  } finally { await chrome.stop(); }
});

// docs/adr/2026-12-25-1930-a-stuck-test-page-says-why-and-the-heavy-line-holds-the-mac-awake.md
test("an unanswered call's failure carries the socket, a second connection, the browser, a new tab, stacks and the power log", { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-probes-')));
  try {
    const tab = await openTab(chrome.port);
    const { message } = await unanswered(tab, 'for (;;);');
    assert.match(message, /\nsent at \d{4}-\d\d-\d\dT[\d:.]+Z\n/);
    assert.match(message, /\nthe page's socket: open\n/);
    assert.match(message, /\nthe page, asked on a second connection: no answer within 5000ms\n/);
    assert.match(message, /\nthe browser, asked its version: Chrome\/[\d.]+\n/);
    assert.match(message, /\na new tab: answers, a frame drawn\n/);
    if (process.platform === 'darwin') {
      assert.match(message, /\nsample of gpu-process \(pid \d+\), main and compositor threads:\n(.*\n)*?.*com\.apple\.main-thread/);
      assert.match(message, /\nsample of renderer \(pid \d+\), main and compositor threads:\n/);
      assert.match(message, /\npower log, display and sleep lines since two minutes before the call:/);
    }
  } finally { await chrome.stop(); }
});

test('a call on a page whose socket is closed under it fails at once and says so, and so does the next', { skip }, async () => {
  const chrome = await startChrome(fs.realpathSync(tempDir('chrome-lost-')));
  try {
    const tab = await openTab(chrome.port);
    const failed = tab.cdp('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true }).then(() => assert.fail('answered'), (e) => e);
    const targets = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
    for (const { id, type } of targets) if (type === 'page') await fetch(`http://127.0.0.1:${chrome.port}/json/close/${id}`).catch(() => {});
    const closed = /^Chrome's DevTools connection closed \(code \d+\) before it answered Runtime\.evaluate: \{"expression":/;
    assert.match((await failed).message, closed);
    assert.match((await failed).message, /\nChrome \(pid \d+\): still running, so only the connection went; memory pressure: \w+\n/);
    assert.match((await tab.cdp('Runtime.evaluate', { expression: '1' }).then(() => assert.fail('answered'), (e) => e)).message, closed);
  } finally { await chrome.stop(); }
});

// [A test file that loses its Chrome runs once more](../docs/adr/2026-12-25-2359-a-test-file-that-loses-its-chrome-runs-once-more.md)
test('a call on a page whose Chrome is killed, and a tab opened after, fail coded as a lost Chrome and say what ended it', { skip }, async () => {
  const dir = fs.realpathSync(tempDir('chrome-killed-'));
  const chrome = await startChrome(dir);
  try {
    const tab = await openTab(chrome.port);
    const failed = tab.cdp('Runtime.evaluate', { expression: 'new Promise(() => {})', awaitPromise: true }).then(() => assert.fail('answered'), (e) => e);
    for (const pid of withProfile(dir)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone with its browser */ } }
    for (const e of [await failed, await openTab(chrome.port).then(() => assert.fail('opened'), (e) => e)]) {
      assert.equal(e.code, CHROME_LOST);
      assert.match(e.message, /\nChrome \(pid \d+\): ended by SIGKILL; memory pressure: \w+/);
    }
  } finally { await chrome.stop(); }
});

// docs/adr/2026-12-30-1752-a-chrome-ends-with-the-process-that-started-it.md
// A node process that runs code, with startChrome and the profile dir in scope.
function starterOf(dir, code, env = {}) {
  const source = `import { startChrome } from ${JSON.stringify(new URL('./chrome.mjs', import.meta.url).href)};
    const dir = ${JSON.stringify(dir)};
    ${code}`;
  return spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...env } });
}
// Waits for the group a Chrome leads to have no process left: a negative pid stands for its whole group.
const groupEnded = (chrome) => ended([-chrome]);

// A stand-in for Chrome, the path CHROME takes: a shell script that runs with the profile dir as its cwd.
function standIn(script) {
  const file = path.join(tempDir('chrome-stand-in-'), 'chrome');
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
}

// How a starter is ended, and the code and signal it then exits with. A word on its stdin has it call process.exit.
const ENDINGS = [
  { by: 'SIGKILL', end: (child) => child.kill('SIGKILL'), exit: [null, 'SIGKILL'] },
  { by: 'SIGTERM', end: (child) => child.kill('SIGTERM'), exit: [null, 'SIGTERM'] },
  { by: 'process.exit', end: (child) => child.stdin.write('exit\n'), exit: [1, null] },
];

for (const { by, end, exit } of ENDINGS) {
  test(`a starter ended by ${by} leaves no Chrome and no helper of it`, { skip }, async () => {
    const dir = fs.realpathSync(tempDir('chrome-ended-'));
    const child = starterOf(dir, "await startChrome(dir); console.log('started'); process.stdin.once('data', () => process.exit(1));");
    await once(child.stdout, 'data');
    const chrome = childOf(child.pid);
    try {
      assert.ok(inGroup(chrome).length > 1, 'Chrome runs with its helpers');
      const exited = once(child, 'exit');
      end(child);
      assert.deepEqual(await exited, exit);
      await groupEnded(chrome);
      assert.deepEqual(withProfile(dir), [], 'nor any process of the profile outside its group');
    } finally { child.kill('SIGKILL'); endGroup(chrome); }
  });
}

test('a starter that ends while Chrome is starting leaves none', async () => {
  const dir = fs.realpathSync(tempDir('chrome-starting-'));
  // It starts a helper of its own and never writes the port file, so its starter is still waiting for one.
  const CHROME = standIn('sleep 60 &\necho $$ > pid.part\nmv pid.part pid\nwait');
  const child = starterOf(dir, 'await startChrome(dir);', { CHROME });
  let chrome;
  try {
    chrome = Number(await written(path.join(dir, 'pid')));
    assert.ok(inGroup(chrome).length > 1, 'the stand-in runs with its helper');
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    await groupEnded(chrome);
  } finally { child.kill('SIGKILL'); if (chrome) endGroup(chrome); }
});

test('a starter whose Chrome ended by itself exits, as nothing that ties them holds it open', async (t) => {
  const dir = fs.realpathSync(tempDir('chrome-quit-'));
  const CHROME = standIn("echo $$ > pid\nprintf '1\\n/x\\n' > DevToolsActivePort");
  const child = starterOf(dir, 'await startChrome(dir);', { CHROME });
  t.after(() => child.kill('SIGKILL'));
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  const chrome = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8'));
  await groupEnded(chrome);
});

// docs/adr/2026-12-26-1221-a-test-chrome-makes-no-copy-of-the-app.md
// Where macOS keeps Chrome's copies of itself: one folder for the whole account, whatever TMPDIR a Chrome has.
const cloneDir = process.platform === 'darwin'
  && path.join(execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim(), '..', 'X', 'com.google.Chrome.code_sign_clone');

// → the copies that appeared while a Chrome was started and stopped. Chrome removes a copy within a second of making it,
// so the folder is watched, not listed. A folder of our own, made once Chrome has exited, is reported after every change
// before it.
async function copiesMadeByOneLaunch() {
  fs.mkdirSync(cloneDir, { recursive: true, mode: 0o700 });
  const before = new Set(fs.readdirSync(cloneDir));
  const mark = `kickflip-test-${process.pid}`;
  const made = new Set();
  let marked;
  const markSeen = new Promise((resolve) => { marked = resolve; });
  const watcher = fs.watch(cloneDir, (_, name) => {
    if (name === mark) marked();
    else if (!before.has(name)) made.add(name);
  });
  try {
    const chrome = await startChrome(fs.realpathSync(tempDir('chrome-clone-')));
    await chrome.stop();
    fs.mkdirSync(path.join(cloneDir, mark));
    await markSeen;
  } finally {
    watcher.close();
    fs.rmSync(path.join(cloneDir, mark), { recursive: true, force: true });
  }
  return [...made];
}

// Another process's Chrome can make a copy during a launch of ours, so one launch with none is enough: a Chrome that
// copies itself does so every time.
test('a started Chrome makes no copy of the app', { skip: skip || (!cloneDir && 'not macOS') }, async () => {
  let made = await copiesMadeByOneLaunch();
  for (let again = 0; again < 2 && made.length; again++) made = await copiesMadeByOneLaunch();
  assert.deepEqual(made, []);
});

// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
// A stand-in for Chrome writes the TMPDIR it was given, where Chrome makes its singleton folder.
test("a Chrome started outside a test run has its starter's run folder as its TMPDIR, which goes as the starter exits", () => {
  const home = tempDir('chrome-tmp-');
  const profile = path.join(home, 'profile');
  fs.mkdirSync(profile);
  const chrome = path.join(home, 'chrome');
  fs.writeFileSync(chrome, '#!/bin/sh\nmkdir "$TMPDIR/com.google.Chrome.abcdef"\necho "$TMPDIR" > given\nprintf \'1\\n/x\\n\' > DevToolsActivePort\nexec sleep 60\n', { mode: 0o755 });
  const code = `import fs from 'node:fs';
    import { startChrome } from ${JSON.stringify(new URL('./chrome.mjs', import.meta.url).href)};
    const chrome = await startChrome(${JSON.stringify(profile)}); await chrome.stop();
    const tmp = fs.readFileSync('${profile}/given', 'utf8').trim();
    console.log(JSON.stringify({ tmp, pid: process.pid, made: fs.readdirSync(tmp) }));`;
  const { tmp, pid, made } = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, HOME: home, TMPDIR: home, CHROME: chrome } }));
  assert.ok(tmp.startsWith(path.join(home, '.claude', 'kickflip', 'tmp', `run-${pid}-`)), tmp);
  assert.deepEqual(made, ['com.google.Chrome.abcdef']);
  assert.equal(fs.existsSync(tmp), false);
});

// A process that starts and stops a Chrome holds no timer afterwards: stop's quit wait leaves none to keep it open.
test('a process that stops its Chrome holds no timer once stop returns', { skip }, async () => {
  const dir = fs.realpathSync(tempDir('chrome-exit-'));
  const code = `import { startChrome } from ${JSON.stringify(new URL('./chrome.mjs', import.meta.url).href)};
    const chrome = await startChrome(${JSON.stringify(dir)}); await chrome.stop();
    console.log(process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(out.trim(), '0', 'timers alive after stop');
  fs.rmSync(dir, { recursive: true, force: true });
});
