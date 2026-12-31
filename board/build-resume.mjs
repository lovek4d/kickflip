// The causes a card's build resumes for, apart from the launch passes that resume it (runs.mjs rerunBuild, resumeBuild):
// the rerun mark a failed land or the orchestrator's builder resume leaves, a pause, from its asking until it clears, the
// board server's take of each under its launch claim, and the resume line each writes once its session is up.
import { editRecord } from './edit-item.mjs';
import { editJSON, remove } from './files.mjs';
import { sessionIdOf } from './headless.mjs';
import { blockWordsOf, LANDER, PAUSE_CLEARS } from './domain.mjs';
import { endFailedLand, settleLand } from './land-moves.mjs';
import { launchFailure } from './launch-holds.mjs';
import { newsBuild, newsLines, newsPointer, openBuild, pointNews } from './builder-news.mjs';
import { liveRun } from './run-alive.mjs';
import { appendStatus, readThreadLog, shownCard, threadFile } from './cards.mjs';
import { clearNext } from './questions.mjs';
import { readRecord } from './runs.mjs';
import { dropNews, logLines, markTold, tell, toldOf, unreadNews } from './run-notes.mjs';
import { resumes } from '../shared/run-log.mjs';

// [A builder that comes up ends a failed land](../docs/adr/2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md)
// A resumed builder is up: a land that failed before it is over, as a new build's is (runs.mjs startBuilder), and the
// thread says why it resumed, its line, data and, when its own session carried on, its run.
async function builderUp(site, key, line, data, run) {
  await endFailedLand(site, key);
  await appendStatus(site, key, line, data, run);
}

// Whether the board can resume the build record's own session: one the board launched, of a kind that resumes.
export const resumable = (record) => resumes(record.kind ?? 'claude') && Boolean(sessionIdOf(record.session));

// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
// The cause of a resume that didn't launch, a rerun mark or a pause, as it goes back on its record: with failed {at,
// error} when its launch failed with error, and as it was when a hold or a refused claim kept it.
const kept = (cause, error) => (error ? { ...cause, failed: launchFailure(error, cause.failed) } : cause);
// Stores on the build's rerun mark, at file, that the new build in its place was refused with error (takeover.mjs).
export const rerunRefused = (file, error) => editRecord(file, (record) => { if (record.rerun) record.rerun = kept(record.rerun, error); });

// Gives the card's build, agent's record at file, news {from, text, summary?, hit?}: summary the orchestrator's of its
// words, hit what a failed land or check hit (checks.mjs landRefusal), which the resume's line says (hub-lines.mjs
// resumedWhy). One that isn't running is marked rerun {at, from, text, summary?, hit?, pr?}
// for the board server to resume (takeRerun), unless a mark already waits, whose resume the news joins, a failure it kept
// (failed) dropped, since the resume is asked for again; pr is the open
// PR an In Review task's build resumes on (resume.mjs goOn). A land the card has is then being fixed. A live
// run (liveRun) reads the news itself and is never marked. A failed land's or check's news is its whole refusal, of which
// the mark and the land keep the first line, for the thread and the card. → whether the build was marked
// [A rerun mark is written with its words](../docs/adr/2026-12-20-2130-a-rerun-mark-is-written-with-its-words.md)
// [A live run never carries a rerun mark](../docs/adr/2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md)
export async function markRerun(site, key, { agent, file }, news, pr) {
  const failed = { land: 'Its merge failed: ', check: 'Its check failed: ' }[news.from];
  const why = failed ? news.text.split('\n')[0] : news.text;
  const mark = { at: new Date().toISOString(), from: news.from, text: `${failed ?? ''}${why}`, ...(news.summary ? { summary: news.summary } : {}), ...(news.hit ? { hit: news.hit } : {}), ...(pr ? { pr } : {}) };
  const before = await readRecord(file);
  if (!liveRun(site, key, agent, before)) await settleLand(site, key, why, { file, record: { ...before, rerun: before.rerun ?? mark } });
  // Whether the run is live is decided in the edit that writes, so one launched meanwhile is never marked.
  const { live, record } = await editJSON(file, async (current) => {
    const live = liveRun(site, key, agent, current);
    await tell(site, key, current, news);
    if (!live && current.rerun) delete current.rerun.failed;
    else if (!live) current.rerun = mark;
    return { live, record: current };
  });
  if (live) await pointNews(site, key, record);
  // The resumed session reads these words in its brief, so no hook of an earlier run's is to fetch them.
  else if (record.session?.id) await remove(newsPointer(site, record.session.id));
  return !live;
}

// docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md
// A land of a closed build that refused (ready-land.mjs landReady: failing tests, a conflict, any other refusal), why the
// whole refusal, its failing tests named: the build's own builder resumes with it (markRerun), joining any words the
// orchestrator queued, and keeps its verification, so its builder done makes it ready again; its land reads fixing meanwhile, so no lander takes
// it. A blocked card's refusal is no try: it lands once nothing blocks it. A build held since an ask for Done
// (done-ask.mjs) resumes nobody, and nor does one the board can't resume (no Claude session it launched), which is left
// to the land pass. hit is the refusal's. → whether its builder resumes
/** @param {any} site @param {string} key @param {string} why @param {import('./stored.d.ts').LandHit} [hit] */
export async function landFailed(site, key, why, hit) {
  const card = await shownCard(site, key);
  if (card.doneAsked || blockWordsOf(card)) return false;
  const build = await newsBuild(site, key);
  if (!build?.record.done || !resumable(build.record)) return false;
  await markRerun(site, key, build, { from: 'land', text: why, hit });
  return true;
}

// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The check of the card's handed-off build failed (build-check.mjs checkBuild), why the whole refusal: its builder
// resumes with it. On a blocked card the mark waits for the block to end, as every resume does. → whether it resumes:
// not when the board didn't launch it, or the build is held since an ask for Done (done-ask.mjs). hit is the refusal's.
/** @param {any} site @param {string} key @param {string} why @param {import('./stored.d.ts').LandHit} [hit] */
export async function checkFailed(site, key, why, hit) {
  const build = await newsBuild(site, key);
  if (!build || !resumable(build.record) || (await shownCard(site, key)).doneAsked) return false;
  await markRerun(site, key, build, { from: 'check', text: why, hit });
  return true;
}

// The rerun mark waiting on the card's closed build, its resume not yet taken (takeRerun), comes off it with the news it
// would resume with, and the thread says which words its builder never read, so the build lands as it is (runs.mjs
// restartLander, and verifyCalls for a build it verifies). Then the card's land settles as its records leave it.
export async function dropRerun(site, key) {
  const build = await newsBuild(site, key);
  const unread = build?.record.rerun && await editRecord(build.file, async (record) => {
    if (!record.rerun || !record.done) return null;
    delete record.rerun;
    const news = await unreadNews(site, record);
    await dropNews(site, record);
    return news;
  });
  if (unread?.length) await appendStatus(site, key, 'resume-dropped', { text: unread.map((n) => n.text).join('\n') });
  await settleLand(site, key);
}

// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
// A resume of record's run, as its resume line stores it: the run, why it resumed (from: land, orchestrator, pr, or the
// pause's cause), and where the resumed part of its notes begins: how many lines its log held as it resumed, and how
// many entries of what it was told (run-notes.mjs) came before the first it hadn't read. Taken before the launch, so the
// words it resumes with and the resumed agent's first notes fall after it.
export async function resumeOf(site, record, from) {
  const told = await toldOf(site, record);
  const unread = told.findIndex((e) => !e.read);
  return { run: record.started, resume: { from, notes_from: await logLines(site, record), told_from: unread < 0 ? told.length : unread } };
}
// A resume line's run and resume when the run's own session carried on (session), else none: a fresh agent in its
// place is a run of its own.
export const resumedRun = (session, resume) => (session ? resume : {});

