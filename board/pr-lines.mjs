// The status lines of a task's PRs that are no fault, part of hub-lines.mjs's table: a PR found, marked ready or rebased,
// and a big build's split into a stack and that stack's way in
// ([A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)).
const BUILD = 'Implementation requested', MOVE = 'move', DONE = 'Marked done';
const PR = { type: 'pr', project: 'owner/a-long-repo-name', id: 100000 };
const PART = { pr: PR, n: 20, of: 20 };
const counted = (n) => Number(n).toLocaleString('en-US');

export const prLines = (say) => ({
  'rebase-requested': { tone: 'orange', mark: BUILD, text: ({ pr, base }) => `Rebase requested: PR ${pr} conflicts with ${base}`, longest: { pr: PR } },
  'pr-found': { tone: 'blue', mark: MOVE, text: ({ pr, branch }) => say(`Found PR ${pr} on branch `, branch), longest: { pr: PR } },
  'ci-passed': { tone: 'green', mark: DONE, text: ({ pr }) => `CI passed, so PR ${pr} is marked ready for review`, longest: { pr: PR } },
  // split-build.mjs: lines is the build's count (change-size.mjs), over the hub's limit.
  'split-started': { tone: 'orange', mark: BUILD, text: ({ lines, limit }) => `The build is ${counted(lines)} lines, over ${counted(limit)}, so an agent splits it into PRs`, longest: { lines: 1_000_000, limit: 20_000 } },
  'split-whole': { tone: 'blue', mark: MOVE, text: ({ lines, why }) => say(`Kept as one PR of ${counted(lines)} lines: `, why), longest: { lines: 1_000_000 } },
  'stack-opened': { tone: 'blue', mark: MOVE, text: ({ count }) => `Opened ${count} draft PRs, each built on the one before; they merge in that order`, longest: { count: 20 } },
  // stack-tend.mjs
  'stack-merged': { tone: 'purple', mark: DONE, text: ({ pr, n, of }) => `Merged PR ${pr}, ${n} of ${of}`, longest: PART },
  'stack-conflict': { tone: 'orange', mark: BUILD, text: ({ pr, onto }) => say(`PR ${pr} conflicts with `, onto, ', so its builder merges it in'), longest: { pr: PR } },
  'stack-unapproved': { tone: 'blue', mark: MOVE, text: ({ pr }) => `PR ${pr} waits for approval again: GitHub dropped it as the board brought the PR up to date`, longest: { pr: PR } },
  'stack-missed': { tone: 'blue', mark: MOVE, text: ({ pr, onto, base }) => say(`PR ${pr} merged into `, onto, `, not ${base}, which lacks its change, so this task waits for your Done`), longest: { pr: PR, base: 'main' } },
  'stack-tap-ended': { tone: 'blue', mark: MOVE, text: ({ pr }) => `PR ${pr} changed since your Merge, so the PRs left wait for your next one`, longest: { pr: PR } },
});
