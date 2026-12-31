// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md
// The draft PR's body a build's or verify's --body-file gave, kept beside the card's records as agents/<id>.pr-body.md
// until a finish puts it on the card's PR (finish.mjs sendForReview) or a land takes its Summary as the squash's detail:
// a hand-back's verify, or the lander a failed verify launches, opens the PR with it.
// [A land squashes under a release commit, and a kept body holds only while its commits do](../docs/adr/2026-12-15-1434-a-land-squashes-under-a-release-commit-and-a-kept-body-holds-only-while-its-commits-do.md):
// beside it, agents/<id>.pr-body.commits.json holds the messages of the branch's commits as the body was kept.
import fs from 'node:fs/promises';
import path from 'node:path';
import { builderFile, recordedWorktree } from './runs.mjs';
import { parseKey } from './cards.mjs';
import { builderRepo } from './worktree.mjs';
import { gitAsync } from './git.mjs';
import { replaceJSON } from './files.mjs';

const fileOf = async (site, key, ext) => path.join(path.dirname(await builderFile(site, key)), `${parseKey(key).id}.${ext}`);

// The messages of the commits on the card's recorded worktree's branch beyond its base, local and origin's, trimmed;
// none without a worktree. A rebase keeps them; a reset that commits again, or a reworded commit, changes them.
async function branchMessages(site, key) {
  const tree = await recordedWorktree(site, key);
  if (!tree?.path) return [];
  const { base, lands } = builderRepo(site, { repo: tree.repo, dir: tree.path, id: parseKey(key).id });
  const refs = [`refs/heads/${base}`, `refs/heads/${lands.branch}`, `refs/remotes/origin/${base}`];
  const there = await Promise.all(refs.map((ref) => gitAsync(tree.path, 'rev-parse', '--verify', '--quiet', ref)));
  const { out } = await gitAsync(tree.path, 'log', '--format=%B%x00', 'HEAD', '--not', ...refs.filter((_, i) => there[i].ok));
  return out.split('\0').map((m) => m.trim()).filter(Boolean);
}

export async function keepPRBody(site, key, body) {
  const file = await fileOf(site, key, 'pr-body.md');
  // Read before either file is written, so the body is never beside an earlier one's commits while git runs.
  const messages = await branchMessages(site, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  await replaceJSON(await fileOf(site, key, 'pr-body.commits.json'), messages, { told: false });
}

// → the kept body while each commit it was kept with is still on the branch, by its message (commits added since keep
// it), else null; null when none waits.
export async function keptPRBody(site, key) {
  const body = await fs.readFile(await fileOf(site, key, 'pr-body.md'), 'utf8').catch(() => null);
  if (body === null) return null;
  const kept = JSON.parse(await fs.readFile(await fileOf(site, key, 'pr-body.commits.json'), 'utf8').catch(() => '[]'));
  const now = new Set(await branchMessages(site, key));
  return kept.every((m) => now.has(m)) ? body : null;
}

export async function dropPRBody(site, key) {
  for (const ext of ['pr-body.md', 'pr-body.commits.json']) await fs.rm(await fileOf(site, key, ext), { force: true });
}
