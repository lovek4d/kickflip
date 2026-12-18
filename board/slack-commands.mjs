// The board commands that queue or settle the orchestrator's words in Slack (slack-store.mjs, slack-post.mjs): `slack
// thread`, `slack answer`, `slack skip`, `slack say`, `slack link` and `slack post`. Their module loads when one runs.
import { UsageError } from './command-flags.mjs';

const needSite = (site, name) => {
  if (!site) throw new UsageError(`${name} needs --site <route>`);
  return site;
};
const slackStore = () => import('./slack-store.mjs');

export const SLACK_COMMANDS = {
  'slack thread': [['eventId'], [], async (site, [id]) => (await slackStore()).slackThread(needSite(site, 'slack thread'), id)],
  'slack answer': [['eventId'], ['text'], async (site, [id], f) => (await slackStore()).slackAnswer(needSite(site, 'slack answer'), id, f.text)],
  'slack skip': [['eventId'], [], async (site, [id]) => (await slackStore()).slackSkip(needSite(site, 'slack skip'), id)],
  'slack say': [['reviewer'], ['text'], async (site, [name], f) => (await slackStore()).slackSay(needSite(site, 'slack say'), name, f.text)],
  'slack post': [['file/id', 'thread'], ['text'], async (site, [key, link], f) => (await import('./slack-post.mjs')).slackPost(needSite(site, 'slack post'), key, link, f.text)],
  'slack link': [['pr'], ['to'], async (site, [pr], f) => {
    if (f.to === undefined) throw new UsageError('slack link needs --to <reviewer>');
    return (await slackStore()).slackLink(needSite(site, 'slack link'), pr, f.to);
  }],
};
