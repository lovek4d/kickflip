// A card's PR in its board's repo, read from its item file.
import { loadItem } from './cards.mjs';
import { boardRepoOf } from './settings.mjs';
import { cardPRs, prRefOf } from '../shared/card-prs.mjs';

// The ref of card key's PR number pr, in the repo the card holds it in, for a line that names it.
export async function cardPRRef(site, key, pr) {
  const { itemFile, item } = await loadItem(site, key);
  const repo = boardRepoOf(site, itemFile);
  return prRefOf(cardPRs(item, repo).find((p) => p.number === pr) ?? { number: pr }, repo);
}

// The number of the card's PR in its board's repo, which a finish pushes to instead of opening one, or null.
export async function cardPR(site, key) {
  const { itemFile, item } = await loadItem(site, key);
  const repo = boardRepoOf(site, itemFile);
  return cardPRs(item, repo).find((p) => p.repo === repo)?.number ?? null;
}
