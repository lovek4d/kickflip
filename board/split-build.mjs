// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// A tested build over the hub's Split PRs over, split into parts before any PR of it opens: an agent in a worktree of its
// own makes a branch for each part and hands them in with its builder done (takeSplit), which checks them against the
// tested build. finish.mjs sendForReview asks for the split and stack-open.mjs opens it.
import { readSplitPRsOver } from '../shared/hub-settings.mjs';
import { countedLines } from './change-size.mjs';
import { appendStatus, commitRefs, loadToChange, refuseCites } from './cards.mjs';
import { BoardError, fail } from './checks.mjs';
import { subjectFault, withTicket } from './commit-message.mjs';
import { editItem } from './edit-item.mjs';
import { gitAsync } from './git.mjs';
import { requestHelper } from './helpers.mjs';
import { builderFile, cardWorktree, closeRecord, readRecord } from './runs.mjs';
import { partBranch } from './stack.mjs';
import { pollPause } from './stop-scope.mjs';

// How long the agent has, its wait for a launch included.
const SPLIT_WITHIN = 2 * 60 * 60_000;

// What the agent is asked, in its helper's brief (helper-brief.mjs). Its done takes the file with the parts.
const splitTask = ({ branch, from, of, lines, limit }, ticket) => [
  `The task's finished, tested build is ${lines} lines, over the ${limit} a reviewer should get in one PR. Split it into PRs that build on each other, each one a reviewer can read and merge by itself, in an order where every part works with only the parts under it. Change no code: the last part holds exactly the build's files.`,
  `- The build is commit ${of}, and it starts from ${from}. Read \`git diff ${from} ${of}\` first, and find its seams: what the rest needs goes lowest, such as a stored shape, a helper or a refactor, and each part keeps its tests and docs with its code.`,
  `- Make a branch for each part, in order: \`git switch -c ${partBranch(branch, 1)} ${from}\`, then \`${partBranch(branch, 2)}\` from that one, and so on. Take whole files with \`git checkout ${of} -- <files>\` (\`git rm\` for a file the build deleted). Where one file belongs to two parts, give the lower one only its lines. Commit each part on its branch.`,
  `- The last part's files must be the build's: \`git diff --stat <last branch> ${of}\` prints nothing. Aim for parts under ${limit} lines, and as few of them as read well. Never push, and run no tests: GitHub checks each PR.`,
  `- Write a JSON file outside the worktree: {"parts": [{"title": "<type>(<scope>): <summary>", "body": "<markdown, its first section ## Summary>"}, …]}, one for each branch in order, each title and body saying what that part alone does, and naming no task${ticket ? ' but the ticket' : ''}. The board adds each PR's place in the stack${ticket ? ` and "(${ticket})" to its title` : ''}.`,
  '- Where no split would help a reviewer, such as one mechanical change across many files, write {"whole": "<why, in one plain sentence>"} instead, and the build opens as one PR.',
  "- Finish with builder done as below, passing that file's path as its split-file input (--split-file <file>). It refuses a split that doesn't hold and says why: fix that and run it again.",
].join('\n');

const git = async (dir, ...args) => {
  const r = await gitAsync(dir, ...args);
  if (!r.ok) fail(`git ${args[0]} failed: ${r.err}`);
  return r.out;
};

// The split of card key's tested build, the commit at the tip of the worktree dir's branch, off origin's base: {of, parts: [{title, body,
// sha}]}, or null when it opens as one PR, which the thread gives the reason of once it is over the limit. lost is
// finish.mjs sendForReview's: a card that no longer wants its PR stops the agent. A build split once stays so.
/** @param {string} site @param {string} key @param {{dir: string, branch: string, base: string, lost: () => Promise<string | null>}} build
 * @param {{every?: number, now?: () => number}} [wait] */
export async function splitBuild(site, key, { dir, branch, base, lost }, { every = 5000, now = Date.now } = {}) {
  const of = await git(dir, 'rev-parse', 'HEAD');
  /** @type {any} */
  let split = (await loadToChange(site, key)).item.pr_split;
  if (!split || ![split.of, split.top].includes(of)) {
    const from = await git(dir, 'merge-base', `refs/remotes/origin/${base}`, of);
    const [lines, limit] = [await countedLines(dir, from, of), readSplitPRsOver()];
    if (lines <= limit) return null;
    split = { of, from, branch, lines, limit, agent: `split-${of.slice(0, 7)}`, at: new Date().toISOString() };
    await editItem(site, key, (item) => { item.pr_split = split; });
    await appendStatus(site, key, 'split-started', { lines, limit });
  }
  if (!split.parts && !split.whole) {
    const why = await agentsSplit(site, key, split, lost, { every, now });
    split = (await loadToChange(site, key)).item.pr_split;
    if (!split.parts) {
      const whole = split.whole ?? why;
      await editItem(site, key, (item) => { item.pr_split.whole = whole; });
      await appendStatus(site, key, 'split-whole', { lines: split.lines, why: whole });
    }
  }
  return split.parts ? split : null;
}

