import os from 'node:os';
import { usageReader, DEFAULT_PAUSE_AT, nearFrom } from '../hub/usage.mjs';
import { read as readSettingsFile, update as updateSettings, readCodexShare, readClaudeModel } from './hub-settings.mjs';
import { FOREVER, durationEnd, storedEnd } from '../hub/duration.mjs';
import { codexStatus, codexStatusReader, effectiveCodexShare } from './codex.mjs';
import { MACHINE_NORMAL, readMachineState } from './machine-gate.mjs';
import { ADAPTERS, adapterOf, runLimit } from './run-log.mjs';

// [The pause line is any whole number from 50 to 100](../docs/adr/2026-12-30-2103-the-pause-line-is-any-whole-number-from-50-to-100.md)
const validPauseAt = (value) => Number.isInteger(value) && value >= 50 && value <= 100;
const timeOf = (now) => Number(now);
const windows = ['five_hour', 'seven_day'];
// A window's reported reset can drift by seconds between readings; a later window's reset is hours away.
const sameReset = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 300_000;

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
// Pause hub's stored end (settings.json's paused_until) while it is still ahead: an ISO time, or FOREVER, which lasts
// until the owner resumes it.
const pausedUntil = (stored, now) => (stored === FOREVER || (typeof stored === 'string' && Date.parse(stored) > timeOf(now)) ? stored : null);

// When a Pause hub choice made at `now` ends, as it is stored (an ISO time or FOREVER), or null for off:
// the duration picker's chips, Forever included, and Custom (hub/duration.mjs). Throws {status: 400} for any other choice.
export function pauseEnd(choice, now = new Date()) {
  if (choice === 'off') return null;
  const end = durationEnd(new Date(timeOf(now)), choice);
  if (!end) throw Object.assign(new Error('A pause ends after now and within 30 days: <n>m, <n>h, <n>d, <n>w, forever or a date and time; or off.'), { status: 400 });
  return storedEnd(end);
}

// Pause hub's end in words: `until <iso>`, or until the owner resumes it for FOREVER.
export const pauseUntilWords = (end) => (end === FOREVER ? 'until the owner resumes it' : `until ${end}`);

// hubPause is Pause hub's stored end (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md):
// while ahead, it pauses Claude and Codex work alike, over the usage pause and Keep going, with manual 'hub', else null.
// machine is the Mac's state (machine-gate.mjs readMachineState), which the gate carries as it is: a busy Mac holds
// new builds and landers (holdsWork, heldFor) and leaves state, the usage pause's, alone.
// near (docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md): under the line, a live Claude
// window within twice the buffer of it, {window, used, resets_at, from, going}, else null; going while a Keep going near
// the line (keepGoing.near) covers the window. tasksInProgressCap reads it.
export function usageGate({ claude, codex, pauseAt = DEFAULT_PAUSE_AT, keepGoing, hubPause, machine = MACHINE_NORMAL, now = Date.now() } = {}) {
  const line = validPauseAt(pauseAt) ? pauseAt : DEFAULT_PAUSE_AT;
  const past = (reading) => line === 100 ? null : windows.find((key) => {
    const w = reading?.[key];
    return w?.state === 'live' && Number.isFinite(w.used_percentage) && w.used_percentage >= line
      && (!w.resets_at || Date.parse(w.resets_at) > timeOf(now));
  }) || null;
  const details = (reading, window) => ({ window, used: window ? reading[window].used_percentage : null, resets_at: window ? reading[window].resets_at : null });
  const window = past(claude);
  const hit = details(claude, window);
  const covers = (kept, w, resets) => kept?.window === w && sameReset(kept.until, resets) && timeOf(now) < Date.parse(kept.until);
  const keepsGoing = (w) => !keepGoing?.near && covers(keepGoing, w, claude[w].resets_at);
  const going = window && keepsGoing(window);
  const near = window ? null : nearOf(claude, line, now);
  if (near) {
    near.going = Boolean(keepGoing?.near) && covers(keepGoing, near.window, near.resets_at);
  }
  const codexWindow = past(codex);
  const codexDetails = { past: Boolean(codexWindow), ...details(codex, codexWindow) };
  const hubPausedUntil = pausedUntil(hubPause, now);
  const gate = hubPausedUntil
    ? { pause_at: line, state: 'paused', manual: 'hub', window: null, used: null, resets_at: hubPausedUntil, near: null, codex: codexDetails, machine }
    : { pause_at: line, state: window ? going ? 'going' : 'paused' : 'normal', manual: null, ...hit, near, codex: codexDetails, machine };
  const limit = limitOf(claude, now, keepsGoing);
  return { ...gate, limit_window: limit?.window ?? null, limit_resets_at: limit?.resets_at ?? null, paused: gate.state === 'paused', week: weekTone(claude, line), banner: bannerOf(gate) };
}

