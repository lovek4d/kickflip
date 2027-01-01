// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
// The board server launches every agent a card gets, through the adapter (agents.mjs): each build, Claude or Codex, in
// the card's worktree, a lander the same way for a build whose land needs an agent (landable.mjs session), and each planner, a grill, a prototype or a reader, in the board's repo, each with the brief
// agent-briefs.mjs builds from the card. A builder finishes its own work with builder done (finish.mjs), resolving any
// rebase conflict itself; only judgment calls and deferred asks go to the session.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchAgent } from './agents.mjs';
import { processStarts, startedAs } from '../hub/live.mjs';
import { boardAt } from '../hub/boards.mjs';
import { readHubRules, rulesFor } from '../hub/rules.mjs';
import { baseRef, builderRepo } from './worktree.mjs';
import { gitAsync } from './git.mjs';
import { glossaryOf } from './main-tree.mjs';
import { DEFAULT_LEVEL, readResumeUpTo, readThinking } from '../shared/hub-settings.mjs';
import { pidAlive, stopAll } from '../shared/process-tree.mjs';
import { claimed, claimLaunch, claimOf, release, releaseLaunched as releaseClaim } from '../shared/launch-claim.mjs';
import { appendHoldEnd, appendStatus, loadToChange } from './cards.mjs';
import { readBoardRules } from './settings.mjs';
import { editRecord } from './edit-item.mjs';
import { editJSON, readJSON } from './files.mjs';
import { markTold, runNotesDir, tell } from './run-notes.mjs';
import { expireLogs } from './log-expiry.mjs';
import { briefFacts, builderFile, readRecord, recordedSession, recordSession } from './runs.mjs';
import { AGENT_KINDS, HELPER, kindOf, LANDER_AGENT, REBASE_LABEL } from './agent-kinds.mjs';
import { builderBrief, landerBrief, plannerBrief, readerBrief, rebaseBrief, threadCommand } from './agent-briefs.mjs';
import { stackLines } from './stack-brief.mjs';
import { helperBrief } from './helper-brief.mjs';
import { roundBrief } from './round-brief.mjs';
import { SKILL_DENY, skillBrief, skillPrompt } from './skill-brief.mjs';
import { noteSkills } from './skills.mjs';
import { launchEnded } from './start-turn.mjs';
import { takeoverFacts } from './takeover.mjs';
import { visualLinks } from './thread-posts.mjs';
import { buildersCommands, commandsFor } from './brief-commands.mjs';
import { adapterOf, logName, logsDir, resumes, runCwd, sessionId, sessionState, skillsOf } from '../shared/run-log.mjs';

export { pidAlive, stopAll };

export const BOARD_CLI = fileURLToPath(new URL('./bin/board.mjs', import.meta.url));

// The agents launchRun started, of agents each {pid, at} as runs.mjs openRuns reads them, whose process still
// runs. Pids get reused, so a pid counts only while its process started within LAUNCH_WINDOW before the session was
// recorded. → those agents, or null when ps gave no answer, so any of them may run
const LAUNCH_WINDOW = 60_000;
/** @typedef {import('../hub/live.mjs').Starts} Starts */
/** @template {{pid?: number | null, at?: string | null}} A @param {A[]} agents @param {{starts?: Starts}} [options] @returns {Promise<A[] | null>} */
export async function launchedAgents(agents, { starts = processStarts } = {}) {
  const pids = agents.filter((a) => a.pid && a.at).map((a) => a.pid);
  const started = pids.length ? await starts(pids) : new Map();
  if (!started) return null;
  return agents.filter((a) => {
    const at = started.get(a.pid);
    return at !== undefined && at <= Date.parse(a.at) && at >= Date.parse(a.at) - LAUNCH_WINDOW;
  });
}

// Whether the agent launchRun started may still run: false only when ps answered and its process isn't listed.
// With no answer from ps its liveness is unknown, so it may run (a closing check never reads a busy Mac as a dead agent).
/** @param {any} agent @param {{starts?: Starts}} [options] */
export async function agentMayRun(agent, { starts = processStarts } = {}) {
  const launched = await launchedAgents([agent], { starts });
  return launched === null || launched.length > 0;
}

// Whether a card already has a builder, from its open builder records (runs.mjs openRuns): one with no process yet is a
// start whose launch is still to come, and one with a process counts while agentMayRun says it may run. A card that has
// one is never started again, so a second pull pass, or a resume, never puts a second builder beside the first.
/** @param {any[]} runs @param {{starts?: Starts}} [options] */
export async function hasBuilder(runs, { starts = processStarts } = {}) {
  if (runs.some((r) => !r.pid)) return true;
  const launched = await launchedAgents(runs, { starts });
  return launched === null || launched.length > 0;
}

