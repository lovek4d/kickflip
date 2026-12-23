// What `settings set`'s words say it takes, against what the command takes.
import '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { home } from '../shared/scratch-home.mjs';
import { write } from './board-fixture.mjs';
import { BOARD_COMMANDS } from './board-commands.mjs';
import { runCommand } from './commands.mjs';
import { AUTONOMOUS_KEYS } from '../shared/hub-settings.mjs';

const site = path.join(home, 'board');
write(path.join(site, 'board.json'), {});

const SAMPLES = {
  'pull-issues': 'off', 'linear-mirror': 'on', 'skip-draft': 'on', prs: 'on', 'github-login': 'owner', 'build-target': 'default',
  'pull-issues-since': 'now', tickets: '{"source":"none"}', 'release-status': 'on',
};
const { says } = BOARD_COMMANDS['settings set'];
// A setting's name is hyphenated, or one of the words with no hyphen.
const named = [...new Set(says.match(/\b[a-z]+(?:-[a-z]+)+\b|\b(?:prs|tickets)\b/g))];

test('settings set names every setting it takes, and none that only the owner changes', async () => {
  assert.deepEqual(named.toSorted(), Object.keys(SAMPLES).toSorted());
  assert.deepEqual(named.filter((name) => AUTONOMOUS_KEYS.includes(name.replaceAll('-', '_'))), []);
  for (const name of named) await runCommand('settings set', [name, SAMPLES[name]], {}, { site });
});

test('settings set takes each value its words list for a setting', async () => {
  const listed = [...says.matchAll(/([a-z-]+) \(([^)]+)\)/g)].flatMap(([, name, values]) => values.split(/, | or /).map((value) => [name, value]));
  assert.ok(listed.length);
  for (const [name, value] of listed) await runCommand('settings set', [name, value], {}, { site });
});