// [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
// When Claude can run again, while a live window of its usage is at 100% and it can't go on past it: the last such
// window's reset, whatever the line or Pause hub say. Null while it can run. It is what pauses an orchestrator; the
// gate's state, a pause at the line or by hand, holds only agents. Claude goes on past a window on extra usage as the
// last run to say so in that window did (hub/usage.mjs eventWindows extra_usage); with no word from one, as the owner's
// Keep going for the window says (keepsGoing). → {window, resets_at}, or null
function limitOf(claude, now, keepsGoing) {
  const full = windows.filter((key) => {
    const w = claude?.[key];
    return w?.state === 'live' && w.used_percentage >= 100 && Date.parse(w.resets_at) > timeOf(now) && !(w.extra_usage?.on ?? keepsGoing(key));
  }).map((key) => ({ window: key, resets_at: claude[key].resets_at }));
  return full.sort((a, b) => Date.parse(b.resets_at) - Date.parse(a.resets_at))[0] ?? null;
}

// The tone of Claude's week bar in the sidebar, which shows once the week is live within the near band under the line:
// high under the line, full at it. Null while the bar is hidden; Off (100) has no band.
function weekTone(claude, line) {
  const w = claude?.seven_day;
  if (line === 100 || w?.state !== 'live' || !(w.used_percentage >= nearFrom(line))) return null;
  return w.used_percentage >= line ? 'full' : 'high';
}

// paused is what the sidebar's Hub row and board rows and the header read: the gate holds new work as a
// pause (usage or manual), which is when resets_at is the pause's end.
// The hub page's pause banner: {kind, text, until} or null. kind is manual (Resume), going and near-going (Stop), or
// paused and near (Keep going); text holds `{until}` where the browser puts `until`, an ISO time or forever, in its own clock.
function bannerOf(gate) {
  if (gate.manual) return { kind: 'manual', until: gate.resets_at, text: gate.resets_at === FOREVER ? 'Work paused: you paused the hub until you resume.' : 'Work paused: you paused the hub. Resumes at {until}.' };
  if (gate.state === 'normal') {
    if (!gate.near) return null;
    return gate.near.going
      ? { kind: 'near-going', until: gate.near.resets_at, text: 'Approaching usage limit: tasks in progress back to the full cap until {until}' }
      : { kind: 'near', until: gate.near.resets_at, text: 'Approaching usage limit, reducing parallel tasks in progress' };
  }
  if (gate.state === 'going') return { kind: 'going', until: gate.resets_at, text: 'Past the buffer: spending usage until {until}' };
  const weekly = gate.window !== 'five_hour';
  return { kind: 'paused', until: gate.resets_at, text: `Work paused: Claude’s ${weekly ? 'weekly' : '5‑hour'} usage is at ${Math.round(gate.used)}%. Resumes ${weekly ? '' : 'at '}{until}.` };
}

// A live window inside the near band (usage.mjs nearFrom); Off (100) has none.
function nearOf(claude, line, now) {
  if (line === 100) return null;
  const window = windows.find((key) => {
    const w = claude?.[key];
    return w?.state === 'live' && Number.isFinite(w.used_percentage) && w.used_percentage >= nearFrom(line) && (!w.resets_at || Date.parse(w.resets_at) > timeOf(now));
  });
  return window ? { window, used: claude[window].used_percentage, resets_at: claude[window].resets_at, from: nearFrom(line) } : null;
}

const readers = new Map();
export function readUsageGate({ home = os.homedir(), now = Date.now() } = {}) {
  let reader = readers.get(home);
  if (!reader) {
    reader = { now: timeOf(now) };
    reader.usage = usageReader({ home, now: () => reader.now });
    reader.codex = codexStatusReader({ home, now: () => reader.now });
    readers.set(home, reader);
  }
  reader.now = timeOf(now);
  const settings = readSettingsFile(home);
  return usageGate({ ...reader.usage({ codexShare: readCodexShare(reader.codex(), home) }), pauseAt: settings.pauseAt, keepGoing: settings.keepGoing,
    hubPause: settings.paused_until, machine: readMachineState(home), now });
}

// docs/adr/2026-12-10-1356-a-run-that-ended-well-or-ran-on-overage-isnt-a-limit-stop.md
// When the run whose log is file stopped on the usage limit (run-log.mjs runLimit): that window's reset, unless the hub's
// Keep going at the line (not the near kind) covers it, so the run goes on as Keep going lets new work. → ISO or null.
export function limitStop(file, { home = os.homedir(), now = Date.now() } = {}) {
  const until = file ? runLimit(file, timeOf(now)) : null;
  const kept = readSettingsFile(home).keepGoing;
  return until && !(kept?.until && !kept.near && sameReset(kept.until, until)) ? until : null;
}

