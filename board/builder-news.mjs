// The card's running build and the news that reaches it, apart from the rest of a run's lifecycle (runs.mjs). The
// running build is the builder's, or its lander's while that runs on its own record
// ([A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)).
import path from 'node:path';
import { editJSON, remove, replaceJSON } from './files.mjs';
import { builds, LANDER_AGENT } from './agent-kinds.mjs';
import { fail } from './checks.mjs';
import { loadItem, shownCard } from './cards.mjs';
import { launchLives, pidAlive } from './headless.mjs';
import { openLand } from './land-state.mjs';
import { builderFile, readRecord } from './runs.mjs';

// The card's main and lander records, each {agent, file, record}, record null when it has none.
const buildRecords = (site, key) => Promise.all(['main', LANDER_AGENT].map(async (agent) => {
  const file = await builderFile(site, key, undefined, agent);
  return { agent, file, record: await readRecord(file) };
}));
const running = ({ record }) => Boolean(record?.started) && !record.done && builds(record);

// The agent a builder command with no --agent acts as (commands.mjs runCommand): the lander, for the commands a
// lander runs (its start goes there by its label), while its record is open and the main build's isn't, else main.
// → {agent: LANDER_AGENT}, or {} for main
const LANDER_RUNS = new Set(['builder progress', 'builder notes', 'builder call', 'builder ask', 'builder done']);
export async function landerAgent(site, name, key, dir) {
  if (!LANDER_RUNS.has(name) || dir) return {};
  const [main, lander] = await buildRecords(site, key);
  return running(lander) && !running(main) ? { agent: LANDER_AGENT } : {};
}

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// The card's running build, the one a pause rides on and news reaches at its next command: its open main build record,
// else its lander's. → {agent, file, record} or null
export async function openBuild(site, key) {
  return (await buildRecords(site, key)).find(running) ?? null;
}

// docs/adr/2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md
// News is what reached a card In Progress for its builder after the build started: the orchestrator's builder resume,
// the owner's words as the orchestrator relays them, a notes section added. It waits on the card's running build record, or its main build record handed back,
// as news [{at, from: orchestrator|owner|notes|land|check, text}] (land and check: what a failed one hit, build-resume.mjs landFailed, checkFailed), until it reaches the builder: a running one at its next command
// (runs.mjs builderReply), its PostToolUse hook (hooks-plugin board-messages.mjs, through data/builder-news/<session id>.json,
// which names the card), or the refusal of its builder done; a handed-back one in the brief it is resumed with (build-resume.mjs takeRerun).
const NEWS_FROM = { orchestrator: 'the orchestrator wrote: ', owner: 'the owner wrote: ', notes: 'its notes gained ', land: 'its land failed: ', check: 'its check failed: ' };
export const newsPointer = (site, session) => path.join(site, 'data', 'builder-news', `${session}.json`);
// A failed land's words have the builder rerun the tests it names: a build's check runs only the change's own and the
// repo's checks (finish.mjs testHandBack), so it may never run them.
const LAND_RERUN = "Where the land failed tests, rerun those files yourself until they pass, with the board's test command and a --file <test file> for each: the board's check of your build may not run them.";
export const newsLines = (key, news) => [...news.map((n) => `New on ${key} while you build: ${NEWS_FROM[n.from]}${n.text}`),
  ...(news.some((n) => n.from === 'land') ? [LAND_RERUN] : []),
  'Take it in before you hand back: build to it, and where it contradicts your notes, ask with builder ask.'];

// [A builder start keeps the words waiting for its run](../docs/adr/2026-12-22-0445-a-builder-start-keeps-the-words-waiting-for-its-run.md)
// A builder start's write of its new record over the one at file, in one edit, so what the old one holds at the write
// carries over: its runs' figures, a resumed build's calls, and the news of an open one, or of a marked one, whose
// resume the start takes the place of. A dispatch keeps that news on the new record; the agent's own start prints it.
// refuse throws when the start was stopped meanwhile (start-turn.mjs refuseStopped), which leaves the file as it was.
// → the news's lines for the start's reply
export function writeStart(file, key, record, { dispatch, resumed, refuse }) {
  return editJSON(file, (current) => {
    refuse();
    const { runs, calls, verified } = current;
    const news = !current.done || current.rerun ? current.news : undefined;
    for (const field of Object.keys(current)) delete current[field];
    Object.assign(current, record, runs && { runs }, resumed && { calls }, resumed && verified && { verified }, dispatch && news && { news });
    return news && !dispatch ? newsLines(key, news) : [];
  });
}

