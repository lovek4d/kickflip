// docs/adr/2026-11-25-0000-an-incoming-review-leads-with-the-boards-overlap.md
// `review overlap <pr>`: what a board's review of a teammate's PR reads before it writes a word, whether the owner
// or someone in Slack asked for it. The PR's files against the board's work: each open task's worktree diff
// (so a Merge-mode board, and a task with no PR yet, count) and each task landed on main since the PR branched; the
// lines of those tasks' notes that name a shared file; every review and comment already on the PR; and whether a
// line-level review is due, which it is only when no bot (the repo's automated reviewer) has reviewed it.
import fs from 'node:fs';
import path from 'node:path';
import { LANES, worktreeOf } from './domain.mjs';
import { boardTasks, readAgents } from './cards.mjs';
import { itemSources, readJSON, boardConfig } from './files.mjs';
import { itemNotes } from './questions.mjs';
import { externalRef } from './cites.mjs';
import { builderRepo, startName } from './worktree.mjs';
import { gitAsync, gitUnless } from './git.mjs';
import { fail, needSite } from './checks.mjs';
import { settingsOf, boardRepoOf } from './settings.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { parsePRRef } from '../shared/card-prs.mjs';
import { prForReview } from '../hub/pr-report.mjs';

const NOTE_LINE_CAP = 240;

// The tickets and card keys a landed commit names: its subject's " (<ticket>)" suffix, then each ref in its Refs
// trailers (older commits name their card there).
export function commitNames({ subject, body = '' }) {
  const suffix = / \(([^()\s]+)\)$/.exec(subject)?.[1];
  const refs = [...String(body).matchAll(/^Refs:[ \t]*(.+)$/gim)].flatMap((m) => m[1].split(/[,\s]+/)).filter(Boolean);
  return [...new Set([suffix, ...refs].filter(Boolean))];
}