// Pause hub: a pauseEnd choice, or off. Settings writes keep other keys. → the stored end, or null.
export async function setHubPause(choice, { home = os.homedir(), now = new Date() } = {}) {
  const end = pauseEnd(choice, now);
  await updateSettings(({ paused_until: _, ...rest }) => (end ? { ...rest, paused_until: end } : rest), home, {}, ['hub-pause']);
  return end;
}

export async function setPauseAt(value, { home = os.homedir() } = {}) {
  if (!/^(?:[5-9]\d|100)$/.test(String(value))) throw Object.assign(new Error('pause-at takes a whole number from 50 to 100'), { status: 400 });
  await updateSettings((settings) => ({ ...settings, pauseAt: Number(value) }), home, {}, ['pause-at']);
}

export async function setKeepGoing(value, { home = os.homedir(), now = Date.now() } = {}) {
  if (!['on', 'off'].includes(value)) throw Object.assign(new Error('keep-going takes on or off'), { status: 400 });
  await updateSettings(({ keepGoing: _, ...settings }) => {
    if (value === 'off') return settings;
    const gate = readUsageGate({ home, now });
    // Near the line it lifts only the halved cap, never the pause at the line.
    if (gate.state === 'paused') return { ...settings, keepGoing: { window: gate.window, until: gate.resets_at } };
    if (gate.near) return { ...settings, keepGoing: { window: gate.near.window, until: gate.near.resets_at, near: true } };
    throw Object.assign(new Error('Nothing is paused.'), { status: 409 });
  }, home, {}, ['keep-going']);
}

export const heldUsageEvent = (line) => {
  try { return ['card-unblocked', 'overnight-triage', 'owner-check-broken', 'release-failed', 'suite-passed'].includes(JSON.parse(line).kind); } catch { return false; }
};

// Who builds a card, codex or claude: Codex while it is usable, the Codex share in effect is on, and Codex is
// under the pause line, else Claude (docs/adr/2026-11-02-2044-the-cli-and-board-server-do-the-boards-housekeeping.md), with the
// model claudePick gives. card is the card's wave entry, whose size and model Auto reads. inputs is what the pick read,
// up to the point it decided, for the audit log (shared/audit.mjs).
// → {kind, model?, reason, inputs}
export function builderPick({ home = os.homedir(), now = Date.now(), card = {} } = {}) {
  const status = codexStatus({ home });
  const inputs = { codex: status.reason ?? 'usable', claudeModel: readClaudeModel(home), size: card.size ?? null, cardModel: card.model ?? null };
  const claude = (why) => { const { model, reason } = claudePick(inputs.claudeModel, card); return { kind: 'claude', model, reason: `${why} ${reason}`, inputs }; };
  if (!status.usable) return claude(status.words);
  inputs.codexShare = effectiveCodexShare(readSettingsFile(home).codexShare, status);
  if (inputs.codexShare === 'off') return claude('Codex share is off.');
  const gate = readUsageGate({ home, now });
  Object.assign(inputs, { pauseAt: gate.pause_at, codexUsage: gate.codex });
  if (gate.codex.past) return claude(`Codex is at ${Math.round(gate.codex.used)}%, past the ${gate.pause_at}% line until ${gate.codex.resets_at}.`);
  return { kind: 'codex', reason: `Codex share is ${inputs.codexShare} and Codex is under the ${gate.pause_at}% line.`, inputs };
}

// The hub's Claude model (hub/push.mjs readClaudeModel) forces Opus or Sonnet; Auto takes the card's own model, else
// Sonnet for a card sized small and Opus for the rest
// (docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md). → {model, reason}
const NAMES = { opus: 'Opus', sonnet: 'Sonnet' };
function claudePick(setting, card) {
  if (setting !== 'auto') return { model: setting, reason: `Claude model is ${NAMES[setting]}.` };
  if (card.model) return { model: card.model, reason: `Claude model is Auto and the task asks for Claude ${NAMES[card.model]}.` };
  return card.size === 'small' ? { model: 'sonnet', reason: 'Claude model is Auto and the task is small.' } : { model: 'opus', reason: "Claude model is Auto and the task isn't small." };
}

// A pause is worded before a busy Mac.
export const pauseReason = (gate) => (gate.manual
  ? `Work is paused: the owner paused the hub ${pauseUntilWords(gate.resets_at)}. Pause hub in Hub settings resumes it.`
  : gate.state === 'paused' ? ADAPTERS.claude.pauseWords(gate) : busyReason(gate));
// docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md: the refusal of a launch it holds.
const busyReason = (gate) => `Work is paused: the host is busy (${gate.machine.reason}). It starts again when the host eases.`;
// The kind of the hold pauseReasonFor words, for a gate that holds an agent of kind: manual (Pause hub),
// usage (its adapter's usage line) or busy (the host).
export const holdKindOf = (gate, kind) => (gate.manual ? 'manual' : adapterOf(kind).paused(gate) ? 'usage' : 'busy');
// Whether gate holds a new build: a pause (usage or manual) or a busy Mac.
export const holdsWork = (gate) => gate.state === 'paused' || gate.machine.state === 'busy';
// The watcher's line while paused: `usage paused <iso> <window> <used>%`, or `usage paused <iso|forever> manual hub`.
export const pausedLine = (gate) => `usage paused ${gate.resets_at} ${gate.manual ? 'manual hub' : `${gate.window} ${gate.used}%`}`;

// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
// gate as it stands for a task: nothing holds one on Force run (forced) but its agent's own usage at 100%, so whatever
// reads a gate for a task reads this one. A Claude limit it can go on past holds nothing (limitOf).
export const gateFor = (gate, forced) => (!forced ? gate : {
  ...gate, manual: null, near: null, machine: MACHINE_NORMAL, state: gate.limit_resets_at ? 'paused' : 'normal', paused: Boolean(gate.limit_resets_at),
  window: gate.limit_window, used: gate.limit_resets_at ? 100 : null, resets_at: gate.limit_resets_at,
  codex: { ...gate.codex, past: gate.codex.past && gate.codex.used >= 100 },
});
// What a forced task whose agent is of kind runs past now, and when the limit that still holds it resets.
// → {past: 'pause' (Pause hub) | 'usage' | 'busy' | null, until: ISO or null}
export function forceRuns(gate, kind) {
  const { paused, resetsAt } = adapterOf(kind);
  const past = gate.manual ? 'pause' : paused(gate) ? 'usage' : gate.machine.state === 'busy' ? 'busy' : null;
  const held = gateFor(gate, true);
  return { past, until: paused(held) ? resetsAt(held) : null };
}

// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
// Whether gate holds an agent of kind: while its adapter's usage pauses it (run-log.mjs adapterOf: Codex past its own
// line, any other kind while Claude's work is paused); every kind while the owner paused it by hand. A busy host holds it only
// when it builds: an agent that writes a task's code, so a build's start, resume, restart or rerun, a helper, or a lander,
// rebase or fix run, bumped or not
// ([A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)).
// pauseReasonFor words the hold.
export const heldFor = (gate, kind, builds = false) => holdOn(gate, kind, builds) !== null;
// What holds it: 'busy' for the busy host, first, else 'paused' for a pause, or null.
export const holdOn = (gate, kind, builds = false) => (builds && gate.machine.state === 'busy' ? 'busy'
  : pausesRunning(gate, kind) ? 'paused' : null);
// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
// Whether the busy host alone holds a build of kind: no pause on it would hold it once the host eases.
export const onlyBusyHolds = (gate, kind) => gate.machine.state === 'busy' && !pausesRunning(gate, kind);
// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md,
// docs/adr/2026-11-16-0300-near-the-usage-line-tasks-in-progress-drop-to-half-the-cap.md
// The board's Maximum tasks in progress under gate: near the line, half of cap rounded up, until a Keep going near the
// line covers the window. Cards already In Progress above it keep running; only new pulls wait.
export const tasksInProgressCap = (gate, cap) => (gate.near && !gate.near.going ? Math.ceil(cap / 2) : cap);
// What holds the board server's launch of kind, in a card line's room: its pause, a busy host or the usage line.
// → the words, or null when heldFor doesn't hold it, builds as it reads it.
export const launchHeldWords = (gate, kind, builds = false) => {
  const hold = holdOn(gate, kind, builds);
  return hold && (hold === 'busy' && !gate.manual ? 'host busy' : pausedWords(gate));
};
// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// Whether gate pauses a running build of kind at its next stopping point: the pause line on its usage, or
// Pause hub. A busy Mac holds only new work, and lets running work finish. pausedWords names it on the card.
export const pausesRunning = (gate, kind) => Boolean(gate.manual) || adapterOf(kind).paused(gate);
export const pausedWords = (gate) => (gate.manual ? 'hub paused' : 'usage limit');
// The words of what holds an agent of kind: the owner's pause, else its usage's pause in its adapter's words, else the busy host.
export const pauseReasonFor = (gate, kind) => (gate.manual ? pauseReason(gate)
  : adapterOf(kind).paused(gate) ? adapterOf(kind).pauseWords(gate) : busyReason(gate));
