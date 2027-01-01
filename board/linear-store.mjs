// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
// Linear comments, from the board's side. data/linear-comments.json {heard, heard_from, heard_ids, replies, offered,
// mirror}:
// heard, heard_from and heard_ids, the at, from and ids of the hub's cursor (tickets/overlap-cursor.mjs) over the
// comments on the board's Linear issues (tickets/linear-comments.mjs);
// replies {"<reply file name>": {key, issue, comment?, posted_at?}}, each orchestrator reply to a woken Linear comment, in
// the order written, for the hub to post on its issue, with posted_at once it has, and "linear:<comment id>": {key, issue,
// comment?, text, posted_at?} the board's answer to a command in that comment (linear-command.mjs), comment being the
// first of the thread it goes in; offered {<task key>: at}, the
// ask whose command each task's issue was last offered; and mirror {since, at: {<task key>:
// ts}, from: {<task key>: ts}, ids: {<task key>: {<line id>: ts}}, comments: {<task key>: {<event id>: <comment id>}},
// questions: {<question id>: MirroredQuestion}, mine?: {<task key>: boolean}, relations?: MirroredRelations}, while Mirror Linear issues is on: when
// the hub first saw it on, each task's cursor over the thread lines it took, the comment that each message the owner wrote
// on the board, and each question, is on its issue and, while Pull in
// issues is Assigned, whether each task's issue was the owner's when the hub last read it
// ([Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md),
// [A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md),
// [On Assigned, the mirror posts only to the owner's issues](../docs/adr/2026-12-25-0739-on-assigned-the-mirror-posts-only-to-the-owners-issues.md)).
// Its files are written through files.mjs.
import path from 'node:path';
import fs from 'node:fs/promises';
import { editJSON, readJSON } from './files.mjs';

// A question's comment: its task, the comment's id, the question's words, the pictures in it, and how it ended as the
// comment last said, '' while it is open.
/** @typedef {{key: string, comment: string, question: string, pictures: {alt: string, url: string}[], outcome: string}} MirroredQuestion */
// seen: the relations between the board's tasks that Linear had too when the hub last matched them; said: those a line on
// their tasks already says couldn't be matched (tickets/linear-relations.mjs).
/** @typedef {{seen: import('../tickets/relation-compare.mjs').Relation[], said: import('../tickets/relation-compare.mjs').Relation[]}} MirroredRelations */

const fileOf = (site) => path.join(site, 'data', 'linear-comments.json');
const read = (site) => readJSON(fileOf(site), {});

// → the heard cursor, or null before the hub's first read
export async function linearHeard(site) {
  const { heard, heard_from: from, heard_ids: ids } = await read(site);
  return heard ? { at: heard, from, ids } : null;
}
/** @param {string} site @param {import('../tickets/overlap-cursor.mjs').Cursor} cursor */
export const markLinearHeard = (site, { at, from, ids }) =>editJSON(fileOf(site), (all) => Object.assign(all, { heard: at, heard_from: from, heard_ids: ids }));

// reply: writeReply's queued for a Linear comment, {key, name, issue, comment}.
export const queueLinearReply = (site, { key, name, issue, comment }) => editJSON(fileOf(site), (all) => { all.replies = { ...all.replies, [name]: { key, issue, comment } }; });
// The board's own answer to the command in comment name, queued among the replies; linearAnswered: whether it was.
export const queueLinearAnswer = (site, { key, name, issue, comment, text }) => editJSON(fileOf(site), (all) => { all.replies = { ...all.replies, [name]: { key, issue, comment, text } }; });
export const linearAnswered = async (site, name) => Boolean((await read(site)).replies?.[name]);
// The replies not yet posted, in the order written: [{name, key, issue, comment, text, reply: its reply file's name, or
// undefined for the board's own answer}].
export async function linearOutbox(site) {
  const { replies = {} } = await read(site);
  return Promise.all(Object.entries(replies).filter(([, r]) => !r.posted_at).map(async ([name, r]) => (r.text !== undefined ? { name, ...r }
    : { name, ...r, reply: name, text: await fs.readFile(path.join(site, 'data', 'replies', `${name}.md`), 'utf8') })));
}
export const markLinearPosted = (site, name) => editJSON(fileOf(site), (all) => { all.replies[name].posted_at = new Date().toISOString(); });

// When task key was marked as waiting on the ask whose command its issue was last offered, or undefined; markOffered
// once the comment that offers it is on the issue.
export const linearOffered = async (site, key) => (await read(site)).offered?.[key];
export const markOffered = (site, key, at) => editJSON(fileOf(site), (all) => { all.offered = { ...all.offered, [key]: at }; });

// → the mirror as stored while it runs, else null
export const linearMirror = async (site) => (await read(site)).mirror ?? null;
export const endMirror = (site) => editJSON(fileOf(site), (all) => { all.mirror = undefined; });
/**
 * Starts the mirror at now unless it runs, and keeps whose each task's issue is. mine: whether it is the owner's, by task
 * key, or null while every issue is mirrored. A task whose issue wasn't covered and now is starts from now. So does every
 * task of a mirror stored without comments, which an earlier kickflip kept: what it passed over never posts late.
 * @param {string} site @param {Record<string, boolean> | null} mine @param {string} now
 */
export const settleMirror = (site, mine, now) => editJSON(fileOf(site), (all) => {
  if (!all.mirror?.comments) all.mirror = { since: now, at: {}, comments: {}, questions: {}, mine: all.mirror?.mine };
  const { mirror } = all;
  for (const [key, was] of Object.entries(mirror.mine ?? {})) {
    if (was || (mine && !mine[key])) continue;
    mirror.at[key] = now;
    delete mirror.from?.[key];
    delete mirror.ids?.[key];
  }
  mirror.mine = mine ? { ...mirror.mine, ...mine } : undefined;
});
// Whether the mirror covers task key's issue, by the board's Mirror Linear issues and Pull in issues settings and whose
// the issue was when the hub last read it. One it doesn't cover behaves as with the mirror off.
export const mirrorCovers = async (site, { linear_mirror, pull_issues }, key) => linear_mirror
  && (pull_issues !== 'assigned' || (await linearMirror(site))?.mine?.[key] === true);
// The comment that a message the owner wrote on the board, by its event, is on task key's issue, and the one a question is.
export const markMessageComment = (site, key, event, comment) => editJSON(fileOf(site), ({ mirror }) => { mirror.comments[key] = { ...mirror.comments[key], [event]: comment }; });
/** @param {string} site @param {string} id @param {MirroredQuestion} question */
export const markQuestionComment = (site, id, question) => editJSON(fileOf(site), ({ mirror }) => { mirror.questions[id] = question; });
/** Keeps relations while the mirror runs. @param {string} site @param {MirroredRelations} relations */
export const markRelations = (site, relations) => editJSON(fileOf(site), ({ mirror }) => { if (mirror) mirror.relations = relations; });
// The question that comment asks on its issue, {id, question}, or undefined.
export async function questionIn(site, comment) {
  const [id, kept] = Object.entries((await linearMirror(site))?.questions ?? {}).find(([, q]) => q.comment === comment) ?? [];
  return id && { id, question: kept.question };
}
// Task key's cursor once the lines it takes are on its issue, or need no comment.
export const markMirrored = (site, key, { at, from, ids }) => editJSON(fileOf(site), ({ mirror }) => {
  mirror.at[key] = at;
  mirror.from = { ...mirror.from, [key]: from };
  mirror.ids = { ...mirror.ids, [key]: ids };
});
