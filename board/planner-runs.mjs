// A planner's run record on its card (a grill, prototype, reader or skill), apart from the launch
// passes and the builds' records (runs.mjs): the board server's start of one, as the card's work on its main record or
// beside that work on its own, its done, and the close of one whose process is gone. The orchestrator's stop of one is
// stop.mjs stopAgent.
import fs from 'node:fs/promises';
import path from 'node:path';
import { agentModel } from '../shared/hub-settings.mjs';
import { fail } from './checks.mjs';
import { appendStatus, cardName, leftTodo, loadToChange, parseKey, shownCard } from './cards.mjs';
import { beside, besideAgent, inQueue, kindNow, plans, READER, rowOf } from './agent-kinds.mjs';
import { STAGED_PHASES } from './briefs-due.mjs';
import { editItem, editRecord } from './edit-item.mjs';
import { itemSources, readJSON } from './files.mjs';
import { endRequests, handedBack } from './hand-back.mjs';
import { ranFor } from './hub-lines.mjs';
import { isOver } from './is-over.mjs';
import { hasOpenQuestion, moveOnAnswered } from './questions.mjs';
import { abandonPlanner, builderFile, builderFiles, closeRecord, readRecord, startBuilder } from './runs.mjs';
import { briefOn, dropBrief } from './written-briefs.mjs';

// The pause a stopped planner's record closes with, for cause: its run resumes (planner-resume.mjs) once until has passed.
export const plannerPause = (cause, more = {}, at = new Date().toISOString()) => ({ cause, at, paused: at, ...more });

// What a start hands the launch of a planner of kind on model, from the briefs entry on its record: the brief, a skill's
// name, the thinking level of the earlier run it resumes, and the owner's request: a prototype's asks, or the one ask's
// words, several asks' words and files as one. A skill's words are all its run is prompted with, so a brief the
// orchestrator wrote for one leads them.
export const launchOf = (key, kind, model, entry) => ({ key, kind, model, brief: entry.brief, ...(entry.brief?.resume?.effort ? { effort: entry.brief.resume.effort } : {}), ...(entry.skill ? { skill: entry.skill } : {}), ...sentWith(kind, entry) });
function sentWith(kind, entry) {
  if (kind === 'prototype') return { asks: entry.asks ?? [] };
  const sent = entry.asks ? asOne(entry.asks) : entry.ask;
  return entry.skill && entry.brief?.text ? { ...sent, text: [entry.brief.text, sent?.text].filter(Boolean).join('\n\n') } : sent;
}
// A new run's model: the earlier run's that its brief resumes, else Hub settings' Agents, which on Auto is the one its
// brief names (hub-settings.mjs agentModelFor).
const modelFor = ({ brief }) => brief.resume?.model ?? agentModel(brief.model);
const noBrief = async (site, key, kind) => fail(`${await cardName(site, key)} has no ${kind} brief; the orchestrator writes it with item_brief ${key} --kind ${kind} --file <draft.md>`);
const asOne = (asks) => ({ text: asks.map((a) => a.text).filter(Boolean).join('\n\n'), files: asks.flatMap((a) => a.files ?? []) });

// The board server's start of a planner as a Todo card's work, kind grill, prototype or reader: the main record opens,
// dispatched: 'hub', as builder start --kind <kind> does, from the card's oldest written brief of that kind, which moves
// onto the record (brief, the card's briefs entry: the record is written once with it, then the card drops it), or from
// kept, {entry, model}, the entry and model of the stopped run it carries on for (planner-resume.mjs). A card with neither
// is refused (docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md).
// → {key, kind, model, brief, ...a grill's ask, or a prototype's asks}, or null while an agent already works on the
// card's main record.
export async function startPlanner(site, key, kind, kept = null) {
  const file = await builderFile(site, key);
  const open = await readRecord(file);
  if (open && !open.done) return null;
  const entry = kept?.entry ?? await briefOn(site, key, kind) ?? await noBrief(site, key, kind);
  const started = await startBuilder(site, key, { kind, model: kept?.model ?? modelFor(entry), dispatch: 'hub', brief: entry });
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
  const started = await startBuilder(site, key, { kind, model: kept?.model ?? modelFor(waiting), agent, dispatch: 'hub', brief: waiting, ownRecord: !beside({ kind }) });
  if (!kept) await dropBrief(site, key, kind, skill);
  return { ...launchOf(key, kind, started.model, waiting), agent };
}

