// [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
// The posting of a board's Mirror Linear issues: each message, question, prototype, page and report of a task's thread
// (board/mirror-lines.mjs) as a comment of its own on the task's issue, in order, and the edit of a question's comment
// once it is answered or closed. No status line crosses. A comment's id is made from the line it shows, so a line posted
// again, by a poll that overlaps or after a write that failed, is the comment that is there (linear.mjs postComment).
import { createHash } from 'node:crypto';
import { hubUrl, localUrl } from '../shared/tailnet.mjs';
import { ticketRef } from '../shared/refs.mjs';
import { commandOffer } from '../board/linear-command.mjs';
import { linearMirror, linearOffered, markMessageComment, markMirrored, markOffered, markQuestionComment } from '../board/linear-store.mjs';
import { mirrorLines } from '../board/mirror-lines.mjs';
import { recordPost } from '../board/outside-posts.mjs';
import { pagePictures } from '../board/page-check.mjs';
import { PICK_URL } from '../board/prototype-rounds.mjs';
import { pageTopic } from '../board/prototypes.mjs';
import { comment, outcomeOf, ownersComment, pageLink, picturesIn, questionComment, reportWords } from './comment-words.mjs';
import { passed, unread } from './overlap-cursor.mjs';

// The id of the comment that shows what parts name, in the form Linear takes, a version 4 UUID.
export function commentId(...parts) {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), `4${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}

// The command that task key waits for, when no comment has offered it since the task was marked as waiting and its issue
// is assigned to the owner (board/linear-command.mjs commandOffer). → {line, at: the ask it offers the command for}, or null
export async function offerOn(board, key, issue, linear) {
  const offer = await commandOffer(board.dir, key);
  if (!offer || await linearOffered(board.dir, key) === offer.at) return null;
  const me = linear.saved.viewer?.id;
  return me && (await linear.issueStates([issue])).get(issue)?.assignee === me ? offer : null;
}

const linkOf = (board, link) => {
  if (/^https?:/.test(link)) return { url: link, own: false };
  const base = (() => { try { return hubUrl(board.route); } catch { return localUrl(board.route); } })();
  return { url: `${base}${link}`, own: true };
};
const picksOf = (q) => PICK_URL.test(q.url || '');

// board's mirror, over tasks, those whose issue it covers: what their threads hold since the last poll. The mirror starts
// from the first poll that sees the setting on, copying nothing written before. A comment that goes writes nothing on the
// board and one that fails a red line on its task (board/outside-posts.mjs recordPost); its task's later lines wait
// behind it for the next poll. failed takes what else went wrong.
export async function mirrorThreads(board, tasks, linear, failed, now) {
  if (!tasks.length) return;
  let lines;
  try { lines = await mirrorLines(board.dir, tasks.map((t) => t.key)); }
  catch (e) { failed.push(`${board.route}: could not read its tasks' threads for Linear (${e.message})`); return; }
  for (const task of tasks) {
    const on = { board, task, linear, lines, failed, name: linear.saved.viewer?.name ?? 'The owner', now: new Date(now) };
    await recorded(on, "the thread's new lines", () => postLines(on));
    await recorded(on, "a question's answer", () => editQuestions(on));
  }
}

// Runs post, which gives the link of the last comment it made, or none, and records on the task whether it went.
async function recorded({ board, task, now }, what, post) {
  const at = { key: task.key, source: 'linear', what, ticket: ticketRef(task.ticket) };
  let link;
  try { link = await post(); } catch (e) { await recordPost(board.dir, { ...at, error: e.message }, now); return; }
  if (link) await recordPost(board.dir, { ...at, link }, now);
}

// The task's new lines, each marked once it is on the issue or needs no comment. The last comment of kickflip's ends with
// the command the task waits for, which goes alone when no line to end came with the wait.
async function postLines(on) {
  const { board, task, linear, lines } = on;
  const { key, ticket } = task;
  const mirror = await linearMirror(board.dir);
  let cursor = { at: mirror.at[key] ?? mirror.since, from: mirror.from?.[key], ids: mirror.ids?.[key] };
  const start = cursor;
  const fresh = lines.threads.get(key).filter((line) => unread(start, line.id, line.ts));
  if (!fresh.length) return undefined;
  const offer = await offerOn(board, key, ticket, linear);
  const ends = offer && fresh.findLast(({ said }) => said?.by && !said.questions);
  let link;
  for (const line of fresh) {
    if (line.said) link = await postLine(on, line, line === ends ? offer.line : undefined) ?? link;
    cursor = passed(cursor, [[line.id, line.ts]]);
    if (line.said || line === fresh.at(-1)) await markMirrored(board.dir, key, cursor);
    if (line === ends) await markOffered(board.dir, key, offer.at);
  }
  if (offer && !ends) {
    link = (await linear.postComment(ticket, comment('Orchestrator', offer.line), { id: commentId(board.route, key, 'offer', offer.at) })).url;
    await markOffered(board.dir, key, offer.at);
  }
  return link;
}

