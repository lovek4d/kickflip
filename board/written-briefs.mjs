// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The orchestrator's written brief for a card's next grill, prototype or reader: writing it on the card and in its notes
// (item brief), reading it for the launch, and taking it off once the agent's record holds it.
import { appendEvent } from '../hub/boards.mjs';
import { BRIEF_KINDS, entryNow, inQueue, PLANNER_PHASE, READER, runsBeside } from './agent-kinds.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { appendCommand, cardName, loadToChange, shownCard } from './cards.mjs';
import { fail, needSite } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { untakenRequests } from './hand-back.mjs';
import { appendNotes, clearOwnerWait, DRAFT_HINT, readNotes, refuseCardNotes } from './questions.mjs';
import { pickRun } from './resumable-runs.mjs';
import { briefRuns } from './skills.mjs';
import { moveTodo, owe, requestsOf, withVisuals } from './todo-phase.mjs';

// `item brief`: the orchestrator's brief for a card's next agent of kind, put in its notes as "Brief for <kind>
// round N" and on the kind's owed entry, or a new one, with what its agent runs with (skills.mjs briefRuns) and the
// earlier run it resumes, or that it is fresh (resumable-runs.mjs pickRun). A grill's or prototype's moves a Todo card to
// its phase. → {heading, lines}
/** @param {string} site @param {string} key @param {{kind: string, file: string, model?: string, format?: string, skills?: string, resume?: string, fresh?: boolean}} f */
export async function writeBrief(site, key, { kind, file, ...flags }) {
  needSite(site);
  if (!BRIEF_KINDS.includes(kind)) fail('item brief needs --kind grill, prototype or reader');
  const runs = await briefRuns(site, kind, flags);
  if (file === undefined) fail('item brief needs --file <draft.md>: what the discussion settled, what is still open, what the agent should cover and the files that matter');
  const name = await cardName(site, key);
  const card = await shownCard(site, key);
  if (card.lane === 'done') fail(`${name} is done; there is nothing to brief`);
  if (card.lane === 'todo' && STAGED_PHASES.includes(card.storedPhase)) fail(`${name} is ${card.storedPhase}, so it gets no ${kind} brief until it is back to discussing`);
  const picked = await pickRun(site, key, kind, flags);
  const body = (await refuseCardNotes(site, file, '--file', () => `${DRAFT_HINT}, holding only the brief`)).trim();
  if (!body) fail(`${file} is empty`);
  const heading = await placeBrief(site, key, kind, body, { ...runs, ...picked });
  const agent = kind === READER ? READER : `${kind} planner`;
  return { heading, lines: [`${name}: "${heading}" added to its notes; the board ${picked.resume ? `resumes the ${agent} of ${picked.resume.run} with it` : `launches its ${agent} from it`}`] };
}
// writeBrief's body and runs, in the card's notes and the kind's owed entry, with the requests its agent answers: the
// entry's own, the questions still waiting on that kind with no agent, and the Visual requests it takes. One that resumes
// a run of the owner's skill is that skill's again. → its heading
/** @param {string} site @param {string} key @param {string} kind @param {string} body @param {Partial<NonNullable<import('./stored.d.ts').ItemBrief['brief']>>} [runs] */
export async function placeBrief(site, key, kind, body, runs = {}) {
  const { item } = await loadToChange(site, key);
  const notes = item.plan ? (await readNotes(site, key)).markdown : '';
  const heading = `Brief for ${kind} round ${(notes.match(new RegExp(`^#{2,3} Brief for ${kind} round \\d+`, 'gm')) || []).length + 1}`;
  await appendNotes(site, key, heading, body);
  const card = await shownCard(site, key);
  const at = new Date().toISOString();
  const skill = runs.resume?.skill;
  await clearOwnerWait(site, key);
  const untaken = await untakenRequests(site, key, kind);
  const marked = await editItem(site, key, (briefed) => {
    const owed = briefed.briefs?.find((b) => b.kind === kind && !b.brief);
    const shows = (kind === 'prototype' || runs.report === 'page') && briefed.visual_requests?.some((r) => !r.readers);
    if (!owed) owe(briefed, kind, {}, at);
    const asked = withVisuals(briefed, { kind, report: runs.report, at, owed });
    const requests = [...requestsOf(owed), ...untaken];
    briefed.briefs = briefed.briefs.map((b) => (b.kind === kind && !b.brief ? { ...b, ...asked, ...(skill ? { skill } : {}), ...(requests.length ? { requests } : {}), brief: { heading, text: body, at, ...runs } } : b));
    if (!runsBeside(kind, card, Boolean(skill)) && briefed.phase !== PLANNER_PHASE[kind]) moveTodo(briefed, PLANNER_PHASE[kind]);
    return owed?.tap || shows;
  });
  // One line marks where a run began: the owner's own, else this. The event wakes the auto pass.
  if (!marked) await appendCommand(site, key, { command: kind });
  await appendEvent({ dir: site }, 'brief-written', { key, kind });
  return heading;
}
// Takes briefOn's entry off the card, once the agent's record holds it.
export async function dropBrief(site, key, kind, skill = false) {
  await editItem(site, key, (item) => {
    const entry = item.briefs?.find((b) => inQueue(b, kind, skill) && b.brief);
    if (!entry) return;
    item.briefs = item.briefs.filter((b) => b !== entry);
    if (!item.briefs.length) delete item.briefs;
  });
}
// Puts a written brief on the card for its agent to launch from.
export async function restoreBrief(site, key, entry) {
  await editItem(site, key, (item) => { item.briefs = [...(item.briefs || []), entryNow(entry)]; });
}
// The card's oldest written brief in that queue, left on it, or null.
export const briefOn = async (site, key, kind, skill = false) => ((await readItem(site, key)).item.briefs || []).find((b) => inQueue(b, kind, skill) && b.brief) ?? null;
