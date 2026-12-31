// [A new brief can resume an earlier agent of its kind](../docs/adr/2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md)
// Which of a task's earlier runs a new brief of a kind can carry on, the orchestrator's choice of one as it writes the
// brief, and that brief's launch in the session of the run it chose.
import path from 'node:path';
import { routeRecord } from '../hub/routes.mjs';
import { byLatestRun, kindNow, plans, rowOf, VISUAL } from './agent-kinds.mjs';
import { runChoice } from './brief-next.mjs';
import { appendStatus, cardName, loadToChange, readAgents, readThreadLog, threadFile } from './cards.mjs';
import { fail } from './checks.mjs';
import { broughtBy, handsBack } from './hand-back.mjs';
import { carryOn, launchedPid, launchRun, pidAlive, resumeRound, sessionIdOf } from './headless.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';
import { cardQuestions } from './questions.mjs';
import { logsDir, runCwd } from '../shared/run-log.mjs';
import { isFailedRead } from '../shared/sure-read.mjs';

/** @typedef {import('./stored.d.ts').RunRecord} RunRecord */
/**
 * An earlier run a brief can resume: run, its start, by which the orchestrator names it; runs, the starts of every run of
 * its session, itself among them; skill, the owner's skill it ran; and lines, what they handed back, oldest first.
 * @typedef {{run: string, runs: string[], skill?: string, model?: string, effort?: string, session: {id: string, log: string}, ended: string, heading?: string, lines: any[]}} EarlierRun
 */

// The lines the run of record handed back: name is its agent's, or past-<ms> for one of main's (past-run.mjs).
/** @param {string} name @param {RunRecord} record @param {any[]} lines */
const gaveBy = (name, { started, done }, lines) => {
  const agent = name.startsWith('past-') ? 'main' : name;
  return lines.filter((m) => handsBack(m) && m.actor?.run?.agent === agent && String(m.ts) >= started && String(m.ts) <= String(done));
};

// The runs of kind that records, a task's by agent name with its past ones, can resume, oldest first: one for each
// session, its newest run, once that has ended with nothing paused, while its log is there, which says the folder the
// session is found by and its size, and while headless.mjs carryOn resumes it. lines are the task's thread's.
/** @param {Record<string, RunRecord>} records @param {string} kind @param {any[]} [lines] @returns {EarlierRun[]} */
export function resumableRuns(records, kind, lines = []) {
  const runs = Object.entries(records)
    .filter(([, r]) => r.started && r.session && plans(r) && kindNow(r.kind) === kind)
    .map(([name, record]) => ({ name, record, id: sessionIdOf(record.session) }))
    .filter((r) => r.id)
    .sort((a, b) => byLatestRun(a.record, b.record));
  return [...Map.groupBy(runs, (r) => r.id).values()].flatMap((same) => {
    const { record, id } = same.at(-1);
    const { log } = record.session;
    if (!record.done || record.pause || !log || !runCwd(path.join(logsDir(), log)) || !carryOn({ id, log }).resume) return [];
    const { skill, brief } = record.brief ?? {};
    return [{ run: record.started, runs: same.map((r) => r.record.started), ...(skill && { skill }), model: record.model, effort: record.effort, session: { id, log },
      ended: record.done, heading: brief?.heading, lines: same.flatMap((r) => gaveBy(r.name, r.record, lines)) }];
  }).sort((a, b) => a.ended.localeCompare(b.ended));
}

// A run as the orchestrator chooses it (brief-next.mjs runChoice).
/** @param {string} kind @param {EarlierRun} run */
const offerOf = (kind, { run, skill, model, ended, heading, lines }) => ({ run, says: [
  `the ${skill ? `/${skill} run` : kind}${model ? ` on ${model}` : ''} that ended ${ended}`, heading && `ran on "${heading}"`,
  `handed back ${lines.length ? lines.map((m) => `${broughtBy(m, [])}${m.link ? ` (${m.link})` : m.questions ? ` (${m.questions.join(', ')})` : ''}`).join(' and ') : 'nothing'}`,
].filter(Boolean).join(', ') });

// files, snapshot.mjs liveFiles', with the runs each brief an open task owes can resume on it (earlier), for the brief
// wait's words. threads are the tasks' lines by key.
export function withEarlierRuns(files, threads) {
  const owes = (it) => it.lane !== 'done' && it.briefs?.some((b) => !b.brief);
  const offered = (b, records, lines) => {
    const earlier = b.brief ? [] : resumableRuns(records, b.kind, lines).map((r) => offerOf(b.kind, r));
    return earlier.length ? { ...b, earlier } : b;
  };
  return files.map((f) => (!f.itemFile.items.some(owes) ? f : { ...f, itemFile: { ...f.itemFile,
    items: f.itemFile.items.map((it) => (owes(it) ? { ...it, briefs: it.briefs.map((b) => offered(b, routeRecord(f.agents, it.id) ?? {}, threads[`${f.slug}/${it.id}`])) } : it)) } }));
}

