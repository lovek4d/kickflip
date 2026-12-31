// [kickflip refuses a flag it doesn't know](../docs/adr/2026-12-31-0008-kickflip-refuses-a-flag-it-doesnt-know.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cloneRoot } from '../shared/repos.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { FLAGS, WORDS, header, readFlags, usageOf } from './flags.mjs';

const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
const ROOT = path.dirname(path.dirname(CLI));

// Every file, folder and link under dir, with what it holds. A link is its target and is never entered: the scratch HOME
// links to this whole checkout.
const snapshot = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const file = path.join(dir, e.name);
  if (e.isDirectory()) return [file, ...snapshot(file)];
  return [`${file} ${e.isSymbolicLink() ? `-> ${fs.readlinkSync(file)}` : e.isFile() ? fs.readFileSync(file, 'utf8') : ''}`];
}).sort();

// Runs the CLI on a scratch HOME holding what init links and uninstall removes. Its PATH holds nothing and its claude
// fails, so a command that gets past its flags reaches nothing of this host's. → the result, with `changed`: whether
// anything under the HOME did
function run(...args) {
  const home = tempDir('kickflip-flags-');
  try {
    const skills = path.join(home, '.claude', 'skills');
    fs.mkdirSync(path.join(home, 'no-bin'));
    fs.mkdirSync(skills, { recursive: true });
    fs.symlinkSync(cloneRoot(), path.join(skills, 'kickflip'));
    fs.symlinkSync(path.join(skills, 'kickflip', 'skills', 'kickflip-orchestrator'), path.join(skills, 'kickflip-orchestrator'));
    fs.symlinkSync(path.join(skills, 'kickflip', 'bin', 'statusline.mjs'), path.join(home, '.claude', 'statusline.sh'));
    const before = snapshot(home);
    const r = spawnSync(process.execPath, [CLI, ...args], {
      cwd: home, encoding: 'utf8',
      env: { ...process.env, HOME: home, PATH: path.join(home, 'no-bin'), KICKFLIP_CLAUDE: '/usr/bin/false', KICKFLIP_TAILSCALE: '', KICKFLIP_HUB_PORT: '1' },
    });
    return { ...r, changed: JSON.stringify(snapshot(home)) !== JSON.stringify(before) };
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

for (const [args, said] of /** @type {[string[], string][]} */ ([
  [['init', '--fork', '--dry-run'], 'init does not take --fork'],
  [['init', '--dryrun'], 'init does not take --dryrun'],
  [['init', '-n'], 'init does not take -n'],
  [['doctor', '--fix', '--dryrun'], 'doctor does not take --dryrun'],
  [['doctor', '--fix', '--fork', '--dry-run'], 'doctor does not take --fork'],
  [['update', '--fix', '--dry-run'], 'update does not take --fix, --dry-run'],
  [['uninstall', '--fix'], 'uninstall does not take --fix'],
  [['uninstall', '--fork', '--dry-run'], 'uninstall does not take --fork, --dry-run'],
])) {
  test(`kickflip ${args.join(' ')} names the flag, prints the usage, exits 2 and changes nothing`, () => {
    const r = run(...args);
    assert.deepEqual([r.status, r.stdout, r.changed], [2, '', false], r.stderr);
    assert.equal(r.stderr.split('\n')[0], `kickflip: ${said}`);
    assert.match(r.stderr, new RegExp(`\n\n  kickflip ${args[0]}\\b`));
  });
}

// [A command refuses an extra word](../docs/adr/2026-12-31-0417-a-command-refuses-an-extra-word.md)
for (const [args, said] of /** @type {[string[], string][]} */ ([
  [['init', 'dry-run'], 'init does not take dry-run'],
  [['doctor', 'fix'], 'doctor does not take fix'],
  [['update', 'no-restart'], 'update does not take no-restart'],
  [['uninstall', 'dry-run', 'please'], 'uninstall does not take dry-run, please'],
  [['export', '--hub', 'shop'], 'export does not take shop'],
  [['push', '--kind', 'bell', '--title', 'x', 'now'], 'push does not take now'],
  [['push', 'log', 'all'], 'push does not take all'],
  [['tickets', 'list', 'mine'], 'tickets does not take mine'],
  [['usage-gate', 'stop', 'now'], 'usage-gate does not take now'],
  [['tailnet', 'on', 'please'], 'tailnet does not take please'],
  [['handoff', 'desk', 'shop', '--text', 'x'], 'handoff does not take shop'],
  [['mcp', 'add', 'now'], 'mcp does not take now'],
  [['audit', 'x'], 'audit does not take x'],
  [['migrations', 'all'], 'migrations does not take all'],
])) {
  test(`kickflip ${args.join(' ')} names the word, prints the usage, exits 2 and changes nothing`, () => {
    const r = run(...args);
    assert.deepEqual([r.status, r.stdout, r.changed], [2, '', false], r.stderr);
    assert.equal(r.stderr.split('\n')[0], `kickflip: ${said}`);
    assert.match(r.stderr, new RegExp(`\n\n  kickflip .*\\b${args[0]}\\b`));
  });
}

test('every command with flags says how many words it takes, or that it reads its own', () => {
  assert.deepEqual(Object.keys(WORDS).sort(), Object.keys(FLAGS).sort());
});

test('a flag nobody knows is named before the words after it, which may be its value', () => {
  assert.equal(readFlags('init', ['--session', 'abc']).refused, 'init does not take --session');
});

test('a flag that takes a value refuses when the next word is missing or is another flag', () => {
  for (const [args, said] of /** @type {[string[], string][]} */ ([
    [['join', '--name'], '--name needs a value'],
    [['push', '--kind', 'bell', '--title', '--unseen'], '--title needs a value'],
    [['logs', 'shop', '--lines'], '--lines needs a value'],
  ])) {
    const r = run(...args);
    assert.deepEqual([r.status, r.stdout, r.changed], [2, '', false], r.stderr);
    assert.equal(r.stderr.split('\n')[0], `kickflip: ${said}`);
  }
});

test('--help on a command prints its usage, exits 0 and changes nothing', () => {
  for (const args of [['init', '--help'], ['uninstall', '-h'], ['join', '--name', 'shop', '--help']]) {
    const r = run(...args);
    assert.deepEqual([r.status, r.stderr, r.changed], [0, '', false], args.join(' '));
    assert.equal(r.stdout.split('\n')[0].startsWith(`  kickflip ${args[0]}`), true, r.stdout);
  }
});

test('a value may be empty, or words that start with dashes', () => {
  assert.equal(readFlags('set', ['shop', '--icon', '']).args.icon, '');
  assert.equal(readFlags('push', ['--body', '--dry-run is refused now']).args.body, '--dry-run is refused now');
  assert.equal(readFlags('join', ['--watch', '--force']).args.watch, true);
  assert.equal(readFlags('join', ['--watch', 'a.json']).args.watch, 'a.json');
  assert.deepEqual(readFlags('usage-gate', ['pause-at', '-5']).args._, ['pause-at', '-5']);
});

test('every command that reads its flags here refuses one it does not name, and has a usage to print', () => {
  for (const [cmd, takes] of Object.entries(FLAGS)) {
    if (!takes) continue;
    assert.equal(readFlags(cmd, ['--no-such-flag']).refused, `${cmd} does not take --no-such-flag`);
    assert.match(usageOf(cmd), new RegExp(`^  kickflip .*\\b${cmd}\\b`), `${cmd} has a usage`);
  }
});

// The flags written beside a command: in the header's signature lines, and in every `kickflip <cmd> …` of the docs.
function documented() {
  const found = [];
  let cmd = null;
  for (const line of fs.readFileSync(CLI, 'utf8').split('\n')) {
    const signature = line.match(/^\/\/ {3}kickflip (\S+)(.*)/);
    let words = signature?.[2];
    if (signature) cmd = signature[1];
    else if (cmd && /^\/\/ {15}[[(]/.test(line)) words = line;
    else cmd = null;
    if (cmd) found.push(...[...words.matchAll(/--[a-z][a-z-]*/g)].map(([flag]) => [cmd, flag]));
  }
  for (const doc of ['README.md', 'SKILL.md', 'docs/reference.md', 'skills/kickflip-orchestrator/SKILL.md', 'tickets/kickflip-tickets/SKILL.md']) {
    for (const [, name, words] of fs.readFileSync(path.join(ROOT, doc), 'utf8').matchAll(/(?:kickflip|\$KF) ([a-z][a-z-]*)([^`\n]*)/g)) {
      if (Object.hasOwn(FLAGS, name) && !words.includes('--site')) found.push(...[...words.matchAll(/--[a-z][a-z-]*/g)].map(([flag]) => [name, flag]));
    }
  }
  return found;
}

test('every flag the usage and the docs name is taken', () => {
  const found = documented();
  for (const probe of ['init --dry-run', 'join --filter', 'push --unseen', 'handoff --label', 'export --lean']) {
    assert.ok(found.some((pair) => pair.join(' ') === probe), `the scan finds ${probe}`);
  }
  for (const [cmd, flag] of found) {
    if (FLAGS[cmd]) assert.doesNotMatch(readFlags(cmd, [flag, 'x']).refused ?? '', /does not take .*--/, `${cmd} ${flag}`);
  }
});

// Every `kickflip <cmd> …` the docs write as code, and every signature line of the header, each as [cmd, its words]. A
// placeholder reads as one word, an optional one as given, and of alternatives the first.
function examples() {
  const written = header().flatMap((line) => line.match(/^ {2}(kickflip .*)/)?.[1] ?? []);
  for (const doc of ['README.md', 'SKILL.md', 'docs/reference.md', 'skills/kickflip-orchestrator/SKILL.md', 'tickets/kickflip-tickets/SKILL.md']) {
    const text = fs.readFileSync(path.join(ROOT, doc), 'utf8');
    for (const [, fence, inline] of text.matchAll(/```[a-z]*\n([^]*?)```|`([^`\n]+)`/g)) written.push(...(fence ?? inline).split('\n'));
  }
  return written.flatMap((line) => {
    const rest = line.match(/^(?:\$ )?(?:kickflip|node \$KF) (.*)/)?.[1];
    // A quoted log line, such as `kickflip update check: …`, is no command.
    if (rest === undefined || /^[a-z-]+ [a-z]+:/.test(rest)) return [];
    let plain = rest.split(/ {2,}|; | #/)[0];
    while (/<[^<>]*>/.test(plain)) plain = plain.replace(/<[^<>]*>/g, 'x');
    return plain.replace(/[[\]()]/g, ' ').split(/ \| (?=[a-z-]+(?: |$))/).map((part) => {
      const [cmd, ...words] = (part.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).map((word) => word.split('|')[0]);
      return /** @type {[string, string[]]} */ ([cmd, words]);
    });
  });
}

test('every example in the usage and the docs runs past the check of its words', () => {
  const found = examples().filter(([cmd]) => Object.hasOwn(FLAGS, cmd));
  for (const probe of ['init --dry-run', 'tickets subscribe x', 'push log --json', 'usage-gate pause-at x']) {
    assert.ok(found.some(([cmd, words]) => [cmd, ...words].join(' ').startsWith(probe)), `the scan finds ${probe}`);
  }
  for (const [cmd, words] of found) {
    if (WORDS[cmd] === null || words.includes('--site')) continue;
    // A sentence may name a flag without its value, so only what isn't taken is checked.
    assert.doesNotMatch(readFlags(cmd, words).refused ?? '', /does not take/, `${cmd} ${words.join(' ')}`);
  }
});
