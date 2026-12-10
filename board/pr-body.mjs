// [A PR's description is replaced only through pr body](../docs/adr/2026-12-10-0922-a-prs-description-is-replaced-only-through-pr-body.md)
import fs from 'node:fs/promises';
import path from 'node:path';
import { gh } from '../shared/gh.mjs';
import { parsePRRef } from '../shared/card-prs.mjs';
import { boardRepoOf } from './settings.mjs';
import { fail, needSite } from './checks.mjs';
import { boardTasks, refuseCites } from './cards.mjs';

// The attribution line a builder's PR body ends with, kept when a new body leaves it out.
const FOOTER = /^🤖 Generated with .*$/m;

// `pr body <pr> --file <md> [--force]`: replaces a PR's description, a number in the board's repo or owner/repo#n in
// another. It reads the current body first and refuses when it can't, and refuses a blank body or one under half the
// current body's length unless force. The current body is saved to data/pr-bodies/<task>/, the task being the card
// holding the PR (data/pr-bodies/ when none does), before the edit. → {lines}
export async function replacePRBody(site, pr, { file: given, force = false }) {
  needSite(site);
  if (given === undefined) fail('pr body needs --file <md>, the whole new description');
  const ref = parsePRRef(pr) || fail('pr body takes a PR number or owner/repo#<n>');
  const words = await fs.readFile(given, 'utf8').catch((e) => fail(`could not read --file ${given}: ${e.message}`));
  const repo = ref.repo || boardRepoOf(site, {}) || fail('pr body needs a board on GitHub; this board has no repo there');
  const name = ref.repo ? pr : `#${pr}`;
  if (!words.trim()) fail('the new body is empty: write the PR\'s description in the file');
  await refuseCites(site, [words]);
  const read = await gh(['pr', 'view', String(ref.number), '--repo', repo, '--json', 'body']);
  if (read.status !== 0) fail(`could not read PR ${repo}#${ref.number}'s current body, so nothing was replaced: ${read.stderr.trim().split('\n')[0]}`);
  const current = JSON.parse(read.stdout).body ?? '';
  if (!force && words.trim().length < current.trim().length / 2) fail(`the new body is under half of PR ${name}'s current body (${words.trim().length} of ${current.trim().length} characters); pass --force when the cut is meant`);
  const footer = FOOTER.exec(current)?.[0];
  const body = `${words.trimEnd()}${footer && !FOOTER.test(words) ? `\n\n${footer}` : ''}\n`;

  const task = (await boardTasks(site)).tasks.find((t) => t.prs.some((p) => p.repo === repo && p.number === ref.number));
  const dir = path.join(site, 'data', 'pr-bodies', ...(task ? [task.key.replace(/[^\w.-]+/g, '__')] : []));
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const file = path.join(dir, `${repo.replace('/', '__')}-${ref.number}-${stamp}.md`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, current);
  const lines = [`saved PR ${name}'s old body to ${file}`];
  const edited = await gh(['pr', 'edit', String(ref.number), '--repo', repo, '--body', body]);
  if (edited.status !== 0) fail(`${lines[0]}, but could not replace it: ${edited.stderr.trim().split('\n')[0]}`);
  return { lines: [...lines, `replaced PR ${name}'s body`] };
}