async function recordsOf(site, key) {
  const { source, item } = await loadToChange(site, key);
  return (await readAgents(path.join(source.dir, 'agents'), new Set([item.id])))[item.id] ?? {};
}
const earlierRuns = async (site, key, kind) => resumableRuns(await recordsOf(site, key), kind, await readThreadLog(threadFile(site, key)));

// What item brief's --resume or --fresh stores on the brief: the run it carries on, with the model and thinking level that
// run keeps, or that it is fresh. One that chooses neither is refused while there is a run to choose.
/** @param {string} site @param {string} key @param {string} kind @param {{resume?: string, fresh?: boolean, model?: string, format?: string, skills?: string}} flags @returns {Promise<Pick<NonNullable<import('./stored.d.ts').ItemBrief['brief']>, 'resume' | 'fresh'>>} */
export async function pickRun(site, key, kind, { resume, fresh, model, format, skills }) {
  if (resume !== undefined && fresh) fail('item brief takes --resume or --fresh, not both');
  if (fresh) return { fresh: true };
  const earlier = await earlierRuns(site, key, kind);
  const offers = () => runChoice(kind, earlier.map((r) => offerOf(kind, r)));
  if (resume === undefined) return earlier.length ? fail(`${await cardName(site, key)} has a ${kind} to resume, so say which with --resume, or --fresh. ${offers()}`) : {};
  const run = earlier.find((r) => r.runs.includes(resume));
  if (!run) return fail(`--resume names ${resume}, which is no ${kind} on ${await cardName(site, key)} that can resume. ${earlier.length ? offers() : 'None can: brief a fresh one, without --resume'}`);
  if (model && model !== run.model) fail(`the ${kind} of ${resume} keeps its model, ${run.model}: leave --model out, or brief a fresh one with --fresh`);
  if (run.skill && (format ?? skills) !== undefined) fail(`the run of ${resume} goes on as /${run.skill}, which takes no --format or --skills: leave them out, or brief a fresh reader with --fresh`);
  return { resume: { run: resume, ...(run.model && { model: run.model }), ...(run.effort && { effort: run.effort }), ...(run.skill && { skill: run.skill }) } };
}

// Launches run (headless.mjs launchRun's), whose brief picks an earlier run, in that run's session, as a round with a
// record of its own. A session that can't resume by now, or whose resume ends before it is up, gets a fresh agent from the
// same brief. Either way a line on the run says which. → launchRun's
export async function launchRound(site, run, opts) {
  const { key, agent = 'main', brief: { resume } } = run;
  const kind = run.skill ? `/${run.skill}` : rowOf(run).name;
  const { started } = (await recordsOf(site, key))[agent];
  const said = (line) => appendStatus(site, key, line, { kind }, { run: started });
  const earlier = (await earlierRuns(site, key, run.kind)).find((r) => r.runs.includes(resume.run));
  if (earlier) {
    const up = await resumed(site, run, earlier, opts);
    if (up !== NOT_UP) {
      if (up && !up.runEnded) await said('round-resumed');
      return up;
    }
  }
  const launched = await launchRun(site, run, opts);
  if (launched && !launched.runEnded) await said('round-fresh');
  return launched;
}
const NOT_UP = Symbol('not up');
// The links of the pages lines show: each page and prototype, and the prototype each question asks about.
async function pagesOf(site, key, lines) {
  const { asked } = await cardQuestions(site, key);
  return lines.flatMap((m) => ([VISUAL, PROTOTYPE_LINE].includes(m.kind) ? [m.link] : asked.filter((q) => q.url && m.questions?.includes(q.id)).map((q) => q.url)));
}
// The resume's launch, or NOT_UP when no agent runs from it: it couldn't start, or Claude found no such session and ended.
async function resumed(site, run, { session, lines }, opts) {
  const pages = await pagesOf(site, run.key, lines);
  try {
    const launched = await resumeRound(site, run, { ...opts, session, pages });
    return launched && !launched.runEnded && !launched.sessionId && !pidAlive(launched.pid) ? NOT_UP : launched;
  } catch (e) {
    if (isFailedRead(e) || launchedPid(site, run.key, run.agent)) throw e;
    return NOT_UP;
  }
}
