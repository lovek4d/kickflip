// The orchestrator's builder resume: its words reach a running build as news, or take a task whose build isn't running
// back to a builder, one In Review or Done included.
import { ownerMessages } from './owner-words.mjs';
import { editItem, editRecord } from './edit-item.mjs';
import { itemSources, readKept } from './files.mjs';
import { finishing, liveRun } from './run-alive.mjs';
import { blockWordsOf } from './domain.mjs';
import { builds, buildsCard } from './agent-kinds.mjs';
import { BoardError, fail, needSite, optional, text } from './checks.mjs';
import { appendStatus, boardSource, cardName, loadToChange, moveCard, parseKey, shownCard } from './cards.mjs';
import { closedByOwner } from './close-cause.mjs';
import { earlierRun, endEarlierRun } from './earlier-run.mjs';
import { refuseNoStart } from './go-ahead.mjs';
import { runningLand } from './land-marker.mjs';
import { settledLand } from './land-moves.mjs';
import { dropLand, readLand } from './land-state.mjs';
import { leaveDue } from './launch-attempt.mjs';
import { liftAsk } from './done-lift.mjs';
import { restartBuild } from './rework.mjs';
import { builderFile, builderFiles, markRerun, newsBuild, readRecord, recordedWorktree, resumable } from './runs.mjs';
import { oweTicketMove, reopenCardTicket } from './task-ticket.mjs';
import { branchWorktree, isThere } from './worktree.mjs';
import { isFailedRead } from '../shared/sure-read.mjs';

// The owner's words in the message event id on the card, as a relay quotes them. → "Owner, verbatim: …"
async function ownerQuote(site, key, id) {
  const message = (await ownerMessages(site)).find((m) => m.event.id === id);
  if (message?.event.kind !== 'item-message' || message.event.data?.key !== key) fail(`--quote ${id} must name an owner message on ${await cardName(site, key)}`);
  return `Owner, verbatim: "${message.text || 'see the files on its thread'}"`;
}

/** @typedef {{running: boolean, restarted?: boolean, carried?: boolean, anew?: boolean, waits?: 'land' | 'run'}} Went */

// `builder resume <key> --text <t> [--quote <event id>]`, the orchestrator's: --quote puts the owner's message, word for
// word, ahead of the text (the text may then be left out). summary is what the thread's line shows of the words, ctx
// reopenTicket's. → sendBack's
/** @param {any} site @param {string} key @param {string} [said] @param {{quote?: string, summary?: string}} [f] @param {any} [ctx]
 * @returns {Promise<Went>} */
export async function builderResume(site, key, said, { quote, summary } = {}, ctx) {
  needSite(site);
  const whole = quote === undefined ? text(said, '--text') : [await ownerQuote(site, key, quote), said === undefined ? '' : text(said, '--text')].filter(Boolean).join('\n');
  const shown = optional(summary, (v) => text(v, '--summary'));
  const went = await sendBack(site, key, { at: new Date().toISOString(), text: whole, ...(shown ? { summary: shown } : {}) }, { ctx });
  // Work sent back ends an ask for the owner's Done and lifts its hold, which would keep the build from being checked
  // and landed as it hands back.
  await liftAsk(site, key);
  return went;
}

// [Builder resume takes any task In Review or Done back](../docs/adr/2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md)
// Gives the card's builder said, {at, text, summary?}, and the words that waited (resume_waits), wherever its last build
// left it:
// - a running build gets them as news, with a thread line saying so;
// - one landing keeps them on the card until the land ends, and so does one whose last run still goes while a new build
//   would take its place, or whose builder done still tests after its session ended;
// - one In Progress that isn't running, or In Review or Done with its work not landed, goes on in its own session and
//   worktree (goOn);
// - any other In Review or Done task gets a new build (rework.mjs restartBuild).
// With no said it takes up the words that waited, for the board server's pass, whose io it gets (resumeWaiting).
// → {running: whether a live run got them, restarted?: a new build starts, carried?: in the last one's worktree, anew?: a
// new builder takes the place of one with no session, waits?: what they wait on}
/** @param {any} site @param {string} key @param {import('./stored.d.ts').ResumeWords | null} said @param {{ctx?: any, io?: any}} from
 * @returns {Promise<Went>} */
