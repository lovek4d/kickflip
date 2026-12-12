import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usageReader, DEFAULT_PAUSE_AT, nearFrom } from '../hub/usage.mjs';
import { read as readSettingsFile, update as updateSettings, readCodexShare, readClaudeModel } from './hub-settings.mjs';
import { FOREVER, durationEnd, storedEnd } from '../hub/duration.mjs';
import { codexStatus, codexStatusReader, effectiveCodexShare } from './codex.mjs';
import { MACHINE_NORMAL, readMachineState } from './machine-gate.mjs';
import { runLimit } from './run-log.mjs';

const validPauseAt = (value) => Number.isInteger(value) && value >= 50 && value <= 100 && value % 5 === 0;
const timeOf = (now) => Number(now);
const windows = ['five_hour', 'seven_day'];
// A window's reported reset can drift by seconds between readings; a later window's reset is hours away.
const sameReset = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 300_000;

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
// A manual pause's stored end (settings.json's paused_until for the hub, board.json's for a board) while it is still
// ahead: an ISO time, or FOREVER, which lasts until the owner resumes it.
const pausedUntil = (stored, now) => (stored === FOREVER || (typeof stored === 'string' && Date.parse(stored) > timeOf(now)) ? stored : null);

// When a Pause hub or Pause board choice made at `now` ends, as it is stored (an ISO time or FOREVER), or null for off:
// the snooze picker's chips, Forever included, and Custom (hub/duration.mjs). Throws {status: 400} for any other choice.
export function pauseEnd(choice, now = new Date()) {
  if (choice === 'off') return null;
  const end = durationEnd(new Date(timeOf(now)), choice);
  if (!end) throw Object.assign(new Error('A pause ends after now and within 30 days: <n>m, <n>h, <n>d, <n>w, forever or a date and time; or off.'), { status: 400 });
  return storedEnd(end);
}

// A manual pause's end in words: `until <iso>`, or until the owner resumes it for FOREVER.
export const pauseUntilWords = (end) => (end === FOREVER ? 'until the owner resumes it' : `until ${end}`);

// hubPause and boardPause are the manual pauses' stored ends (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md):
// either, while ahead, pauses Claude and Codex work alike, over the usage pause and Keep going, the hub's first.
// machine is the Mac's state (machine-gate.mjs readMachineState), which the gate carries as it is: a busy Mac holds
// new builds and landers (holdsWork, heldFor) and leaves state, the usage pause's, alone.
// near (docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md): under the line, a live Claude
// window within twice the buffer of it, {window, used, resets_at, from, going}, else null; going while a Keep going near
// the line (keepGoing.near) covers the window. tasksInProgressCap reads it.
export function usageGate({ claude, codex, pauseAt = DEFAULT_PAUSE_AT, keepGoing, hubPause, boardPause, machine = MACHINE_NORMAL, now = Date.now() } = {}) {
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
  const going = window && !keepGoing?.near && covers(keepGoing, window, hit.resets_at);
  const near = window ? null : nearOf(claude, line, now);
  if (near) {
    near.going = Boolean(keepGoing?.near) && covers(keepGoing, near.window, near.resets_at);
  }
  const codexWindow = past(codex);
  const codexDetails = { past: Boolean(codexWindow), ...details(codex, codexWindow) };
  const manual = pausedUntil(hubPause, now) ? 'hub' : pausedUntil(boardPause, now) ? 'board' : null;
  const gate = manual
    ? { pause_at: line, state: 'paused', manual, window: null, used: null, resets_at: pausedUntil(manual === 'hub' ? hubPause : boardPause, now), near: null, codex: codexDetails, machine }
    : { pause_at: line, state: window ? going ? 'going' : 'paused' : 'normal', manual: null, ...hit, near, codex: codexDetails, machine };
  return { ...gate, paused: gate.state === 'paused', week: weekTone(claude, line), banner: bannerOf(gate) };
}

// The tone of Claude's week bar in the sidebar, which shows once the week is live within the near band under the line:
// high under the line, full at it. Null while the bar is hidden; Off (100) has no band.
function weekTone(claude, line) {
  const w = claude?.seven_day;
  if (line === 100 || w?.state !== 'live' || !(w.used_percentage >= nearFrom(line))) return null;
  return w.used_percentage >= line ? 'full' : 'high';
}

// paused is what the sidebar's Hub row and board rows, the logo's dot and the header read: the gate holds new work as a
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

const readBoardJson = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'board.json'), 'utf8')) || {}; } catch { return {}; } };
// The end of Pause board on the board at dir, while it is ahead, else null.
export const boardPausedUntil = (dir, now = Date.now()) => pausedUntil(readBoardJson(dir).paused_until, now);

// dir is a board's site dir, whose own pause it reads too; without it only the hub's.
const readers = new Map();
export function readUsageGate({ home = os.homedir(), now = Date.now(), dir = null } = {}) {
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
    hubPause: settings.paused_until, boardPause: dir ? boardPausedUntil(dir, now) : null, machine: readMachineState(home), now });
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
  await updateSettings(({ paused_until: _, ...rest }) => (end ? { ...rest, paused_until: end } : rest), home);
  return end;
}

