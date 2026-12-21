// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// The Slack poll: every Slack read and post the hub makes, in one call to Claude's Slack connector (slack-connector.mjs).
// Each run gathers what is owed (slack-out.mjs slackOwed) and what to read (intake's mark, the Slack-filed tasks'
// threads, the reviewers' day threads), runs the call, records each send it posted, and then files the asks it found,
// routing them at once, copies the replies onto their tasks and hears the day threads. The hub runs it on its 15 s
// clock (shared/polls.mjs slack-poll): a run goes once SLACK_EVERY has passed since the last began, give or take a tick,
// so every minute at any time of day; and at once, on any tick, when something new waits to post. While the connector
// keeps answering unreachable the calls back off (slack.mjs slackNextTry), a new send waiting with the rest, until one
// answers; Hub › Slack's Retry calls at once. One
// run at a time: a run asked for while one runs joins it, so no post goes twice. A run whose call fails records why,
// which Hub › Integrations › Slack shows, and a connector that has failed every call for DOWN_PUSH_AFTER_MS since a working
// one is pushed, once per outage (its start and push live in the stored call status, so a restart doesn't repeat it): the claude.ai Slack server answers not-found while it is still connecting, so one
// failed call between good ones is no fault. The first answer after a pushed outage withdraws its push: one still queued
// is dropped, so an outage over before the queue flushes sends nothing; one already shown closes.
import { deliver, withdraw as withdrawPush } from './push.mjs';
import { SLACK_EVERY } from './schedule.mjs';
import { DOWN_PUSH_AFTER_MS, recordSlackCall, recordSlackPush, recordSlackRun, slackNextTry, slackStatus } from './slack.mjs';
import { slackConnector, SLACK_UNREACHABLE } from './slack-connector.mjs';
import { slackOwed, sendShape } from './slack-out.mjs';
import { askReads, fileSlackAsks, followReads, followSlackAsks } from './slack-intake.mjs';
import { hearReads, hearReviews } from './review-send.mjs';
import { drainRoutes } from './router.mjs';
import { isOurs, noteOurs } from './our-posts.mjs';
import { CLOCKS } from '../shared/polls.mjs';

const ERROR_LOG_MS = 60 * 60_000;

// Each send's record runs in the order the call posted them; a reply's thread_of is read as the thread_ts its header
// got. Each message posted, queued ones included, is noted as ours first, in its own step, so a record that throws
// still leaves it known and no reader hears it as the owner's
// ([One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md));
// a reaction's ts is the message it went on, which is not ours. A failure counts against its send only when the call
// reached Slack. → {posted: [what], failed: [why], dropped: [each send this call gave up, with why]}
export async function recordSends(sends, answer) {
  const posted = [];
  const failed = [];
  const dropped = [];
  const byId = new Map(sends.map((s) => [s.id, s]));
  const at = new Map(answer.sent.map((r) => [r.id, r]));
  for (const r of answer.sent) {
    const send = byId.get(r.id);
    if (!send) continue;
    const thread_ts = send.thread_ts || (send.thread_of && at.get(send.thread_of)?.ts);
    if (!send.react) {
      try { await noteOurs('slack', r.ts); } catch (e) { failed.push(`noting ${send.what} as ours: ${e.message}`); }
    }
    try {
      await send.record({ channel: r.channel, ts: r.ts, ...(thread_ts ? { thread_ts } : {}) });
      posted.push(send.what);
    } catch (e) { failed.push(`recording ${send.what}: ${e.message}`); }
  }
  for (const f of answer.failed) {
    const send = byId.get(f.id);
    if (!send) continue;
    failed.push(`posting ${send.what}: ${f.error}`);
    try { if (await send.fail(f.error, { counts: !answer.unreachable, final: Boolean(f.reason) })) dropped.push(`${send.what}: ${f.error}`); } catch (e) { failed.push(`recording ${send.what}'s failure: ${e.message}`); }
  }
  return { posted, failed, dropped };
}

// What the call read, each message with ours, whether kickflip posted it, and each ask with thread_ours, whether
// kickflip opened the thread it is in. The call posts before it reads, so it runs once recordSends has noted the sends.
// → {asks, threads}
export function taggedReads({ asks, threads }) {
  const ours = (ts) => isOurs({ place: 'slack', id: ts });
  return {
    asks: asks.map((m) => ({ ...m, ours: ours(m.ts), thread_ours: ours(m.thread_ts || m.ts) })),
    threads: threads.map((t) => ({ ...t, messages: t.messages.map((m) => ({ ...m, ours: ours(m.ts) })) })),
  };
}