async function sendBack(site, key, said, { ctx, io }) {
  const { item } = await loadToChange(site, key);
  const name = await cardName(site, key);
  if (!['progress', 'review', 'done'].includes(item.lane)) fail(`builder resume takes a task In Progress, In Review or Done; ${name} is in ${item.lane ?? 'todo'}`);
  const waiting = item.resume_waits?.said ?? [];
  const words = joined([...waiting, ...(said ? [said] : [])]);
  /** @param {Promise<Went>} going @returns {Promise<Went>} */
  const taken = async (going) => {
    const went = await going;
    if (waiting.length) await takeOff(site, key, waiting.at(-1).at);
    return went;
  };
  /** @param {'land' | 'run'} on @returns {Promise<Went>} */
  const wait = async (on) => {
    if (said) {
      await editItem(site, key, (it) => { (it.resume_waits ??= { said: [] }).said.push(said); });
      await appendStatus(site, key, on === 'land' ? 'resume-after-land' : 'resume-after-run', { text: said.text, summary: said.summary });
    }
    return { running: false, waits: on };
  };

  const building = item.lane === 'progress' ? await newsBuild(site, key) : null;
  if (item.lane === 'progress' && !building) fail(`${name} has no running or handed-back build to resume`);
  if (building && liveRun(site, key, building.agent, building.record)) return taken(resumeOrTell(site, key, building, words));
  // The land's marker outlasts its last write to the card, while it closes and cleans up.
  if (runningLand(name) || (item.lane !== 'done' && (await settledLand(site, key))?.state === 'landing')) return wait('land');
  // [One rule says whether a run works](../docs/adr/2026-12-31-1148-one-rule-says-whether-a-run-works.md): with no land
  // to wait on, what finishes here is a hand-back, which works in the build's worktree though its session may be gone.
  if (await finishing(site, key) && !liveRun(site, key, 'main', await readRecord(await builderFile(site, key)))) return wait('run');
  const card = await shownCard(site, key);
  // A block holds the resume of a build that isn't running; its end opens the unblocked wait that asks for it.
  const blocked = blockWordsOf(card);
  if (blocked) fail(`${name} is blocked ${blocked}; resume its build once nothing blocks it`);
  if (building) return taken(resumeClosed(site, key, building, words));

  const pr = card.prs.find((p) => !SHUT.includes(p.status));
  const after = pr ? null : endedAs(item, card);
  if (!after) {
    const went = await goOn(site, key, words, { pr, reopened: item.lane === 'done' || card.reopened, ctx });
    if (went) return taken(Promise.resolve(went));
  }
  if (await lastRunLives(site, key, io)) return wait('run');
  const branch = (await recordedWorktree(site, key))?.branch ?? pr?.headRefName;
  const { carried } = await restartBuild(site, key, card, words, { after, branch, ctx });
  return taken(Promise.resolve({ running: false, restarted: true, carried }));
}

// The words of several resumes as one's. The summary goes with the last words alone.
function joined(said) {
  return { text: said.map((s) => s.text).join('\n'), summary: said.length === 1 ? said[0].summary : undefined };
}
// The words that waited, up to the one said at last, come off the card.
const takeOff = (site, key, last) => editItem(site, key, (item) => {
  const left = (item.resume_waits?.said ?? []).filter((s) => s.at > last);
  if (left.length) item.resume_waits = { said: left }; else delete item.resume_waits;
});

// A build In Progress that isn't running: marked for the board server to resume the builder's own session, as an open
// record whose board-launched process is gone is.
async function resumeClosed(site, key, build, words) {
  if (build.agent === 'main' || resumable(build.record)) return resumeOrTell(site, key, build, words);
  // A dead lander with no session to resume gives way to the build it was landing.
  await editRecord(build.file, (lander) => { lander.done ??= new Date().toISOString(); });
  const file = await builderFile(site, key);
  return resumeOrTell(site, key, { agent: 'main', file, record: await readRecord(file) }, words);
}

// The build {agent, file, record} gets words, {text, summary}: marked rerun {at, from, text} for the board server to
// resume the builder's own session with them (build-resume.mjs takeRerun; pr as markRerun's), or, its run live, as news
// with a thread line saying so. One already marked (an earlier resume, a failed land: landFailed) keeps its mark, and
// the words join the news it resumes with. One with no session to resume gets a new build in its place (takeover.mjs).
// → {running, anew?}
async function resumeOrTell(site, key, build, words, pr) {
  if (await markRerun(site, key, build, { from: 'orchestrator', ...words }, pr)) return { running: false, ...(resumable(build.record) ? {} : { anew: true }) };
  await appendStatus(site, key, 'builder-told', words);
  return { running: true };
}

// The PR states that leave a card no PR to push to (ui-enums.js PR_STATE's).
const SHUT = ['merged', 'closed'];

// What an In Review or Done card with no open PR came to, as restartBuild takes it: landed, closed for one whose every PR
// closed unmerged, or null for a build that never landed. An unfinished land, or one with nothing to land, is a build's
// that hasn't landed, whatever an earlier one did. A pushed branch reads landed only in Done, the owner's word that
// they merged it.
function endedAs(item, card) {
  if (card.prs.length && card.prs.every((p) => p.status === 'closed')) return 'closed';
  const land = readLand(item);
  if (land) return land.sha ? 'landed' : null;
  return item.landed_sha || card.prs.length || (item.lane === 'done' && item.pushed) ? 'landed' : null;
}

