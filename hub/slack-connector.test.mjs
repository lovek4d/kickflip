// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { slackArgs, slackPrompt, slackConnector, SLACK_TOOLS } from './slack-connector.mjs';

const batch = {
  sends: [{ id: 'h', what: 'a header', channel: 'U1', text: 'Orch Digest' }, { id: 'r', what: 'a reply', channel: 'U1', thread_of: 'h', text: '> **[Fix limiter](https://github.com/o/r/pull/1)**\n> _+84/-12 · 5 files_' }],
  reads: { asks_since: '1792800000.000100', threads: [{ channel: 'D1', thread_ts: '1.0', after: '1.0' }] },
};

test("the call is Haiku with no session, none of the host's settings or slash commands, and only the Slack connector's tools", () => {
  const args = slackArgs('p');
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.deepEqual([after('--model'), after('--setting-sources'), after('--allowedTools')], ['haiku', '', SLACK_TOOLS]);
  assert.equal(SLACK_TOOLS, 'mcp__claude_ai_Slack');
  for (const flag of ['--disable-slash-commands', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
  // Either would drop the claude.ai connectors with the rest.
  for (const flag of ['--tools', '--strict-mcp-config', '--resume', '--continue']) assert.ok(!args.includes(flag), flag);
  assert.ok(args.slice(args.indexOf('--disallowedTools') + 1).includes('Bash'));
});

// The orchestrator's guard refuses the connector's sending tools; it comes in BG_SETTINGS, which this call never takes.
test("the hub's own Slack call launches without the board session's settings and their guard", () => {
  assert.ok(!slackArgs('p').includes('--settings'));
  assert.ok(!slackArgs('p').some((a) => a.includes('builder-guard')));
});

test('the prompt carries each text exactly, and reads no DMs before intake has a mark', () => {
  const prompt = slackPrompt(batch);
  for (const s of batch.sends) assert.ok(prompt.includes(JSON.stringify(s.text)), s.id);
  assert.match(prompt, /after Slack ts 1792800000\.000100/);
  // A DM that only says !kf is never fetched unless the search asks for it too.
  assert.match(prompt, /containing the word kickflip or the text !kf/);
  // Intake skips a match from Slackbot or a bot, so each carries its sender's user id and whether a bot posted it.
  assert.match(prompt, /user id, the user's name, text, permalink, bot: true when a bot or app posted it/);
  assert.match(slackPrompt({ sends: [], reads: { asks_since: null, threads: [] } }), /Read no direct messages/);
});

test("a react item only reacts, and no send's log label reaches the connector to be posted", () => {
  const prompt = slackPrompt({ ...batch, sends: [{ id: 's', what: 'paddock-web wave/T-67: :white_check_mark:', react: { channel: 'D1', ts: '1.0', name: 'white_check_mark' } }] });
  assert.ok(!prompt.includes('paddock-web'));
  assert.match(prompt, /never post a message for a "react" item/);
  assert.match(prompt, /post nothing in its place/);
});

test("a send handed with since is first looked for where it goes, from that ts, and recorded rather than posted when it is there", () => {
  const prompt = slackPrompt({ ...batch, sends: [{ ...batch.sends[0], since: '1792800000.000000' }] });
  assert.match(prompt, /For each item with "since".*at or after Slack ts "since".*its text as Slack stores it.*once leading and trailing whitespace is trimmed.*record that message in "sent"/s);
  assert.ok(prompt.includes('"since":"1792800000.000000"'));
});

// docs/adr/2026-12-16-2200-a-prs-slack-message-is-a-markdown-quote.md
test("the prompt hands each text as the Markdown the Slack tool reads, to post unchanged", () => {
  const prompt = slackPrompt(batch);
  assert.match(prompt, /it is Markdown, which your Slack tool reads; don't reformat, shorten or add to it/);
  assert.doesNotMatch(prompt, /mrkdwn; don't reformat/);
});

// A stand-in for claude that answers with answer as its JSON result. → the env to run it with
function fakeClaude(answer) {
  const dir = tempDir('slack-connector-');
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(answer)}\nEOF\n`, { mode: 0o755 });
  return bin;
}

test('unreachable is one of the fixed words, never prose', () => {
  const args = slackArgs('p');
  assert.deepEqual(JSON.parse(args[args.indexOf('--json-schema') + 1]).properties.unreachable, { type: 'string', enum: ['not-found', 'refused'] });
  assert.match(slackPrompt(batch), /"unreachable": "not-found".*"unreachable": "refused"/);
});

test("a failure no later try can change carries one of the fixed words as its reason", () => {
  const args = slackArgs('p');
  assert.deepEqual(JSON.parse(args[args.indexOf('--json-schema') + 1]).properties.failed.items.properties.reason, { type: 'string', enum: ['message-not-found', 'already-reacted'] });
  assert.match(slackPrompt(batch), /"reason": "message-not-found".*"reason": "already-reacted".*no "reason" for any other failure/);
});

test("the call's answer comes back as sent, failed, asks and threads; one whose Slack tools fail keeps what it sent with the fixed word", async () => {
  const was = process.env.KICKFLIP_CLAUDE;
  try {
    process.env.KICKFLIP_CLAUDE = fakeClaude({ is_error: false, structured_output: { sent: [{ id: 'h', channel: 'D1', ts: '2.0' }], failed: [{ id: 'r', error: 'msg_too_long' }], asks: [], threads: [] } });
    assert.deepEqual(await slackConnector(batch), { sent: [{ id: 'h', channel: 'D1', ts: '2.0' }], failed: [{ id: 'r', error: 'msg_too_long' }], asks: [], threads: [] });
    process.env.KICKFLIP_CLAUDE = fakeClaude({ is_error: false, structured_output: { sent: [{ id: 'h', channel: 'D1', ts: '2.0' }], failed: [], asks: [], threads: [], unreachable: 'refused' } });
    assert.deepEqual(await slackConnector(batch), { sent: [{ id: 'h', channel: 'D1', ts: '2.0' }], failed: [], asks: [], threads: [], unreachable: 'refused' });
    process.env.KICKFLIP_CLAUDE = fakeClaude({ is_error: true, result: 'Not logged in' });
    await assert.rejects(slackConnector(batch), /Not logged in/);
  } finally {
    if (was === undefined) delete process.env.KICKFLIP_CLAUDE; else process.env.KICKFLIP_CLAUDE = was;
  }
});
