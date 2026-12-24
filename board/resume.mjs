// The orchestrator's builder resume: its words reach a running build as news, or resume a build that isn't running in
// its builder's own session, an In Review task's included.
import { existsSync } from 'node:fs';
import { ownerMessages } from './owner-words.mjs';
import { editRecord } from './edit-item.mjs';
import { editJSON, readJSON } from './files.mjs';
import { liveRun } from './builder-news.mjs';
import { blockWordsOf } from './domain.mjs';
import { builds } from './agent-kinds.mjs';
import { fail, needSite, optional, text } from './checks.mjs';
import { appendStatus, cardName, loadItem, moveCard, parseKey, shownCard } from './cards.mjs';
import { settledLand } from './land-moves.mjs';
import { dropLand, LAND_STATES, readLand } from './land-state.mjs';
import { restartReopened } from './rework.mjs';
import { builderFile, markRerun, newsBuild, readRecord, recordedWorktree, resumable } from './runs.mjs';

// The owner's words in the message event id on the card, as a relay quotes them. → "Owner, verbatim: …"
async function ownerQuote(site, key, id) {
  const message = (await ownerMessages(site)).find((m) => m.event.id === id);
  if (message?.event.kind !== 'item-message' || message.event.data?.key !== key) fail(`--quote ${id} must name an owner message on ${await cardName(site, key)}`);
  return `Owner, verbatim: "${message.text || 'see the files on its thread'}"`;
}

// `builder resume <key> --text <t> [--quote <event id>]`, the orchestrator's: --quote puts the owner's message, word for
// word, ahead of the text (the text may then be left out); on a running build the text is news for it, with a thread line
// saying so; on a handed-back build, or one whose land is in a state builder resume acts on (land-state.mjs LAND_STATES),
// it is news too, and the record is marked rerun {at, from, text} for the board server to
// resume the builder's own session with it (build-resume.mjs takeRerun); so is an open build whose process is gone. A build already
// marked (an earlier resume, a failed land: landFailed) keeps its mark, and the text joins the news it resumes with.
// A build with no session of its own to resume gets a new one in its place (takeover.mjs takeOver).
// An In Review task goes back to building (reworkInReview). A Done task, or a reopened one nothing has built since, gets
// a new build (rework.mjs restartReopened). summary is what the thread's line shows of the words. ctx is reopenTicket's.
// → {running, restarted?, anew?}
/** @param {any} site @param {string} key @param {string} [said] @param {{quote?: string, summary?: string}} [f] @param {any} [ctx]
 * @returns {Promise<{running: boolean, restarted?: boolean, anew?: boolean}>} */
export async function builderResume(site, key, said, { quote, summary } = {}, ctx) {
  needSite(site);
  const whole = quote === undefined ? text(said, '--text') : [await ownerQuote(site, key, quote), said === undefined ? '' : text(said, '--text')].filter(Boolean).join('\n');
  const words = { text: whole, summary: optional(summary, (v) => text(v, '--summary')) };
  const { item } = await loadItem(site, key);
  const name = await cardName(site, key);
  if (await reopenedForWork(site, key, item)) {
    await restartReopened(site, key, name, words, ctx);
    return { running: false, restarted: true };
  }
  if (item.lane === 'review') return reworkInReview(site, key, name, item, words);
  if (item.lane !== 'progress') fail(`builder resume takes a task In Progress or In Review; ${name} is in ${item.lane ?? 'todo'}`);
  const build = await newsBuild(site, key);
  if (!build) fail(`${name} has no running or handed-back build to resume`);
  // An open record whose board-launched process is gone resumes in its own session, as a handed-back one does.
  if (liveRun(site, key, build.agent, build.record)) return resumeOrTell(site, key, build, words);
  const land = await settledLand(site, key);
  if (land && !LAND_STATES[land.state].commands.includes('builder resume')) fail(`${name} is landing: stop it with land stop first, or wait for it`);
  // A block holds the resume of a build that isn't running; its end opens the unblocked wait that asks for it.
  const blocked = blockWordsOf(await shownCard(site, key));
  if (blocked) fail(`${name} is blocked ${blocked}; resume its build once nothing blocks it`);
  if (build.agent === 'main' || resumable(build.record)) return resumeOrTell(site, key, build, words);
  // A dead lander with no session to resume gives way to the build it was landing.
  await editRecord(build.file, (lander) => { lander.done ??= new Date().toISOString(); });
  const file = await builderFile(site, key);
  return resumeOrTell(site, key, { agent: 'main', file, record: await readRecord(file) }, words);
}

