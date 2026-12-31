// [Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md)
import { home, web, write } from './hub-fixture.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const { slackOn, setSlackOn, slackState, slackStatus, setSignOff } = await import('./slack.mjs');
const { slackPoll } = await import('./slack-poll.mjs');
const { slackRoutes } = await import('./slack-routes.mjs');
const { hubFaults } = await import('./faults.mjs');
const { readinessReader, readinessRows } = await import('./readiness.mjs');
const { searchSlack } = await import('./reviewer-routes.mjs');
const { linksOf } = await import('./boards.mjs');
const { settingsView } = await import('./views.mjs');

const NOW = Date.parse('2026-12-22T12:00:00Z');
const MINUTE = 60_000;
const store = (name, value) => write(path.join(web, name), value);
const row = (id) => readinessReader({ home, now: () => NOW }).rows().then((rows) => rows.find((r) => r.id === id));
const faults = (now) => hubFaults({ sites: [], heardSince: new Map(), servers: [], now });
const OFF = 'Slack is off (turn it on in Hub › Integrations)';

beforeEach(() => { fs.rmSync(web, { recursive: true, force: true }); });

// A poll whose connector answers with answer(), counting its calls. tick(minutes) moves the clock on and runs it.
function poller(answer) {
  const at = { now: NOW };
  const calls = [];
  const poll = slackPoll({ boards: () => [], log: () => {}, clock: () => at.now, listening: () => false, route: async () => ({ routed: [], failed: [], waiting: 0 }),
    call: async (batch) => { calls.push(batch); return { sent: [], failed: [], asks: [], threads: [], ...answer() }; } });
  return { at, calls, poll, tick: (minutes = 1) => { at.now += minutes * MINUTE; return poll.run(); } };
}

test('a fresh hub has Linear and Slack off, grey and not configured, and makes no Slack call, not even on a Retry', async () => {
  const p = poller(() => ({}));
  await p.tick();
  assert.equal(await p.poll.run({ retry: true }), null);
  assert.deepEqual([p.calls.length, slackStatus(), slackOn()], [0, {}, false]);
  for (const id of ['linear', 'slack']) {
    const { ready, grey, keyButton, fix, waits } = await row(id);
    assert.deepEqual([ready, grey, keyButton, fix, waits], [false, 'not configured', 'Set up', undefined, null], id);
  }
});

test('Slack turned on reads checking in grey until the connector answers, or not ready once a call fails, and a board gets its orange line after 10 minutes', async () => {
  await setSlackOn(true);
  assert.deepEqual([(await row('slack')).grey, (await row('slack')).keyButton], ['checking', 'Configure']);
  const reached = { unreachable: 'not-found' };
  const p = poller(() => reached);
  await p.tick();
  const failing = await row('slack');
  assert.deepEqual([failing.ready, failing.grey, failing.missing], [false, undefined, 'Slack connector not found']);
  assert.deepEqual(faults(p.at.now + 9 * MINUTE), []);
  const [line] = faults(p.at.now + 10 * MINUTE);
  assert.deepEqual([line.kind, line.warn, line.words.head], ['slack', true, 'Slack is not ready']);
  assert.equal(line.words.says, 'Slack sends and reads wait until Claude’s connector answers: Slack connector not found');
  delete reached.unreachable;
  await p.tick();
  assert.equal((await row('slack')).ready, true);
});

test("turning Slack off stops the calls and clears the boards' line at once; on again it checks afresh", async () => {
  await setSlackOn(true);
  store('slack-call.json', { answered_at: '2026-12-22T09:00:00Z', failed_at: '2026-12-22T11:59:00Z', error: 'refused', down_since: '2026-12-22T11:00:00Z', misses: 6 });
  assert.equal(faults(NOW).length, 1);
  await setSlackOn(false);
  assert.deepEqual([faults(NOW), (await row('slack')).grey], [[], 'not configured']);
  const p = poller(() => ({}));
  await p.tick(60);
  assert.equal(p.calls.length, 0);
  await setSlackOn(true);
  assert.deepEqual([slackStatus(), (await row('slack')).grey], [{}, 'checking'], 'neither the last answer nor the last outage counts');
  await p.tick();
  assert.equal(p.calls.length, 1);
});

