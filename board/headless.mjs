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
import { processStarts } from '../hub/live.mjs';
import { boardAt } from '../hub/boards.mjs';
import { readHubRules } from '../hub/rules.mjs';
import { baseRef, builderRepo } from './worktree.mjs';
import { git } from './git.mjs';
import { pidAlive, stopAll } from '../shared/process-tree.mjs';
import { claimed, claimLaunch, claimOf, release, releaseLaunched as releaseClaim } from '../shared/launch-claim.mjs';
import { appendHoldEnd, appendStatus, loadToChange } from './cards.mjs';
import { readBoardRules } from './settings.mjs';
import { editRecord } from './edit-item.mjs';
import { editJSON, readJSON } from './files.mjs';
import { markTold, tell } from './run-notes.mjs';
import { briefFacts, builderFile, readRecord, recordedSession, recordSession } from './runs.mjs';
import { AGENT_KINDS, HELPER, kindOf, LANDER_AGENT, REBASE_LABEL } from './agent-kinds.mjs';
import { builderBrief, helperBrief, landerBrief, plannerBrief, readerBrief, rebaseBrief, visualBrief } from './agent-briefs.mjs';
import { SKILL_DENY, skillBrief, skillPrompt } from './skill-brief.mjs';
import { noteSkills } from './skills.mjs';
import { launchEnded } from './start-turn.mjs';
import { takeoverFacts } from './takeover.mjs';
import { visualLinks } from './thread-posts.mjs';
import { buildersCommands } from './brief-commands.mjs';
import { adapterOf, logName, logsDir, resumes, sessionId, sessionState, skillsOf } from '../shared/run-log.mjs';

export { pidAlive, stopAll };

export const BOARD_CLI = fileURLToPath(new URL('./bin/board.mjs', import.meta.url));

// The agents launchRun started, of agents each {pid, at} as runs.mjs openRuns reads them, whose process still
// runs. Pids get reused, so a pid counts only while its process started within LAUNCH_WINDOW before the session was
// recorded. → those agents, or null when ps gave no answer, so any of them may run
const LAUNCH_WINDOW = 60_000;
export function launchedAgents(agents, { starts = processStarts } = {}) {
  const pids = agents.filter((a) => a.pid && a.at).map((a) => a.pid);
  const started = pids.length ? starts(pids) : new Map();
  if (!started) return null;
  return agents.filter((a) => {
    const at = started.get(a.pid);
    return at !== undefined && at <= Date.parse(a.at) && at >= Date.parse(a.at) - LAUNCH_WINDOW;
  });
}

// Whether the agent launchRun started may still run: false only when ps answered and its process isn't listed.
// With no answer from ps its liveness is unknown, so it may run (a closing check never reads a busy Mac as a dead agent).
export function agentMayRun(agent, { starts = processStarts } = {}) {
  const started = starts([agent.pid]);
  return started === null || launchedAgents([agent], { starts: () => started }).length > 0;
}

