// The judgment calls nobody verified yet on a card's builder records: a land's refusal over them, and the hand-back they
// ask for ([A builder records its judgment calls and the session verifies them before land](../docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md)).
import path from 'node:path';
import { SUMMARY_HINT } from './agent-briefs.mjs';
import { FIX_LABEL, ownsBuild, plans, REBASE_LABEL } from './agent-kinds.mjs';
import { buildersCommands } from './brief-commands.mjs';
import { fail } from './checks.mjs';
import { appendStatus, cardName, commitRefs, parseKey, refuseCites, setItem } from './cards.mjs';
import { subjectFault, withTicket } from './commit-message.mjs';
import { readItem } from './done-archive.mjs';
import { LANDER } from './domain.mjs';
import { editRecord } from './edit-item.mjs';
import { git } from './git.mjs';
import { refuseLanding } from './land-marker.mjs';
import { endLand, startCheck } from './land-moves.mjs';
import { CALL, unverifiedCalls } from './land-records.mjs';
import { builderFile, builderFiles, readRecord } from './runs.mjs';
import { builderRepo, startRef } from './worktree.mjs';

// `builder done --summary --calls`: the done that ends a build, the main record of a build (no lander, rebase run,
// planner or install) handing back its judgment calls or finishing the worktree it keeps, owes a summary of what it
// built, which its record keeps and the thread shows as the Builder's message above its judgment calls (domain.mjs
// threadOf), and the count of the calls it recorded, which must be the record's
// ([Builder done takes the count of the judgment calls](../docs/adr/2026-12-23-1537-builder-done-takes-the-count-of-the-judgment-calls.md)).
// Any other done refuses both. title, its --title, is kept beside the summary, so a build handed off for its calls lands
// under it (ready-land.mjs landReady) unless builder verified names another.
/** @param {any} site @param {string} key @param {{summary?: string, calls?: string, title?: string}} owes @param {{agent?: string, next?: string}} f */
export async function recordSummary(site, key, { summary, calls, title }, { agent = 'main', next }) {
  const file = await builderFile(site, key, undefined, agent);
  const record = await readRecord(file);
  const held = unverifiedCalls(record).length;
  const owed = agent === 'main' && next === undefined && record?.started && !record.done && ![LANDER, REBASE_LABEL].includes(record.label) && !plans(record) && record.kind !== 'install'
    && (held > 0 || Boolean(record.worktree?.path));
  if (!owed) {
    if (summary !== undefined || calls !== undefined) fail(`${summary !== undefined ? '--summary' : '--calls'} goes on the build's own done, the one that hands back its calls or finishes its worktree`);
    return;
  }
  const words = typeof summary === 'string' ? summary.trim() : '';
  const c = buildersCommands(record.kind);
  const done = c.named('builder done');
  const flag = (name, value) => c.flag('builder done', name, value);
  if (!words) fail(`${done} ends ${key}'s build: pass ${flag('summary', SUMMARY_HINT)}`);
  if (calls === undefined) fail(`${done} ends ${key}'s build: pass ${flag('calls', '<n>')}, how many judgment calls you recorded on it, 0 for none`);
  if (!/^\d+$/.test(calls)) fail(`${flag('calls')} takes a whole number, 0 for none, not "${calls}"`);
  if (Number(calls) !== held) {
    fail(`${done} says ${flag('calls', String(Number(calls)))}, but ${await cardName(site, key)} holds ${held} unverified judgment call${held === 1 ? '' : 's'}: record each missing one with ${c.named('builder call')} (${c.named('builder calls')} lists what it holds), then run ${done} again`);
  }
  if (title !== undefined) {
    const fault = subjectFault(withTicket(title, (await commitRefs(site, key)).ticket));
    if (fault) fail(`${flag('title')} "${title}" ${fault}; pass ${flag('title', '<type>(<scope>): <summary>')}, at most 100 characters`);
    await refuseCites(site, [title]);
  }
  await editRecord(file, (now) => {
    now.summary = words;
    now.title = title;
  });
}

// Whether record is a rebase or CI fix run's, which tests and pushes to the card's open PR in its own command.
export const pushesToPR = (record) => [REBASE_LABEL, FIX_LABEL].includes(record?.label);

// The card's records holding unverified calls, each {agent, calls}.
async function owingCalls(site, key, dir) {
  const { id } = parseKey(key);
  const files = await builderFiles(path.dirname(path.dirname(await builderFile(site, key, dir))), id);
  const owing = await Promise.all(files.map(async (file) => (
    { agent: path.basename(file, '.json').slice(String(id).length + 1) || 'main', calls: unverifiedCalls(await readRecord(file)) })));
  return owing.filter((r) => r.calls.length);
}

