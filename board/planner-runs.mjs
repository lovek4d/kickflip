// A planner's run record on its card (a grill, prototype, research, visual agent, reviewer or skill), apart from the launch
// passes and the builds' records (runs.mjs): the board server's start of one, as the card's work on its main record or
// beside that work on its own, its stop, and the close of one whose process is gone.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { appendStatus, cardName, loadItem, parseKey, readThreadLog, shownCard, threadFile } from './cards.mjs';
import { ANSWER, beside, besideAgent, plans, PLANNER_PHASE, RESEARCH, REVIEWER, SKILL, VISUAL } from './agent-kinds.mjs';
import { fail } from './checks.mjs';
import { orchestratorDid } from './domain.mjs';
import { editRecord } from './edit-item.mjs';
import { itemSources, readJSON } from './files.mjs';
import { stopRuns } from './headless.mjs';
import { ranFor } from './hub-lines.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';
import { briefOn, cardQuestions, discuss, dropBrief, hasOpenQuestion, moveOnAnswered, noBrief, restoreBrief } from './questions.mjs';
import { abandonPlanner, builderFile, builderFiles, closeRecord, pidLines, readRecord, startBuilder } from './runs.mjs';

// What a start hands the launch of the owner's request on the briefs entry: a prototype's asks, or the one ask's words.
const askedOf = (kind, entry) => (kind === 'prototype' ? { asks: entry.asks ?? [] } : entry.ask);

// The board server's start of a planner as a Todo card's work, kind grill, prototype or research: the main record opens,
// dispatched: 'hub', as builder start --kind <kind> does, from the card's oldest written brief of that kind, which moves
// onto the record (brief, the card's briefs entry: the record is written once with it, then the card drops it), or from
// kept, the entry a run the Block stopped had. A card with neither is refused
// (docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md).
// → {key, kind, model, brief, ...a grill's ask, or a prototype's asks}, or null while an agent already works on the
// card's main record.
export async function startPlanner(site, key, kind, kept = null) {
  const file = await builderFile(site, key);
  const open = await readRecord(file);
  if (open && !open.done) return null;
  const entry = kept ?? await briefOn(site, key, kind) ?? await noBrief(site, key, kind);
  const started = await startBuilder(site, key, { kind, dispatch: 'hub', brief: entry });
  if (!kept) await dropBrief(site, key, kind);
  return { key, kind, model: started.model, brief: entry.brief, ...askedOf(kind, entry) };
}

// docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md
// docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md
// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
// The board server's start of an agent that runs beside the card's work (agent-kinds.mjs runsBeside), for the card's
// oldest written brief of its kind: its own record, agent <kind>-<the brief's time in ms>, opens dispatched 'hub' beside
// any other agent on the card, and the brief moves onto it. A grill's, prototype's or research's is marked beside, since
// its kind doesn't say so. A reviewer reviews the diff while the card's newest worktree is on disk, else the plan, and
// its record keeps which as target. A skill's names it. → {key, kind, model, agent, brief, target?, skill?, ...its ask or
// asks}, or null while one of its kind runs on the card; a card with no brief of the kind is refused.
export async function startBeside(site, key, kind) {
  const { source } = await loadItem(site, key);
  const records = await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f)));
  if (records.some((r) => r?.kind === kind && r.started && !r.done)) return null;
  const waiting = await briefOn(site, key, kind) ?? await noBrief(site, key, kind);
  const agent = besideAgent(kind, waiting.brief);
  const worktree = records.filter((r) => r?.worktree?.path).sort((a, b) => String(a.started || '').localeCompare(String(b.started || ''))).at(-1)?.worktree.path;
  const target = kind === REVIEWER ? (worktree && existsSync(worktree) ? 'diff' : 'plan') : undefined;
  const started = await startBuilder(site, key, { kind, agent, dispatch: 'hub', brief: waiting, target, ownRecord: !beside({ kind }) });
  await dropBrief(site, key, kind);
  return { key, kind, model: started.model, agent, brief: waiting.brief, ...(target ? { target } : {}), ...(kind === SKILL ? { skill: waiting.skill } : {}), ...askedOf(kind, waiting) };
}
export const startVisual = (site, key) => startBeside(site, key, VISUAL);
export const startReviewer = (site, key) => startBeside(site, key, REVIEWER);

