// What auto merge (hub/auto-merge.mjs) was refused on a card's PRs, stored as item.pr_refused [{repo, pr, head, why:
// 'merge' | 'update', said, state?, read?, base?, onto?, at}], one of each why for each PR: head is the PR's when it was
// refused, and state the merge state it lasts for, none for one that lasts as long as the head. A refused merge has
// read, GitHub's time of the PR's last change as the hub had it, and a refused update base, the tip of the branch onto it was
// to bring in. pr-waits.mjs prStateWaits opens a wait on each.
import { loadToChange } from './cards.mjs';
import { editItem } from './edit-item.mjs';

const sameKind = (a, b) => a.repo === b.repo && a.pr === b.pr && a.why === b.why;

// The refusal of why the item keeps for the PR {repo, pr} at head, or undefined.
/** @param {any} item @param {{repo: string, pr: number, head: string, why: 'merge' | 'update'}} of */
export const refusalAt = (item, of) => item.pr_refused?.find((r) => sameKind(r, of) && r.head === of.head);

// Keeps a refusal on card key. One like the last, on the same head and for the same reason, keeps its time, so a refusal
// the orchestrator has seen to opens no second wait.
/** @param {string} site @param {string} key @param {any} refusal */
export async function keepRefusal(site, key, refusal) {
  const same = (item) => { const last = refusalAt(item, refusal); return last?.said === refusal.said ? last : null; };
  const last = same((await loadToChange(site, key)).item);
  if (last && last.read === refusal.read && last.base === refusal.base) return;
  await editItem(site, key, (item) => {
    const at = same(item)?.at ?? new Date().toISOString();
    item.pr_refused = [...(item.pr_refused ?? []).filter((r) => !sameKind(r, refusal)), { ...refusal, at }];
  });
}
