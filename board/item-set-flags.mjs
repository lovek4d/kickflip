// item set's flags, which commands.mjs runs. The words each flag of item set adds to the line it prints; null for a flag that only shapes another (--text is the
// message of --from-ask). Every flag item set takes is named here, so none is accepted and left unreported.
export const ITEM_SET_SAYS = {
  done: () => 'done',
  status: null, 'clear-status': null,
  next: (f) => (f.next.trim() ? 'next line set' : 'next line cleared'),
  'clear-next': () => 'next line cleared',
  pr: (f) => `PR #${f.pr}`,
  unpr: (f) => `PR #${String(f.unpr).replace(/^#/, '')} taken off`,
  pushed: (f) => `pushed ${f.pushed}`,
  base: (f) => (f.base ? `base ${f.base}` : "base cleared, the board's"),
  'gh-since': (f) => `GitHub read to ${f['gh-since']}`,
  'from-ask': (f) => `from task ${f['from-ask']}`,
  phase: (f) => f.phase,
  state: (f) => `state ${f.state}`,
  blocked: () => 'blocked',
  unblocked: () => 'unblocked',
  'notes-file': null, plan: null,
  'blocked-by': (f) => (f['blocked-by'] ? `blocked by ${f['blocked-by']}` : 'blocked by cleared'),
  'blocked-until': (f) => (f['blocked-until'] ? `blocked until ${f['blocked-until']}` : 'blocked until cleared'),
  'block-reason': (f) => (f['block-reason'] ? 'block reason set' : 'block reason cleared'),
  parent: (f) => (f.parent ? `parent ${f.parent}` : 'parent cleared'),
  related: (f) => (f.related ? `related to ${f.related.split(',').join(', ')}` : 'related cleared'),
  relate: (f) => `related to ${f.relate.split(',').join(', ')} added`,
  unrelate: (f) => `unrelated from ${f.unrelate.split(',').join(', ')}`,
  tag: (f) => `tagged ${f.tag.split(',').map((t) => t.trim()).join(', ')}`,
  untag: (f) => `untagged ${f.untag.split(',').map((t) => t.trim()).join(', ')}`,
  reviewer: (f) => `reviewer ${f.reviewer.split(',').map((r) => r.trim()).join(', ')} added`,
  unreviewer: (f) => `reviewer ${f.unreviewer.split(',').map((r) => r.trim()).join(', ')} removed`,
  install: () => 'install published',
  'install-sha': null, 'install-label': null,
  'clear-install': () => 'install cleared',
  title: () => 'renamed',
  size: (f) => `size ${f.size}`,
  model: (f) => `model ${f.model}`,
  ticket: (f) => `ticket ${f.ticket}`,
  'new-ticket': () => 'ticket made',
  text: null,
  'owner-step': (f) => `owner step ${f['owner-step'].trim()}`,
  check: (f) => (f.check.trim() ? `check ${f.check.trim().split(/\s+/).join(' ')}` : 'check removed'),
  'reply-on': null,
  ref: null,
  working: (f) => (f.working.trim() ? `working: ${f.working.trim()}` : 'working cleared'),
};
export const ITEM_SET_FLAGS = ['done', 'status', 'clear-status', 'next', 'clear-next', '...pr', 'unpr', 'pushed', 'base', 'gh-since', 'from-ask', 'phase', 'state', 'blocked', 'unblocked', 'notes-file', 'plan', 'blocked-by', 'blocked-until', 'block-reason', 'parent', 'related', 'relate', 'unrelate', 'tag', 'untag', 'reviewer', 'unreviewer', 'install', 'install-sha', 'install-label', 'clear-install', 'title', 'size', 'model', 'ticket', 'new-ticket', 'text', 'owner-step', 'check', 'reply-on', 'working', '...ref'];
const unsaid = ITEM_SET_FLAGS.map((flag) => flag.replace('...', '')).filter((flag) => !(flag in ITEM_SET_SAYS));
if (unsaid.length) throw new Error(`item set takes ${unsaid.map((flag) => `--${flag}`).join(', ')} but ITEM_SET_SAYS does not name it`);

export function itemChanges(f) {
  return Object.entries(ITEM_SET_SAYS).filter(([flag, says]) => says && f[flag] !== undefined && f[flag] !== false).map(([, says]) => says(f)).filter(Boolean).join(', ');
}
