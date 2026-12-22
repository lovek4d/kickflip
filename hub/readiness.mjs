// Integrations share their checks and words with the features that wait (docs/adr/2026-11-02-1118-integrations-show-readiness-and-features-wait.md).
import os from 'node:os';
import { execFile } from 'node:child_process';
import { githubLogin } from './pr-report.mjs';
import { clock } from './schedule.mjs';
import { gateFile, limitedUntil } from '../shared/gh.mjs';
import { codexStatusReader } from '../shared/codex.mjs';
import { codexSandboxFault, codexVersion } from '../shared/codex-sandbox.mjs';
import { readCodexShare } from '../shared/hub-settings.mjs';
import { linearStatus } from '../tickets/linear.mjs';
import { SLACK_OFF, slackFailureRate, slackNextTry, slackState } from './slack.mjs';
import { SLACK_UNREACHABLE } from './slack-connector.mjs';
import { readSettings, subscriptions } from './push.mjs';
import { tailnetOn, adapter } from '../shared/tailnet.mjs';

// The third entry is the sentence a missing integration shows, or null for a row that shows none. Linear and Slack rows carry keyButton, the words of the
// button that opens their key modal on the Hub page, in every state (docs/adr/2026-11-09-2230-linear-and-slack-keys-open-in-modals-from-their-integrations-rows.md).
// Slack's row shows no waits line, but its sends still wait on it.
// A row that isn't ready is orange, or red while GitHub's limit holds. One with grey, its word, is grey instead: an
// integration that is off, or Slack until its connector first answers; the row shows its detail, and what waits on it
// says its missing ([Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md)).
const GATES = { slack: 'Reviewer DMs and digests wait on this.' };
const INTEGRATIONS = [
  ['github', 'GitHub', 'GitHub polling and PR reports wait on this.'],
  ['codex', 'Codex', 'Codex working on tasks and reviewing them wait on this; Codex share stays Off.'],
  ['linear', 'Linear', null],
  ['slack', 'Slack', null],
  ['tailscale', 'Tailnet', 'Try builds wait on this.'],
  ['notifications', 'Notifications', 'Pushes wait on this.'],
];
const settingsFix =(settings, label, text) => ({ settings, label: `Hub settings › ${label}`, text });
// → ' · next try <time>' while the Slack poll is backed off (slack.mjs slackNextTry), else ''.
const nextTry = (status, now) => {
  const next = slackNextTry(status);
  return next === null ? '' : ` · next try ${clock(new Date(next), new Date(now))}`;
};

export function readinessRows(checks, { now = Date.now(), platform = process.platform } = {}) {
  const row = (id, value) => {
    switch (id) {
      // value: gh's login, null when gh has none, or {limited: the reset} while GitHub's limit holds gh's account
      // (docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md).
      case 'github': return value?.limited ? { ready: false, limited: true, missing: `resets at ${clock(new Date(value.limited), new Date(now))}` }
        : value ? { ready: true, detail: `gh logged in as ${value}` }
        : { ready: false, missing: "gh isn't logged in on the host", fix: { command: 'gh auth login' } };
      case 'codex': return value.usable ? { ready: true, detail: 'Installed and logged in' }
        : { ready: false, missing: value.words, fix: value.fix ? { command: value.fix } : { text: value.fixText } };
      case 'linear': return !value.set ? { ready: false, grey: 'not configured', detail: 'Boards can use Linear for tickets once it’s set up.', keyButton: 'Set up' }
        : value.refused ? { ready: false, missing: 'Linear refused the key', keyButton: 'Configure' }
        : { ready: true, detail: `Key set · ${value.workspace} workspace`, keyButton: 'Configure' };
      // value: slack.mjs slackState, how the hub's calls to Claude's Slack connector go
      // (docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md), with the failure rate of
      // its runs on an answering row (docs/adr/2026-12-10-1300-each-slack-connector-run-logs-one-line.md), and while the
      // poll is backed off, when it tries next.
      case 'slack': return !value.on ? { ready: false, grey: 'not configured', detail: 'The hub makes no Slack calls until it’s set up.', missing: SLACK_OFF, keyButton: 'Set up' }
        : value.error && !(value.answered_at > value.failed_at)
        ? { ready: false, missing: (SLACK_UNREACHABLE[value.error] || `Claude's Slack connector didn't answer: ${value.error}`) + nextTry(value, now), fix: { text:'Connect Slack in claude.ai, and sign in to claude.ai on the host' }, keyButton: 'Configure' }
        : !value.answered_at ? { ready: false, grey: 'checking', detail: 'Waiting for Claude’s Slack connector to answer', missing: "Claude's Slack connector hasn't answered yet", keyButton: 'Configure' }
        : { ready: true, detail: ["Claude's Slack connector answers", value.read_at && `DMs read ${clock(new Date(value.read_at), new Date(now))}`, slackFailureRate(value.runs, now)].filter(Boolean).join(' · '), keyButton: 'Configure' };
      // value: {off: true} while the tailnet is off (../shared/tailnet.mjs), a grey row nothing waits on; else the
      // tailnet adapter's check, which words its own row.
      case 'tailscale': return value.off ? { ready: false, grey: 'off', detail: 'The hub serves this host only', fix: { command: 'kickflip tailnet on' }, waits: null }
        : adapter.readinessRow(value, { platform });
      case 'notifications': return value.on && value.devices.length ? { ready: true, detail: `Pushes on · ${value.devices.length} device${value.devices.length === 1 ? '' : 's'}`, devices: value.devices.map(({ id, kind, browser, added }) => ({ id, kind, browser, added })) }
        : { ready: false, missing: value.on ? 'No device has turned on notifications' : 'Pushes are off', fix: settingsFix('notifications', 'Notifications', 'Turn on notifications in') };
    }
  };
  return INTEGRATIONS.filter(([id]) => Object.hasOwn(checks, id)).map(([id, name, waits]) => ({ id, name, waits, ...row(id, checks[id]) }));
}

