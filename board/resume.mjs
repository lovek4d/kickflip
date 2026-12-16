// The orchestrator's builder resume: its words reach a running build as news, or resume a build that isn't running in
// its builder's own session, an In Review task's on its open PR.
import { existsSync } from 'node:fs';
import { shownEvents } from './snapshot.mjs';
import { readJSON } from './files.mjs';
import { pidAlive } from './headless.mjs';
import { blockWordsOf } from './domain.mjs';
import { builds } from './agent-kinds.mjs';
import { fail, needSite, text } from './checks.mjs';
import { appendStatus, cardName, loadItem, moveCard, shownCard } from './cards.mjs';
import { builderFile, markRerun, newsBuild, passNews, recordedWorktree, resumable } from './runs.mjs';

// The owner's words in the message event id on the card, as a relay quotes them. → "Owner, verbatim: …"
async function ownerQuote(site, key, id) {
  const event = (await shownEvents(site)).find((e) => e.id === id);
  if (event?.kind !== 'item-message' || event.data?.key !== key) fail(`--quote ${id} must name an owner message on ${await cardName(site, key)}`);
  return `Owner, verbatim: "${String(event.data.text || '').trim() || 'see the files on its thread'}"`;
}

// `builder resume <key> --text <t> [--quote <event id>]`, the orchestrator's: --quote puts the owner's message, word for
// word, ahead of the text (the text may then be left out); on a running build the text is news for it, with a thread line
// saying so; on a handed-back build it is news too, and the record is marked rerun {at, from, text} for the board server to
// resume the builder's own session with it (build-resume.mjs takeRerun); so is an open build whose process is gone. A build already
// marked (an earlier resume, a failed land: landFailed) keeps its mark, and the text joins the news it resumes with.
// An In Review task with an open PR goes back to building on it (reworkOnPR). → {running}
export async function builderResume(site, key, said, quote) {
  needSite(site);
  const words = quote === undefined ? text(said, '--text') : [await ownerQuote(site, key, quote), said === undefined ? '' : text(said, '--text')].filter(Boolean).join('\n');
  const { item } = await loadItem(site, key);
  const name = await cardName(site, key);
  if (item.lane === 'review') return reworkOnPR(site, key, name, words);
  if (item.lane !== 'progress') fail(`builder resume takes a task In Progress, or In Review with an open PR; ${name} is in ${item.lane ?? 'todo'}`);
  const build = await newsBuild(site, key);
  if (!build) fail(`${name} has no running or handed-back build to resume`);
  const { file, record } = build;
  // An open record whose board-launched process is gone resumes in its own session, as a handed-back one does.
  const gone = !record.done && Number.isInteger(record.session?.pid) && !pidAlive(record.session.pid);
  if (!record.done && !gone) {
    await passNews(site, key, { from: 'orchestrator', text: words });
    await appendStatus(site, key, 'builder-told', { text: words });
    return { running: true };
  }
  // A block holds the resume of a build that isn't running; its end opens the unblocked wait that asks for it.
  const blocked = blockWordsOf(await shownCard(site, key));
  if (blocked) fail(`${name} is blocked ${blocked}; resume its build once nothing blocks it`);
  if (!resumable(record)) fail(`${name}'s build has no Claude session the board launched to resume; start a new build instead`);
  await markRerun(site, key, file, { from: 'orchestrator', text: words });
  return { running: false };
}

// The PR states that leave a card no PR to push to (ui-enums.js PR_STATE's).
const SHUT = ['merged', 'closed'];

// docs/adr/2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md
// builder resume on an In Review task with an open PR: the card moves to In Progress at once, and its build's record,
// closed by the PR's opening, is marked rerun {pr} with words as its news, so the board server resumes its builder's own
// session in the worktree and branch it kept; domain.mjs reads the mark as a run, so no settle moves the card back
// first. Its builder done pushes to that PR (finish.mjs sendForReview), which returns the card to In Review; an owner
// step stays on it throughout. → {running: false}
async function reworkOnPR(site, key, name, words) {
  const card = await shownCard(site, key);
  const pr = (card?.prs ?? []).find((p) => !SHUT.includes(p.status));
  if (!pr) {
    const shut = card?.prs?.[0];
    fail(shut ? `${name}'s PR #${shut.number} is ${shut.status}, so builder resume has no open PR to push to; file the rework as a new task`
      : `${name} is In Review with no PR: on a board that lands without pull requests that means its build landed, so builder resume has no PR to push to; file the rework as a new task`);
  }
  const blocked = blockWordsOf(card);
  if (blocked) fail(`${name} is blocked ${blocked}; resume its build once nothing blocks it`);
  const file = await builderFile(site, key);
  const record = await readJSON(file, null);
  if (!record?.started || !builds(record) || !resumable(record)) fail(`${name}'s build has no Claude session the board launched to resume; start a new build instead`);
  const tree = await recordedWorktree(site, key);
  if (!tree || !existsSync(tree.path)) fail(`${name}'s worktree ${tree?.path ?? ''} is gone, so its builder can't resume there; start a new build instead`);
  await moveCard(site, key, 'progress', `its builder resumes on its open PR #${pr.number}`);
  await markRerun(site, key, file, { from: 'orchestrator', text: words }, pr.number);
  return { running: false };
}
