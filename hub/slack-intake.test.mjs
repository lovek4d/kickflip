// docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

// boards.mjs and router.mjs read HOME as they load, so it is set before they are imported.
const home = tempDir('slack-intake-');
process.env.HOME = home;
const { fileSlackAsks } = await import('./slack-intake.mjs');

const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test("Slackbot's and a bot's kickflip DMs are skipped and moved past; a person's is filed", async () => {
  write(kf('slack.json'), { owner_slack_user: 'U0', slack_domain: 'acme' });
  write(kf('slack-intake.json'), { since: '100.000000', threads: {} });
  const ask = (ts, over) => ({ channel: 'D2', ts, thread_ts: ts, text: 'kickflip: reminder', permalink: `https://acme.slack.com/archives/D2/p${ts}`, ...over });
  const asks = [
    ask('101.000000', { user: 'USLACKBOT', name: 'Slackbot' }),
    ask('102.000000', { user: 'B9', name: 'Deploy bot', bot: true }),
    ask('103.000000', { user: 'U2', name: 'Bob', text: '@kickflip the export button 500s' }),
  ];
  const { filed, failed } = await fileSlackAsks({ asks, boards: [] });
  assert.deepEqual(failed, []);
  assert.deepEqual(filed, ['Bob in D2: https://acme.slack.com/archives/D2/p103.000000']);
  assert.deepEqual(read(kf('route-queue.json')).queue.map((q) => q.text), ['Bob: @kickflip the export button 500s']);
  const state = read(kf('slack-intake.json'));
  assert.equal(state.since, '103');
  assert.deepEqual(Object.keys(state.threads), ['D2:103.000000']);

  // A later bot message alone still moves intake's mark past it.
  await fileSlackAsks({ asks: [ask('104.000000', { user: 'USLACKBOT', name: 'Slackbot' })], boards: [] });
  assert.equal(read(kf('slack-intake.json')).since, '104');
  assert.equal(read(kf('route-queue.json')).queue.length, 1);
});