test('after the update a connector that has answered stays on, one that never has is off, and a saved Linear key stays on', async () => {
  store('slack-call.json', { answered_at: '2026-12-20T09:00:00Z', failed_at: '2026-12-22T11:59:00Z', error: 'refused' });
  store('secrets.json', { linear: { key: 'secret', workspace: 'Acme' } });
  assert.deepEqual([slackOn(), (await row('slack')).missing, (await row('linear')).ready], [true, 'Slack connector refused', true]);
  store('slack-call.json', { failed_at: '2026-12-22T11:59:00Z', error: 'not-found', down_since: '2026-12-01T00:00:00Z' });
  assert.deepEqual([slackOn(), faults(NOW)], [false, []]);
  await setSlackOn(true);
  await setSignOff('wave');
  assert.equal(slackOn(), true, 'another Slack setting keeps it on');
});

test('a refused Linear key reads not ready with no colour of its own', () => {
  const [linear] = readinessRows({ linear: { set: true, refused: true, workspace: 'Acme' } });
  assert.deepEqual([linear.ready, linear.grey, linear.refused, linear.missing, linear.keyButton], [false, undefined, undefined, 'Linear refused the key', 'Configure']);
});

test("/_hub/settings/slack turns Slack on, checking at once without holding the answer, and off", async () => {
  const runs = [];
  /** @type {PromiseWithResolvers<void>} */
  const called = Promise.withResolvers();
  let changed = 0;
  const handle = slackRoutes({ poller: { run: (options) => { runs.push(options); return called.promise; } }, settingsData: async () => ({ slack: slackState() }),
    readBody: async (req) => { let text = ''; for await (const chunk of req) text += chunk; return text; }, redirect: () => {}, log: () => {}, changed: () => { changed++; }, track: (p) => p });
  const post = async (value) => {
    const answers = [];
    const req = Object.assign(Readable.from([`value=${value}`]), { method: 'POST' });
    assert.equal(await handle(req, {}, '/_hub/settings/slack', true, (code, body) => answers.push([code, body])), true);
    return answers[0];
  };
  const [code, { slack }] = await post('on');
  assert.deepEqual([code, slack.on, runs, changed], [200, true, [{ retry: true }], 0]);
  called.resolve();
  await new Promise((ok) => { setImmediate(ok); });
  assert.equal(changed, 1, 'every page hears once the first call ends');
  assert.equal((await post('off'))[1].slack.on, false);
  assert.equal(runs.length, 1);
  assert.equal((await post('maybe'))[0], 400);
});

test('what needs Slack says it is off and where to turn it on: a reviewer search, the digest time, review sends and a board’s links', async () => {
  let searched = 0;
  const search = async () => { searched++; return { members: [] }; };
  assert.deepEqual(await searchSlack('Ann', search), { members: [], unreachable: OFF });
  assert.equal(searched, 0);
  assert.equal(await readinessReader({ home, now: () => NOW }).waiting('slack'), `Reviewer DMs and digests wait on Slack: ${OFF}.`);
  const digest = (slack) => settingsView({ now: new Date(NOW), st: { settings: { notifications: { on: true }, nightly: '02:00', digest: '09:00' }, count: 0 }, slack }).nightly.digest.sub;
  assert.equal(digest({ on: false }), `Reviewers' weekday digest DMs go out from here. ${OFF}, so none go.`);
  assert.equal(digest({ on: true }), "Reviewers' weekday digest DMs go out from here.");
  store('reviewers.json', { reviewers: [{ id: 'ann', name: 'Ann', slack_user: 'U1', github: '' }] });
  const board = { route: 'shop', dir: path.join(home, 'shop'), picked: [], files: [{ slug: 'w', itemFile: { items: [{ id: 'A1', extra_reviewers: ['ann'] }] } }], prs: [{ file: 'w', id: 'A1', pr: 7, repo: 'o/r' }] };
  const link = () => linksOf(board, { github: { prs: { 'o/r#7': { state: 'OPEN', isDraft: false } } }, listen: 'listening', faults: {} }).find((l) => l.link === 'slack');
  assert.deepEqual([link().ok, link().detail], [true, `${OFF}, so reviewers get no links.`]);
  await setSlackOn(true);
  assert.deepEqual([link().ok, link().detail], [false, '#7 has no link for Ann.']);
});
