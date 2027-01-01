// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// The pushes of a stack: its first, which opens its PRs, and a builder's later one. finish.mjs sendForReview runs both in
// a process of its own. Neither ever forces a push.
import { stackOpening } from '../shared/card-prs.mjs';
import { ghFailure } from '../shared/failure.mjs';
import { gh } from '../shared/gh.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { commentTicket } from '../tickets/tickets.mjs';
import { appendMessage, appendStatus, boardSource, commitRefs, loadToChange, setItem } from './cards.mjs';
import { BoardError, fail } from './checks.mjs';
import { withTicket } from './commit-message.mjs';
import { editItem } from './edit-item.mjs';
import { gitAsync } from './git.mjs';
import { dropPRBody } from './kept-pr-body.mjs';
import { builderFile, readRecord } from './runs.mjs';
import { partBranch } from './stack.mjs';
import { removeClosedWorktree } from './worktree.mjs';

const git = async (dir, ...args) => {
  const r = await gitAsync(dir, ...args);
  if (!r.ok) fail(`git ${args[0]} failed: ${r.err}`);
  return r.out;
};
const pushTo = async (dir, sha, branch) => {
  const pushed = await gitAsync(dir, 'push', '--quiet', 'origin', `${sha}:refs/heads/${branch}`);
  if (!pushed.ok) fail(`could not push ${branch} to origin: ${pushed.err}`);
};

// A part's PR body: its own, then its place, with every PR of the stack by its number, under a heading of its own, so
// the squash's detail, the Summary, leaves it out.
const bodyOf = (body, n, numbers) => `${body}\n\n## Stack\n\nPart ${n} of ${numbers.length}. Each PR builds on the one before, and they merge in this order:\n\n${numbers.map((number, i) => `${i + 1}. #${number}${i + 1 === n ? ' (this one)' : ''}`).join('\n')}`;

// The PR for branch on onto: opened as a draft, or the one an earlier try of this finish opened. → {number, opened}
async function openPart(dir, github, { branch, onto, title, body }) {
  const created = await gh(['pr', 'create', '--draft', '--repo', github, '--base', onto, '--head', branch, '--title', title, '--body', body], { cwd: dir });
  if (created.status === 0) return { number: Number(created.stdout.trim().split('/').at(-1)), opened: true };
  const listed = await gh(['pr', 'list', '--repo', github, '--head', branch, '--state', 'open', '--json', 'number', '--jq', '.[0].number'], { cwd: dir });
  const number = listed.status === 0 && Number(listed.stdout.trim());
  if (number) return { number, opened: false };
  const { reason, whole } = ghFailure(created);
  throw Object.assign(new BoardError(`could not open a draft PR for ${branch}: ${reason}`), { whole, limited: created.limited });
}

