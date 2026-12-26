// A planner's run record on its card (a grill, prototype, reader or skill), apart from the launch
// passes and the builds' records (runs.mjs): the board server's start of one, as the card's work on its main record or
// beside that work on its own, its done, and the close of one whose process is gone. The orchestrator's stop of one is
// stop.mjs stopAgent.
import fs from 'node:fs/promises';
import path from 'node:path';
import { agentModel } from '../shared/hub-settings.mjs';
import { fail } from './checks.mjs';
import { appendStatus, cardName, loadToChange, parseKey, readThreadLog, shownCard, threadFile } from './cards.mjs';
import { ANSWER, beside, besideAgent, inPhaseOf, inQueue, kindNow, plans, READER, REPORT, RESEARCH, rowOf, SKILL, VISUAL } from './agent-kinds.mjs';
import { editRecord } from './edit-item.mjs';
import { itemSources, readJSON } from './files.mjs';
import { ranFor } from './hub-lines.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';
import { briefOn, cardQuestions, discuss, dropBrief, hasOpenQuestion, moveOnAnswered } from './questions.mjs';
import { abandonPlanner, builderFile, builderFiles, closeRecord, readRecord, startBuilder } from './runs.mjs';

// The pause a stopped planner's record closes with, for cause: its run resumes (planner-resume.mjs) once until has passed.
export const plannerPause = (cause, more = {}, at = new Date().toISOString()) => ({ cause, at, paused: at, ...more });

// What a start hands the launch of a planner of kind on model, from the briefs entry on its record: the brief, a skill's
// name, and the owner's request: a prototype's asks, or the one ask's words, several asks' words and files as one.
export const launchOf = (key, kind, model, entry) => ({ key, kind, model, brief: entry.brief, ...(entry.skill ? { skill: entry.skill } : {}), ...(kind === 'prototype' ? { asks: entry.asks ?? [] } : entry.asks ? asOne(entry.asks) : entry.ask) });
const noBrief = async (site, key, kind) => fail(`${await cardName(site, key)} has no ${kind} brief; the orchestrator writes it with item_brief ${key} --kind ${kind} --file <draft.md>`);
const asOne = (asks) => ({ text: asks.map((a) => a.text).filter(Boolean).join('\n\n'), files: asks.flatMap((a) => a.files ?? []) });

// The board server's start of a planner as a Todo card's work, kind grill, prototype or reader: the main record opens,
// dispatched: 'hub', as builder start --kind <kind> does, from the card's oldest written brief of that kind, which moves
// onto the record (brief, the card's briefs entry: the record is written once with it, then the card drops it), or from
// kept, {entry, model}, the entry and model of the stopped run it carries on for (planner-resume.mjs). A card with neither
// is refused (docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md). A new run's model is Hub
// settings' Agents, which on Auto is the one its brief names (hub-settings.mjs agentModelFor).
// → {key, kind, model, brief, ...a grill's ask, or a prototype's asks}, or null while an agent already works on the
// card's main record.
export async function startPlanner(site, key, kind, kept = null) {
  const file = await builderFile(site, key);
  const open = await readRecord(file);
  if (open && !open.done) return null;
  const entry = kept?.entry ?? await briefOn(site, key, kind) ?? await noBrief(site, key, kind);
  const started = await startBuilder(site, key, { kind, model: kept?.model ?? agentModel(entry.brief.model), dispatch: 'hub', brief: entry });
  if (!kept) await dropBrief(site, key, kind);
  return launchOf(key, kind, started.model, entry);
}

// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// The board server's start of an agent that runs beside the card's work (agent-kinds.mjs runsBeside), for the card's
// oldest written brief of its kind: its own record, agent <kind>-<the brief's time in ms>, opens dispatched 'hub' beside
// any other agent on the card, and the brief moves onto it. A grill's, prototype's or reader's is marked beside, since
// its kind doesn't say so. skill: the reader is one running the owner's skill, which its brief names (agent-kinds.mjs
// inQueue). kept is startPlanner's, and its run is named for now, since the stopped one keeps the name of the brief.
// → {key, kind, model, agent, brief, skill?, ...its ask or asks}, or null while another in its queue runs on the
// card; a card with no such brief is refused.
export async function startBeside(site, key, kind, skill = false, kept = null) {
  const { source } = await loadToChange(site, key);
  const records = await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f)));
  if (records.some((r) => r?.started && !r.done && inQueue({ kind: r.kind, skill: r.brief?.skill }, kind, skill))) return null;
  const waiting = kept?.entry ?? await briefOn(site, key, kind, skill) ?? await noBrief(site, key, kind);
  const agent = besideAgent(kind, kept ? { at: new Date().toISOString() } : waiting.brief);
  const started = await startBuilder(site, key, { kind, model: kept?.model ?? agentModel(waiting.brief.model), agent, dispatch: 'hub', brief: waiting, ownRecord: !beside({ kind }) });
  if (!kept) await dropBrief(site, key, kind, skill);
  return { ...launchOf(key, kind, started.model, waiting), agent };
}

// Whether a line of one of kinds, a page's (visual add), a report's (report post) or a written answer's (answer post),
// went on the card's thread since started.
const postedSince = async (site, key, started, kinds) => (await readThreadLog(threadFile(site, key))).some((m) => kinds.includes(m.kind) && String(m.ts) >= started);

