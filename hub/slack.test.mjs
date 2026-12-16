import { home, write, inProcessHub } from './hub-fixture.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isSignedOff, slackDay, setPREmoji, readPREmoji, prEmojis, setSlack, readSlack, setSignOff, readSignOff, githubSignOffLine, signOffLine, signedOff, slackMarkdown, slackStatus, recordSlackCall, slackState, recordSlackRun } from './slack.mjs';
import { readinessRows } from './readiness.mjs';
import { clock } from './schedule.mjs';
import { setOrchestratorModel } from '../shared/hub-settings.mjs';

test("the digest's day opens at the review digest time, the Mac's time read in the Slack timezone, on weekdays only", () => {
  write(kf('settings.json'), { nightly: '02:00', digest: '07:30' });
  // The Slack timezone is the Mac's own here, so the Mac's 07:30 is the Slack day's 07:30.
  write(kf('slack.json'), { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const end = new Date(2026, 10, 18, 7, 30);
  assert.equal(slackDay(new Date(end.getTime() - 60_000)).open, false);
  assert.equal(slackDay(end).open, true);
  assert.equal(slackDay(new Date(end.getTime() + 10 * 3600_000)).open, true);
  // The opening time can be given.
  assert.equal(slackDay(end, '08:00').open, false);
  // A Sunday's noon: no digest.
  assert.equal(slackDay(new Date(2026, 10, 22, 12, 0)).open, false);
  // A changed digest time moves the send; the nightly time doesn't open it.
  write(kf('settings.json'), { nightly: '02:00', digest: '10:00' });
  assert.equal(slackDay(new Date(2026, 10, 18, 9, 59)).open, false);
  assert.equal(slackDay(new Date(2026, 10, 18, 10, 0)).open, true);
  write(kf('settings.json'), { nightly: '02:00' });
  assert.equal(slackDay(new Date(2026, 10, 18, 8, 59)).open, false, 'unset, it opens at 09:00, not at the nightly time');
  assert.equal(slackDay(new Date(2026, 10, 18, 9, 0)).open, true);
});

const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const site = kf('sites', 'orch');
const ann = { name: 'Ann', slack_user: 'U1', dm: 'D1', github: 'ann' };

beforeEach(() => {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'waves', reviewers: [ann] });
  write(kf('slack.json'), { timezone: 'America/Los_Angeles' });
});