// The runs beside the card's work that a Block stopped (runs.mjs closeBuilders held) end their hold: each one's brief goes
// back on the card, for the board to launch it again.
export async function restoreHeldBeside(site, key) {
  const { source } = await loadItem(site, key);
  for (const file of await builderFiles(source.dir, parseKey(key).id)) {
    const record = await readRecord(file);
    if (!record?.hold_stopped || !beside(record)) continue;
    const taken = await editRecord(file, (now) => {
      const { hold_stopped: held } = now;
      delete now.hold_stopped;
      return held;
    });
    if (taken) await restoreBrief(site, key, record.brief);
  }
}

// Whether a line of one of kinds, a page's (visual add) or a written answer's (answer post), went on the card's thread
// since started.
const postedSince = async (site, key, started, kinds) => (await readThreadLog(threadFile(site, key))).some((m) => kinds.includes(m.kind) && String(m.ts) >= started);

// Whether the skill that started then gave the owner anything on the card: its answer, a page, or a question it asked.
const skillAnswered = async (site, key, started) => await postedSince(site, key, started, [ANSWER, VISUAL])
  || (await cardQuestions(site, key)).asked.some((q) => String(q.asked_at) >= started);

// `builder stop --skill`: the owner's skill running on the card stops with every process under it (headless.mjs stopRuns,
// or stop) and its record closes, and whatever else runs there goes on. → {lines}
/**
 * @param {string} site
 * @param {string} key
 * @param {{ps?: any, grace?: number, stop?: (leaders: number[], runner: {ps?: any, grace?: number}) => Promise<any>}} [runner]
 */
export async function stopSkill(site, key, { ps, grace, stop = stopRuns } = {}) {
  const { source } = await loadItem(site, key);
  for (const file of await builderFiles(source.dir, parseKey(key).id)) {
    const record = await readRecord(file);
    if (record?.kind !== SKILL || !record.started || record.done) continue;
    // Closed first, so the pass that finds its process gone writes no line of its own.
    await closeRecord(site, key, { agent: besideAgent(SKILL, record.brief.brief) });
    const processes = record.session?.pid ? await stop([record.session.pid], { ps, grace }) : [];
    const words = orchestratorDid(`/${record.brief.skill}`, 'stopped');
    await appendStatus(site, key, 'run-stopped', { words });
    return { lines: [`${await cardName(site, key)}: ${words}`, ...pidLines(processes)] };
  }
  return fail(`${await cardName(site, key)} has no skill running`);
}