// The card's build record news reaches: the running one (openBuild), else its main build handed back, marked to rerun,
// closed and stopped, or closed with its land unfinished (land-state.mjs openLand). → {agent, file, record} or null
export async function newsBuild(site, key) {
  const { item } = await loadItem(site, key);
  if (item.lane !== 'progress') return null;
  const [main, lander] = await buildRecords(site, key);
  if (running(lander) && !running(main)) return lander;
  const { record } = main;
  return record?.started && builds(record) && (!record.done || record.handed_back || record.rerun || record.stopped || openLand(item)) ? main : null;
}

// record with news {from, text} waiting on it.
export const withNews = (record, { from, text: said }) => ({ ...record, news: [...(record.news || []), { at: new Date().toISOString(), from, text: said }] });

// [A live run never carries a rerun mark](../docs/adr/2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md)
// Whether the card's agent's open record has a run that will read its news: a launch of it is under way, its process
// lives, or it has none the board knows of (a session's own build).
export const liveRun = (site, key, agent, record) => !record.done
  && (!Number.isInteger(record.session?.pid) || pidAlive(record.session.pid) || launchLives(site, key, agent));

// The pointer an open record's hook finds its waiting news by.
export async function pointNews(site, key, record) {
  if (!record.done && record.session?.id) await replaceJSON(newsPointer(site, record.session.id), { key });
}

// Writes news on the build record at file, with its pointer.
// [A list on a build record changes only under its file's lock](../docs/adr/2026-12-22-0700-a-list-on-a-build-record-changes-only-under-its-files-lock.md)
export async function addNews(site, key, { file }, news) {
  const record = await editJSON(file, (current) => Object.assign(current, withNews(current, news)));
  await pointNews(site, key, record);
}

// Adds news for the card's builder, when it has a running or handed-back build. → whether it did
export async function passNews(site, key, news) {
  const build = await newsBuild(site, key);
  if (!build) return false;
  await addNews(site, key, build, news);
  return true;
}

// The news waiting for the card's running build, taken off its record, with any rerun mark a live run carries: a run
// that reads its news needs no resume. → its lines, none while none waits
export async function takeNews(site, key) {
  const open = await openBuild(site, key);
  if (!open) return [];
  const stuck = (record) => record.rerun && liveRun(site, key, open.agent, record);
  if (!open.record.news && !stuck(open.record)) return [];
  const { news, session } = await editJSON(open.file, (record) => {
    const taken = { news: record.news, session: record.session };
    if (stuck(record)) delete record.rerun;
    delete record.news;
    return taken;
  });
  if (!news) return [];
  if (session?.id) await remove(newsPointer(site, session.id));
  return newsLines(key, news);
}

// docs/adr/2026-11-24-2140-owner-words-reach-a-builder-only-through-the-orchestrator.md
// builder done refuses the running build while news waits for it, the refusal delivering it, and while an owner message
// sent since the build started waits on the orchestrator (the card's reply wait), so nothing lands past an unread stop
// or change. The orchestrator ends that wait by relaying the message (builder resume --quote), filing it or answering it.
export async function refuseNews(site, key) {
  const lines = await takeNews(site, key);
  if (lines.length) fail(`${lines.join('\n')}\nRun builder done again once your build takes it in.`);
  const open = await openBuild(site, key);
  const card = await shownCard(site, key);
  const waiting = (card?.waits || []).some((w) => w?.kind === 'reply' && String(w.since) > String(open?.record.started));
  if (waiting) fail("An owner message since your build started waits on the orchestrator, which relays what belongs in it. Run builder done again once it has.");
}