test("the hub serves Hub › Slack's PR state emoji and signature, the standard ones by default, and saves a pick and its reset", async (t) => {
  write(path.join(kf(), 'manifest.json'), { version: 1, sites: {} });
  const { base } = await inProcessHub(t);
  const names = (view) => view.rows.map((r) => r.name || r.standard);
  const { slackEmoji: view } = await (await fetch(`${base}/_hub/api/settings`)).json();
  assert.match(view.note, /ends with the signature, “_- written by Claude Opus :skateboard:_”/);
  assert.deepEqual([names(view), 'customs' in view, 'warning' in view], [['white_check_mark', 'large_purple_circle', 'x', 'eyes', 'thinking_face', 'raised_hand', 'white_check_mark', 'skateboard'], false, false]);
  const pick = (body) => fetch(`${base}/_hub/settings/slack-emoji`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
  const picked = await (await pick('state=approved&emoji=tada')).json();
  assert.equal(picked.rows[0].name, 'tada');
  assert.deepEqual(readPREmoji(), { approved: 'tada' });
  assert.deepEqual(names(await (await pick('state=approved&emoji=')).json())[0], 'white_check_mark');
  // The signature is saved as slack.json's sign_off_emoji, a custom name shown by its name, and its reset goes back to skateboard.
  const signed = await (await pick('state=signature&emoji=claude_kickflip')).json();
  assert.equal(signed.rows.at(-1).name, 'claude_kickflip');
  assert.equal(readSignOff(), 'claude_kickflip');
  assert.deepEqual(names(await (await pick('state=signature&emoji=')).json()).at(-1), 'skateboard');
  assert.equal(readSignOff(), 'skateboard');
  const bad = await pick('state=reviewing&emoji=tada');
  assert.deepEqual([bad.status, (await bad.json()).error], [400, 'Unknown PR state reviewing']);
});

test("Hub › Slack's Retry calls the connector at once while the poll is backed off, and answers the settings view", async (t) => {
  write(path.join(kf(), 'manifest.json'), { version: 1, sites: {} });
  // A claude that answers that it has no Slack tools.
  const claude = kf('fake-claude');
  fs.writeFileSync(claude, `#!/bin/sh\necho '{"structured_output":{"unreachable":"not-found","sent":[],"failed":[],"asks":[],"threads":[]}}'\n`, { mode: 0o755 });
  const before = process.env.KICKFLIP_CLAUDE;
  process.env.KICKFLIP_CLAUDE = claude;
  t.after(() => { if (before === undefined) delete process.env.KICKFLIP_CLAUDE; else process.env.KICKFLIP_CLAUDE = before; });
  const failedAt = new Date().toISOString();
  for (let n = 0; n < 4; n++) recordSlackCall({ at: failedAt, error: 'not-found', miss: true });
  const { base } = await inProcessHub(t);
  const view = await (await fetch(`${base}/_hub/settings/slack-retry`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' } })).json();
  assert.deepEqual([view.slack.retry, view.slack.sub.startsWith('Slack connector not found · next try ')], [true, true]);
  assert.equal(slackState().runs.length, 1, 'one call');
  assert.equal(slackStatus().misses, 4, 'a failed Retry leaves the backoff where it was');
});

test('every message the hub sends ends with an italic “_- written by Claude Opus :skateboard:_” line by default, the Orchestrators model and the signature picked in Hub › Slack', async () => {
  assert.equal(signedOff('one'), 'one\n\n_- written by Claude Opus :skateboard:_');
  assert.equal(signedOff('one\n\n\n'), 'one\n\n_- written by Claude Opus :skateboard:_', "one blank line, however the words end");
  assert.equal(signedOff(''), '_- written by Claude Opus :skateboard:_');
  await setSignOff('tada');
  assert.equal(signedOff('two\nlines'), 'two\nlines\n\n_- written by Claude Opus :tada:_');
  assert.equal(read(kf('slack.json')).sign_off_emoji, 'tada');
  await assert.rejects(setSignOff(':tada:'), /emoji must be an emoji name/);
  await setOrchestratorModel('sonnet');
  assert.equal(signOffLine(), '_- written by Claude Sonnet :tada:_', "a model change in Hub settings changes the next post's line");
});

test("GitHub's signature is the same italic line with the picked emoji's character, the skateboard when the pick is a custom emoji", async () => {
  assert.equal(githubSignOffLine(), '_- written by Claude Opus 🛹_');
  await setSignOff('tada');
  assert.equal(githubSignOffLine(), '_- written by Claude Opus 🎉_');
  await setSignOff('ship_it');
  assert.equal(githubSignOffLine(), '_- written by Claude Opus 🛹_');
  await setOrchestratorModel('sonnet');
  assert.equal(githubSignOffLine(), '_- written by Claude Sonnet 🛹_');
});

test('a message signed off with the picked emoji reads as ours, and so does one signed with any emoji picked before it or :claude_kickflip:; no other does, the robot included', async () => {
  const ours = (emoji) => isSignedOff(`words\n_- written by Claude Opus :${emoji}:_`);
  assert.deepEqual(['robot_face', 'claude_kickflip', 'tada', 'ship_it'].map(ours), [false, true, false, false]);
  await setSignOff('tada');
  assert.deepEqual(['robot_face', 'claude_kickflip', 'tada', 'ship_it'].map(ours), [false, true, true, false]);
  assert.ok(isSignedOff('+1/-0\n_- written by Claude Opus :tada:_ · _updated 09:00_'));
  await setSignOff('ship_it');
  assert.deepEqual(['robot_face', 'claude_kickflip', 'tada', 'ship_it'].map(ours), [false, true, true, true]);
  await setSignOff('');
  assert.deepEqual(['robot_face', 'claude_kickflip', 'tada', 'ship_it'].map(ours), [false, true, true, true]);
  assert.deepEqual(read(kf('slack.json')).sign_off_past, ['tada', 'ship_it']);
  assert.equal(readSignOff(), 'skateboard');
  assert.ok(ours('skateboard'));
});

test('a post signed by another model, or with the bare “- :emoji:” line from before the model was named, still reads as ours', () => {
  assert.ok(isSignedOff('words\n_- written by Claude Sonnet :skateboard:_'));
  assert.ok(isSignedOff(signedOff('words')), 'a blank line above the signature, as posts go out now');
  assert.ok(isSignedOff('words\n- :skateboard:'));
  assert.ok(isSignedOff('words\n- :skateboard: · _updated 14:05_'));
  assert.ok(!isSignedOff('words\n_- written by Bob :skateboard:_'));
  assert.ok(!isSignedOff('words\n- written by Claude Opus :skateboard:'));
});

test("Hub's pick of a PR state's emoji wins over its default, one set in slack.json beside the identity, which a Slack setting keeps; an empty pick goes back to the default", async () => {
  await setPREmoji('approved', 'tada');
  await setPREmoji('closed', 'no_entry');
  await setSlack({ timezone: 'Europe/London' });
  assert.deepEqual(readPREmoji(), { approved: 'tada', closed: 'no_entry' });
  assert.deepEqual(prEmojis(), { approved: 'tada', merged: 'large_purple_circle', closed: 'no_entry' });
  await setPREmoji('approved', '');
  assert.deepEqual(readPREmoji(), { closed: 'no_entry' });
  assert.equal(readSlack().timezone, 'Europe/London');
  await assert.rejects(setPREmoji('changes', 'x'), /Unknown PR state changes/);
  await assert.rejects(setPREmoji('merged', ':tada:'), /emoji must be an emoji name/);
});

test("a message an earlier build edited still reads as ours by its sign-off; a sign-off that isn't the last line doesn't", () => {
  assert.ok(isSignedOff('Board Digest\n_- written by Claude Opus :skateboard:_ · _updated 14:05_'));
  assert.ok(isSignedOff('words\n- :claude_kickflip:'));
  assert.ok(!isSignedOff('words\n- :claude_kickflip: · updated later'));
  assert.ok(!isSignedOff('- :claude_kickflip:\nmore words'));
});

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
test("Hub › Integrations › Slack reads the connector's calls: not reached yet, then answering with when it last read the DMs, red while its last call failed", () => {
  const row = () => readinessRows({ slack: slackStatus() }, { now: Date.parse('2026-11-02T18:00:00Z') })[0];
  assert.deepEqual([row().ready, row().missing], [false, "Claude's Slack connector hasn't answered yet"]);
  recordSlackCall({ at: '2026-11-02T17:00:00.000Z', read: false });
  assert.equal(row().ready, true);
  assert.doesNotMatch(row().detail, /DMs read/);
  recordSlackCall({ at: '2026-11-02T17:01:00.000Z', read: true });
  assert.match(row().detail, /^Claude's Slack connector answers · DMs read /);
  recordSlackCall({ at: '2026-11-02T17:02:00.000Z', error: 'not signed in' });
  assert.deepEqual([row().ready, row().refused, row().missing], [false, true, "Claude's Slack connector didn't answer: not signed in"]);
  assert.equal(slackStatus().read_at, '2026-11-02T17:01:00.000Z', 'a failed call keeps when the DMs were last read');
  for (const [error, words] of [['not-found', 'Slack connector not found'], ['refused', 'Slack connector refused']]) {
    recordSlackCall({ at: '2026-11-02T17:02:30.000Z', error });
    assert.deepEqual([row().refused, row().missing, row().fix.text], [true, words, 'Connect Slack in claude.ai, and sign in to claude.ai on the host']);
  }
  recordSlackCall({ at: '2026-11-02T17:03:00.000Z', read: true });
  assert.deepEqual([row().ready, slackStatus().error], [true, undefined]);
  // While the poll is backed off the row says when it tries next.
  for (let minute = 4; minute < 7; minute++) recordSlackCall({ at: `2026-11-02T17:0${minute}:00.000Z`, error: 'not-found', miss: true });
  const tries = new Date('2026-11-02T17:08:00.000Z');
  assert.equal(row().missing, `Slack connector not found · next try ${clock(tries, new Date('2026-11-02T17:00:00Z'))}`);
  recordSlackCall({ at: '2026-11-02T17:08:00.000Z', read: true });
  assert.equal(slackStatus().misses, undefined, 'an answer ends the backoff');
  // docs/adr/2026-12-10-1300-each-slack-connector-run-logs-one-line.md: the runs logged in the last 24 hours read as a
  // failure rate after it; a run older than that counts for none.
  const runRow = () => readinessRows({ slack: slackState() }, { now: Date.parse('2026-11-02T18:00:00Z') })[0];
  assert.doesNotMatch(runRow().detail, /runs failed/, 'no runs logged, no rate');
  for (const [start, outcome] of [['2026-11-01T17:00:00Z', 'error'], ['2026-11-02T16:00:00Z', 'ok'], ['2026-11-02T16:01:00Z', 'unreachable'], ['2026-11-02T16:02:00Z', 'ok'], ['2026-11-02T16:03:00Z', 'ok']]) {
    recordSlackRun({ start, ms: 900, handed: 0, done: 0, asks: 0, threads: 0, outcome });
  }
  assert.match(runRow().detail, /^Claude's Slack connector answers · DMs read [^·]+ · 1 of 4 runs failed in 24 hours \(25%\)$/);
});

test("a post is Markdown for Claude's Slack tool: bold, italics, strikes, links and bullets as written; headings bold, images and mrkdwn links as links", () => {
  const cases = [
    ['**Boot bench:** 2.1s, __was__ 3s', '**Boot bench:** 2.1s, __was__ 3s'],
    ['an *italic* word, 2 * 3 * 4, and _one_ already', 'an *italic* word, 2 * 3 * 4, and _one_ already'],
    ['~~gone~~ now', '~~gone~~ now'],
    ['see [the log](https://ci.example/a__b*c) and ![shot](https://x.example/s.png)', 'see [the log](https://ci.example/a__b*c) and [shot](https://x.example/s.png)'],
    ['[**bold** words](https://x.example)', '[**bold** words](https://x.example)'],
    ['## What changed\n# C#', '**What changed**\n**C#**'],
    ['- one\n* two\n  + nested\n1. first', '- one\n* two\n  + nested\n1. first'],
    ['run `a **b** [c](d) <https://x|y>` now', 'run `a **b** [c](d) <https://x|y>` now'],
    ['```js\n# kept\n![a](b)\n```\nafter ## it', '```\n# kept\n![a](b)\n```\nafter ## it'],
    ['<@U2> in <#C1> see <https://x.example/a|this> and <mailto:a@b.example|mail>', '<@U2> in <#C1> see [this](https://x.example/a) and [mail](mailto:a@b.example)'],
  ];
  for (const [given, markdown] of cases) assert.equal(slackMarkdown(given), markdown, given);
});

// docs/adr/2026-12-16-2200-a-prs-slack-message-is-a-markdown-quote.md
test("a PR's Slack message is one Markdown quote: the ticket linked, the title bold and linked, the size, risk and age in italics", async () => {
  const { prLink } = await import('../board/slack-store.mjs');
  const gh = { title: 'perf(pdk): write [fast] <now>*', additions: 207, deletions: 119, files: 4 };
  const ticket = { id: 'PAD-4681', url: 'https://linear.app/a/issue/PAD-4681' };
  assert.equal(prLink('o/r#7', gh, { risk: 'low' }, { ticket }).text,
    '> [PAD-4681](https://linear.app/a/issue/PAD-4681)\n> **[perf(pdk): write fast now](https://github.com/o/r/pull/7)**\n> _+207/-119 · 4 files · low risk_');
  assert.equal(prLink('o/r#7', { ...gh, files: 1 }, {}, { old: 3 }).text,
    '> **[perf(pdk): write fast now](https://github.com/o/r/pull/7)**\n> _+207/-119 · 1 file (3 days old)_', 'its age inside the italics');
  assert.equal(prLink('o/r#7', { title: 'T' }, {}, { old: 3 }).text, '> **[T](https://github.com/o/r/pull/7)**\n> _(3 days old)_');
  assert.equal(prLink('o/r#7', { title: 'T' }, {}).text, '> **[T](https://github.com/o/r/pull/7)**', 'no size, risk or age, no third line');
});
