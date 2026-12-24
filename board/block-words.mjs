// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md
// The one block check: what blocks built card it as words after "blocked": "by the owner", "by #53, #54" and "until
// <condition>", joined with "and", or '' when nothing does (it.blocked). Every transition a block holds reads it: the
// pull, a build's start, restart and resume, the PR opening and leaving draft, review links, the Merge and the land.
import { spoken, withRefs } from '../shared/refs.mjs';

// The same for a line or the page, another board's task placed as its ref (shared/refs.mjs Said).
export function blockSaid(it) {
  const refs = (it.blockedBy ?? []).flatMap((d) => d.task ?? []);
  const deps = (it.blockedBy ?? []).map((d) => (d.task ? `{ref${refs.indexOf(d.task) + 1}}` : d.ref));
  return withRefs([it.ownerBlock && 'by the owner', deps.length && `by ${deps.join(', ')}`, it.blockedUntil && `until ${it.blockedUntil}`].filter(Boolean).join(' and '), refs);
}
export const blockWordsOf = (it) => spoken(blockSaid(it));
