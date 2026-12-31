// The board commands over a PR's comments (pr-comments.mjs) and its description (pr-body.mjs), whose modules load when
// one runs.
import { UsageError } from './command-flags.mjs';
import { KEY, on, oneOf, path, value, words } from './command-record.mjs';
import { LINE_WORDS } from './line-length.mjs';

const prComments = async (name, ...args) => (await import('./pr-comments.mjs'))[name](...args);

/** @type {import('./command-record.mjs').Arg} */
const PR = { ...value("the PR: a number in the board's repo or owner/repo#<n>"), name: 'pr' };
/** @type {import('./command-record.mjs').Arg} */
const COMMENT = { ...value("the comment's id"), name: 'comment', label: 'comment-id' };

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const PR_COMMANDS = {
  pr: {
    says: "Prints one JSON line per PR on the task, in its order: the PR's repo, state, checks and every comment and review on it (events), Claude's own left out.",
    more: "Reads as the board's github-login.",
    args: [KEY],
    read: true,
    run: async (site, [key]) => ({ lines: (await prComments('prReport', site, key)).map((r) => JSON.stringify(r)) }),
  },
  'pr comment': {
    says: "Posts Claude's words on a PR through gh, as the board's github-login, signed and marked as Claude's own; prints the post's url. Refuses words that already carry the signature or marker, and words back to a comment naming no kickflip: with answers, each it names must; without, one waiting on that PR must.",
    more: "With no github-login it posts as gh's account. The words end with a blank line, the signature, a blank line and <!-- claude-bridge -->, the marker pr reads as Claude's own.",
    args: [PR],
    flags: {
      body: words('what Claude says, markdown', { required: true, to: 'outside' }),
      answers: value('the waiting comments and reviews it answers, "<id>,<id>", which it clears; refused for one not waiting', { value: '<id,…>', more: 'The refusal comes before anything posts.' }),
    },
    run: (site, [pr], f) => {
      if (f.body === undefined) throw new UsageError('pr comment needs --body "<what Claude says>"');
      return prComments('postPR', site, pr, { body: f.body, answers: f.answers });
    },
  },
  'pr reply': {
    says: "Replies in a review comment's thread on a PR, as pr comment posts, and clears that waiting inline comment and the replies in its thread, a review's one at a time. Refused unless a comment waiting in that thread names kickflip. Prints the post's url.",
    more: 'The review itself clears with its last inline comment.',
    args: [PR, COMMENT],
    flags: { body: words('what Claude says, markdown', { required: true, to: 'outside' }) },
    run: (site, [pr, replyTo], f) => {
      if (f.body === undefined) throw new UsageError('pr reply needs --body "<what Claude says>"');
      return prComments('postPR', site, pr, { replyTo, body: f.body });
    },
  },
  'pr body': {
    says: "Replaces a PR's description, the only way to edit one. Refuses a blank body, a PR it can't read, and one under half the current length unless force; saves the old body and prints its path; keeps the old body's footer.",
    more: 'The old body is saved under the task\'s data/pr-bodies; the footer is its "🤖 Generated with" line.',
    args: [PR],
    flags: {
      file: path('the whole new description, markdown', { required: true, value: '<md>' }),
      force: on('take a body under half the current length'),
    },
    run: async (site, [pr], f) => (await import('./pr-body.mjs')).replacePRBody(site, pr, f),
  },
  'pr fixed': {
    says: "Posts \"🛹 <verb> in <commit>\" on a waiting PR comment, anyone's, that a pushed commit fixed, where it was written, and clears its wait. A review's inline comment takes it in its thread, by its own id. No other words. Refuses a verb other than removed, fixed or added and a commit not on the PR's branch.",
    more: "The commit is linked. The review's id serves when one inline comment is left. In the PR's conversation the verb links the comment.",
    args: [KEY, COMMENT],
    flags: {
      verb: oneOf(['removed', 'fixed', 'added'], 'what the commit did for the comment', { required: true }),
      commit: value("the commit's sha, on the PR's branch", { required: true, value: '<sha>' }),
    },
    run: (site, [key, id], f) => {
      if (f.verb === undefined || f.commit === undefined) throw new UsageError('pr fixed needs --verb removed|fixed|added and --commit <sha>');
      return prComments('fixPRComment', site, key, id, { verb: f.verb, commit: f.commit });
    },
  },
  'pr rereview': {
    says: 'Asks the newest approver of each PR on the task that changed after its approval to look again, in a fixed line naming the head commit, once per head: a PR already asked at its head is skipped. Refused when none is left to ask.',
    args: [KEY],
    run: (site, [key]) => prComments('askRereview', site, key),
  },
  'pr skip': {
    says: 'Clears a waiting PR comment handled with no words back (a question for the owner, or nothing; a pushed fix is pr fixed), with a thread line saying what was done.',
    more: "A review's inline comment goes by its own id; the review's id clears it whole.",
    args: [KEY, COMMENT],
    flags: { why: value(`what you did, or why it needs nothing, ${LINE_WORDS}`, { required: true, value: '<text>' }) },
    run: (site, [key, id], f) => {
      if (f.why === undefined) throw new UsageError('pr skip needs --why "<why the comment needs no answer>"');
      return prComments('skipPRComment', site, key, id, f.why);
    },
  },
};
