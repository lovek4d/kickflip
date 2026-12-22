// The board server's overnight triage: when it goes out, the task it files for its night, and what an unanswered one
// holds back (docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md).
import path from 'node:path';
import { inNight, localDay, nightAt, settingsOf as scheduleOf } from '../hub/schedule.mjs';
import { overnightOn } from '../hub/overnight.mjs';
import { triageOf } from './domain.mjs';
import { eventId, readEvents, readJSON, replaceJSON, writeJSON } from './files.mjs';
import { fileAsk } from './asks.mjs';
import { loadItem } from './cards.mjs';
import { cardQuestions, resolveQuestion } from './questions.mjs';
import { descriptionDue } from './settings.mjs';

// docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md
// A night's triage run on top of the last night's still-open triage task: the task takes the new night's title, and
// each of its open questions resolves as replaced by this night's triage, which asks again whatever still stands.
// → the ids it resolved
export async function rerunTriageTask(site, key, title, date) {
  const { source, itemFile, item } = await loadItem(site, key);
  item.title = title;
  await writeJSON(source.file, itemFile);
  const open = (await cardQuestions(site, key)).asked.filter((q) => q.state === 'open').map((q) => q.id);
  for (const id of open) await resolveQuestion(site, id, `Replaced by the overnight triage of ${date}`, { skipAnswered: true });
  return open;
}

// The server's triage, over its site (here), the host's home, its clock, its call log, its event append and its read
// of an event's reply. triageNightly turns the triage on at all
// ([A test board runs no overnight triage unless it opts in](../docs/adr/2026-12-17-0430-a-test-board-runs-no-overnight-triage-unless-it-opts-in.md)).
export function overnightTriage({ here, home, now, logCall, appendEvents, withReply, triageNightly }) {
  const data = path.join(here, 'data');
  const hubSettings = () => readJSON(path.join(home, '.claude', 'kickflip', 'settings.json'), {});
  // The night an overnight triage would go out now: the host day the night began (../hub/schedule.mjs nightAt), else
  // null. settings.json is read each time, as the owner edits it.
  const hubSchedule = async () => scheduleOf(await hubSettings());
  async function triageNight() {
    const night = nightAt(now(), await hubSchedule());
    return night && localDay(night);
  }

  // data/triaged.json {seen}: what the last triage saw (domain.mjs triageOf), kept current until that triage's reply so
  // its own merges and dedupes don't read as a change. The event log says when the last triage went out. No new triage
  // goes out while the last has no reply.
  // docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md: the triage files a task for its night, an ask by the
  // triage that arrives Triaging, and its questions go on that task. While the last night's task is still open, the next
  // triage runs on top of it instead (rerunTriageTask), and that task is no card the triage waits on.
  async function checkTriage(log, items, ready) {
    const file = path.join(data, 'triaged.json');
    const marker = await readJSON(file, {});
    const { seen } = triageOf(items);
    const save = () => replaceJSON(file, { seen }, { told: false });
    const last = log.filter((e) => e.kind === 'overnight-triage').at(-1);
    if (last && !(await withReply(last)).reply) { if (marker.seen !== seen) await save(); return; }
    if (!(await triageOn()) || !ready) return;
    // The event names its task as task, not key: an event's key puts it on that card, whose first line would end its
    // Working mark before the triage is done.
    const open = items.find((i) => i.key === last?.data?.task && i.lane !== 'done');
    const { waiting } = triageOf(items.filter((i) => i !== open));
    // docs/adr/2026-11-16-2100-overnight-triage-proposes-a-stale-board-description.md: a description due a check sends
    // the triage alone, naming no cards, so it holds no pull.
    const answers = waiting.length >= 2 && seen !== marker.seen;
    const description = await descriptionDue(here, now());
    if (!answers && !description) return;
    const date = await triageNight();
    if (!date || last?.data?.date === date) return;
    const title = `chore(board): overnight triage ${date}`;
    const cards = answers ? waiting : [];
    const why = [answers && `${waiting.length} tasks wait on answers`, description && 'the board\'s description is due a check'].filter(Boolean).join(' and ');
    const triage = { date, cards, ...(description ? { description: true } : {}) };
    if (open) {
      const replaced = await rerunTriageTask(here, open.key, title, date);
      logCall({ call: 'triage', key: open.key, result: 'sent', reason: `Auto triage is on, ${why}, tonight's triage hadn't gone out, and the last night's triage task is still open, so it runs on top of it.`, inputs: { date, cards, replaced } });
      await appendEvents([['overnight-triage', { ...triage, task: open.key }]]);
    } else {
      const id = eventId(now());
      const ask = { text: title, asked: { by: 'triage', date } };
      const key = await fileAsk(here, id, { id, ts: now().toISOString(), kind: 'ask', data: ask });
      logCall({ call: 'triage', key, result: 'sent', reason: `Auto triage is on, ${why}, and tonight's triage hadn't gone out.`, inputs: { date, cards } });
      await appendEvents([['ask', ask, id], ['overnight-triage', { ...triage, task: key }]]);
    }
    await save();
  }

  // The last overnight-triage event when the session hasn't replied to it, else null.
  async function unansweredTriage(log) {
    const last = log.filter((e) => e.kind === 'overnight-triage').at(-1);
    return last && !(await withReply(last)).reply ? last : null;
  }

  // The cards an unanswered overnight triage holds back from the pull: the ones it names, until the night ends.
  async function triageHold(log) {
    const last = await unansweredTriage(log);
    return last && inNight(now(), await hubSchedule()) ? last.data.cards || [] : [];
  }

  // The hub's Triage overnight switch (docs/adr/2026-11-16-0100-one-hub-triage-overnight-switch-replaces-the-board-toggle.md),
  // read from settings.json each time, since the owner flips it there; never on a server started without triageNightly.
  const triageOn = async () => triageNightly &&overnightOn('triage', await hubSettings());

  // Whether the minute check runs the Auto jobs for an overnight triage: the hub's Triage overnight is on, and tonight's hasn't gone out.
  async function triageDue() {
    if (!(await triageOn())) return false;
    const date = await triageNight();
    return Boolean(date) && (await readEvents(here)).filter((e) => e.kind === 'overnight-triage').at(-1)?.data?.date !== date;
  }

  return { checkTriage, unansweredTriage, triageHold, triageDue };
}