// Whether the reader whose record this is, run as agent, gave its report: the page it placed, where its brief asks for one.
/** @type {(site: string, key: string, record: import('./stored.d.ts').RunRecord, agent?: string) => Promise<boolean>} */
const reported = async (site, key, { report, brief, started }, agent = 'main') => (brief?.brief?.report !== 'page' ? Boolean(report)
  : (await readThreadLog(threadFile(site, key))).some((m) => m.kind === VISUAL && String(m.ts) >= started && m.actor?.run?.key === key && m.actor.run.agent === agent));

// Whether the owner's skill whose record this is gave anything on the card: its report, a question it asked, or the answer
// one of the past kind posted.
/** @type {(site: string, key: string, record: import('./stored.d.ts').RunRecord) => Promise<boolean>} */
const skillAnswered = async (site, key, { report, kind, started }) => Boolean(report)
  || (kind === SKILL && await postedSince(site, key, started, [ANSWER]))
  || (await cardQuestions(site, key)).asked.some((q) => String(q.asked_at) >= started);

// A planner's `builder done`: closeRecord, then, if the card is still in the planner's phase with no question open for
// it, a fault line (domain.mjs orchestratorWaitOf reads it as a wait). A grill on a card that keeps its
// prototype answer (gates.prototype) may have nothing to ask: that card moves on instead (moveOnAnswered). A reader
// asks nothing: once it posted its report (a past research run, its written answer or a page) its card goes back to
// discussing, and with none it is the fault, beside the card's work too
// (docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md). So does a prototype planner that showed
// a prototype since it started and left no question open
// (docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md). A planner beside the card's work reads
// and moves no phase: its end waits on the orchestrator as any run's does (domain.mjs runWaits), a reader running the
// owner's skill among them, which may ask instead of reporting. A reader that ended without its report keeps that on its
// record (no_report), so its row reads failed.
// → {file, lines}
export async function stopPlanner(site, key, flags) {
  const record = await readRecord(await builderFile(site, key, undefined, flags.agent));
  const kind = record?.kind;
  const file = await closeRecord(site, key, flags);
  const skill = record?.brief?.skill;
  const unasked = async () => {
    if (kindNow(kind) === READER) await editRecord(file, (ended) => { ended.no_report = true; });
    const { line } = await (skill ? appendStatus(site, key, 'skill-unanswered', { skill }) : appendStatus(site, key, 'planner-unasked', { kind }));
    return { file, lines: [line.text] };
  };
  if (skill) return record.done || await skillAnswered(site, key, record) ? { file, lines: [] } : unasked();
  const posted = async (kinds) => record?.started && !record.done && (kind === READER ? await reported(site, key, record, flags.agent) : await postedSince(site, key, record.started, kinds));
  if (record && beside(record)) return kind === READER && !record.done && !await posted([REPORT]) ? unasked() : { file, lines: [] };
  const { item } = await loadToChange(site, key);
  const { phase, gates } = item;
  if (!inPhaseOf(kind, { lane: item.lane, storedPhase: phase })) return { file, lines: [] };
  const open = await hasOpenQuestion(site, key);
  const report = { [READER]: [REPORT], [RESEARCH]: [ANSWER, VISUAL], prototype: [PROTOTYPE_LINE] }[kind];
  // A prototype planner that asked a pick as well as showing one leaves the card waiting on the pick.
  if (report && !(open && kind === 'prototype') && await posted(report)) {
    await discuss(site, key, phase);
    return { file, lines: [] };
  }
  if (open) return { file, lines: [] };
  if (kind === 'grill' && gates?.prototype && await moveOnAnswered(site, key)) return { file, lines: [] };
  return unasked();
}

// docs/adr/2026-11-12-1000-a-planner-whose-process-is-gone-closes-at-once.md
// Each open planner record of a process the board launched, which alive(record) says is gone,
// closes now. failure(record) is the words its run failed with, or null for a clean end: a failure closes as
// planner-failed (abandonPlanner); a clean grill, prototype or reader as `builder done` closes it (stopPlanner, so
// planner-unasked when no question or report came). A run the usage limit stopped, which
// limited(record) says with the limit's reset (else null), or whose process went with no result the first time, which
// vanished(record) says, closes paused with no line, for the server to resume (planner-resume.mjs): after the reset, or
// at once. One already paused is being resumed. → [{key, kind, failed, pause?}]
/** @param {string} site @param {{alive: (record: any) => boolean, failure: (record: any) => string | null, limited?: (record: any) => string | null, vanished?: (record: any) => boolean}} checks */
export async function closeGonePlanners(site, { alive, failure, limited = () => null, vanished = () => false }) {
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
      if (!record?.started || record.done || !plans(record) || record.pause || !record.session?.pid || alive(record)) continue;
      const key = `${source.slug}/${id}`;
      const agent = named.join('@') || 'main';
      const until = limited(record);
      const again = record.pauses?.some((p) => p.cause === 'gone');
      const pause = record.brief && (until ? plannerPause('usage', { until }) : !again && vanished(record) ? plannerPause('gone') : null);
      if (pause) {
        await closeRecord(site, key, { agent, pause });
        closed.push({ key, kind: record.kind, failed: null, pause });
        continue;
      }
      const failed = failure(record);
      if (failed) await abandonPlanner(site, key, ['planner-ended', { kind: record.brief?.skill ? `/${record.brief.skill}` : rowOf(record).name, after: ranFor(Date.now() - Date.parse(record.started)), error: failed }], agent);
      else await stopPlanner(site, key, { agent });
      closed.push({ key, kind: record.kind, failed });
    }
  }
  return closed;
}
