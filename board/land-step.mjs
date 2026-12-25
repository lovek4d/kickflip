// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// [Every surface reads the stored land state](../docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md)
// The one next step of a card whose stored land waits, or whose build is being checked (land-state.mjs STEPS): land-pass.mjs launchLanders acts on it, and
// the card and the orchestrator's waits line read what holds the land from it (shownLand), so no line promises a launch
// the server won't make. land is the stored land, or none for a rebase run's step. verified is the
// verification the card waits to land, entry its data/landers.json entry {verified, pid, log, relaunched}
// (relaunched counts the launches after the first for that verification), alive whether the entry's process lives,
// held the words for what holds the server's launches of its kind now (shared/usage-gate.mjs launchHeldWords) or null,
// session whether the launch is an agent's session, the only launch a hold keeps: a land's own process uses no model,
// and its tests wait their own turn ([Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)),
// and limited whether the entry's run ended on the usage limit, which spends no relaunch. skip is what
// landable.mjs skips the card for, as domain.mjs landSkipOf gives it with what blocks the card, or null: {step: 'worktree-gone'},
// {step: 'blocked', blocked: block-words.mjs blockSaid}, {step: 'asking'} (a question on it is open) or {step: 'running'} (a
// land of it runs).
// running: the lander launched for this verification lives. fault: the land failed, or a relaunched lander exited
// without landing too, which launchLanders stores as failed. A skip: no lander launches while it stands. rate-limited:
// GitHub's hourly limit refused the land and holds until the land's limited time (now is before it). held: the
// launch waits for the hold to clear. launch: a session's first launch for a verification resumes the card's builder, a
// relaunch takes a fresh lander (fresh).
// → {step, relaunched, fresh?, held?, blocked?, until?, words?}, relaunched the count the entry records with a launch now,
// words the limit's, with its reset's day read from now.
import { limitWords } from '../shared/gh.mjs';
import { saying, spoken } from '../shared/refs.mjs';
import { LAND_STATES, STEPS } from './land-state.mjs';

export function landStep({ land = null, verified, entry, alive = false, held = null, session = false, limited = false, skip = null, now = Date.now() }) {
  const again = Boolean(entry) && entry.verified === verified;
  const count = again ? entry.relaunched ?? 0 : 0;
  if (again && alive) return { step: 'running', relaunched: count };
  // A block on the task ends a fault: the fix it waits on is the step.
  if (skip?.step === 'blocked') return { ...skip, ...(land?.check ? { check: true } : {}), relaunched: count };
  if (land?.state === 'failed' || (again && count > 0 && !limited)) return { step: 'fault', relaunched: count };
  if (skip) return { ...skip, relaunched: count };
  if (Date.parse(land?.limited) > now) return { step: 'rate-limited', until: land.limited, words: limitWords(land.limited, undefined, new Date(now)), relaunched: count };
  if (held && session) return { step: 'held', held, relaunched: count };
  return { step: 'launch', fresh: again, relaunched: again && !limited ? count + 1 : count };
}

// What keeps the land pass from a land that waits, by the land step that says so: its words on the card (card), the
// Next of the orchestrator's wait (next, with land-state.mjs's Ways) and how the card draws it (tone, quiet for one that
// only waits).
export const LAND_HOLDS = {
  running: { tone: 'live', card: () => 'Lander running', next: () => 'A lander is landing the verified build' },
  held: { tone: 'quiet', card: ({ held }) => `Landing paused: ${held}`, next: ({ held }) => `Landing paused: ${held}; the board launches a lander once that clears` },
  blocked: { tone: 'quiet', card: ({ blocked, check }) => saying(blocked, (by) => `${check ? 'Check' : 'Landing'} blocked ${by}`), next: ({ blocked, check }) => `${check ? 'Check' : 'Landing'} blocked ${spoken(blocked)}; the board ${check ? 'checks' : 'lands'} it once nothing blocks it` },
  'rate-limited': { tone: 'quiet', card: ({ words }) => `Landing paused: ${words}`, next: ({ words }) => `Landing paused: ${words}; the board lands it after that` },
  asking: { tone: 'quiet', card: () => 'Landing waits on its open question', next: () => 'Landing waits on its open question; the board lands it once it is answered' },
  'worktree-gone': { tone: 'danger', card: () => "Can't land: its worktree is gone", next: (_, { key, stall }) => `Its worktree is gone, so it can't land: restore ${key}'s worktree from its branch, or ${stall}` },
};

// A built card's unfinished stored land as its surfaces read it: land with hold, the step that keeps the land pass from
// it ({step, held?, blocked?}) or null; and landLine, what the card's status line draws, {words (a Said), since, tone}, or null
// while a run of the card's says more. from is landStep's inputs with heldAt, the thread's newest hold line, and rests,
// whether the land is in the board's hands (land-records.mjs landRests). An unpushed land keeps its own words under a
// hold: origin still lacks its commit. A check's own run holds nothing: its state says it.
export function shownLand(land, from) {
  const { relaunched: _, fresh: __, ...step } = STEPS.includes(land.state) ? landStep({ ...from, land }) : { step: 'none' };
  const hold = Object.hasOwn(LAND_HOLDS, step.step) && !(land.check && step.step === 'running') ? step : null;
  // free: the board could take the step now (board-steps.mjs times it).
  const shown = { ...land, hold, ...(step.step === 'launch' && { free: true }) };
  if (!from.rests && land.state !== 'failed') return { land: shown, landLine: null };
  const own = !hold || (land.state === 'unpushed' && hold.step !== 'running');
  const row = own ? LAND_STATES[land.state] : LAND_HOLDS[hold.step];
  const since = hold?.step === 'running' ? from.entry?.at ?? land.since : hold ? [land.since, from.heldAt].filter(Boolean).sort().at(-1) : land.since;
  return { land: shown, landLine: { words: row.card(own ? land : hold), since, tone: row.tone } };
}

// The orchestrator's wait on built card it for its land, or null while a run of the card's has it: land-fix for one its
// builder fixes, stale for a fault, else checking, which is the board's and so owed to nobody. A land being fixed is owed
// once its builder stopped (idle) with no resume marked. stall is the Ways'.
// → {kind, since, next, owed?}
export function landWait(it, { idle, stall }) {
  const { land, landLine: line } = it;
  if (!land || !(line || (land.state === 'fixing' && idle))) return null;
  const ways = { key: it.key, stall };
  const { hold } = land;
  const own = LAND_STATES[land.state].next(land, ways);
  const held = hold && LAND_HOLDS[hold.step].next(hold, ways);
  const next = !hold ? own : land.state === 'unpushed' && hold.step !== 'running' ? `${own}. ${held}` : held;
  if (land.state === 'fixing') return { kind: 'land-fix', since: (idle && it.builder.silentSince) || land.since, next, ...(it.agents.some((a) => a.rerun) ? { owed: null } : {}) };
  return line.tone === 'danger' ? { kind: 'stale', since: land.since, next } : { kind: 'checking', since: land.since, next, owed: null };
}