const asyncRun = (env) => (command, args) => new Promise((resolve) => {
  execFile(command, args, { env, timeout: 3000 }, (error, stdout) => resolve({ status: error ? 1 : 0, stdout }));
});
// tailnet() says whether the tailnet is on, read on every check so `kickflip tailnet` shows at once; off probes no tailscale.
export function readinessReader({ home = os.homedir(), env = process.env, now = Date.now, cacheMs = 60_000, probes = {}, tailnet = () => tailnetOn(home) } = {}) {
  // The port Tailscale must serve: the one the hub listens on (listenOn), until then KICKFLIP_HUB_PORT, else 4500.
  let port = Number(env.KICKFLIP_HUB_PORT || 4500);
  const codex = codexStatusReader({ home, env, now, cacheMs });
  const read = {
    github: () => githubLogin({ env }).catch(() => null),
    codex,
    linear: () => linearStatus(home),
    slack: () => slackState(home),
    tailscale: () => adapter.check({ run: asyncRun(env), env, home, port }),
    notifications: () => ({ on: readSettings(home).notifications.on, devices: subscriptions(home) }),
    ...probes,
  };
  const cache = new Map();
  async function check(id, fresh) {
    if (!['github', 'tailscale'].includes(id)) return read[id]({ fresh });
    if (id === 'tailscale' && !tailnet()) return { off: true };
    const limited = id === 'github' && limitedUntil({ file: gateFile(home), now: now() });
    if (limited) return { limited };
    const saved = cache.get(id);
    if (!fresh && saved && now() - saved.at < cacheMs) return saved.value;
    const value = Promise.resolve().then(() => read[id]());
    cache.set(id, { at: now(), value });
    return value;
  }
  const rows = async ({ fresh = false } = {}) => readinessRows(Object.fromEntries(await Promise.all(INTEGRATIONS.map(async ([id]) => [id, await check(id, fresh)]))), { now: now() });
  async function waiting(id) {
    const [row] = readinessRows({ [id]: await check(id, false) }, { now: now() });
    const waits = row.waits ?? GATES[id];
    return row.ready || !waits ? null : waits.replace('this', `${row.name}: ${row.missing.replace(/\.$/, '')}`);
  }
  const listenOn = (listening) => { port = listening; cache.delete('tailscale'); };
  return { rows, waiting, listenOn };
}
export const readCodex = codexStatusReader();

// The Codex row's check: status, and while Codex is usable and the hub's Codex setting isn't off, one sandboxed git add
// (shared/codex-sandbox.mjs) whose fault shows on the Codex row for the owner to see. It changes who builds nothing: the pick reads codexStatus. The verdict is kept per
// Codex version; fresh looks again. A fault reads as {usable: false, reason: 'sandbox', words, fixText}.
export function codexWithSandbox(status, { share = (value) => readCodexShare(value), version = codexVersion, probe = codexSandboxFault } = {}) {
  const verdicts = new Map();
  return async ({ fresh = false } = {}) => {
    const now = status({ fresh });
    if (!now.usable || share(now) === 'off') return now;
    // Loaded here: board/agents.mjs imports the hub's boards, which import this file.
    const { codexLaunch } = await import('../board/agents.mjs');
    const bin = codexLaunch.bin();
    const key = await version(bin);
    if (fresh || !verdicts.has(key)) {
      const fault = await probe({ bin, launchArgs: codexLaunch.args });
      verdicts.set(key, fault && { usable: false, reason: 'sandbox', words: fault.words, fix: null, fixText: 'Update Codex or roll it back, then check again' });
    }
    return verdicts.get(key) ?? now;
  };
}
export const readiness = readinessReader({ probes: { codex: codexWithSandbox(readCodex) } });
