// The board commands over a PR's comments (pr-comments.mjs): `pr`, `pr comment`, `pr reply`, `pr skip`, `pr fixed` and
// `pr rereview`. pr-comments.mjs loads when one runs, as commands.mjs loads the store.
import { UsageError } from './command-flags.mjs';

const prComments = async (name, ...args) => (await import('./pr-comments.mjs'))[name](...args);

export const PR_COMMANDS = {
  pr: [['file/id'], [], async (site, [key]) => ({ lines: (await prComments('prReport', site, key)).map((r) => JSON.stringify(r)) })],
  'pr comment': [['pr'], ['body', 'answers'], (site, [pr], f) => {
    if (f.body === undefined) throw new UsageError('pr comment needs --body "<what Claude says>"');
    return prComments('postPR', site, pr, { body: f.body, answers: f.answers });
  }],
  'pr reply': [['pr', 'comment-id'], ['body'], (site, [pr, replyTo], f) => {
    if (f.body === undefined) throw new UsageError('pr reply needs --body "<what Claude says>"');
    return prComments('postPR', site, pr, { replyTo, body: f.body });
  }],
  'pr skip': [['file/id', 'comment-id'], ['why'], (site, [key, id], f) => {
    if (f.why === undefined) throw new UsageError('pr skip needs --why "<why the comment needs no answer>"');
    return prComments('skipPRComment', site, key, id, f.why);
  }],
  'pr fixed': [['file/id', 'comment-id'], ['verb', 'commit'], (site, [key, id], f) => {
    if (f.verb === undefined || f.commit === undefined) throw new UsageError('pr fixed needs --verb removed|fixed|added and --commit <sha>');
    return prComments('fixPRComment', site, key, id, { verb: f.verb, commit: f.commit });
  }],
  'pr rereview': [['file/id'], [], (site, [key]) => prComments('askRereview', site, key)],
};