// Opens split's parts (split-build.mjs splitBuild) as draft PRs, each on the branch under it, the first on base, all on
// card key in that order. The last part's PR is from the build's own branch, which goes forward to a commit with the
// tested build's files that also builds on the part under it. title is the task's PR title, text its closing line.
// → {said, lines}
/** @param {string} site @param {string} key @param {{dir: string, branch: string, base: string, github: string, split: any, title: string, text: string}} of */
export async function openStack(site, key, { dir, branch, base, github, split, title, text }) {
  const last = split.parts.length - 1;
  const top = split.top ?? await git(dir, 'commit-tree', `${split.of}^{tree}`, '-p', split.of, '-p', split.parts[last].sha, '-m', split.parts[last].title);
  await editItem(site, key, (item) => { item.pr_split.top = top; });
  const { ticket } = await commitRefs(site, key);
  const parts = split.parts.map((part, i) => ({ ...part, title: withTicket(part.title, ticket), sha: i === last ? top : part.sha, branch: i === last ? branch : partBranch(branch, i + 1) }));
  for (const part of parts) await pushTo(dir, part.sha, part.branch);
  const numbers = [];
  let opened = false;
  for (const [i, part] of parts.entries()) {
    const pr = await openPart(dir, github, { ...part, onto: i ? parts[i - 1].branch : base });
    opened ||= pr.opened;
    numbers.push(pr.number);
  }
  const unlinked = [];
  for (const [i, { body }] of parts.entries()) {
    const edited = await gh(['pr', 'edit', String(numbers[i]), '--repo', github, '--body', bodyOf(body, i + 1, numbers)], { cwd: dir });
    if (edited.status !== 0) unlinked.push(`#${numbers[i]}`);
  }
  await git(dir, 'merge', '--quiet', '--ff-only', top);
  await editItem(site, key, (item) => {
    item.stack = { base, prs: parts.map((part, i) => ({ number: numbers[i], branch: part.branch, ...(i ? { on: parts[i - 1].sha } : { on_base: true }) })) };
  });
  const set = await setItem(site, key, { pr: numbers });
  await appendStatus(site, key, 'stack-opened', { count: numbers.length });
  await appendMessage(site, key, { text });
  await dropPRBody(site, key);
  await dropSplitTree(site, key, dir, { split, base });
  if (opened) {
    const { item } = await loadToChange(site, key);
    const posted = await commentTicket(await boardSource(site), item, { lead: `${numbers.length} PRs opened, each built on the one before`, title, url: `https://github.com/${github}/pull/${numbers[0]}` }, { repo: github });
    if (posted) {
      const { line } = await appendStatus(site, key, posted.kind, posted.inputs);
      set.lines.push(fillRefs(line.text, line.refs));
    }
  }
  return { said: `draft PRs ${numbers.map((n) => `#${n}`).join(', ')} opened as a stack${unlinked.length ? `, but ${unlinked.join(', ')} didn't get its links to the others` : ''}`, lines: set.lines };
}

// The split agent's worktree and the branch its last part was made on, which the build's own stands for now.
async function dropSplitTree(site, key, dir, { split, base }) {
  const tree = (await readRecord(await builderFile(site, key, undefined, split.agent)))?.worktree;
  if (tree) await removeClosedWorktree(/** @type {any} */ (tree), { base, force: 'all' });
  await gitAsync(dir, 'branch', '--quiet', '-D', partBranch(split.branch, split.parts.length));
}

// Whether an earlier finish of card key's began to open its stack and stopped partway.
export const openingStack = async (site, key) => stackOpening((await loadToChange(site, key)).item);
// Whether branch is one of card key's stack.
export const inStack = async (site, key, branch) => Boolean((await loadToChange(site, key)).item.stack?.prs.some((p) => p.branch === branch));

// A builder's push to an open stack from the worktree dir, on branch: that branch, and with the build's own, each other branch of the stack
// with commits origin lacks. One that parted from origin's is refused, as only a rewrite would push it. The hub's check
// brings the PRs above a change up to date (stack-tend.mjs). → {ok, err}, as git's own push answers
export async function pushStack(site, key, { dir, branch }) {
  /** @type {{item: any}} */
  const { item } = await loadToChange(site, key);
  const open = item.stack.prs.filter((p) => !item.prs.some((q) => q.number === p.number && q.merged_at)).map((p) => p.branch);
  const branches = branch === item.stack.prs.at(-1).branch ? open : [branch];
  const ahead = [];
  for (const name of branches) {
    const local = name === branch ? await git(dir, 'rev-parse', 'HEAD') : (await gitAsync(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`)).out;
    if (!local) continue;
    const ref = `refs/remotes/origin/${name}`;
    await git(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${name}:${ref}`);
    const within = async (a, b) => (await gitAsync(dir, 'merge-base', '--is-ancestor', a, b)).ok;
    if (await within(local, ref)) continue;
    if (!await within(ref, local)) fail(`${name} and origin's have parted: run git merge origin/${name} on it, never a rebase, and finish again`);
    ahead.push({ name, local });
  }
  for (const { name, local } of ahead) await pushTo(dir, local, name);
  await dropPRBody(site, key);
  return { ok: true, err: '' };
}
