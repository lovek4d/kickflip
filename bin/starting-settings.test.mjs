// docs/adr/2026-12-22-0712-a-new-installs-settings-are-written-once.md
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInstall } from './install.mjs';
import { read, update, setInstall, settingsFile, readBoardDefaults, readBuildersNormalPriority, readTestsNormalPriority } from '../shared/hub-settings.mjs';
import { awakeOn } from '../hub/awake.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const STARTING = { buildersNormalPriority: true, testsNormalPriority: true, keep_awake: true, boardDefaults: { pull_issues: 'assigned' }, codexShare: 'off' };

let home;
let root;
beforeEach(() => {
  home = fs.realpathSync(tempDir('kickflip-starting-'));
  root = path.join(home, 'dev', 'kickflip');
  fs.mkdirSync(path.join(root, 'hooks-plugin'), { recursive: true });
  fs.mkdirSync(path.join(root, 'skills', 'kickflip-orchestrator'), { recursive: true });
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin', 'statusline.mjs'), '#!/usr/bin/env node\n', { mode: 0o755 });
});

const hubLog = () => path.join(home, '.claude', 'kickflip', 'hub.log');
// The service writes hub.log as it starts the hub.
const hubAnswers = /** @type {typeof fetch} */ (async () => Response.json({ sites: [] }));
const init = (options = {}) => runInstall({ home, cloneRoot: root, port: 19460, uid: 501, platform: 'darwin', tailnet: false, wait: async () => {}, log: () => {},
  fetch: hubAnswers,
  run: (command, argv) => {
    if (command === 'launchctl' && argv[0] === 'print') return { status: 3, stdout: '', error: 'not loaded' };
    if (command === 'launchctl' && argv[0] === 'bootstrap') fs.appendFileSync(hubLog(), 'listening\n');
    return { status: 0, stdout: '', error: '' };
  },
  ...options });

test("a host's first init writes the starting settings before the hub starts, with the tailnet off", async () => {
  let atStart;
  await init({ fetch: async () => { atStart = read(home); return Response.json({ sites: [] }); } });
  assert.deepEqual(atStart, STARTING);
  assert.deepEqual(read(home), STARTING);
  assert.equal(awakeOn(read(home)), true);
  assert.equal(readBuildersNormalPriority(home), true);
  assert.equal(readTestsNormalPriority(home), true);
  assert.equal(readBoardDefaults(home).pull_issues, 'assigned');
});

test('a first init keeps what settings.json already holds, the install choice and a set value alike', async () => {
  fs.mkdirSync(path.dirname(settingsFile(home)), { recursive: true });
  setInstall('base', home);
  await update((file) => ({ ...file, codexShare: 'always', boardDefaults: { auto_merge: true } }), home);
  await init();
  assert.deepEqual(read(home), { ...STARTING, install: 'base', codexShare: 'always', boardDefaults: { pull_issues: 'assigned', auto_merge: true } });
});

test('a later init changes nothing, so a setting turned off stays off', async () => {
  await init();
  await update(({ keep_awake: _, ...file }) => ({ ...file, testsNormalPriority: false }), home);
  const chosen = read(home);
  await init();
  assert.deepEqual(read(home), chosen);
});

test('a host whose hub has run keeps the built-ins, with or without a settings.json', async () => {
  fs.mkdirSync(path.dirname(hubLog()), { recursive: true });
  fs.writeFileSync(hubLog(), 'listening\n');
  await init();
  assert.deepEqual(read(home), {});
  assert.equal(fs.existsSync(settingsFile(home)), false);
});

test('a dry run writes no settings', async () => {
  await init({ dryRun: true });
  assert.equal(fs.existsSync(settingsFile(home)), false);
});
