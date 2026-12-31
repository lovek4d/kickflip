// The card's running build and the news that reaches it, apart from the rest of a run's lifecycle (runs.mjs). The
// running build is the builder's, or its lander's while that runs on its own record
// ([A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)).
import path from 'node:path';
import { editJSON, remove, replaceJSON } from './files.mjs';
import { builds, LANDER_AGENT } from './agent-kinds.mjs';
import { buildersCommands } from './brief-commands.mjs';
import { fail } from './checks.mjs';
import { shownCard } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { launchLives, pidAlive } from './headless.mjs';
import { openLand } from './land-state.mjs';
import { dropNews, markTold, tell, unreadNews } from './run-notes.mjs';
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
// the owner's words as the orchestrator relays them, a notes section added. It is kept with what the card's running build, or
// its main build handed back, was told (run-notes.mjs tell), from orchestrator, owner, notes, land or check (land and check: what a failed one hit, build-resume.mjs landFailed, checkFailed), unread until it reaches the builder: a running one at its next command
// (runs.mjs builderReply), its PostToolUse hook (hooks-plugin board-messages.mjs, through data/builder-news/<session id>.json,
// which names the card), or the refusal of its builder done; a handed-back one in the brief it is resumed with (build-resume.mjs takeRerun).
const NEWS_FROM = { orchestrator: 'the orchestrator wrote: ', owner: 'the owner wrote: ', notes: 'its notes gained ', land: 'its land failed: ', check: 'its check failed: ' };
export const newsPointer = (site, session) => path.join(site, 'data', 'builder-news', `${session}.json`);
// A failed land's words have the builder rerun the tests it names: a build's check runs only the change's own and the
// repo's checks (finish.mjs testHandBack), so it may never run them.
const landRerun = (c) => `Where the land failed tests, rerun those files yourself until they pass, with the board's ${c.named('test')} command and a ${c.flag('test', 'file', '<test file>')} for each: the board's check of your build may not run them.`;
// kind is the build's, whose commands the lines name (brief-commands.mjs).
/** @param {string} key @param {any[]} news @param {string} [kind] */
export const newsLines = (key, news, kind) => {
  const c = buildersCommands(kind);
  return [...news.map((n) => `New on ${key} while you build: ${NEWS_FROM[n.from]}${n.text}`),
    ...(news.some((n) => n.from === 'land') ? [landRerun(c)] : []),
    `Take it in before you hand back: build to it and commit that, then run your checks once, on the final commit. Where it contradicts your notes, ask with ${c.named('builder ask')}.`];
};

// [A builder start keeps the words waiting for its run](../docs/adr/2026-12-22-0445-a-builder-start-keeps-the-words-waiting-for-its-run.md)
// A builder start's write of its new record over the one at file, in one edit, so what the old one holds at the write
// carries over: its runs' figures, a resumed build's calls, what an open one was told, and the unread news of a marked
// one, whose resume the start takes the place of. A dispatch leaves that news unread; the agent's own start prints it.
// refuse throws when the start was stopped meanwhile (start-turn.mjs refuseStopped), which leaves the file as it was.
// → the news's lines for the start's reply
export async function writeStart(site, file, key, record, { dispatch, resumed, refuse }) {
  const { news, moved } = await editJSON(file, async (current) => {
    refuse();
    const { runs, calls, verified, told, done, rerun } = current;
    const news = !done || rerun ? await unreadNews(site, { told }) : [];
    for (const field of Object.keys(current)) delete current[field];
    Object.assign(current, record, runs && { runs }, resumed && { calls }, resumed && verified && { verified }, !done && told && { told });
    // A finished run keeps what it was told, but for the news it never read, which is the new run's.
    const moved = done && news.length ? { told } : null;
    if (moved) for (const { at, from, text } of news) await tell(site, key, current, { at, from, text });
    return { news, moved };
  });
  if (moved) await dropNews(site, moved);
  if (dispatch || !news.length) return [];
  const read = await markTold(site, await readRecord(file));
  return read.length ? newsLines(key, read, record.kind) : [];
}

// The card's build record news reaches: the running one (openBuild), else its main build handed back, marked to rerun,
// closed and stopped, or closed with its land unfinished (land-state.mjs openLand). The card is In Progress, or In
// Review with a rebase run, which holds it there while its build runs, hands back and lands (lane-of.mjs rebasingOf).
// → {agent, file, record} or null
export async function newsBuild(site, key) {
  const { item } = await readItem(site, key);
  if (item.lane !== 'progress' && !(item.lane === 'review' && item.rebase_run)) return null;
  const [main, lander] = await buildRecords(site, key);
  if (running(lander) && !running(main)) return lander;
  const { record } = main;
  return record?.started && builds(record) && (!record.done || record.handed_back || record.rerun || record.stopped || openLand(item)) ? main : null;
}

// [A live run never carries a rerun mark](../docs/adr/2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md)
// Whether the card's agent's open record has a run that will read its news: a launch of it is under way, its process
// lives, or it has none the board knows of (a session's own build).
export const liveRun = (site, key, agent, record) => !record.done
  && (!Number.isInteger(record.session?.pid) || pidAlive(record.session.pid) || launchLives(site, key, agent));

// The pointer an open record's hook finds its waiting news by.
export async function pointNews(site, key, record) {
  if (!record.done && record.session?.id) await replaceJSON(newsPointer(site, record.session.id), { key });
}

// Adds news {from, text} for the card's builder, with its pointer, when it has a running or handed-back build. → whether
// it did
// [A list on a build record changes only under its file's lock](../docs/adr/2026-12-22-0700-a-list-on-a-build-record-changes-only-under-its-files-lock.md)
export async function passNews(site, key, news) {
  const build = await newsBuild(site, key);
  if (!build) return false;
  const record = await editJSON(build.file, async (current) => {
    await tell(site, key, current, news);
    return current;
  });
  await pointNews(site, key, record);
  return true;
}

// The news waiting for the card's running build, read now. A live run needs no resume, so a rerun mark, or a pause its
// resume took (build-resume.mjs), comes off its record. → the news's lines, none while none waits
export async function takeNews(site, key) {
  const open = await openBuild(site, key);
  if (!open) return [];
  const stuck = (record) => (record.rerun || record.pause?.taken) && liveRun(site, key, open.agent, record);
  if (stuck(open.record)) await editJSON(open.file, (record) => {
    if (!stuck(record)) return;
    delete record.rerun;
    if (record.pause?.taken) delete record.pause;
  });
  if (!(await unreadNews(site, open.record)).length) return [];
  const news = await markTold(site, open.record);
  if (!news.length) return [];
  const { session } = open.record;
  if (session?.id) await remove(newsPointer(site, session.id));
  return newsLines(key, news, open.record.kind);
}

// docs/adr/2026-11-24-2140-owner-words-reach-a-builder-only-through-the-orchestrator.md
// builder done refuses the running build while news waits for it, the refusal delivering it, and while an owner message
// waits on the orchestrator (the card's reply wait), one sent before the pull took the card too, so nothing lands past
// an unread stop or change. The orchestrator ends that wait by relaying the message (builder resume --quote), filing it or answering it.
export async function refuseNews(site, key) {
  const lines = await takeNews(site, key);
  const open = await openBuild(site, key);
  const done = buildersCommands(open?.record.kind).named('builder done');
  if (lines.length) fail(`${lines.join('\n')}\nRun ${done} again once your build takes it in.`);
  const card = await shownCard(site, key);
  if ((card?.waits || []).some((w) => w?.kind === 'reply')) fail(`An owner message waits on the orchestrator, which relays what belongs in it. Run ${done} again once it has.`);
}