// One line's comment, its words ending with offer when given. → its link, or undefined where it makes none
async function postLine(on, { id: line, said }, offer) {
  const { board, task: { key, ticket }, linear, lines, name } = on;
  if (said.questions) return postQuestions(on, said.questions);
  const { comments, questions } = await linearMirror(board.dir);
  // An answer is told by the edit of its question's comment, and a question asked before the mirror has none.
  if (said.answers?.every((id) => questions[id])) return undefined;
  const id = commentId(board.route, key, line);
  if (!said.by) {
    const { url } = await linear.postComment(ticket, ownersComment(name, said.text), { id });
    await markMessageComment(board.dir, key, said.event, id);
    return url;
  }
  const pictures = said.link ? await uploaded(on, id, { topic: said.topic, link: said.link, title: said.title ?? 'The page' }) : [];
  const words = said.title ? `**${said.title}**` : said.report ? reportWords(said.text) : said.text;
  const body = comment(said.by, words, picturesIn(pictures), said.link && pageLink(linkOf(board, said.link), name), offer);
  return (await linear.postComment(ticket, body, { id, parent: threadOf(said.to, { lines, questions, comments: comments[key] }) })).url;
}

// The first comment of the thread that a reply to event goes in: the Linear comment's that the event brought in, the
// answered question's, or the owner's message's. undefined when none of them is on the issue.
function threadOf(event, { lines, questions, comments }) {
  if (!event) return undefined;
  return lines.linearThreads.get(event) ?? questions[lines.answered.get(event)]?.comment ?? comments?.[event];
}

// Each question of ids as a comment of its own, kept so that its answer edits it.
async function postQuestions(on, ids) {
  const { board, task: { key, ticket }, linear, lines } = on;
  const { questions } = await linearMirror(board.dir);
  let link;
  for (const id of ids) {
    const q = lines.questions.get(id);
    if (!q || questions[id]) continue;
    const at = commentId(board.route, key, 'question', id);
    const topic = picksOf(q) ? pageTopic(q.url) : undefined;
    const pictures = topic ? await uploaded(on, at, { topic, keys: q.options.map((o) => o.id) }) : [];
    link = (await linear.postComment(ticket, wordsOf(on, q, pictures), { id: at })).url;
    await markQuestionComment(board.dir, id, { key, comment: at, question: q.question, pictures, outcome: outcomeOf(q, { name: on.name, picks: picksOf(q) }) });
  }
  return link;
}
const wordsOf = ({ board, name }, q, pictures) => questionComment(q, { name, by: q.asked_by?.run?.label ?? 'Orchestrator', picks: picksOf(q), pictures, ...(q.url ? { link: linkOf(board, q.url) } : {}) });

// Edits the comment of each of the task's questions that ended, or was answered again, since the comment last said how.
// One that is gone from Linear is left at that. → the task's issue once something was edited
async function editQuestions(on) {
  const { board, task, linear, lines, name } = on;
  let link;
  for (const [id, kept] of Object.entries((await linearMirror(board.dir)).questions)) {
    const q = kept.key === task.key && lines.questions.get(id);
    if (!q) continue;
    const outcome = outcomeOf(q, { name, picks: picksOf(q) });
    if (outcome === kept.outcome) continue;
    await linear.editComment(kept.comment, wordsOf(on, q, kept.pictures));
    await markQuestionComment(board.dir, id, { ...kept, outcome });
    link = task.ticket;
  }
  return link;
}

// The pictures of a page, each put in Linear's storage. A page that can't be drawn goes without, its comment holding the
// rest; a picture Linear doesn't take holds the comment back. → [{alt, url}]
async function uploaded({ board, linear, failed }, id, page) {
  const draw = pagePictures();
  if (!draw || /^https?:/.test(page.link ?? '')) return [];
  let pictures;
  try { pictures = await draw(board.dir, page); }
  catch (e) { failed.push(`${board.route}: could not draw ${page.topic ?? page.link} for Linear (${e.message})`); return []; }
  const urls = [];
  for (const [i, { alt, png }] of pictures.entries()) urls.push({ alt, url: await linear.uploadPicture(`${id}-${i + 1}.png`, png) });
  return urls;
}