export async function setPauseAt(value, { home = os.homedir() } = {}) {
  if (!/^(?:50|55|60|65|70|75|80|85|90|95|100)$/.test(String(value))) throw Object.assign(new Error('pause-at takes 50..100 in steps of 5'), { status: 400 });
  await updateSettings((settings) => ({ ...settings, pauseAt: Number(value) }), home);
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
  }, home);
}

export const heldUsageEvent = (line) => {
  try { return ['github-change', 'check-github', 'card-unblocked', 'overnight-triage', 'pr-review', 'owner-check-broken', 'release-failed', 'suite-passed'].includes(JSON.parse(line).kind); } catch { return false; }
};

// Who builds a card, codex or claude: Codex while it is usable, the Codex share in effect is auto or always, and Codex is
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

const MANUAL_WORDS = { hub: ['the hub', 'Pause hub in Hub settings'], board: ['this board', 'Pause board in Board settings'] };
// A pause is worded before a busy Mac.
export const pauseReason = (gate) => (gate.manual
  ? `Work is paused: the owner paused ${MANUAL_WORDS[gate.manual][0]} ${pauseUntilWords(gate.resets_at)}. ${MANUAL_WORDS[gate.manual][1]} resumes it.`
  : gate.state === 'paused' ? usagePauseReason(gate) : busyReason(gate));
// docs/adr/2026-11-06-0106-a-busy-mac-holds-new-work.md: the refusal of a launch it holds.
const busyReason = (gate) => `Work is held: the host is busy (${gate.machine.reason}). It starts again when the host eases.`;
// Whether why is a hold's words, pauseReason's or pauseReasonFor's.
export const isHoldReason = (why) => /^(Work is held|Work is paused|Codex is paused):/.test(why ?? '');
// Whether gate holds a new build: a pause (usage or manual) or a busy Mac.
export const holdsWork = (gate) => gate.state === 'paused' || gate.machine.state === 'busy';
// The watcher's line while paused: `usage paused <iso> <window> <used>%`, or `usage paused <iso|forever> manual hub|board`.
export const pausedLine = (gate) => `usage paused ${gate.resets_at} ${gate.manual ? `manual ${gate.manual}` : `${gate.window} ${gate.used}%`}`;
const usagePauseReason = (gate) => `Work is paused: Claude's ${windowWord(gate.window)} usage is at ${Math.round(gate.used)}%. Resumes at ${gate.resets_at}. The owner can tap Keep going on the Hub page.`;

// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
// Whether gate holds an agent of kind: Codex while past its line, any other kind (Claude, and the planners, which run
// as Claude) while Claude's work is paused; every kind while the owner paused it by hand. A busy host holds a build,
// resume, restart, helper, lander, rebase or fix run unless it is a bumped card's
// (docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md), and never a planner (domain.mjs plans: a grill,
// prototype, visual or reviewer; docs/adr/2026-12-03-2307-a-busy-host-holds-builds-and-landers-not-planners.md).
// pauseReasonFor words the hold.
export const heldFor = (gate, kind, bumped = false, planner = false) => Boolean(gate.manual) || (gate.machine.state === 'busy' && !bumped && !planner)
  || (kind === 'codex' ? gate.codex.past : gate.state === 'paused');
// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
// Whether the busy host alone holds a build of kind: no pause on it would hold it once the host eases.
export const onlyBusyHolds = (gate, kind) => gate.machine.state === 'busy' && !heldFor({ ...gate, machine: MACHINE_NORMAL }, kind);
// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md,
// docs/adr/2026-11-16-0300-near-the-usage-line-tasks-in-progress-drop-to-half-the-cap.md
// The board's Maximum tasks in progress under gate: near the line, half of cap rounded up, until a Keep going near the
// line covers the window. Cards already In Progress above it keep running; only new pulls wait.
export const tasksInProgressCap = (gate, cap) => (gate.near && !gate.near.going ? Math.ceil(cap / 2) : cap);
// What holds the board server's launch of kind, in a card line's room: its pause, a busy host or the usage line.
// → the words, or null when heldFor doesn't hold it, bumped as it reads it.
export const launchHeldWords = (gate, kind, bumped = false) => (!heldFor(gate, kind, bumped) ? null : gate.manual ? `${gate.manual} paused`
  : gate.machine.state === 'busy' && !bumped ? 'host busy' : 'usage paused');
// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// Whether gate pauses a running build of kind at its next stopping point: the pause line on its usage, Pause board or
// Pause hub. A busy Mac holds only new work, and lets running work finish. pausedWords names it on the card.
export const pausesRunning = (gate, kind) => Boolean(gate.manual) || (kind === 'codex' ? gate.codex.past : gate.state === 'paused');
export const pausedWords = (gate) => (gate.manual ? `${gate.manual} paused` : 'usage limit');
const windowWord = (window) => (window === 'five_hour' ? '5-hour' : 'weekly');
export const pauseReasonFor = (gate, kind) => (kind === 'codex' && !gate.manual && gate.codex.past
  ? `Codex is paused: its ${windowWord(gate.codex.window)} usage is at ${Math.round(gate.codex.used)}%, past the ${gate.pause_at}% line. Resumes at ${gate.codex.resets_at}.`
  : kind === 'codex' && !gate.manual ? busyReason(gate) : pauseReason(gate));
