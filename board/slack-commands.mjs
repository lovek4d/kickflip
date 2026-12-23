// The board commands over Slack: the hub's Slack identity (../hub/slack.mjs), the sends it owes (../hub/slack-out.mjs)
// and the orchestrator's words there (slack-store.mjs, slack-post.mjs), whose modules load when one runs.
import { readSlack, setSlack, signOffLine } from '../hub/slack.mjs';
import { BoardError } from './checks.mjs';
import { UsageError, refsGiven } from './command-flags.mjs';
import { KEY, REF, path, value, words } from './command-record.mjs';

const slackStore = () => import('./slack-store.mjs');

/** @type {import('./command-record.mjs').Arg} */
const EVENT = { ...value("the slack-question's event id"), name: 'event', label: 'eventId' };
const POSTED = { required: true, to: /** @type {const} */ ('outside') };

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const SLACK_COMMANDS = {
  slack: {
    says: "Prints the hub's Slack identity as JSON.",
    more: "Imports slack-bridge's config once.",
    read: true,
    noStore: true,
    run: () => ({ lines: [JSON.stringify(readSlack())] }),
  },
  'slack signature': {
    says: "Prints the sign-off line that ends each Slack message of Claude's words.",
    more: 'It reads "_- written by Claude <model> :<emoji>:_": the Orchestrators model and Hub › Slack\'s emoji (:skateboard: by default). A digest or PR link has none.',
    read: true,
    noStore: true,
    run: () => ({ lines: [signOffLine()] }),
  },
  'slack set': {
    says: "Sets the hub's Slack identity.",
    more: 'It is kept in ~/.claude/kickflip/slack.json.',
    flags: {
      'self-dm': value("the owner's self-DM channel, D…", { value: '<D…>' }),
      user: value("the owner's Slack user, U…", { value: '<U…>' }),
      domain: value("the workspace's domain"),
      timezone: value('Area/City'),
    },
    run: async (site, _, f) => {
      const fields = { 'self-dm': 'self_dm', user: 'owner_slack_user', domain: 'slack_domain', timezone: 'timezone' };
      try { return { lines: [JSON.stringify(await setSlack(Object.fromEntries(Object.entries(f).map(([k, v]) => [fields[k], v]))))] }; }
      catch (e) { throw new BoardError(e.message); }
    },
  },
  'slack owed': {
    says: 'Prints every Slack send the hub owes, one JSON line each, with the text exactly as it posts.',
    more: "Any sign-off is included. Each is as the hub's next call to Claude's Slack connector takes it: {id, what, channel, thread_ts? | thread_of?, text} or {id, what, react: {channel, ts, name}}. Hub-wide; no session posts them.",
    read: true,
    run: async () => {
      const { slackOwed, sendShape } = await import('../hub/slack-out.mjs');
      const { sends, failed } = await slackOwed();
      return { lines: [...sends.map((x) => JSON.stringify(sendShape(x))), ...failed.map((why) => `failed: ${why}`)] };
    },
  },
  'slack sent': {
    says: "Records one of slack owed's sends as posted, so it never goes twice.",
    args: [{ ...value("the send's id"), name: 'id' }],
    flags: {
      channel: value('the channel it posted in', { required: true, value: '<C…>' }),
      ts: value('its ts', { required: true, value: '<ts>' }),
      'thread-ts': value("its thread's ts", { value: '<ts>' }),
    },
    run: async (site, [id], f) => {
      if (!f.channel || !f.ts) throw new UsageError('slack sent needs --channel <id> --ts <ts>');
      const { recordSent } = await import('../hub/slack-out.mjs');
      try { return { lines: [`recorded ${await recordSent(id, { channel: f.channel, ts: f.ts, ...(f['thread-ts'] ? { thread_ts: f['thread-ts'] } : {}) })}`] }; }
      catch (e) { throw new BoardError(e.message); }
    },
  },
  'slack thread': {
    says: "Prints what the hub heard in a slack-question event's day thread, one message a line; on a message that expects no reply, ends the wait on it.",
    more: "Each line is named you or the reviewer; → marks the event's message.",
    args: [EVENT],
    needsSite: true,
    run: async (site, [id]) => (await slackStore()).slackThread(site, id),
  },
  'slack answer': {
    says: "Queues an answer for the hub to post, signed off, in that Slack thread, ending the wait on it. Refuses a message, anyone's, that names no kickflip.",
    more: "It posts on the hub's next Slack call.",
    args: [EVENT],
    flags: { text: words('the answer, 250 characters at most', POSTED) },
    needsSite: true,
    run: async (site, [id], f) => (await slackStore()).slackAnswer(site, id, f.text),
  },
  'slack skip': {
    says: 'Ends the wait on a slack-question that needs no answer, such as a thanks, posting nothing; or drops a stuck send so it never posts.',
    args: [{ ...EVENT, says: "the slack-question's event id, or a send's id from slack owed" }],
    needsSite: true,
    run: async (site, [id]) => (await slackStore()).slackSkip(site, id),
  },
  'slack say': {
    says: "Queues words, signed off, for a reviewer: in their day thread once it is open, else their DM. Only on the owner's explicit ask.",
    more: "They post on the hub's next Slack call.",
    args: [{ ...value("the reviewer's name"), name: 'reviewer' }],
    flags: { text: words('the words, 250 characters at most', POSTED) },
    needsSite: true,
    run: async (site, [name], f) => (await slackStore()).slackSay(site, name, f.text),
  },
  'slack post': {
    says: 'Queues words, signed off, for a Slack thread the owner linked on the task (or the one it was filed from); posts through the hub, never the Slack connector. Its task line comes once Slack has it.',
    more: "The link counts only in the owner's own words on the task; any other thread is refused by name. The line links the post.",
    args: [{ ...KEY, says: 'the task, <file>/<id>', name: 'task' }, { ...value("the thread's Slack permalink, or a link to a reply in it"), name: 'thread' }],
    flags: { text: words('the words, 250 characters at most', POSTED) },
    needsSite: true,
    run: async (site, [key, link], f) => (await import('./slack-post.mjs')).slackPost(site, key, link, f.text),
  },
  'slack link': {
    says: "Queues a PR's link message for a reviewer and records it as the PR's link, so the board sends no second.",
    more: "The message is the one PR layout: ticket, title linking the PR, +N/-M · K files · risk, age. It goes where slack say's words go.",
    args: [{ ...value("the PR: owner/repo#<n>, its URL or a number in the board's repo"), name: 'pr' }],
    flags: { to: value("the reviewer's name or Slack user", { required: true, value: '<reviewer>' }) },
    needsSite: true,
    run: async (site, [pr], f) => {
      if (f.to === undefined) throw new UsageError('slack link needs --to <reviewer>');
      return (await slackStore()).slackLink(site, pr, f.to);
    },
  },
  'slack task': {
    says: 'Files a request for work in a Slack thread as a new backlog task in an item file, its first thread line the Slack message; ends the wait on the message.',
    more: "It waits there for the owner's review, never ready. The first line is by the message's writer. Needs --notes or --notes-from.",
    args: [EVENT, { ...value('the item file, <file>'), name: 'file' }],
    flags: {
      title: words('its title', { required: true }),
      notes: words('its notes'),
      'notes-from': path('a draft of its notes', { value: '<draft.md>' }),
      ref: REF,
    },
    needsSite: true,
    run: async (site, [id, file], f) => {
      if (f.notes !== undefined && f['notes-from'] !== undefined) throw new UsageError('pass --notes or --notes-from, not both');
      return (await slackStore()).slackTask(site, id, file, { title: f.title, notes: f.notes, notesFrom: f['notes-from'], refs: refsGiven(f) });
    },
  },
};