const CONNECTOR_TAG = 'slack-connector';
// boards() → listBoards()'s boards; log(line); call(batch) → the connector's answer; push and withdraw are push.mjs's
// deliver and withdraw. Each part's failures log at most hourly. → {run}: run() starts a run when one is due and
// returns it, the running one while one runs, else null; run({retry: true}) starts one though none is due, and an
// unreachable answer to it leaves the backoff where it was. A run resolves to {at, posted, filed, copied, heard, failed: [why], dropped, error?: why the call failed}.
export function slackPoll({ boards, log, clock = Date.now, call = slackConnector, push = deliver, withdraw = withdrawPush, route = drainRoutes, listening }) {
  let running = null;
  let startedAt = 0;
  // Each send still owed that a run was handed → the Slack ts of the first run handed it. Only a send not among them
  // starts a run early, so one that keeps failing goes again on the minute, not every tick. A send handed again goes
  // with its first ts as since, so a run that posted it and lost its answer doesn't post it twice
  // (docs/adr/2026-12-10-1215-a-slack-send-handed-again-is-looked-for-before-it-posts.md).
  let handed = new Map();
  let loggedAt = 0;
  async function runOnce(now, retry) {
    const result = { at: now.toISOString(), posted: [], filed: [], skipped: [], copied: [], heard: [], failed: [], dropped: [] };
    const all = boards();
    const owed = await slackOwed({ boards: all, now, listening });
    result.failed.push(...owed.failed);
    const follow = await followReads(all).catch((e) => { result.failed.push(`reading Slack-filed tasks: ${e.message}`); return { reads: [], follows: [] }; });
    const hear = await hearReads({ boards: all, now }).catch((e) => { result.failed.push(`reading day threads: ${e.message}`); return { reads: [], hears: [] }; });
    const reads = { ...askReads(now), threads: [...follow.reads, ...hear.reads] };
    const since = (now.getTime() / 1000).toFixed(6);
    handed = new Map(owed.sends.map((s) => [s.id, handed.get(s.id) || since]));
    const shaped = owed.sends.map((s) => (s.react || handed.get(s.id) === since ? sendShape(s) : { ...sendShape(s), since: handed.get(s.id) }));
    // A failed call records why, and is pushed once it has failed for DOWN_PUSH_AFTER_MS.
    async function down(error, { unreachable = false } = {}) {
      result.error = error;
      const wasDown = slackStatus().down_since;
      const status = recordSlackCall({ at: now.toISOString(), error, miss: unreachable && !retry });
      if (!wasDown) log(`slack: the connector call failed: ${error}`);
      if (!status.pushed_at && now.getTime() - Date.parse(status.down_since) >= DOWN_PUSH_AFTER_MS) {
        recordSlackPush(now.toISOString());
        try { await push({ title: 'Claude’s Slack connector didn’t answer', body: `Slack sends and reads wait until it does: ${SLACK_UNREACHABLE[error] || error}`, url: '/_hub/settings#slack', tag: CONNECTOR_TAG }, { kind: 'fault', at: now }); } catch (err) { log('slack: push failed:', err.message); }
      }
      return result;
    }
    // Each call logs one line (slack.mjs recordSlackRun), whether it answered or not.
    const logRun = (fields) => {
      try { recordSlackRun({ start: now.toISOString(), ms: clock() - now.getTime(), handed: shaped.length, done: 0, asks: 0, threads: 0, ...fields }); } catch (e) { result.failed.push(`logging the run: ${e.message}`); }
    };
    let answer;
    try { answer = await call({ sends: shaped, reads }); } catch (e) { logRun({ outcome: 'error', error: e.message }); return down(e.message); }
    logRun({ done: answer.sent.length, asks: answer.asks.length, threads: answer.threads.length, ...(answer.unreachable ? { outcome: 'unreachable', unreachable: answer.unreachable } : { outcome: 'ok' }) });
    // What the call posted is recorded even when its Slack tools failed after, so the next call doesn't post it again.
    const sent = await recordSends(owed.sends, answer);
    result.posted = sent.posted;
    result.failed.push(...sent.failed);
    result.dropped = sent.dropped;
    if (answer.unreachable) return down(answer.unreachable, { unreachable: true });
    const pushed = slackStatus().pushed_at;
    recordSlackCall({ at: now.toISOString(), read: reads.asks_since !== null });
    if (pushed) {
      try { await withdraw([CONNECTOR_TAG], '_hub'); } catch (err) { log('slack: withdrawing the connector push failed:', err.message); }
    }
    const { asks, threads } = taggedReads(answer);
    for (const [part, run] of [
      ['filed', () => fileSlackAsks({ asks, boards: all, now })],
      ['copied', () => followSlackAsks({ follows: follow.follows, threads })],
      ['heard', () => hearReviews({ hears: hear.hears, threads })],
    ]) {
      try {
        const out = await run();
        result[part] = out[part] || out.sent || [];
        result.skipped.push(...out.skipped || []);
        result.failed.push(...out.failed);
      } catch (e) { result.failed.push(`${part}: ${e.message}`); }
    }
    // An ask found routes at once, not on the next tick.
    if (result.filed.length) {
      try { for (const e of (await route()).routed) log(`router: slack request → /${e.route}: ${e.reason}`); } catch (e) { log('router:', e.message); }
    }
    return result;
  }
  async function runLogged(now, retry) {
    const result = await runOnce(now, retry);
    for (const line of result.posted) log(`slack: posted ${line}`);
    for (const line of result.dropped) log(`slack: gave up on ${line}`);
    for (const line of result.filed) log(`slack: @kickflip from ${line}, routed`);
    for (const line of result.skipped) log(`slack: @kickflip not filed, ${line}`);
    for (const line of result.copied) log(`slack: copied a reply onto ${line}`);
    for (const line of result.heard) log(`slack: heard ${line}`);
    if (result.failed.length && clock() - loggedAt > ERROR_LOG_MS) {
      loggedAt = clock();
      log(`slack: ${result.failed.length} failed, first: ${result.failed[0]} (logged at most hourly)`);
    }
    return result;
  }
  return {
    async run({ retry = false } = {}) {
      if (running) return running;
      const now = new Date(clock());
      const fresh = async () => (await slackOwed({ boards: boards(), now, listening })).sends.some((s) => !handed.has(s.id));
      if (!retry) {
        const next = slackNextTry(slackStatus());
        if (next !== null) {
          if (now.getTime() < next - CLOCKS.quarter) return null;
        } else if (startedAt && now - startedAt < SLACK_EVERY - CLOCKS.quarter && !(await fresh().catch(() => false))) return null;
      }
      if (running) return running;
      startedAt = now.getTime();
      running = runLogged(now, retry).finally(() => { running = null; });
      return running;
    },
  };
}