// The board's work a PR touches. files: the PR's; live: open tasks [{key, title, lane, files}]; landed: tasks landed
// since the PR branched [{key, title, files, commits: [sha]}]; notes: {key: notes text}. → {live, landed, decisions},
// each task with shared, the files it shares with the PR, and decisions the lines of those tasks' notes naming a shared
// file by its path or its name: [{key, line}].
export function overlapOf({ files, live, landed, notes = {} }) {
  const pr = new Set(files);
  const touching = (tasks) => tasks.map((t) => ({ ...t, shared: [...new Set(t.files)].filter((f) => pr.has(f)).sort() })).filter((t) => t.shared.length);
  const hit = { live: touching(live), landed: touching(landed) };
  const decisions = [...hit.live, ...hit.landed].flatMap((t) => {
    const names = [...new Set(t.shared.flatMap((f) => [f, path.basename(f)]))];
    const named = (line) => names.some((n) => new RegExp(`(?<![\\w.-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(line));
    return String(notes[t.key] ?? '').split('\n').map((l) => l.trim()).filter((l) => l && named(l))
      .map((l) => ({ key: t.key, line: l.length > NOTE_LINE_CAP ? `${l.slice(0, NOTE_LINE_CAP)}…` : l }));
  });
  return { ...hit, decisions };
}

// Whether the review adds a line-level pass. said: the PR's reviews and comments [{kind, login, bot}]; pending: its CI
// checks still running. A bot's review or inline review comment means the repo has an automated reviewer, so none is
// due; a bot's plain comment (a deploy or coverage bot's) doesn't. With none yet, CI still running may bring one, so it
// waits. → {due: true} | {due: false, bots: [login]} | {wait: pending}
export function lineLevelOf({ said, pending }) {
  const bots = [...new Set(said.filter((s) => s.bot && s.kind !== 'comment').map((s) => s.login))];
  if (bots.length) return { due: false, bots };
  if (pending) return { wait: pending };
  return { due: true };
}

const indent = (text) => String(text).trim().split('\n').map((l) => `    ${l}`).join('\n');

// The command's lines, ending on the steps the review follows
// (docs/adr/2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md). pr: prForReview's answer with number and url; overlap: overlapOf's; cite: key → the task's
// external form or null; readAt: when the PR was read, for review post's --read-at; unchecked: why the landed tasks
// couldn't be told, else null.
function overlapLines({ pr, overlap, unchecked, cite, readAt }) {
  const named = (t) => `${t.key}${cite(t.key) ? ` (${cite(t.key)})` : ''} "${t.title}"`;
  const lines = [`PR #${pr.number} "${pr.title}" by ${pr.author}, read at ${readAt}: pass that to review post --read-at`];
  lines.push('Overlap with this board\'s work (lead the review with it):');
  if (unchecked) lines.push(`- tasks landed since the PR branched weren't checked: ${unchecked}. Run review overlap again before you write the review, and if it says this again, say in the review that they weren't checked${overlap.live.length ? '' : '. No active task\'s worktree changes its files'}`);
  else if (!overlap.live.length && !overlap.landed.length) lines.push('- no overlap: no active task\'s worktree and no task landed since the PR branched changes its files');
  for (const t of overlap.live) lines.push(`- open, ${t.lane}: ${named(t)} also changes ${t.shared.join(', ')}; expect a conflict at whichever lands second`);
  for (const t of overlap.landed) lines.push(`- landed since the PR branched (${t.commits.map((c) => c.slice(0, 7)).join(', ')}): ${named(t)} changed ${t.shared.join(', ')}; check the PR builds on it and doesn't undo it`);
  if (overlap.decisions.length) {
    lines.push('Their notes on those files (a decision the PR may contradict):');
    for (const d of overlap.decisions) lines.push(`- ${d.key}: ${d.line}`);
  }
  lines.push(pr.said.length ? 'Already said on the PR (repeat none of it):' : 'Already said on the PR: nothing yet');
  for (const s of pr.said) {
    const what = s.kind === 'review' ? `review, ${String(s.state).toLowerCase()}` : s.kind === 'inline' ? `inline on ${s.path}${s.line ? `:${s.line}` : ''}` : 'comment';
    lines.push(`- ${s.login}${s.bot ? ' (bot)' : s.ours ? ' (kickflip)' : ''}, ${what}, ${s.at}: ${s.url}`);
    if (s.body.trim()) lines.push(indent(s.body));
  }
  const level = lineLevelOf(pr);
  const post = `review post ${pr.url} --task <task> --file <review.md> --read-at ${readAt}`;
  lines.push(level.due ? 'Line-level review: due, as no automated reviewer has reviewed this PR'
    : level.wait ? `Line-level review: wait, ${level.wait} CI check${level.wait === 1 ? ' is' : 's are'} still running and an automated review may follow; run review overlap again once they finish`
      : `Line-level review: not due, as ${level.bots.join(', ')} reviewed it; add one only when the owner or the asker asks for it in words`);
  lines.push(`Then write the review: 1. Overlap first: for each task above, say what the PR does to it (builds on it, undoes it, contradicts a decision in its notes, or conflicts with it at land) and triage it: link it by its ticket or PR, never its key, add a note to it, or drop it as unrelated; with none, say "no overlap with this board's work". `
    + "2. What the board's work says to consider that no review or comment above has said. 3. Line-level only as the line above says. "
    + 'Repeat no point already made. Then, on the task that named the PR: '
    + `with nothing to add, post nothing and say so in its thread, or in the reply to a Slack ask. Otherwise ${post}, then reply on the task with the link it prints. `
    + 'But when the owner asked for the review and it finds a serious problem (a blocker, a disagreement with a task\'s decision or a clash with a task in progress), show them the draft first and post nothing until they answer: '
    + `thread <task> --text "<the whole draft>" --link ${pr.url} --questions <questions.json>, its one question whether to post the review, with the options Post it and Don't post it. `
    + `A note on the answer is a change to make to the draft. On Post it, ${post}; if it refuses because someone posted since, run review overlap again. On Don't post it, post nothing`);
  return lines;
}

// Files a worktree changes against its base ref: committed since the merge base, uncommitted, and new. → [path]
async function worktreeFiles(dir, ref) {
  const base = await gitAsync(dir, 'merge-base', 'HEAD', ref);
  if (!base.ok) fail(`${dir}: no merge base with ${ref} (${base.err})`);
  const out = async (...args) => (await gitAsync(dir, ...args)).out.split('\n').filter(Boolean);
  return [...await out('diff', '--name-only', base.out), ...await out('ls-files', '--others', '--exclude-standard')];
}

// How long the download of the board's base may take, in ms.
const FETCH_LIMIT = 30_000;

// The commits on ref since sha, in folder, oldest first: [{sha, subject, body, files}]. A board on GitHub fetches its base once
// when its clone hasn't the PR's base commit yet; null when fetchCutoff's signal stopped that, as the commits can't be told then.
async function commitsSince(folder, sha, ref, { remote, base }, fetchCutoff) {
  if (!(await gitAsync(folder, 'cat-file', '-e', `${sha}^{commit}`)).ok && remote) {
    const fetched = await gitUnless(fetchCutoff(), folder, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
    if (fetched.stopped) return null;
  }
  const log = await gitAsync(folder, 'log', '--reverse', '--format=%x1e%H%x1f%s%x1f%b%x1f', '--name-only', `${sha}..${ref}`);
  if (!log.ok) fail(`${folder}: can't list ${ref} since the PR's base ${sha.slice(0, 7)} (${log.err}); pull the board's main first`);
  return log.out.split('\x1e').filter((c) => c.trim()).map((c) => {
    const [hash, subject, body, files] = c.split('\x1f');
    return { sha: hash.trim(), subject, body, files: files.split('\n').map((f) => f.trim()).filter(Boolean) };
  });
}

// `review overlap <pr>`: ref is the PR's link, owner/repo#n, or n in the board's repo. fetchCutoff, called as the
// download starts, gives the signal that stops it: a test fires its own in place of FETCH_LIMIT's
// (docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md). → {lines}
/** @param {string} site @param {string} ref @param {{fetchCutoff?: () => AbortSignal}} [options] */
export async function reviewOverlap(site, ref, { fetchCutoff = () => AbortSignal.timeout(FETCH_LIMIT) } = {}) {
  needSite(site);
  const link = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?$/.exec(String(ref).trim());
  const parsed = link ? { repo: link[1], number: Number(link[2]) } : parsePRRef(ref) || fail(`review overlap takes the PR's link, owner/repo#n or its number, not "${ref}"`);
  const repo = parsed.repo || boardRepoOf(site, {}) || fail('review overlap needs a board on GitHub for a bare PR number; pass owner/repo#n');
  const readAt = new Date().toISOString();
  const pr = { number: parsed.number, url: `https://github.com/${repo}/pull/${parsed.number}`, ...await prForReview({ repo, pr: parsed.number, login: settingsOf(await boardConfig(site)).github_login }).catch((e) => fail(e.message)) };

  const { tasks } = await boardTasks(site);
  const items = [];
  for (const source of await itemSources(site)) {
    const list = (await readJSON(source.file, null))?.items || [];
    const agents = await readAgents(path.join(source.dir, 'agents'), new Set(list.map((it) => it.id)));
    for (const it of list) items.push({ key: `${source.slug}/${it.id}`, it, dir: source.dir, worktree: worktreeOf(routeRecord(agents, it.id)) ?? it.worktree?.path ?? null });
  }
  const live = await Promise.all(items.filter(({ it, worktree }) => it.lane !== 'done' && worktree && fs.existsSync(worktree)).map(async ({ key, it, worktree }) => {
    return { key, title: it.title, lane: LANES[it.lane || 'todo'], files: await worktreeFiles(worktree, startName(builderRepo(site, { id: it.id }))) };
  }));

  const main = builderRepo(site);
  // A commit names its ticket in full (owner/repo#n), or as stored before it did (#n).
  const byName = new Map(tasks.flatMap((t) => [[t.ticket, t], [t.cited, t], [t.id, t], ...(t.landed ? [[t.landed, t]] : [])]).filter(([name]) => name));
  const landedBy = new Map();
  const commits = await commitsSince(main.repo, pr.mergeBase, startName(main), main, fetchCutoff);
  const unchecked = commits ? null : `fetching ${main.base} from GitHub ran past its limit of ${FETCH_LIMIT / 1000} s`;
  for (const c of commits ?? []) {
    const task = byName.get(c.sha) || commitNames(c).map((n) => byName.get(n)).find(Boolean);
    if (!task) continue;
    const entry = landedBy.get(task.key) || { key: task.key, title: items.find((i) => i.key === task.key)?.it.title ?? c.subject, files: [], commits: [] };
    entry.files.push(...c.files);
    entry.commits.push(c.sha);
    landedBy.set(task.key, entry);
  }

  const landed = [...landedBy.values()];
  const prFiles = new Set(pr.files);
  const notes = {};
  for (const t of [...live, ...landed].filter((t) => t.files.some((f) => prFiles.has(f)))) {
    const found = items.find((i) => i.key === t.key);
    if (found) notes[t.key] = await itemNotes(found.dir, found.it);
  }
  const cite = (key) => externalRef(tasks.find((t) => t.key === key));
  return { lines: overlapLines({ pr, overlap: overlapOf({ files: pr.files, live, landed, notes }), unchecked, cite, readAt }) };
}
