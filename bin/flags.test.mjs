// [kickflip refuses a flag it doesn't know](../docs/adr/2026-12-31-0008-kickflip-refuses-a-flag-it-doesnt-know.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cloneRoot } from '../shared/repos.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { FLAGS, readFlags, usageOf } from './flags.mjs';

const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
const ROOT = path.dirname(path.dirname(CLI));

// Every file and link under dir, with what it holds.
const snapshot = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .map((e) => {
    const file = path.join(e.parentPath, e.name);
    return `${path.relative(dir, file)} ${e.isSymbolicLink() ? `-> ${fs.readlinkSync(file)}` : e.isFile() ? fs.readFileSync(file, 'utf8') : ''}`;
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
    if (FLAGS[cmd]) assert.equal(readFlags(cmd, [flag, 'x']).refused, undefined, `${cmd} ${flag}`);
  }
});