// Asks for the split's agent, once, and waits until its record closes. → why it left no answer, for a card that got none
async function agentsSplit(site, key, split, lost, { every, now }) {
  const { agent, at } = split;
  const file = await builderFile(site, key, undefined, agent);
  if (!await readRecord(file)) {
    try { await requestHelper(site, key, { name: agent, task: splitTask(split, (await commitRefs(site, key)).ticket), writes: true }); } catch (e) {
      if (!(e instanceof BoardError)) throw e;
      return `the agent to split it couldn't start: ${e.message}`;
    }
  }
  const { pidAlive } = await import('./headless.mjs');
  for (;;) {
    const record = await readRecord(file);
    if (record?.done || record?.exited) return 'the agent splitting it ended without a split';
    const pid = record?.session?.pid;
    if (pid && !pidAlive(pid)) {
      await closeRecord(site, key, { agent, exited: true });
      return 'the agent splitting it stopped partway';
    }
    const cancelled = await lost();
    if (cancelled || now() - Date.parse(at) > SPLIT_WITHIN) {
      if (record?.started) await (await import('./stop.mjs')).stopAgent(site, key, { agent });
      else await closeRecord(site, key, { agent, exited: true });
      if (cancelled) throw Object.assign(new BoardError(`its build was ${cancelled} while it was split, so no PR opened`), { cancelled });
      return 'splitting it took too long';
    }
    // poll: split-wait
    await pollPause(every);
  }
}

// `builder done --split-file <file>` from the split's agent: given, {parts: [{title, body}]} or {whole: why}, kept on the card
// with each part's commit, the tip of its branch. Refused, saying what to fix, unless each part has a title and body of
// its own and builds on the one under it, and the last holds exactly the tested build's files.
/** @param {string} site @param {string} key @param {string} agent @param {any} given */
export async function takeSplit(site, key, agent, given) {
  const split = (await loadToChange(site, key)).item.pr_split;
  if (!split || split.agent !== agent) fail(`--split-file is for the agent the board asked to split the build, not ${agent}`);
  const words = (v, what) => (typeof v === 'string' && v.trim() ? v.trim() : fail(`the split's ${what} must be non-empty text`));
  if (given?.whole !== undefined) {
    const whole = words(given.whole, 'whole');
    return editItem(site, key, (item) => { item.pr_split.whole = whole; });
  }
  if (!Array.isArray(given?.parts) || given.parts.length < 2) fail('a split has "parts", two or more, or "whole" with why it stays one PR');
  const { ticket } = await commitRefs(site, key);
  const { path: dir } = await cardWorktree(site, key);
  const parts = [];
  let under = split.from;
  for (const [i, part] of given.parts.entries()) {
    const name = partBranch(split.branch, i + 1);
    const title = words(part?.title, `title of part ${i + 1}`);
    const fault = subjectFault(withTicket(title, ticket));
    if (fault) fail(`part ${i + 1}'s title "${title}" ${fault}`);
    const body = words(part.body, `body of part ${i + 1}`);
    const tip = await gitAsync(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}^{commit}`);
    if (!tip.ok) fail(`part ${i + 1} has no branch ${name}`);
    if (!(await gitAsync(dir, 'merge-base', '--is-ancestor', under, tip.out)).ok) fail(`${name} doesn't build on ${i ? partBranch(split.branch, i) : split.from}`);
    if ((await gitAsync(dir, 'diff', '--quiet', under, tip.out)).ok) fail(`${name} changes nothing over ${i ? partBranch(split.branch, i) : 'the base'}`);
    parts.push({ title, body, sha: tip.out });
    under = tip.out;
  }
  if (new Set(parts.map((p) => p.title)).size < parts.length) fail('each part needs a title of its own');
  await refuseCites(site, parts.flatMap((p) => [p.title, p.body]));
  const differs = await git(dir, 'diff', '--name-only', under, split.of);
  if (differs) fail(`the last part differs from the tested build in ${differs.split('\n').join(', ')}`);
  await editItem(site, key, (item) => { item.pr_split.parts = parts; });
}