// docs/adr/2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md
// builder resume on an In Review or Done task whose work never landed: the card moves to In Progress at once, and its
// build's record, closed by its finish, is marked rerun with words as its news, and pr when it has an open PR, so the
// board server resumes its builder's own session in the worktree and branch it kept, the worktree made again on that
// branch when it is gone; domain.mjs reads the mark as a run, so no settle moves the card back first. Its builder done
// finishes it as any build's does: it pushes to the open PR (finish.mjs sendForReview), or lands. With no PR the card no
// longer waits for the owner's Done or Merge (takeBack). An owner step stays on it throughout. A run already live on the
// card (a rebase run, whose card stays In Review) gets the words as news instead, the card left in the lane its runs
// give it. reopened has its ticket reopened too. → resumeOrTell's, or null when there is no build or branch to go on with
async function goOn(site, key, words, { pr, reopened, ctx }) {
  const file = await builderFile(site, key);
  const record = await readRecord(file);
  if (!record?.started || !builds(record)) return null;
  const build = { agent: 'main', file, record };
  if (liveRun(site, key, 'main', record)) {
    if (!pr) await takeBack(site, key);
    return resumeOrTell(site, key, build, words);
  }
  // The board's own rebase or CI fix run on a PR no Start led to is no build to send work to. A new build is refused as
  // any start is (ready-gate.mjs).
  refuseNoStart(await cardName(site, key), (await loadToChange(site, key)).item);
  const tree = await recordedWorktree(site, key);
  if (!tree) return null;
  if (!await isThere(tree)) {
    const made = await branchWorktree(site, parseKey(key).id, tree);
    if (!made) return null;
    const { path, branch, repo, aside } = made;
    await editRecord(file, (current) => { current.worktree = { path, branch, repo }; });
    if (aside) await appendStatus(site, key, 'leftover-moved', { to: aside });
  }
  if (!pr) await takeBack(site, key);
  const does = resumable(record) ? 'its builder resumes' : 'a new builder starts';
  const tickets = reopened && await boardSource(site);
  await moveCard(site, key, 'progress', pr ? `${does} on its open PR #${pr.number}` : `${does} in its worktree`, undefined, undefined,
    reopened ? (item) => oweTicketMove(item, tickets, 'restart') : undefined);
  // A reopened card waits for a build started since (domain.mjs), and this one started before.
  if (reopened) await editItem(site, key, (item) => { delete item.reopened_at; });
  const went = await resumeOrTell(site, key, build, words, pr?.number);
  if (reopened) await reopenCardTicket(site, key, ctx, 'restart');
  return went;
}

// The card's wait for the owner ends: the Done of a build that landed nothing, or the Merge of a verified one, whose
// land goes with it until its builder finishes again.
const takeBack = (site, key) => editItem(site, key, (item) => {
  delete item.nothing_landed_at;
  delete item.merge_ready;
  dropLand(item);
});

// Whether a run of the card's closed build, its builder's or its lander's, may still go, so no new build starts beside
// it. With the board server's io one that has finished is ended first (earlier-run.mjs endEarlierRun).
async function lastRunLives(site, key, io) {
  const { source } = await loadToChange(site, key);
  for (const file of await builderFiles(source.dir, parseKey(key).id)) {
    const record = await readRecord(file);
    if (!record?.done || !buildsCard(record)) continue;
    if (io ? await endEarlierRun(site, key, { file, record }, io) : await earlierRun(record) !== null) return true;
  }
  return false;
}

// The board server's pass over the words that waited (land-pass.mjs launchLanders, before it starts any land): each
// card's builder gets them once its land, or its last run, has ended. A card back in Todo, or that the owner marked Done
// since, wants them no more. A blocked card keeps them until its block ends, and one whose build a hold keeps until that
// lifts. One the resume refuses says why once, and is tried again at the next check.
export async function resumeWaiting(site, io, pass) {
  for (const { slug, file } of await itemSources(site)) {
    for (const item of (await readKept(file, null))?.items ?? []) {
      if (item.resume_waits) await leaveDue(`${slug}/${item.id}`, io, pass, () => resumeWaited(site, `${slug}/${item.id}`, item, io, pass));
    }
  }
}

async function resumeWaited(site, key, item, io, pass) {
  const { said, failed } = item.resume_waits;
  const log = (result, reason) => io.log({ call: 'builder-resume', key, result, reason, inputs: { said } });
  if (item.lane === 'todo' || (closedByOwner(item) && item.closed.at > said.at(-1).at)) {
    await takeOff(site, key, said.at(-1).at);
    return log('dropped', 'Its task closed or went back to Todo while the words waited.');
  }
  const card = await shownCard(site, key);
  if (card.doneAsked || blockWordsOf(card)) return;
  try {
    if ((await sendBack(site, key, null, { io })).waits) { pass.refused = true; return; }
    log('resumed', 'What its words waited on has ended.');
  } catch (e) {
    if (!(e instanceof BoardError) || isFailedRead(e)) throw e;
    const { hold, stopped, moved } = /** @type {any} */ (e);
    // A stop or a close has said so on the card.
    if (stopped || moved) return;
    if (hold) { pass.held = true; return; }
    pass.refused = true;
    if (failed === e.message) return;
    await editItem(site, key, (it) => { if (it.resume_waits) it.resume_waits.failed = e.message; });
    await appendStatus(site, key, 'resume-failed', { error: e.message });
    log('failed', e.message);
  } finally { io.stale(); }
}