// A planner's `builder done`: closeRecord, then what is left of the requests it answered ends with whatever it handed back
// (hand-back.mjs). Its card keeps its phase, and unless a question is open, an ask for the owner's Start or Done made
// while it ran ends, since the orchestrator reads what it handed back first. One that handed back nothing leaves a fault
// line (domain.mjs orchestratorWaitOf reads it as a wait) and its requests open. A grill on a card that keeps its
// prototype answer (gates.prototype) may have nothing to ask (moveOnAnswered). The end of a planner beside the card's
// work waits on the orchestrator as any run's does (domain.mjs runWaits), and only a reader's, one running the owner's
// skill among them, leaves the fault. A reader that handed back nothing keeps that on its record (no_report), so its row
// reads failed.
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
  const gave = record?.started && !record.done ? await handedBack(site, key, record, flags.agent) : [];
  if (gave.length) await endRequests(site, key, record.brief, gave, { done: true });
  if (skill || (record && beside(record))) return (skill || kind === READER) && !record.done && !gave.length ? unasked() : { file, lines: [] };
  const { item } = await loadToChange(site, key);
  if (leftTodo(item) || STAGED_PHASES.includes(item.phase)) return { file, lines: [] };
  // A reader's report is the card's answer whatever else is open on it.
  const waits = await hasOpenQuestion(site, key) && !(kindNow(kind) === READER && gave.length);
  if (waits) return { file, lines: [] };
  const settled = kind === 'grill' && item.gates?.prototype && await moveOnAnswered(site, key);
  if (!settled && !gave.length) return unasked();
  await editItem(site, key, (now) => { delete now.waits_on_owner; });
  return { file, lines: [] };
}

// docs/adr/2026-11-12-1000-a-planner-whose-process-is-gone-closes-at-once.md
// Each open planner record of a process the board launched, which alive(record) says is gone,
// closes now. failure(record) is the words its run failed with, or null for a clean end: a failure closes as
// planner-failed (abandonPlanner); a clean grill, prototype or reader as `builder done` closes it (stopPlanner, so
// planner-unasked when no question or report came). A run the usage limit stopped, which
// limited(record) says with the limit's reset (else null), or whose process went with no result the first time, which
// vanished(record) says, closes paused with no line, for the server to resume (planner-resume.mjs): after the reset, or
// at once. One already paused is being resumed. → [{key, kind, failed, pause?}]
/** @param {string} site @param {{alive: (record: any) => boolean | Promise<boolean>, failure: (record: any) => string | null, limited?: (record: any) => string | null, vanished?: (record: any) => boolean}} checks */
export async function closeGonePlanners(site, { alive, failure, limited = () => null, vanished = () => false }) {
  const closed = [];
  for (const source of await itemSources(site)) {
    // Only the records of the cards the board builds with theirs: a Done card's are finished, and an archived card's
    // (gone from the item file) were finished before it was archived.
    const items = (await readJSON(source.file, null))?.items;
    const open = new Set(Array.isArray(items) ? items.filter((it) => !isOver(it)).map((it) => it.id) : []);
    const files = (await fs.readdir(path.join(source.dir, 'agents')).catch(() => []))
      .filter((n) => n.endsWith('.json') && !n.includes('@past-') && open.has(n.slice(0, -'.json'.length).split('@')[0]));
    for (const name of files) {
      const [id, ...named] = name.slice(0, -'.json'.length).split('@');
      const file = path.join(source.dir, 'agents', name);
      const record = await readRecord(file);
      if (!record?.started || record.done || !plans(record) || record.pause || !record.session?.pid || await alive(record)) continue;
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
