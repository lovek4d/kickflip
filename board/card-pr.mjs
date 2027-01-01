// A card's PRs: put on and taken off its item, and the one in its board's repo, read from its item file.
import { readItem } from './done-archive.mjs';
import { boardRepoOf } from './settings.mjs';
import { cardPRs, parsePRRef, prRefOf, storedPRs } from '../shared/card-prs.mjs';
import { fail } from './checks.mjs';

// docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md: each --pr adds a PR, owner/repo#n or a bare number in the
// board's repo (repo), to the card's list; one it already holds stays as it is.
export function addPRs(item, refs, repo) {
  const added = [].concat(refs).map((ref) => parsePRRef(ref) || fail(`--pr takes a PR number or owner/repo#<n>, not "${ref}"`));
  const same = (a, b) => a.number === b.number && (a.repo || repo || null) === (b.repo || repo || null);
  const list = storedPRs(item);
  for (const p of added) if (!list.some((q) => same(q, p))) list.push(p);
  item.prs = list;
}

// item set --unpr: takes the PR ref names (n or #n in the board's repo, or owner/repo#n) off card key's item, a PR the
// hub found on its branch for the wrong task; one the card doesn't hold is refused. → the PR as stored.
export function dropPR(key, item, ref, repo) {
  const p = parsePRRef(String(ref).replace(/^#/, '')) || fail(`--unpr takes a PR number or owner/repo#<n>, not "${ref}"`);
  const same = (q) => q.number === p.number && (q.repo || repo || null) === (p.repo || repo || null);
  if (!storedPRs(item).some(same)) fail(`${key} holds no PR #${p.number}`);
  item.prs = storedPRs(item).filter((q) => !same(q));
  return p;
}

// The ref of card key's PR number pr, in repo, else in the repo the card holds it in, for a line that names it.
/** @param {string} site @param {string} key @param {number} pr @param {string} [repo] */
export async function cardPRRef(site, key, pr, repo) {
  if (repo) return prRefOf({ repo, number: pr });
  const { itemFile, item } = await readItem(site, key);
  const own = boardRepoOf(site, itemFile);
  return prRefOf(cardPRs(item, own).find((p) => p.number === pr) ?? { number: pr }, own);
}

// The number of the card's unmerged PR in its board's repo, which a finish pushes to instead of opening one, or null. Of a
// stack it is the last one, whose branch is the build's own.
export async function cardPR(site, key) {
  const { itemFile, item } = await readItem(site, key);
  const repo = boardRepoOf(site, itemFile);
  const open = cardPRs(item, repo).filter((p) => p.repo === repo && !p.merged_at);
  return (open.find((p) => p.stacked && p.stacked.n === p.stacked.of) ?? open[0])?.number ?? null;
}