// A land's check as it starts: refuses while a builder record on the card holds unverified calls, naming the commands
// per agent.
/** @param {any} site @param {string} key @param {{dir?: string}} [opts] */
export async function checkCallsVerified(site, key, { dir } = {}) {
  const owing = (await owingCalls(site, key, dir)).map(({ agent }) => (agent === 'main' ? '' : ` --agent ${agent}`));
  if (!owing.length) return;
  fail(`land: ${key} has judgment calls nobody verified yet; check them with ${owing.map((a) => `builder calls ${key}${a}`).join(', ')}, then run ${owing.map((a) => `builder verified ${key}${a}`).join(', ')}`);
}

const nextOf = (calls) => (calls.some((c) => c.kind === CALL.question) ? "Answer the builder's questions" : "Verify the builder's judgment calls");
export const handedBack = (next) => `handed back: Next "${next}"`;

// [A read finds an archived task where it lies](../docs/adr/2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md)
// A hand-back on a card already in Done closes its records and sets no Next, which would show the finished card as open
// (domain.mjs nextLeft): its thread says it came late, and its calls stay on the run's record. → {lines}
const isClosed = async (site, key) => (await readItem(site, key)).item.lane === 'done';
async function handBackLate(site, key) {
  const set = await setItem(site, key, { handBack: true });
  const { line } = await appendStatus(site, key, 'late-hand-back');
  return { lines: [line.text, ...set.lines] };
}

// Closes the card's records as handed back to the orchestrator with next. → {lines}
async function handBack(site, key, next) {
  if (await isClosed(site, key)) return handBackLate(site, key);
  const set = await setItem(site, key, { handBack: true, next });
  await endLand(site, key);
  return { lines: [handedBack(next), ...set.lines] };
}

// The card's build as its check tests it: {file, tree, at, on}, its main record's file and worktree, the repo it goes to
// (worktree.mjs builderRepo) and the base's ref. Refuses uncommitted changes. → null for a build with no worktree or no
// commits, which has nothing to test
export async function workToCheck(site, key) {
  const file = await builderFile(site, key);
  const tree = (await readRecord(file))?.worktree;
  if (!tree?.path) return null;
  const at = builderRepo(site, { repo: tree.repo, dir: tree.path, id: parseKey(key).id });
  const on = startRef(at);
  if (Number(git(tree.path, 'rev-list', '--count', `${on}..HEAD`).out) === 0) return null;
  if (git(tree.path, 'status', '--porcelain').out) fail(`${tree.path} has uncommitted changes; commit them there first`);
  return { file, tree, at, on };
}

// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The card's build handed off for the orchestrator's check, with the Next that asks for it: its records close, and the
// land pass checks its commit first (build-check.mjs checkBuild). One with nothing to test goes straight to the
// orchestrator. → {lines}
export async function handOff(site, key, next) {
  if (await isClosed(site, key)) return handBackLate(site, key);
  refuseLanding(await cardName(site, key));
  const work = await workToCheck(site, key);
  if (!work) return handBack(site, key, next);
  const commit = git(work.tree.path, 'rev-parse', 'HEAD').out;
  // The check is stored before the records close, so the closed build never reads as waiting for the orchestrator.
  await startCheck(site, key, commit);
  const { lines } = await setItem(site, key, { handBack: true, next });
  return { lines: [`handed off: the board checks ${commit.slice(0, 7)} next, and resumes the builder if a test fails; stop here`, ...lines] };
}

// `builder done`'s hand-back for a record with unverified calls: a build's is checked first (handOff), but for a run
// that tested in its own command (pushesToPR) and an agent beside the build. → {lines}, or null when the record has none.
/** @param {any} site @param {string} key @param {{dir?: string, agent?: string, next?: string}} f */
export async function handBackCalls(site, key, { dir, agent = 'main', next }) {
  const record = await readRecord(await builderFile(site, key, dir, agent));
  const calls = record && !record.done ? unverifiedCalls(record) : [];
  if (!calls.length) return null;
  if (next !== undefined) fail(`builder done sets ${key}'s Next itself while its record has judgment calls; run it without --next`);
  return ownsBuild(agent) && !pushesToPR(record) ? handOff(site, key, nextOf(calls)) : handBack(site, key, nextOf(calls));
}

// [A land checks for judgment calls again before main moves](../docs/adr/2026-12-20-1750-a-land-checks-for-judgment-calls-again-before-main-moves.md)
// The hand-back of a finish that found calls recorded since it started. → {said, lines}
export async function handBackLateCalls(site, key) {
  const calls = (await owingCalls(site, key)).flatMap((r) => r.calls);
  return { said: 'not finished: a judgment call came in while it ran, so the build waits for its check', ...await handBack(site, key, nextOf(calls)) };
}