// [An agent's notes show everything it was told](../docs/adr/2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md)
// The board server's take of a handed-back build marked rerun, under its launch claim (resumeFor): the record opens
// again, its hand-back off it (its label back to Builder when a lander's). The mark stays, holding what came off
// (taken), until the resume is up, so one cut off partway is taken again by a later pass. → {news: the unread news's
// lines for the resume's brief, undo(error?): puts the hand-back back, without the mark on a build stopped or closed since
// (start-turn.mjs), the mark keeping the error its launch failed with, resumed(session): once the resume is up, takes the mark off, the news read, clears the card's Next
// and writes "Resumed: <why>", on the run when its own session carried on}, or null when no build is marked
export async function takeRerun(site, key) {
  const build = await newsBuild(site, key);
  if (!build?.record.rerun) return null;
  const { file } = build;
  const taken = await editJSON(file, async (record) => {
    if (!record.rerun) return null;
    const { taken: before, waits_on: _, ...rerun } = record.rerun;
    const { done, handed_back, label, stopped } = before ?? record;
    const news = await unreadNews(site, record);
    const resume = await resumeOf(site, record, rerun.pr ? 'pr' : rerun.from);
    record.rerun = { ...rerun, taken: { done, handed_back, label, stopped } };
    // The orchestrator resumes a build it stopped.
    delete record.stopped;
    delete record.done;
    delete record.handed_back;
    // A main record a lander ran on, from before landers kept their own, resumes as the build, not as a landing a land
    // pass would end.
    if (label === LANDER) record.label = 'Builder';
    return { back: { done, handed_back, label }, stopped, rerun, news, resume };
  });
  if (!taken) return null;
  const { back, stopped, rerun, news, resume } = taken;
  return {
    news: newsLines(key, news, build.record.kind),
    undo: (error) => editRecord(file, (record) => {
      delete record.rerun;
      if (!record.done) Object.assign(record, back, record.stopped ? {} : { rerun: kept(rerun, error), stopped });
    }),
    resumed: async (session) => {
      const record = await editRecord(file, (current) => {
        if (current.rerun?.taken) delete current.rerun;
        return current;
      });
      await markTold(site, record, news.map((e) => e.id));
      await clearNext(site, key);
      await builderUp(site, key, 'builder-rerun', { from: rerun.from, hit: rerun.hit, text: rerun.text }, resumedRun(session, resume));
    },
  };
}

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// A card pause rides on the card's running build record (builder-news.mjs openBuild) as pause {cause, words, at, by?, until?, paused?, phase?}:
// cause blocked, held, usage or bumped (domain.mjs PAUSE_CLEARS), words what the card reads after "pausing · "
// ("blocked by #61", a Said: shared/refs.mjs), by the card a bump-out made room for, until the reset of the usage limit that stopped the run.
// The builder's next progress report, call or ask is its stopping point (runs.mjs builderReply): the record reads paused
// at its phase, and the reply tells it to commit and stop. The board server resumes it once nothing pauses it (server.mjs).

// Asks the card's running build to pause for cause; one already pausing keeps its first cause, unless that cleared and
// its resume is under way (taken). → whether it asked
/** @param {string} site @param {string} key @param {{cause: string, words: string, by?: string, until?: string}} asked */
export async function requestPause(site, key, { cause, words, by, until }) {
  const open = await openBuild(site, key);
  const pausing = (record) => Boolean(record.pause) && !record.pause.taken;
  if (!open || pausing(open.record)) return false;
  return editRecord(open.file, (record) => {
    if (record.done || pausing(record)) return false;
    record.pause = { cause, words, at: new Date().toISOString(), ...(by ? { by } : {}), ...(until ? { until } : {}) };
    return true;
  });
}

// Marks the card's pausing build paused at the newest phase its build reported, with the thread line saying so.
// → its pause, or null when none was asked
export async function markPaused(site, key) {
  const open = await openBuild(site, key);
  const pause = open?.record.pause;
  if (!pause || pause.paused) return pause ?? null;
  const at = new Date().toISOString();
  const phase = (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === 'status' && m.phase && !m.planner && String(m.ts) >= String(open.record.started)).pop()?.phase;
  const { now, marked } = await editRecord(open.file, (record) => {
    const marked = Boolean(record.pause) && !record.pause.paused && !record.done;
    if (marked) Object.assign(record.pause, { paused: at }, phase && { phase });
    return { now: record.pause ?? null, marked };
  });
  if (marked) await appendStatus(site, key, 'paused', { words: now.words });
  return now;
}

// The card's paused build resumes, under its launch claim when the board launched it (resumeFor): its pause is marked
// taken, and stays until the resume is up, as a rerun mark does (takeRerun). → {undo(error?): the pause stands again, unless the
// build was stopped or closed since, keeping the error its launch failed with, resumed(session): once the resume is up, the pause comes off and the thread says
// why, on the run when its own session carried on}, or null when it isn't paused
export async function resumePaused(site, key) {
  const build = await openBuild(site, key);
  if (!build?.record.pause?.paused) return null;
  const { file } = build;
  const taken = await editRecord(file, async (record) => {
    if (!record.pause?.paused) return null;
    const { taken: _, ...pause } = record.pause;
    record.pause = { ...pause, taken: true };
    return { pause, resume: await resumeOf(site, record, pause.cause) };
  });
  if (!taken) return null;
  const { pause, resume } = taken;
  return {
    undo: (error) => editRecord(file, (record) => {
      delete record.pause;
      if (!record.done && !record.stopped) record.pause = kept(pause, error);
    }),
    resumed: async (session) => {
      await editRecord(file, (record) => { if (record.pause?.taken) delete record.pause; });
      await builderUp(site, key, 'resumed', { clear: PAUSE_CLEARS[pause.cause][1] }, resumedRun(session, resume));
    },
  };
}

// A pause whose cause cleared before its builder stopped comes off its record with no line: the build never stopped.
export async function dropPause(site, key) {
  const open = await openBuild(site, key);
  if (!open?.record.pause || open.record.pause.paused) return;
  await editRecord(open.file, (record) => { if (!record.pause?.paused) delete record.pause; });
}