// Whether a card already has a builder, from its open builder records (runs.mjs openRuns): one with no process yet is a
// start whose launch is still to come, and one with a process counts while agentMayRun says it may run. A card that has
// one is never started again, so a second pull pass, or a resume, never puts a second builder beside the first.
export function hasBuilder(runs, { starts = processStarts } = {}) {
  return runs.some((r) => !r.pid || agentMayRun(r, { starts }));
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
/** @param {string} site @param {{pid: number | null, at: string | null}[]} agents */
export async function stopAgents(site, agents, { starts = processStarts, stop = stopAll } = {}) {
  const launched = launchedAgents(agents, { starts });
  if (launched) return stopLaunched(launched, stop);
  const kept = agents.filter((a) => a.pid && a.at);
  console.error(`ps gave no answer, so agent ${kept.map((a) => a.pid).join(', ')} is stopped once it does`);
  await editJSON(unstoppedFile(site), (file) => { file.agents = [...(file.agents || []), ...kept]; }, { told: false });
}

// The board server's look at the agents stopAgents kept: once ps answers it stops those still running and drops the
// whole lot it asked about, after the stop, so a restart meanwhile stops them again.
/** @param {string} site */
export async function stopUnstopped(site, { starts = processStarts, stop = stopAll } = {}) {
  const { agents = [] } = await readJSON(unstoppedFile(site), {});
  if (!agents.length) return;
  const launched = launchedAgents(agents, { starts });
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
// The pid of the session of a lander the board launched, once a launch of it under way has spawned, or null with none: a
// land's own process holds the same claim. A launch spawns within moments of its claim, so this waits only that long.
export async function landerSession(site, key, { wait = 2000 } = {}) {
  const claim = () => claimOf(claimsDir(site), claimName(key, LANDER_AGENT));
  const deadline = Date.now() + wait;
  while (claim()?.pid === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  const held = claim();
  return held?.agent ? held.pid : null;
}

// docs/adr/2026-12-02-1510-a-launch-takes-its-cause-under-the-claim-it-won.md
// Runs step(claim) only if this process wins the exclusive claim on the card's agent, so a step that takes a launch's
// cause off the card and then launches with the claim (launchRun, resumeBuilder, landByBuilder) changes nothing when
// the claim is refused. → step's answer, or null when another process holds the claim; a step that launched nothing
// (null or ENDED) or throws frees it, unless the process it spawned lives.
export async function underClaim(site, key, agent, step) {
  const claim = claimLaunch(claimsDir(site), claimName(key, agent));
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
// → launch's answer, null when another process holds the claim, or ENDED.
async function launchClaimed(site, key, agent, label, launch, { tells = null, ...args }, claim) {
  if (!claim) return underClaim(site, key, agent, (won) => launchClaimed(site, key, agent, label, launch, { tells, ...args }, won));
  const ended = () => launchEnded(site, key, agent);
  if (await ended()) return ENDED;
  const file = await builderFile(site, key, undefined, agent === LANDER_AGENT ? 'main' : agent);
  const told = tells && await editRecord(file, (record) => (record.started ? tell(site, key, record, { from: tells, text: args.prompt }) : null));
  const onRecord = async (pid) => {
    if (!await ended()) {
      await recordSession(site, key, args.resume ?? null, pid, agent, path.basename(args.log));
      if (!await ended()) return true;
    }
    await stopAll([pid]);
    return false;
  };
  let atSpawn = Promise.resolve(true);
  const launched = await launch({ ...args, run: { key, agent, label }, onSpawn: (pid) => {
    claim.settle(pid, true);
    atSpawn = onRecord(pid);
    // Its failure is thrown below, once the launch has answered.
    atSpawn.catch(() => {});
  } });
  if (!await atSpawn) return ENDED;
  claim.settle(launched.pid, true);
  if (told) await markTold(site, await readRecord(file), [told.id]);
  return launched;
}

// The folders a run may work in: repo, the board's own; own, the worktree made for a helper that writes; worktree, the
// card's newest; onDisk, that one while it is still there.
/** @typedef {{repo: string, own?: string | null, worktree: string | null, onDisk: string | null}} Folders */
/** @param {Folders} of */
const inRepo = ({ repo }) => repo;
/** @param {Folders} of */
const inWorktree = ({ worktree }) => worktree;
// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// What launching each kind of agent takes beside its row (agent-kinds.mjs AGENT_KINDS): prompt, its first words, built
// from the card; folder, where it works; and apart, what the adapter gets besides, such as words kept out of the prompt.
/** @type {Record<string, {prompt: (card: any, site: string) => string | Promise<string>, folder: (of: Folders) => string | null, apart?: (card: any) => any}>} */
export const LAUNCHES = {
  builder: { prompt: builderBrief, folder: inWorktree },
  helper: { prompt: helperBrief, folder: ({ own, worktree, repo }) => own ?? worktree ?? repo },
  lander: { prompt: landerBrief, folder: inWorktree },
  rebase: { prompt: rebaseBrief, folder: inWorktree },
  grill: { prompt: plannerBrief, folder: inRepo },
  prototype: { prompt: plannerBrief, folder: inRepo },
  visual: { prompt: async (card, site) => visualBrief({ ...card, visuals: await visualLinks(site, card.key) }), folder: inRepo },
  reader: { prompt: (card) => readerBrief({ ...card, worktree: card.onDisk }), folder: inRepo },
};
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
// What a reader takes in place of its row's when it runs the owner's skill, with the tools of role skill (mcp-tools.mjs).
const SKILL_LAUNCH = { prompt: skillPrompt, folder: ({ onDisk, repo }) => onDisk ?? repo, apart: (card) => ({ role: 'skill', system: skillBrief(card), deny: SKILL_DENY }) };

// Launches the agent of a build startTappedBuild started ({key, kind, model}), the rebase run when the card has one
// open (runs.mjs startRebase's rebase_run, so a relaunch after a restart briefs it the same), with lander the lander of
// a verified card, or with planner the planner startPlanner opened ({key, kind: grill|prototype|reader, model, a grill's text? and
// files?, a prototype's asks [{text?, files?, question?, note?, choice?}]}) or the visual agent startVisual opened ({key, kind: visual, model, agent, text?, files?}), or with skill a reader running that skill of the owner's, in the card's
// worktree when it has one (SKILL_LAUNCH), through the adapter, launch (agents.mjs launchAgent's arguments and answer; launchAgent itself unless a test passes its own): a
// build or lander as its record's kind, a planner as Claude. handoff ({why, last}), for a build or lander that carries
// on from a session past the cap (resumeBuilder), adds handoffLines to its brief, read with the branch's commits and diff
// stat against the base. claim is the launch claim the caller won (underClaim), when it did. The session id it names
// goes on the agent's builder record and, with the log, in a thread line saying so. The skills a Claude run loaded, which
// its log names by then, become the board's list (skills.mjs).
// → {pid, sessionId, log}, null when another process holds the launch claim on the card's agent, or {runEnded: true} when its
// run was stopped or closed first (launchClaimed); rejects when the agent can't start.
export async function launchRun(site, { key, kind = 'claude', model, agent: named = 'main', brief, text, files, asks, task, writes, worktree: own, skill }, { lander = false, handoff, claim = undefined, launch = launchAgent } = {}) {
  // A lander runs on its own record (agent-kinds.mjs LANDER_AGENT).
  const agent = lander ? LANDER_AGENT : named;
  const facts = await briefFacts(site, key);
  const route = boardAt(site)?.route ?? path.basename(site);
  const rules = [...readHubRules(), ...(await readBoardRules(site))].map((r) => r.text);
  const ran = kindOf({ kind, label: facts.rebasePR === null ? null : REBASE_LABEL }, agent);
  const row = AGENT_KINDS[ran];
  const takes = skill ? SKILL_LAUNCH : LAUNCHES[ran];
  const at = builderRepo(site, { id: key.split('/')[1] });
  const repo = at.lands.dir;
  const base = ran === 'rebase' ? at.base : baseRef(at);
  const onDisk = facts.worktree && fs.existsSync(facts.worktree) ? facts.worktree : null;
  const cwd = takes.folder({ repo, own, worktree: facts.worktree, onDisk });
  // A build's record holds its provider's kind; every other kind of agent is Claude.
  const provider = ran === kind ? 'claude' : kind;
  const card = { ...facts, route, tools: adapterOf(provider).tools, base, repo, rules, kind, agent, brief, text, files, asks, task, writes, cwd, onDisk, skill, pr: facts.rebasePR, fix: facts.fixRun, rework: (await loadToChange(site, key)).item.rework_run, takeover: await takeoverFacts(site, key) };
  const said = await takes.prompt(card, site);
  const prompt = handoff
    ? [said, ...handoffLines({ ...handoff, commits: git(cwd, 'log', '--oneline', `${base}..HEAD`).out, stat: git(cwd, 'diff', '--stat', `${base}...HEAD`).out })].join('\n')
    : said;
  const label = skill ? `/${skill}` : ran === HELPER ? `${row.title} ${agent}` : row.title;
  const launched = await launchClaimed(site, key, agent, label, launch, { tells: 'brief', kind: provider, model, cwd, site, prompt, log: logFile(key.split('/')[1], row.log), role: row.role, ...(row.plans ? { builder: false } : {}), ...takes.apart?.(card) }, claim);
  if (!launched || launched.runEnded) return launched;
  await recordSession(site, key, launched.sessionId, launched.pid, agent, path.basename(launched.log));
  const skills = fs.existsSync(launched.log) ? skillsOf(fs.readFileSync(launched.log, 'utf8')) : null;
  if (skills) await noteSkills(site, skills);
  await appendHoldEnd(site, key);
  return launched;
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
export const rerunBrief = ({ ref, worktree, news, from, pr }) => [
  `${['land', 'check'].includes(from) ? `The board resumes your handed-back build of task ${ref}: its ${from} failed.` : pr ? `The orchestrator resumes your build of task ${ref} on its open PR #${pr} to change it.` : `The orchestrator resumes your handed-back build of task ${ref} to change it.`} Carry on in ${worktree}, on the same branch, following your brief as before: amend your build to what follows, record your calls, and finish with ${resumed('builder done')} again; ${from === 'check' ? 'the board then checks your build again' : `with no new calls it ${pr ? `pushes to PR #${pr} and the task goes back to In Review` : 'lands your build'}`}. Your builder record is open again, so don't run ${resumed('builder start')}. ${notesGoOn()}`,
  ...news,
].join('\n');

// docs/adr/2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md
// A resume reads the session's whole context again, and once the prompt cache (an hour) has gone cold it pays for all of
// it, so a session past CONTEXT_CAP tokens whose last turn is WARM or older goes to a fresh agent instead.
export const CONTEXT_CAP = 150_000;
const WARM = 60 * 60_000;

// Whether a card's builder session resumes, from its run log's sessionState (run-log.mjs) (null: its size is unknown, so it resumes, as before
// the cap): under CONTEXT_CAP, or with its last turn under WARM old, it does. Otherwise a fresh agent carries on: a land
// (a lander or rebase run) on Sonnet, and a build's carry-on on the build's own model.
// → {resume: true} or {resume: false, model}.
export function resumeChoice(state, { now = Date.now(), land, model }) {
  if (!state || state.context < CONTEXT_CAP || now - Date.parse(state.at) < WARM) return { resume: true };
  return { resume: false, model: land ? 'sonnet' : model };
}

// The handoff a fresh agent past the cap reads after its brief: why it carries on (a sentence, when the caller has one),
// the branch's commits and diff stat against the base, and the old session's last message.
export function handoffLines({ why, commits, stat, last }) {
  return [
    '',
    `Handoff: this task's builder session ran past ${CONTEXT_CAP / 1000}k tokens of context, so you carry on in its place. Its work so far is on the branch in the worktree; read it before you change anything.`,
    ...(why ? [`Why it carries on: ${why}`] : []),
    'Commits on the branch:', commits || '(none)',
    'Diff stat against the base:', stat || '(none)',
    "The old session's last message:", last || '(none)',
  ];
}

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
  const state = session.log ? sessionState(path.join(logsDir(), session.log)) : null;
  const choice = resumeChoice(state, { land, model });
  if (!choice.resume) {
    const launched = await launchRun(site, { key, kind, model: choice.model }, { ...freshLaunch, handoff: { why, last: state.last }, claim, launch });
    if (launched && !launched.runEnded) await appendStatus(site, key, 'fresh-builder', { cap: CONTEXT_CAP / 1000 });
    return withResumed(launched, false);
  }
  const facts = await briefFacts(site, key);
  const launched = await launchClaimed(site, key, agent, land ? 'Lander' : 'Builder', launch, { tells, kind, model, cwd: session.worktree ?? facts.worktree, site, prompt: brief(facts), resume: session.id, role: 'builder', log: logFile(key.split('/')[1], 'builder') }, claim);
  if (!launched || launched.runEnded) return launched;
  await recordSession(site, key, launched.sessionId ?? session.id, launched.pid, agent, path.basename(launched.log));
  return { ...launched, resumed: true };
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
  const rebase = facts.rebasePR !== null;
  const session = found && (!rebase || found.worktree === facts.worktree) ? found : null;
  const route = boardAt(site)?.route ?? path.basename(site);
  const at = builderRepo(site, { id: key.split('/')[1] });
  const base = rebase ? at.base : baseRef(at);
  const brief = (f) => (rebase ? rebaseBrief : landerBrief)({ ...f, route, tools: adapterOf(kind).tools, base, pr: f.rebasePR, why, resumed: true });
  const freshLaunch = { lander: !rebase };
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
