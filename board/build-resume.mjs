// The causes a card's build resumes for, apart from the launch passes that resume it (runs.mjs rerunBuild, resumeBuild):
// the rerun mark a failed land or the orchestrator's builder resume leaves, a pause, from its asking until it clears, the
// board server's take of each under its launch claim, and the resume line each writes once its session is up.
import fs from 'node:fs/promises';
import path from 'node:path';
import { editRecord } from './edit-item.mjs';
import { editJSON, remove } from './files.mjs';
import { sessionIdOf } from './headless.mjs';
import { blockWordsOf, LANDER, PAUSE_CLEARS } from './domain.mjs';
import { settleLand } from './land-moves.mjs';
import { liveRun, newsBuild, newsLines, newsPointer, openBuild, pointNews, withNews } from './builder-news.mjs';
import { appendStatus, readThreadLog, shownCard, threadFile } from './cards.mjs';
import { clearNext } from './questions.mjs';
import { readRecord } from './runs.mjs';
import { runNotesDir } from './run-read.mjs';
import { resumes } from '../shared/run-log.mjs';

// Whether the board can resume the build record's own session: one the board launched, of a kind that resumes.
export const resumable = (record) => resumes(record.kind ?? 'claude') && Boolean(sessionIdOf(record.session));

// Gives the card's build, agent's record at file, news {from, text}. One that isn't running is marked rerun {at, from, text, pr?}
// for the board server to resume (takeRerun), unless a mark already waits, whose resume the news joins; pr is the open
// PR an In Review task's build resumes on (resume.mjs reworkInReview). A land the card has is then being fixed. A live
// run (liveRun) reads the news itself and is never marked. A failed land's or check's news is its whole refusal, of which
// the mark and the land keep the first line, for the thread and the card. → whether the build was marked
// [A rerun mark is written with its words](../docs/adr/2026-12-20-2130-a-rerun-mark-is-written-with-its-words.md)
// [A live run never carries a rerun mark](../docs/adr/2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md)
export async function markRerun(site, key, { agent, file }, news, pr) {
  const failed = { land: 'Its land failed: ', check: 'Its check failed: ' }[news.from];
  const why = failed ? news.text.split('\n')[0] : news.text;
  const marked = (record) => {
    const rerun = record.rerun ?? { at: new Date().toISOString(), from: news.from, text: `${failed ?? ''}${why}`, ...(pr ? { pr } : {}) };
    return withNews({ ...record, rerun }, news);
  };
  const before = await readRecord(file);
  if (!liveRun(site, key, agent, before)) await settleLand(site, key, why, { file, record: marked(before) });
  // Whether the run is live is decided in the edit that writes, so one launched meanwhile is never marked.
  const { live, record } = await editJSON(file, (current) => {
    const live = liveRun(site, key, agent, current);
    Object.assign(current, live ? withNews(current, news) : marked(current));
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
// it. A blocked card's refusal is no try: it lands once nothing blocks it. A build the board can't resume
// (no Claude session it launched) is left to the land pass. → whether its builder resumes
export async function landFailed(site, key, why) {
  if (blockWordsOf(await shownCard(site, key))) return false;
  const build = await newsBuild(site, key);
  if (!build?.record.done || !resumable(build.record)) return false;
  await markRerun(site, key, build, { from: 'land', text: why });
  return true;
}

// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The check of the card's handed-off build failed (build-check.mjs checkBuild), why the whole refusal: its builder
// resumes with it. On a blocked card the mark waits for the block to end, as every resume does. → whether it resumes:
// not when the board didn't launch it
export async function checkFailed(site, key, why) {
  const build = await newsBuild(site, key);
  if (!build || !resumable(build.record)) return false;
  await markRerun(site, key, build, { from: 'check', text: why });
  return true;
}

// The rerun mark waiting on the card's closed build comes off it with the news it would resume with, so its land goes on
// without the builder (runs.mjs restartLander).
export async function dropRerun(site, key) {
  const build = await newsBuild(site, key);
  if (!build?.record.rerun) return;
  await editRecord(build.file, (record) => {
    if (!record.rerun) return;
    delete record.rerun;
    delete record.news;
  });
}

// [A resumed run opens a new row when other lines came between](../docs/adr/2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md)
// A resume of record's run, as its resume line stores it: the run, why it resumed (from: land, orchestrator, pr, or the
// pause's cause) and how many lines its notes held as it resumed, where the resumed part of its notes begins. Taken
// before the launch, so the resumed agent's first notes fall after it.
async function resumeOf(site, record, from) {
  const notes = record.notes ? await fs.readFile(path.join(runNotesDir(site), record.notes), 'utf8') : '';
  return { run: record.started, resume: { from, notes_from: notes ? notes.replace(/\n$/, '').split('\n').length : 0 } };
}
// A resume line's run and resume when the run's own session carried on (session), else none: a fresh agent in its
// place is a run of its own.
const resumedRun = (session, resume) => (session ? resume : {});

// The board server's take of a handed-back build marked rerun, under its launch claim (resumeFor): the record opens
// again, its hand-back, rerun mark and news off it (its label back to Builder when a lander's). → {news: the news's lines
// for the resume's brief, undo(): puts them back, without the mark on a build stopped since (start-turn.mjs),
// resumed(session): once the resume is up, clears the card's Next and writes "Resumed: <text>", on the run when its own
// session carried on}, or null when no build is marked
export async function takeRerun(site, key) {
  const build = await newsBuild(site, key);
  if (!build?.record.rerun) return null;
  const { file } = build;
  const taken = await editJSON(file, (record) => {
    const { done, handed_back, rerun, news = [], label, stopped } = record;
    if (!rerun) return null;
    // The orchestrator resumes a build it stopped.
    delete record.stopped;
    delete record.done;
    delete record.handed_back;
    delete record.rerun;
    delete record.news;
    // A main record a lander ran on, from before landers kept their own, resumes as the build, not as a landing a land
    // pass would end.
    if (label === LANDER) record.label = 'Builder';
    return { done, handed_back, rerun, news, label, stopped, open: { ...record } };
  });
  if (!taken) return null;
  const { done, handed_back, rerun, news, label, stopped, open } = taken;
  const resume = await resumeOf(site, open, rerun.pr ? 'pr' : rerun.from);
  return {
    news: newsLines(key, news),
    undo: async () => {
      if (!(await openBuild(site, key))) return;
      await editJSON(file, (record) => { Object.assign(record, { done, handed_back, label, news: [...news, ...(record.news ?? [])] }, record.stopped ? {} : { rerun, stopped }); });
    },
    resumed: async (session) => {
      await clearNext(site, key);
      await appendStatus(site, key, 'builder-rerun', { text: rerun.text }, resumedRun(session, resume));
    },
  };
}

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// A card pause rides on the card's running build record (builder-news.mjs openBuild) as pause {cause, words, at, by?, until?, paused?, phase?}:
// cause blocked, held, usage or bumped (domain.mjs PAUSE_CLEARS), words what the card reads after "pausing · "
// ("blocked by #61"), by the card a bump-out made room for, until the reset of the usage limit that stopped the run.
// The builder's next progress report, call or ask is its stopping point (runs.mjs builderReply): the record reads paused
// at its phase, and the reply tells it to commit and stop. The board server resumes it once nothing pauses it (server.mjs).

// Asks the card's running build to pause for cause; one already pausing keeps its first cause. → whether it asked
/** @param {string} site @param {string} key @param {{cause: string, words: string, by?: string, until?: string}} asked */
export async function requestPause(site, key, { cause, words, by, until }) {
  const open = await openBuild(site, key);
  if (!open || open.record.pause) return false;
  return editRecord(open.file, (record) => {
    if (record.done || record.pause) return false;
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

// The card's paused build resumes, under its launch claim when the board launched it (resumeFor): its pause comes off
// its record. → {undo(): puts the pause back, unless the build was stopped since, resumed(session): once the resume is
// up, the thread says why, on the run when its own session carried on}, or null when it isn't paused
export async function resumePaused(site, key) {
  const build = await openBuild(site, key);
  if (!build?.record.pause?.paused) return null;
  const taken = await editRecord(build.file, (record) => {
    const { pause } = record;
    if (!pause?.paused) return null;
    delete record.pause;
    return { pause, open: { ...record } };
  });
  if (!taken) return null;
  const { pause, open } = taken;
  const resume = await resumeOf(site, open, pause.cause);
  return {
    undo: async () => {
      const now = await openBuild(site, key);
      if (now) await editRecord(now.file, (record) => { if (!record.stopped) record.pause = pause; });
    },
    resumed: (session) => appendStatus(site, key, 'resumed', { clear: PAUSE_CLEARS[pause.cause][1] }, resumedRun(session, resume)),
  };
}

// A pause whose cause cleared before its builder stopped comes off its record with no line: the build never stopped.
export async function dropPause(site, key) {
  const open = await openBuild(site, key);
  if (!open?.record.pause || open.record.pause.paused) return;
  await editRecord(open.file, (record) => { if (!record.pause?.paused) delete record.pause; });
}
