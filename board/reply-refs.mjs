// docs/adr/2026-12-04-2350-a-slack-reply-draws-only-on-its-own-task.md
// The checks on a reply bound outside the board (asks.mjs writeReply): it draws only on its own task, and one bound for
// Slack needs Slack on ([Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md)).
import { SLACK_OFF, slackOn } from '../hub/slack.mjs';
import { boardConfig } from './files.mjs';
import { prKeyOf } from '../shared/card-prs.mjs';
import { refsIn } from './cites.mjs';
import { fail } from './checks.mjs';
import { settingsOf } from './settings.mjs';
import { boardTasks, threadWords } from './cards.mjs';

export function refuseSlackOff(eventId, source) {
  if (source === 'slack' && !slackOn()) fail(`${SLACK_OFF}, so a reply to "${eventId}" can't post to its Slack thread: handle it, then mark it with reply ${eventId} --no-reply`);
}

// Refuses md, bound for card key's Slack thread or Linear issue (where), when it names a PR or ticket that isn't the
// card's: its ticket, its PRs, or one its ask or thread names. allowRefs, reply --allow-ref's values, each keep one more.
export async function refuseOtherRefs(site, key, md, allowRefs, where) {
  const { tasks } = await boardTasks(site);
  const own = tasks.find((t) => t.key === key);
  const { tickets } = settingsOf(await boardConfig(site));
  const teams = [...new Set([tickets?.source === 'linear' ? tickets.team : null,
    ...tasks.map((t) => /^([A-Z][A-Z\d]*)-\d+$/.exec(t.ticket || '')?.[1])].filter(Boolean))];
  const read = (words, repo = own.repo) => refsIn(words, { repo, teams });
  const refsOfTask = (t) => [...read(t.ticket || '', t.repo).map((r) => r.id), ...t.prs.map((p) => prKeyOf(p).toLowerCase())];
  const allowed = allowRefs.map((value) => {
    const said = /^\d+$/.test(value.trim()) ? `#${value.trim()}` : value.trim();
    const [ref, ...more] = read(said);
    if (!ref || more.length || ref.said !== said) fail(`--allow-ref takes a PR or ticket the reply names, such as '#12', owner/repo#12 or its URL, not "${value}"`);
    return ref.id;
  });
  const owned = [...refsOfTask(own), ...(await threadWords(site, key)).flatMap((words) => read(words).map((r) => r.id))];
  const kept = new Set([...owned, ...allowed]);
  // A #n names no repo, so any of the card's own refs with that number covers it.
  const numbers = new Set(owned.map((id) => Number(id.split('#')[1])));
  const others = new Map(read(md).filter((r) => !kept.has(r.id) && !numbers.has(r.number)).map((r) => [r.id, r]));
  if (!others.size) return;
  const each = [...others.values()].map((r) => {
    const holders = tasks.filter((t) => refsOfTask(t).includes(r.id)).map((t) => `${t.key}'s`);
    return `${r.said} is ${holders.length ? holders.join(' and ') : "not this task's"}`;
  });
  const them = others.size > 1 ? 'them' : 'it';
  fail(`the reply posts to ${key}'s ${where}, so it draws only on that task: ${each.join('; ')}. Leave ${them} out, or keep ${them} with ${[...others.values()].map((r) => `--allow-ref '${r.said}'`).join(' ')}`);
}