// [An agent ps couldn't look for is kept and stopped once it answers](../docs/adr/2026-12-25-0059-an-agent-ps-couldnt-look-for-is-kept-and-stopped-once-it-answers.md)
// {agents: [{pid, at}]}: the agents of closed records that ps gave no answer about, still to stop.
const unstoppedFile = (site) => path.join(site, 'data', 'unstopped-agents.json');
const agentId = (a) => `${a.pid} ${a.at}`;
const stopLaunched = async (launched, stop) => {
  const pids = launched.map((a) => a.pid);
  if (pids.length) await stop(pids, { unread: (why) => console.error(`stopping agent ${pids.join(', ')}: ${why}`) });
};

// Stops the agents launchRun started (launchedAgents) of the board at site, each with everything it started
// (shared/process-tree.mjs). When ps gives no answer it keeps them for the board server to stop (stopUnstopped).
/** @param {string} site @param {{pid: number | null, at: string | null}[]} agents @param {{starts?: Starts, stop?: any}} [options] */
export async function stopAgents(site, agents, { starts = processStarts, stop = stopAll } = {}) {
  const launched = await launchedAgents(agents, { starts });
  if (launched) return stopLaunched(launched, stop);
  const kept = agents.filter((a) => a.pid && a.at);
  console.error(`ps gave no answer, so agent ${kept.map((a) => a.pid).join(', ')} is stopped once it does`);
  await editJSON(unstoppedFile(site), (file) => { file.agents = [...(file.agents || []), ...kept]; }, { told: false });
}

// The board server's look at the agents stopAgents kept: once ps answers it stops those still running and drops the
// whole lot it asked about, after the stop, so a restart meanwhile stops them again.
/** @param {string} site @param {{starts?: Starts, stop?: any}} [options] */
export async function stopUnstopped(site, { starts = processStarts, stop = stopAll } = {}) {
  const { agents = [] } = await readJSON(unstoppedFile(site), {});
  if (!agents.length) return;
  const launched = await launchedAgents(agents, { starts });
  if (!launched) return;
  await stopLaunched(launched, stop);
  const asked = new Set(agents.map(agentId));
  await editJSON(unstoppedFile(site), (file) => { file.agents = (file.agents || []).filter((a) => !asked.has(agentId(a))); }, { told: false });
}

// A new run's log (run-log.mjs logName).
const logFile = (id, role) => path.join(logsDir(), logName(role, id));