// The build {agent, file, record} gets words, {text, summary}: marked for the board server to resume (pr as markRerun's), or, its run
// live, as news with a thread line saying so. → {running: whether a live run got them, anew?: whether a new build starts
// in place of one with no session to resume}
async function resumeOrTell(site, key, build, words, pr) {
  if (await markRerun(site, key, build, { from: 'orchestrator', ...words }, pr)) return { running: false, ...(resumable(build.record) ? {} : { anew: true }) };
  await appendStatus(site, key, 'builder-told', words);
  return { running: true };
}

// The PR states that leave a card no PR to push to (ui-enums.js PR_STATE's).
const SHUT = ['merged', 'closed'];

// Whether the resume restarts the card's work: it is Done, one its owner step or release holds in In Review not among
// them (stored Done, shown elsewhere), or it is reopened In Review with no open PR and no build since its reopening.
async function reopenedForWork(site, key, item) {
  const card = await shownCard(site, key);
  if (item.lane === 'done') return card.lane === 'done';
  if (item.lane !== 'review' || !card.reopened || card.prs.some((p) => !SHUT.includes(p.status))) return false;
  const record = await readJSON(await builderFile(site, key), null);
  return !(record?.started && String(record.started) > String(item.reopened_at));
}

// docs/adr/2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md
// [Every lane move but into Done and out of Todo is the orchestrator's](../docs/adr/2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md)
// builder resume on an In Review task: the card moves to In Progress at once, and its build's record, closed by its
// finish, is marked rerun with words as its news, and pr when it has an open PR, so the board server resumes its
// builder's own session in the worktree and branch it kept; domain.mjs reads the mark as a run, so no settle moves the
// card back first. Its builder done finishes it as any build's does: it pushes to the open PR (finish.mjs
// sendForReview), or lands. With no PR the card no longer waits for the owner's Done or Merge (takeBack). An owner step
// stays on it throughout. A run already live on the card (a rebase run, whose card stays In Review) gets the words as
// news instead, the card left in the lane its runs give it. → resumeOrTell's
async function reworkInReview(site, key, name, item, words) {
  const card = await shownCard(site, key);
  const pr = card.prs.find((p) => !SHUT.includes(p.status));
  if (!pr) {
    const [shut] = card.prs;
    if (shut) fail(`${name}'s PR #${shut.number} is ${shut.status}, so builder resume has no open PR to push to; file the rework as a new task`);
    const land = readLand(item);
    // A reopened card's landed commit is its earlier build's.
    if (land ? land.sha : !card.reopened && item.landed_sha) fail(`${name}'s build landed, so builder resume has nothing to resume; file the rework as a new task`);
    if (land?.state === 'landing') fail(`${name} is landing: stop it with land stop first, or wait for it`);
  }
  const blocked = blockWordsOf(card);
  if (blocked) fail(`${name} is blocked ${blocked}; resume its build once nothing blocks it`);
  const file = await builderFile(site, key);
  const record = await readJSON(file, null);
  const live = record?.started && builds(record) && liveRun(site, key, 'main', record);
  if (live) {
    if (!pr) await takeBack(site, key);
    return resumeOrTell(site, key, { agent: 'main', file, record }, words);
  }
  if (!record?.started || !builds(record)) fail(`${name} has no build to resume`);
  const tree = await recordedWorktree(site, key);
  if (!tree || !existsSync(tree.path)) fail(`${name}'s worktree ${tree?.path ?? ''} is gone, so its builder can't resume there; start a new build instead`);
  if (!pr) await takeBack(site, key);
  const does = resumable(record) ? 'its builder resumes' : 'a new builder starts';
  await moveCard(site, key, 'progress', pr ? `${does} on its open PR #${pr.number}` : `${does} in its worktree`);
  return resumeOrTell(site, key, { agent: 'main', file, record }, words, pr?.number);
}

// The card's wait for the owner ends: the Done of a build that landed nothing, or the Merge of a verified one, whose
// land goes with it until its builder finishes again.
async function takeBack(site, key) {
  const { source } = await loadItem(site, key);
  const { id } = parseKey(key);
  await editJSON(source.file, (itemFile) => {
    const item = itemFile.items.find((it) => it.id === id);
    delete item.nothing_landed_at;
    delete item.merge_ready;
    dropLand(item);
  });
}
