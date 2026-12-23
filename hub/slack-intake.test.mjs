// docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

// boards.mjs and router.mjs read HOME as they load, so it is set before they are imported.
const home = tempDir('slack-intake-');
process.env.HOME = home;
const { askReads, fileSlackAsks } = await import('./slack-intake.mjs');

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

test("a message whose thread or permalink a board's ask already filed is not filed again, whatever its task became", async () => {
  write(kf('slack.json'), { owner_slack_user: 'U0', slack_domain: 'acme' });
  // Intake's own record forgot both threads; the boards' asks remember them.
  write(kf('slack-intake.json'), { since: '200.000000', threads: {} });
  fs.rmSync(kf('route-queue.json'), { force: true });
  const link = (ts) => `https://acme.slack.com/archives/D3/p${ts}`;
  const filedAsk = (id, ts, slack) => ({ id, ts: '2026-12-03T10:00:00Z', kind: 'ask', data: { text: 'Sam: hey kickflip', routed: { via: 'slack', by: 'Sam', link: link(ts), slack: { channel: 'D3', ts, ...slack } } } });
  const dir = path.join(home, 'board');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  // One filed as its thread's opener; one filed from a reply in a thread, which a later message must not file again.
  fs.writeFileSync(path.join(dir, 'data', 'events.jsonl'), [filedAsk('e1', '201.000000', { thread_ts: '201.000000' }), filedAsk('e2', '202.500000', { thread_ts: '202.000000' })].map((e) => `${JSON.stringify(e)}\n`).join(''));
  const dm = (ts, thread_ts = ts) => ({ channel: 'D3', ts, thread_ts, user: 'U3', name: 'Sam', text: 'hey kickflip <https://github.com/o/r/pull/9>', permalink: link(ts) });
  const { filed, skipped, failed } = await fileSlackAsks({ asks: [dm('201.000000'), dm('203.000000', '202.000000'), dm('204.000000')], boards: /** @type {any} */ ([{ route: 'orch', dir }]) });
  assert.deepEqual(failed, []);
  assert.deepEqual(filed, [`Sam in D3: ${link('204.000000')}`]);
  assert.deepEqual(skipped, [`${link('201.000000')}: a thread already filed`, `${link('203.000000')}: a thread already filed`]);
  assert.deepEqual(read(kf('route-queue.json')).queue.map((q) => q.from.link), [link('204.000000')]);
  assert.equal(read(kf('slack-intake.json')).since, '204');
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("no DM is filed while a file that says which are filed can't be read, and the next call files it once", async () => {
  write(kf('slack.json'), { owner_slack_user: 'U0', slack_domain: 'acme' });
  write(kf('slack-intake.json'), { since: '300.000000', threads: {} });
  fs.rmSync(kf('route-queue.json'), { force: true });
  const link = (ts) => `https://acme.slack.com/archives/D5/p${ts}`;
  const dir = path.join(home, 'unread-board');
  const log = path.join(dir, 'data', 'events.jsonl');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, `${JSON.stringify({ id: 'e1', ts: '2026-12-03T10:00:00Z', kind: 'ask', data: { text: 'Sam: hey', routed: { via: 'slack', by: 'Sam', link: link('301.000000'), slack: { channel: 'D5', ts: '301.000000', thread_ts: '301.000000' } } } })}\n`);
  const dm = (ts) => ({ channel: 'D5', ts, thread_ts: ts, user: 'U3', name: 'Sam', text: 'hey kickflip', permalink: link(ts) });
  const file = () => fileSlackAsks({ asks: [dm('301.000000'), dm('302.000000')], boards: /** @type {any} */ ([{ route: 'orch', dir }]) });
  await unreadable(log, async () => {
    const { filed, failed } = await file();
    assert.deepEqual(filed, []);
    assert.match(failed.join('\n'), /^orch: events\.jsonl can't be read, so its part of this check waits for the next: EACCES/);
  });
  assert.equal(read(kf('slack-intake.json')).since, '300.000000', 'the mark waits too');
  await unreadable(kf('slack-intake.json'), async () => {
    const failed = [];
    assert.deepEqual(askReads(new Date(), failed), { asks_since: null });
    assert.equal(failed.length, 1);
    await assert.rejects(file(), /slack-intake\.json can't be read/);
  });
  assert.equal(read(kf('slack-intake.json')).since, '300.000000');
  assert.equal(fs.existsSync(kf('route-queue.json')), false);
  assert.deepEqual((await file()).filed, [`Sam in D5: ${link('302.000000')}`]);
});

test('a reply in a thread a task owns is not routed, however long ago intake filed it', async () => {
  write(kf('slack.json'), { owner_slack_user: 'U0', slack_domain: 'acme' });
  // Filed 40 days before the reply: past KEEP_DAYS, so intake's own record dropped the thread.
  const filedTs = '1000000.000000';
  const replyTs = String(1000000 + 40 * 86400) + '.000000';
  write(kf('slack-intake.json'), { since: String(1000000 + 39 * 86400), threads: { [`D4:${filedTs}`]: filedTs } });
  fs.rmSync(kf('route-queue.json'), { force: true });
  const link = (ts) => `https://acme.slack.com/archives/D4/p${ts}`;
  const dir = path.join(home, 'owner-board');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'events.jsonl'), `${JSON.stringify({ id: 'e9', ts: '2026-11-01T10:00:00Z', kind: 'ask', data: { text: 'Sam: kickflip, fix export', routed: { via: 'slack', by: 'Sam', link: link(filedTs), slack: { channel: 'D4', thread_ts: filedTs, ts: filedTs } } } })}\n`);
  const reply = { channel: 'D4', ts: replyTs, thread_ts: filedTs, user: 'U3', name: 'Sam', text: 'kickflip, any news?', permalink: link(replyTs) };
  const { filed, skipped, failed } = await fileSlackAsks({ asks: [reply], boards: /** @type {any} */ ([{ route: 'orch', dir }]), now: new Date(Number(replyTs) * 1000) });
  assert.deepEqual(failed, []);
  assert.deepEqual(filed, []);
  assert.deepEqual(skipped, [`${link(replyTs)}: a thread already filed`]);
  assert.equal(fs.existsSync(kf('route-queue.json')), false, 'nothing is routed');
});
