// docs/adr/2026-12-24-1140-what-a-task-needs-from-the-owner-reads-in-a-few-words.md
// The few words for what a task needs from the owner, which its action's label, Next, the Needs you line, the page
// title and a screen reader all read.
import { PICK_URL } from './prototype-rounds.mjs';

export const OWNER_WORDS = {
  script: 'Review script',
  steps: 'Run steps, then merge',
  merge: 'Merge',
  start: 'Start',
  done: 'Done',
  reviewer: 'Add reviewer',
  merging: 'Merging',
  ciWait: 'Waiting for CI',
  approvedCiWait: 'Approved, waiting for CI',
};

const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const reviewOne = (n, word) => `Review ${n === 1 ? word : counted(n, word)}`;

// What open, a topic's open questions (domain.mjs ownerQuestion views), asks of the owner: the prototypes to look at, one
// per option other than today's design, then the other questions.
export function reviewWords(open) {
  const picks = open.filter((q) => PICK_URL.test(q.url || ''));
  const others = open.length - picks.length;
  if (!picks.length) return reviewOne(others, 'question');
  const prototypes = picks.reduce((n, q) => n + Math.max(1, (q.options || []).filter((o) => !o.existing).length), 0);
  return [reviewOne(prototypes,'prototype'), others && counted(others, 'question')].filter(Boolean).join(', ');
}