// A planner's `builder done`: closeRecord, then, if the card is still in the planner's phase with no question open for
// it, a fault line (domain.mjs orchestratorWaitOf reads it as a wait). A grill on a card that keeps its
// prototype answer (gates.prototype) may have nothing to ask: that card moves on instead (moveOnAnswered). A research
// planner asks nothing: once its report is on the thread (its written answer or a page, since it started) its card goes back to
// discussing, and with none it is the fault
// (docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md). So does a prototype planner that showed
// a prototype since it started and left no question open
// (docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md). A planner beside the card's work reads
// and moves no phase: its end waits on the orchestrator as any run's does (domain.mjs runWaits). A skill's waits on
// nobody, as its answer is the owner's, and one that gave none says so in the thread.
// → {file, lines}
export async function stopPlanner(site, key, flags) {
  const record = await readRecord(await builderFile(site, key, undefined, flags.agent));
  const kind = record?.kind;
  const file = await closeRecord(site, key, flags);
  // docs/adr/2026-11-14-2015-a-clean-visual-end-with-no-page-reads-unplaced.md: a visual agent's page is a visual thread line since its record started.
  if (kind === VISUAL) {
    if (!record.started || record.done) return { file, lines: [] };
    if (await postedSince(site, key, record.started, [VISUAL])) return { file, lines: [] };
    const { line } = await appendStatus(site, key, 'visual-unplaced', {});
    return { file, lines: [line.text] };
  }
  if (kind === SKILL) return { file, lines: record.done || await skillAnswered(site, key, record.started) ? [] : [(await appendStatus(site, key, 'skill-unanswered', { skill: record.brief.skill })).line.text] };
  if (record && beside(record)) return { file, lines: [] };
  const { item } = await loadItem(site, key);
  const { phase, gates } = item;
  if (phase !== PLANNER_PHASE[kind]) return { file, lines: [] };
  const open = await hasOpenQuestion(site, key);
  const report = { [RESEARCH]: [ANSWER, VISUAL], prototype: [PROTOTYPE_LINE] }[kind];
  // A prototype planner that asked a pick as well as showing one leaves the card waiting on the pick.
  if (report && !(open && kind === 'prototype') && record?.started && !record.done && await postedSince(site, key, record.started, report)) {
    await discuss(site, key, phase);
    return { file, lines: [] };
  }
  if (open) return { file, lines: [] };
  if (kind === 'grill' && gates?.prototype && await moveOnAnswered(site, key)) return { file, lines: [] };
  const { line } = await appendStatus(site, key, 'planner-unasked', { kind });
  return { file, lines: [line.text] };
}

// docs/adr/2026-11-12-1000-a-planner-whose-process-is-gone-closes-at-once.md
// Each open planner record (grill, prototype, visual) of a process the board launched, which alive(record) says is gone,
// closes now. failure(record) is the words its run failed with, or null for a clean end: a failure closes as
// planner-failed (abandonPlanner); a clean grill, prototype or visual as `builder done` closes it (stopPlanner, so
// planner-unasked when no question came, visual-unplaced when no page did). A run the usage limit stopped, which
// limited(record) says with the limit's reset (else null), closes with no line, for the server to relaunch after the
// reset. → [{key, kind, failed, limited?: {until, brief}}]
/** @param {string} site @param {{alive: (record: any) => boolean, failure: (record: any) => string | null, limited?: (record: any) => string | null}} checks */
export async function closeGonePlanners(site, { alive, failure, limited = () => null }) {
  const closed = [];
  for (const source of await itemSources(site)) {
    // Only the records of the cards the board builds with theirs: a Done card's are finished, and an archived card's
    // (gone from the item file) were finished before it was archived.
    const items = (await readJSON(source.file, null))?.items;
    const open = new Set(Array.isArray(items) ? items.filter((it) => it.lane !== 'done').map((it) => it.id) : []);
    const files = (await fs.readdir(path.join(source.dir, 'agents')).catch(() => []))
      .filter((n) => n.endsWith('.json') && !n.includes('@past-') && open.has(n.slice(0, -'.json'.length).split('@')[0]));
    for (const name of files) {
      const [id, ...named] = name.slice(0, -'.json'.length).split('@');
      const file = path.join(source.dir, 'agents', name);
      const record = await readRecord(file);
      if (!record?.started || record.done || !plans(record) || !record.session?.pid || alive(record)) continue;
      const key = `${source.slug}/${id}`;
      const agent = named.join('@') || 'main';
      const until = limited(record);
      if (until) {
        await closeRecord(site, key, { agent });
        closed.push({ key, kind: record.kind, failed: null, limited: { until, brief: record.brief ?? null } });
        continue;
      }
      const failed = failure(record);
      if (failed) await abandonPlanner(site, key, ['planner-ended', { kind: record.kind === VISUAL ? 'visual agent' : record.kind === SKILL ? `/${record.brief.skill}` : record.kind, after: ranFor(Date.now() - Date.parse(record.started)), error: failed }], agent);
      else await stopPlanner(site, key, { agent });
      closed.push({ key, kind: record.kind, failed });
    }
  }
  return closed;
}
