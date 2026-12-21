// A card's PR in its board's repo, read from its item file.
import { loadItem } from './cards.mjs';
import { boardRepoOf } from './settings.mjs';
import { cardPRs, parsePRRef, prRefOf, storedPRs } from '../shared/card-prs.mjs';
import { fail } from './checks.mjs';

// item set --unpr: takes the PR ref names (n or #n in the board's repo, or owner/repo#n) off card key's item, a PR the
// hub found on its branch for the wrong task; one the card doesn't hold is refused. → the PR as stored.
export function dropPR(key, item, ref, repo) {
  const p = parsePRRef(String(ref).replace(/^#/, '')) || fail(`--unpr takes a PR number or owner/repo#<n>, not "${ref}"`);
  const same = (q) => q.number === p.number && (q.repo || repo || null) === (p.repo || repo || null);
  if (!storedPRs(item).some(same)) fail(`${key} holds no PR #${p.number}`);
  item.prs = storedPRs(item).filter((q) => !same(q));
  return p;
}

// The ref of card key's PR number pr, in the repo the card holds it in, for a line that names it.
export async function cardPRRef(site, key, pr) {
  const { itemFile, item } = await loadItem(site, key);
  const repo = boardRepoOf(site, itemFile);
  return prRefOf(cardPRs(item, repo).find((p) => p.number === pr) ?? { number: pr }, repo);
}

// The number of the card's unmerged PR in its board's repo, which a finish pushes to instead of opening one, or null.
export async function cardPR(site, key) {
  const { itemFile, item } = await loadItem(site, key);
  const repo = boardRepoOf(site, itemFile);
  return cardPRs(item, repo).find((p) => p.repo === repo && !p.merged_at)?.number ?? null;
}