// docs/adr/2026-11-18-2030-a-launch-is-one-exclusive-claim.md
// The folder of the launch claims of the board at site, one file per run: its card and agent.
const claimsDir = (site) => path.join(site, 'data', 'launches');
const claimName = (key, agent) => `${key}~${agent}`;
// Frees the card's agent's launch claim, as its run ends or is stopped, so a later run of it launches.
export const releaseLaunch = (site, key, agent = 'main') => release(claimsDir(site), claimName(key, agent));
// Frees it as its run is stopped, unless that launch is still under way (shared/launch-claim.mjs).
export const releaseLaunched = (site, key, agent = 'main') => releaseClaim(claimsDir(site), claimName(key, agent));
// Whether the board launched the card's agent and that launch is under way or its process lives.
export const launchLives = (site, key, agent = 'main') => claimed(claimsDir(site), claimName(key, agent));
// The pid of the card's agent the board launched, while it runs, or null: none yet while its launch is under way.
export const launchedPid = (site, key, agent = 'main') => claimOf(claimsDir(site), claimName(key, agent))?.pid ?? null;
// [A claim names a program, not just a number](../docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md)
// Whether the card's agent's claim still holds it: its launch is under way, or the process it launched is still that one
// (hub/live.mjs startedAs), as it may be when ps gives no answer.
export async function launchHolds(site, key, agent = 'main', { starts = processStarts } = {}) {
  const claim = claimOf(claimsDir(site), claimName(key, agent));
  return Boolean(claim) && (!claim.pid || await startedAs(claim, starts) !== false);
}
// The pid a stop may signal for the card's agent: the claim's, while its process is still the one the board launched. →
// null when it names none, undefined when ps gave no answer
export async function signalPid(site, key, agent, { starts = processStarts } = {}) {
  const claim = claimOf(claimsDir(site), claimName(key, agent));
  if (!claim?.pid) return null;
  const ours = await startedAs(claim, starts);
  if (ours === null) return undefined;
  return ours ? claim.pid : null;
}
// signalPid of the session of a lander the board launched, once a launch of it under way has spawned: null too for a
// land's own process, which holds the same claim, unless own, as a build's check runs in one. A launch spawns within
// moments of its claim, so this waits only that long.
export async function landerSession(site, key, { wait = 2000, own = false, starts = processStarts } = {}) {
  const claim = () => claimOf(claimsDir(site), claimName(key, LANDER_AGENT));
  const deadline = Date.now() + wait;
  while (claim()?.pid === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  return own || claim()?.agent ? signalPid(site, key, LANDER_AGENT, { starts }) : null;
}

// docs/adr/2026-12-02-1510-a-launch-takes-its-cause-under-the-claim-it-won.md
// Runs step(claim) only if this process wins the exclusive claim on the card's agent, so a step that takes a launch's
// cause off the card and then launches with the claim (launchRun, resumeBuilder, landByBuilder) changes nothing when
// the claim is refused. → step's answer, or null when another process holds the claim; a step that launched nothing
// (null or ENDED) or throws frees it, unless the process it spawned lives.
export async function underClaim(site, key, agent, step) {
  const claim = await claimLaunch(claimsDir(site), claimName(key, agent));
  if (!claim) return null;
  let launched = null;
  let spawned = null;
  try {
    launched = await step({ ...claim, settle: (pid, session) => { spawned = pid; claim.settle(pid, session); } });
    return launched;
  } finally {
    if ((!launched || launched.runEnded) && !(spawned && pidAlive(spawned))) claim.release();
  }
}

// A launch's answer when its run was stopped or closed before its agent was on the record (start-turn.mjs launchEnded):
// no agent runs, and what ended the run has said so on the card. A land's own process, launched under the same claim,
// answers with an ended of its own (lander.mjs startLander), its exit.
const ENDED = Object.freeze({ runEnded: true });

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
// The thinking level a launch of the card's agent takes: effort when the caller carries one, the level a session started
// at; else its run's, once launched on this model, which its record keeps; else the default for a session from before
// records kept one, and Hub settings' for a new one. → a level, or undefined for a kind that takes no model
/** @param {string} site @param {string} key @param {string} agent @param {any} args */
async function launchLevel(site, key, agent, { kind, model = adapterOf(kind).model, effort, resume, role }) {
  if (!adapterOf(kind).model) return undefined;
  if (effort) return effort;
  const run = await readRecord(await builderFile(site, key, undefined, agent));
  if (run?.effort && run.model === model && (resume || !run.done)) return run.effort;
  return resume ? DEFAULT_LEVEL : readThinking(role === 'builder' ? 'builders' : 'agents', model);
}

// Launches through launch, with args, under claim, or under one it wins itself (underClaim), so two servers or passes
// deciding to launch the same run launch it once. The claim holds the launched process's pid from its spawn. The run is
// the card's agent, which a Claude agent's denials name and its stamp carries with label, the run's name (Builder,
// Lander, Grill planner…) (agents.mjs launchAgent's run).
// [A stop ends a build at any point of its start](../docs/adr/2026-12-23-1614-a-stop-ends-a-build-at-any-point-of-its-start.md)
// Every agent launch goes through here, so here alone a run stopped or closed since its launch was decided gets no agent
// (start-turn.mjs launchEnded): it is read just before the spawn, and again around putting the process on the record,
// which stops one spawned meanwhile. The record names the process and its log from the spawn, before the session id
// arrives, so a stop, a Done or a restart in that gap finds them (sessionIdOf reads the id from the log).
// [An agent's notes show everything it was told](../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
// Its prompt is kept with the run's notes before the launch, as tells (run-notes.mjs: brief, or pause for a cleared
// pause's words), and read once it is up; none for a prompt that only carries news, which is kept already. A lander's
// goes on the build it lands, whose row its lines are in.
// → launch's answer with ran, the {model, effort} it was launched with, and expired, which settles once the old logs'
// pruning it set going (log-expiry.mjs) has ended, null when another process holds the claim, or ENDED.
async function launchClaimed(site, key, agent, label, launch, { tells = null, ...args }, claim) {
  if (!claim) return underClaim(site, key, agent, (won) => launchClaimed(site, key, agent, label, launch, { tells, ...args }, won));
  const ended = () => launchEnded(site, key, agent);
  if (await ended()) return ENDED;
  const file = await builderFile(site, key, undefined, agent === LANDER_AGENT ? 'main' : agent);
  const told = tells && await editRecord(file, (record) => (record.started ? tell(site, key, record, { from: tells, text: args.prompt }) : null));
  const effort = await launchLevel(site, key, agent, args);
  const ran = effort && { model: args.model ?? adapterOf(args.kind).model, effort };
  const onRecord = async (pid) => {
    if (!await ended()) {
      await recordSession(site, key, args.resume ?? null, pid, agent, path.basename(args.log), ran);
      if (!await ended()) return true;
    }
    await stopAll([pid]);
    return false;
  };
  let atSpawn = Promise.resolve(true);
  const launched = await launch({ ...args, effort, run: { key, agent, label }, onSpawn: (pid) => {
    claim.settle(pid, true);
    atSpawn = onRecord(pid);
    // Its failure is thrown below, once the launch has answered.
    atSpawn.catch(() => {});
  } });
  if (!await atSpawn) return ENDED;
  claim.settle(launched.pid, true);
  // Not waited on: the agent is up, whatever becomes of the old logs.
  const expired = expireLogs().catch((e) => console.error(`expiring old logs: ${e.message}`));
  if (told) await markTold(site, await readRecord(file), [told.id]);
  return { ...launched, ran, expired };
}

// The folders a run may work in: repo, the board's own; own, the worktree made for a helper that writes; worktree, the
// card's newest; onDisk, that one while it is still there.
/** @typedef {{repo: string, own?: string | null, worktree: string | null, onDisk: string | null}} Folders */
/** @param {Folders} of */
const inRepo = ({ repo }) => repo;
/** @param {Folders} of */
const inWorktree = ({ worktree }) => worktree;
const withGlossary = async (card) => ({ ...card, glossary: await glossaryOf(card.repo, card.base) });
// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// What launching each kind of agent takes beside its row (agent-kinds.mjs AGENT_KINDS): prompt, its first words, built
// from the card; folder, where it works; and apart, what the adapter gets besides, such as words kept out of the prompt.
/** @type {Record<string, {prompt: (card: any, site: string) => string | Promise<string>, folder: (of: Folders) => string | null, apart?: (card: any) => any}>} */
export const LAUNCHES = {
  builder: { prompt: builderBrief, folder: inWorktree },
  helper: { prompt: helperBrief, folder: ({ own, worktree, repo }) => own ?? worktree ?? repo },
  lander: { prompt: landerBrief, folder: inWorktree },
  rebase: { prompt: rebaseBrief, folder: inWorktree },
  grill: { prompt: async (card) => plannerBrief(await withGlossary(card)), folder: inRepo },
  prototype: { prompt: async (card) => plannerBrief(await withGlossary(card)), folder: inRepo },
  reader: { prompt: async (card, site) => readerBrief({ ...await withGlossary(card), worktree: card.onDisk, visuals: await visualLinks(site, card.key) }), folder: inRepo },
};
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// What a reader takes in place of its row's when it runs the owner's skill, with the tools of role skill (mcp-tools.mjs).
const SKILL_LAUNCH = { prompt: skillPrompt, folder: ({ onDisk, repo }) => onDisk ?? repo, apart: (card) => ({ role: 'skill', system: skillBrief(card), deny: SKILL_DENY }) };

// Launches the agent of a build startBuild started ({key, kind, model}), the rebase run when the card has one
// open (rebase-run.mjs startRebase's rebase_run, so a relaunch after a restart briefs it the same), with lander the lander of
// a verified card, why what its land was last sent back with, or with planner the planner startPlanner opened ({key, kind: grill|prototype|reader, model, a grill's text? and
// files?, a prototype's asks [{text?, files?, question?, note?, choice?}]}), or with skill a reader running that skill of the owner's, in the card's
// worktree when it has one (SKILL_LAUNCH), through the adapter, launch (agents.mjs launchAgent's arguments and answer; launchAgent itself unless a test passes its own): a
// build or lander as its record's kind, a planner as Claude. handoff (carryOn's), for one that carries on from a
// session past the cap, adds to its brief a planner's runHandoff, or handoffLines, read with the branch's
// commits and diff stat against the base. claim is the launch claim the caller won (underClaim), when it did. The session id it names
// goes on the agent's builder record and, with the log, in a thread line saying so. The skills a Claude run loaded, which
// its log names by then, become the board's list (skills.mjs).
// → {pid, sessionId, log}, null when another process holds the launch claim on the card's agent, or {runEnded: true} when its
// run was stopped or closed first (launchClaimed); rejects when the agent can't start.
/** @param {string} site @param {any} run @param {{lander?: boolean, why?: string, handoff?: {why?: string, last?: string, cap: number}, claim?: any, launch?: any}} [opts] */
export async function launchRun(site, run, { lander = false, why, handoff, claim = undefined, launch = launchAgent } = {}) {
  const { key } = run;
  const { card, agent, label, args, base, plans, takes } = await launchFacts(site, run, lander);
  const said = await takes.prompt({ ...card, why }, site);
  const work = async () => {
    const [commits, stat] = await Promise.all([gitAsync(args.cwd, 'log', '--oneline', `${base}..HEAD`), gitAsync(args.cwd, 'diff', '--stat', `${base}...HEAD`)]);
    return { commits: commits.out, stat: stat.out };
  };
  const lines = !handoff ? [] : plans ? runHandoff(handoff) : handoffLines({ ...handoff, ...await work() });
  // A skill's prompt is the owner's own words, so its handoff goes with the board's.
  const words = args.system ? { prompt: said, system: [args.system, ...lines].join('\n') } : { prompt: [said, ...lines].join('\n') };
  const launched = await launchClaimed(site, key, agent, label, launch, { tells: 'brief', ...args, ...words }, claim);
  if (!launched || launched.runEnded) return launched;
  await recordSession(site, key, launched.sessionId, launched.pid, agent, path.basename(launched.log), launched.ran);
  const skills = fs.existsSync(launched.log) ? skillsOf(fs.readFileSync(launched.log, 'utf8')) : null;
  if (skills) await noteSkills(site, skills);
  await appendHoldEnd(site, key);
  return launched;
}

// The ref a fix run in a worktree for its PR alone works against, the branch that PR targets, or undefined for any other run.
const fixBase = ({ fixRun }) => (fixRun?.repo ? `origin/${fixRun.base}` : undefined);

// What launching a run (launchRun's) takes, whether it starts or carries on: the card its words are built from, its
// agent and label, whether it plans, its row's launch (LAUNCHES or SKILL_LAUNCH), and args, launchClaimed's but for the words.
async function launchFacts(site, { key, kind = 'claude', model, effort, agent: named = 'main', brief, text, files, asks, task, writes, worktree: own, skill }, lander = false) {
  // A lander runs on its own record (agent-kinds.mjs LANDER_AGENT).
  const agent = lander ? LANDER_AGENT : named;
  const facts = await briefFacts(site, key);
  const route = boardAt(site)?.route ?? path.basename(site);
  const ran = kindOf({ kind, label: facts.rebase && REBASE_LABEL }, agent);
  const row = AGENT_KINDS[ran];
  const rules = rulesFor([...readHubRules(), ...(await readBoardRules(site))], row.plans ? 'planners' : 'builders').map((r) => r.text);
  const takes = skill ? SKILL_LAUNCH : LAUNCHES[ran];
  const at = builderRepo(site, { id: key.split('/')[1] });
  const repo = at.lands.dir;
  const base = ran === 'rebase' ? facts.rebase.base : fixBase(facts) ?? baseRef(at);
  const onDisk = facts.worktree && fs.existsSync(facts.worktree) ? facts.worktree : null;
  const cwd = takes.folder({ repo, own, worktree: facts.worktree, onDisk });
  // A build's record holds its provider's kind; every other kind of agent is Claude.
  const provider = ran === kind ? 'claude' : kind;
  const card = { ...facts, route, tools: adapterOf(provider).tools, base, repo, rules, kind, agent, brief, text, files, asks, task, writes, cwd, onDisk, skill, pr: facts.rebase?.pr, prRepo: facts.rebase?.repo, merge: facts.rebase?.merge, fix: facts.fixRun, rework: (await loadToChange(site, key)).item.rework_run, takeover: await takeoverFacts(site, key) };
  const label = skill ? `/${skill}` : ran === HELPER ? `${row.title} ${agent}` : row.title;
  return { card, agent, label, base, takes, plans: Boolean(row.plans),
    args: { kind: provider, model, effort, cwd, site, log: logFile(key.split('/')[1], row.log), role: row.role, ...takes.apart?.(card) } };
}

// The session id a record's session names: its id, else the id its log names (run-log.mjs sessionId), which a launch
// cut off before it recorded the id still has. null when neither.
export const sessionIdOf = (session) => session?.id || (session?.log ? sessionId(path.join(logsDir(), session.log)) : null);

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// docs/adr/2026-11-09-1500-a-builder-resumes-to-land-its-own-conflict.md
// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md):
// a resumed session's notes go on at the end of its log, under the words it resumed with, the part its resumed row opens at.
// Only a Claude session resumes (run-log.mjs ADAPTERS), so these words name its commands.
const resumed = (command) => buildersCommands('claude').named(command);
const notesGoOn = () => `Add what you do from here to the end of your notes log, leaving what is there as it is, and send it with ${resumed('builder notes')}.`;
// The words a paused builder's own session is resumed with, once its pause cleared ("nothing blocks it").
export const resumeBrief = ({ ref, worktree, cleared }) => `The board paused your build of task ${ref}, and the pause has cleared: ${cleared}. Carry on where you stopped, in ${worktree}, following your brief as before. Your builder record is still open, so don't run ${resumed('builder start')} again. ${notesGoOn()}`;

// docs/adr/2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md
// docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md
// The words a handed-back builder's own session is resumed with on the orchestrator's builder resume or a failed land:
// the news since its hand-back (build-resume.mjs takeRerun's lines), what the land hit and the orchestrator's words among them.
// from: the rerun mark's, land or check for a failed one of the board's, else the orchestrator's; pr: the open PR an In
// Review task's build resumes on (resume.mjs goOn), which its finish pushes to.
export const rerunBrief = ({ ref, worktree, news, from, pr, stack = null }) => [
  `${['land', 'check'].includes(from) ? `The board resumes your handed-back build of task ${ref}: its ${from} failed.` : pr ? `The orchestrator resumes your build of task ${ref} on its open PR #${pr} to change it.` : `The orchestrator resumes your handed-back build of task ${ref} to change it.`} Carry on in ${worktree}, on the same branch, following your brief as before: amend your build to what follows, record your calls, and finish with ${resumed('builder done')} again; ${from === 'check' ? 'the board then checks your build again' : `with no new calls it ${pr ? `pushes to PR #${pr} and the task goes back to In Review` : 'lands your build'}`}. Your builder record is open again, so don't run ${resumed('builder start')}. ${notesGoOn()}`,
  ...stackLines(stack),
  ...news,
].join('\n');

// docs/adr/2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md
// A resume reads the session's whole context again, and once the prompt cache (an hour) has gone cold it pays for all of
// it, so a session past the cap, the hub's Resume agents up to, whose last turn is WARM or older goes to a fresh agent
// instead.
const WARM = 60 * 60_000;

// Whether a run's session resumes, from its log's sessionState (run-log.mjs) (null: its size is unknown, so it resumes, as before
// the cap): under cap tokens, or with its last turn under WARM old, it does. Otherwise a fresh agent carries on: a land
// (a lander or rebase run) on Sonnet, and any other on the run's own model.
// → {resume: true} or {resume: false, model}.
export function resumeChoice(state, { now = Date.now(), land, model, cap }) {
  if (!state || state.context < cap || now - Date.parse(state.at) < WARM) return { resume: true };
  return { resume: false, model: land ? 'sonnet' : model };
}

// The handoff a fresh agent past the cap reads after its brief: why it carries on (a sentence, when the caller has one),
// the branch's commits and diff stat against the base, and the old session's last message. cap is the one, in tokens,
// its session was judged by.
/** @param {{why?: string, commits: string, stat: string, last?: string | null, cap: number}} from */
export function handoffLines({ why, commits, stat, last, cap }) {
  return [
    '',
    `Handoff: this task's builder session ran past ${cap / 1000}k tokens of context, so you carry on in its place. Its work so far is on the branch in the worktree; read it before you change anything.`,
    ...(why ? [`Why it carries on: ${why}`] : []),
    'Commits on the branch:', commits || '(none)',
    'Diff stat against the base:', stat || '(none)',
    "The old session's last message:", last || '(none)',
  ];
}

// The handoff of a run that changes no code, a planner's: what it did is on the task, and its old session's last message.
/** @param {{why?: string, last?: string, cap: number}} from */
const runHandoff = ({ why, last, cap }) => [
  '',
  `Handoff: an earlier session of this run ran past ${cap / 1000}k tokens of context, so you carry on in its place. What it posted, such as questions, drafts, prototypes or a report, stands: find it on the task before you start, and never post it again.`,
  `Why it carries on: ${why}`,
  "The old session's last message:", last || '(none)',
];

// How a run whose session is {id, log} carries on, the rule every agent goes by: in that session (resume), or as a fresh
// agent on model, with the handoff it reads after its brief when it takes over from a session past the cap. land and
// model are resumeChoice's, why the handoff's. The cap is the setting as it is now, and the handoff keeps it for the
// words that name it.
// → {resume: true} or {resume: false, model, handoff?}
/** @param {any} session @param {{land?: boolean, model?: string, why?: string}} [opts] @returns {{resume: boolean, model?: string, handoff?: {why?: string, last?: string, cap: number}}} */
export function carryOn(session, { land = false, model, why } = {}) {
  if (!session?.id) return { resume: false, model };
  const state = session.log ? sessionState(path.join(logsDir(), session.log)) : null;
  const cap = readResumeUpTo() * 1000;
  const choice = resumeChoice(state, { land, model, cap });
  return choice.resume ? choice : { ...choice, handoff: { why, last: state.last, cap } };
}

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
// What a resumed session is told of its own files, which went with its last process, notes the log the board keeps of it.
const newFolder = (notes) => `Your $TMPDIR is a new folder: what your last one held is gone.${notes ? ` Copy your notes log back from ${notes} before you add to it.` : ''}`;

// Puts session back to work on brief, as the card's agent called label; args are launchClaimed's but for the words.
// → launchClaimed's, with resumed: true
async function resumeSession(site, { key, agent, label, session, tells, brief, args, claim, launch }) {
  const notes = (await readRecord(await builderFile(site, key, undefined, agent)))?.notes;
  const prompt = `${brief}\n${newFolder(notes && path.join(runNotesDir(site), notes))}`;
  const launched = await launchClaimed(site, key, agent, label, launch, { tells, ...args, prompt, resume: session.id }, claim);
  if (!launched || launched.runEnded) return launched;
  await recordSession(site, key, launched.sessionId ?? session.id, launched.pid, agent, path.basename(launched.log), launched.ran);
  return { ...launched, resumed: true };
}

// [Every agent resumes where it stopped](../docs/adr/2026-12-26-0019-every-agent-resumes-where-it-stopped.md)
// What stopped a planner, by its pause's cause (thread-words.mjs PAUSE_CLEARS), in the words it resumes with.
const STOPPED_BY = { held: 'the owner blocked the task, and has unblocked it', usage: "Claude's usage limit stopped you, and has reset", gone: 'your process ended before you were done' };
// The words a stopped planner's own session is resumed with. c names its role's commands.
const plannerResumeBrief = ({ ref, key, notes, cause }, c) => [
  `The board resumes your run on task ${ref}: ${STOPPED_BY[cause]}. Carry on where you stopped, following your brief as before.`,
  `First read what is new since then, as the owner may have written: ${notes ? `the task's notes, ${notes}, and ` : ''}its thread, ${threadCommand(c, key)}. A later word of the owner's wins over your brief.`,
  'What you already posted, such as questions, drafts, prototypes or a report, stands: check the thread for it, and never post it again.',
  `Your record is still open, so don't run ${c.named('builder start')} again. ${notesGoOn()}`,
].join('\n');

// Puts a planner's session {id, log} to work on run, launchRun's, with the role, tools and denials its kind launches with
// and in the folder it ran in, where alone its session is found. words(card, role) are what it resumes with, kept as tells.
// → launchRun's, with resumed: true
/** @param {string} site @param {any} run @param {(card: any, role: string) => string | Promise<string>} words @param {{session: {id: string, log?: string}, tells: string, claim?: any, launch?: any}} opts */
async function resumePlanner(site, run, words, { session, tells, claim, launch = launchAgent }) {
  const { card, agent, label, args } = await launchFacts(site, run);
  const cwd = (session.log && runCwd(path.join(logsDir(), session.log))) ?? args.cwd;
  const launched = await resumeSession(site, { key: run.key, agent, label, session, tells, brief: await words(card, args.role), args: { ...args, cwd }, claim, launch });
  if (launched?.resumed) await appendHoldEnd(site, run.key);
  return launched;
}
// Resumes the session of a stopped planner's run. cause is its pause's.
/** @param {string} site @param {any} run @param {{session: {id: string, log?: string}, cause: string, claim?: any, launch?: any}} opts */
export const resumePlannerRun = (site, run, { cause, ...opts }) => resumePlanner(site, run,
  (card, role) => plannerResumeBrief({ ...card, cause }, commandsFor({ route: card.route, role, tools: card.tools })), { ...opts, tells: 'pause' });
// [A new brief can resume an earlier agent of its kind](../docs/adr/2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md)
// Resumes an earlier run's session for run, a new round with a record and a brief of its own (resumable-runs.mjs
// launchRound). pages are the links of those the session's runs posted.
/** @param {string} site @param {any} run @param {{session: {id: string, log?: string}, pages: string[], claim?: any, launch?: any}} opts */
export const resumeRound = (site, run, { pages, ...opts }) => resumePlanner(site, run,
  async (card, role) => roundBrief({ ...card, pages, visuals: await visualLinks(site, run.key) }, role), { ...opts, tells: 'brief' });

// The one seam where the board puts a card's builder session back to work: every resume (a cleared pause, a verified
// land, a Merge tap's conflict, a PR rebase run) goes through here, and none of them knows how. card is {key, kind,
// model}; brief(facts) the words the session is resumed with, facts as runs.mjs briefFacts'. A build whose kind resumes
// (run-log.mjs resumes, Claude's) and whose record keeps a session id resumes it in the card's worktree, unless
// resumeChoice, reading the session's log (session.log, the basename recordSession keeps), sends it to a fresh agent:
// launched with the handoff, why the sentence saying why it carries on, land whether it lands (a lander or rebase run),
// and a "Fresh builder" thread line. A build of a kind that doesn't resume (Codex), one with no session (a session's own
// build, which the board never launched), or one the caller says to take fresh (fresh) is launched anew. freshLaunch is
// a fresh launch's launchRun options. claim and launch are launchRun's, either way. agent is the record the
// resumed session runs on: main, or a lander's own (LANDER_AGENT). tells is launchClaimed's for brief's words.
// → launchRun's, with resumed, whether the session continued.
export async function resumeBuilder(site, { key, kind = 'claude', model, session, brief, why, land = false, fresh = false, freshLaunch = {}, claim, launch = launchAgent, agent = 'main', tells = 'brief' }) {
  if (!resumes(kind) || !session || fresh) return withResumed(await launchRun(site, { key, kind, model }, { ...freshLaunch, claim, launch }), false);
  const next = carryOn(session, { land, model, why });
  if (!next.resume) {
    const launched = await launchRun(site, { key, kind, model: next.model }, { ...freshLaunch, handoff: next.handoff, claim, launch });
    if (launched && !launched.runEnded && next.handoff) await appendStatus(site, key, 'fresh-builder', { cap: next.handoff.cap / 1000 });
    return withResumed(launched, false);
  }
  const facts = await briefFacts(site, key);
  return resumeSession(site, { key, agent, label: land ? 'Lander' : 'Builder', session, tells, brief: brief(facts), claim, launch,
    args: { kind, model, effort: session.model === model ? session.effort : undefined, cwd: session.worktree ?? facts.worktree, site, role: 'builder', log: logFile(key.split('/')[1], 'builder') } });
}
const withResumed = (launched, resumed) => launched && { ...launched, resumed };

// Lands a card through its own builder: its newest session, resumed with the lander's brief (landerBrief, why saying what
// the land hit), or with the rebase run's when the card has one open. A session recorded in another worktree than the
// one the run works in isn't resumed. A resume whose launch fails, like a card with nothing to resume, gets today's
// fresh lander (or rebase run), unless its session runs though a step after its spawn failed. claim and launch are resumeBuilder's. → resumeBuilder's.
/** @param {string} site @param {any} card @param {{why?: string, fresh?: boolean, claim?: any, launch?: any}} [opts] */
export async function landByBuilder(site, { key, kind = 'claude', model }, { why, fresh = false, claim, launch = launchAgent } = {}) {
  const found = await recordedSession(site, key);
  const facts = await briefFacts(site, key);
  const { rebase } = facts;
  const elsewhere = fixBase(facts);
  const session = found && ((!rebase && !elsewhere) || found.worktree === facts.worktree) ? found : null;
  const route = boardAt(site)?.route ?? path.basename(site);
  const at = builderRepo(site, { id: key.split('/')[1] });
  const base = rebase ? rebase.base : elsewhere ?? baseRef(at);
  const brief = (f) => (rebase ? rebaseBrief : landerBrief)({ ...f, route, tools: adapterOf(kind).tools, base, pr: f.rebase?.pr, prRepo: f.rebase?.repo, merge: f.rebase?.merge, why, resumed: true });
  const freshLaunch = { lander: !rebase, why };
  const agent = rebase ? 'main' : LANDER_AGENT;
  let launched;
  try {
    launched = await resumeBuilder(site, { key, kind, model, session, brief, why: why && `The land hit this: ${why}.`, land: true, fresh, freshLaunch, claim, launch, agent });
  } catch (e) {
    // Without a claim of the caller's, the fresh launch asks for one and is refused.
    if (!session || (claim && launchedPid(site, key, agent))) throw e;
    launched = await resumeBuilder(site, { key, kind, model, session: null, brief, freshLaunch, claim, launch, agent });
  }
  if (launched && !launched.runEnded) await appendHoldEnd(site, key);
  return launched;
}
