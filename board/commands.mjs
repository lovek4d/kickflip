// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
// The board's commands, apart from the argv that names them: each is [positional args, allowed flags, run], and
// runCommand checks a call's arguments and flags and runs it. The CLI (bin/board.mjs main) parses argv into a call;
// the board server's MCP endpoint (mcp.mjs) maps a tool's input onto one. Both print or return the lines it gives.
import { readiness } from '../hub/readiness.mjs';
import { readSlack, setSlack, signOffLine } from '../hub/slack.mjs';
import { routeRecord } from '../hub/routes.mjs';
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import * as slackStore from './slack-store.mjs';
import { queueLinearReply } from './linear-store.mjs';
import { queueGithubIssueReply } from './github-issue-store.mjs';
import { followReleaseHome } from './permissions.mjs';
import * as schedules from './schedules.mjs';
import { keyRef, VISUAL, waitsHistory, waitsHistoryLines } from './domain.mjs';
import { cardTiming, cardTimingLines, timingDays, timingDaysLines } from './timing.mjs';
import { boardWorktree, builderRepo, joiningLand, landInTurn, mergeHelper, nodeTests, passTests, removeClosedWorktree, repoRun, worktreePath } from './worktree.mjs';
import { ownTests } from './affected.mjs';
import { pidAlive } from './headless.mjs';
import { fileFindings } from './arch-review.mjs';
import { finishCard, landHeld } from './finish.mjs';
import { bump, queueLines, stallCard, stopLand } from './stop.mjs';
import * as runs from './runs.mjs';
import { boardAt } from '../hub/boards.mjs';
import { boardRepo } from '../hub/board-repo.mjs';
import { checkArtifactReads, checkTakesRender } from './render-check.mjs';
import { builtCards } from './snapshot.mjs';
import { readEvents, readWaitsRecords } from './files.mjs';
import { recommendReply } from './recommend.mjs';
import { briefLines, memoryFile } from './brief.mjs';
import { prototypeBase } from './prototype-base.mjs';
import { detachedIn } from './detached.mjs';
import { readScript, scriptFileOf, scriptHomeOf, writeScript } from './build-script.mjs';
import { readInbox, waitsAgain } from '../bin/event-lines.mjs';
import { reviewOverlap } from './review-overlap.mjs';
import { fillRefs, parseRef, refLink, refsFault, RefError } from '../shared/refs.mjs';

export class UsageError extends Error {}
// The flags that take no value: argv's --<name> alone, an MCP tool's true.
export const BOOLEAN = new Set(['new-ticket', 'done', 'clear-status', 'clear-next', 'urgent', 'now', 'clear-eta', 'blocked', 'unblocked', 'idle', 'wait', 'hub', 'clear-install', 'force', 'worktree', 'dispatch', 'writes', 'implement', 'close', 'split', 'no-reply', 'cancel', 'chain']);

// docs/adr/2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md: the link flags the task
// commands took before each was named for its row on the card.
const RENAMED_LINKS = { from: '--parent', 'split-of': '--parent <task> --split', after: '--blocked-by', before: '--blocks', deps: '--blocked-by' };
// A command's flags, each a value, or a list for a flag its allowed list names as ...<name>, which may repeat.
// docs/adr/2026-12-05-0243-an-artifact-is-checked-to-scroll-and-publishes-as-a-claude-artifact.md: artifact is the
// owner's word for the visual kind the board stores, so --kind, --phase and --request artifact read visual.
const ARTIFACT_FLAGS = ['kind', 'phase', 'request'];
function flagsOf(name, allowed, flags) {
  const repeated = new Set(allowed.filter((a) => a.startsWith('...')).map((a) => a.slice(3)));
  const known = new Set(allowed.map((a) => a.replace(/^\.\.\./, '')));
  const unknown = Object.keys(flags).filter((k) => !known.has(k));
  const renamed = name.startsWith('item ') && unknown.find((k) => RENAMED_LINKS[k]);
  if (renamed) throw new UsageError(`--${renamed} is now ${RENAMED_LINKS[renamed]}, the name of its link on the card`);
  if (unknown.length) throw new UsageError(`${name} does not take ${unknown.map((k) => '--' + k).join(', ')}`);
  return Object.fromEntries(Object.entries(flags).map(([k, v]) => {
    if (v === true || repeated.has(k)) return [k, v];
    if (v.length > 1) throw new UsageError(`--${k} is given twice`);
    return [k, ARTIFACT_FLAGS.includes(k) && v[0] === 'artifact' ? VISUAL : v[0]];
  }));
}

/*
 * Flags whose value is shown to the owner as written. A bare file path there is a slip that posts
 * the path itself (a reply once read "/private/tmp/…/exp-reply.html"), so it is refused: one
 * token that names an existing file, or that looks like a path to a document.
 */
const TEXT_FLAGS = ['text', 'note', 'notes', 'heading', 'summary', 'title', 'body', 'next', 'progress', 'install-label', 'confirmed', 'asked', 'task', 'reason'];
const DOC_PATH = /^(?:\/|~\/|\.{1,2}\/)\S*\.(?:html?|md|json|txt)$/;

function looksLikePath(value) {
  const v = value.trim();
  if (!v || /\s/.test(v)) return false;
  if (DOC_PATH.test(v)) return true;
  try { return fs.statSync(v).isFile(); } catch { return false; }
}

function checkInputs(allowed, opts) {
  for (const name of TEXT_FLAGS) {
    if (typeof opts[name] !== 'string' || !looksLikePath(opts[name])) continue;
    const hint = allowed.includes('file') ? `; for a file use --file ${opts[name].trim()}` : '';
    throw new UsageError(`--${name} takes text, not a file path (${opts[name].trim()})${hint}`);
  }
  if (typeof opts.file === 'string' && opts.file !== '-' && !fs.existsSync(opts.file)) {
    throw new UsageError(`--file ${opts.file}: no such file`);
  }
}

// The commands whose text reaches the owner, and the flags that hold it: they refuse a question's id (store.refuseQuestionIds).
const TO_OWNER = {
  thread: ['text'], reply: ['text'], 'item set': ['text'], 'item add': ['text'], 'item triage': ['text'],
  'builder answer': ['text'], push: ['title', 'body'],
};
// docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md: the commands whose
// text leaves the board, and the flags that hold it: they refuse a task key, naming the ticket, PR or commit to cite
// (store.refuseCites). review post's file, a builder's --body-file and a reply into Slack are checked where they're read.
const OUTSIDE = {
  'pr comment': ['body'], 'pr reply': ['body'], 'slack answer': ['text'], 'slack say': ['text'],
  'builder done': ['title'], 'builder verified': ['title'],
};
// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md: an agent names each PR, issue or
// ticket in its words with a --ref '<json>' and a {refN} placeholder where it goes. refsWith reads the --ref values and
// refuses words whose placeholders and refs disagree, or that write a PR or issue bare. → [ref]
const refsGiven = (f) => (f.ref || []).map((value) => {
  try { return parseRef(value); } catch (e) { throw e instanceof RefError ? new UsageError(e.message) : e; }
});
function refsWith(f, texts) {
  const refs = refsGiven(f);
  const fault = refsFault(texts, refs);
  if (fault) throw new store.BoardError(fault);
  return refs;
}
// A --title with each placeholder written in full: a title is a PR's title and a commit's subject
// (docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md). undefined stays undefined.
const titleWith = (title, refs) => (title === undefined ? undefined : fillRefs(title, refs));
// A question file's words: each question and option label, one line, and each context and option detail, markdown.
const questionWords = (input) => [input].flat().filter((q) => q && typeof q === 'object')
  .flatMap((q) => [q.question, q.context, ...(Array.isArray(q.options) ? q.options.flatMap((o) => [o?.label, o?.detail]) : [])]);
// The question file input with each placeholder in its words written out: a line's as the long form, markdown's as a
// link. Questions go to the owner's sheet and to Slack as written, so they keep no refs of their own.
function questionsWithRefs(input, refs) {
  if (!refs.length) return input;
  const fill = (record, key, form) => (typeof record[key] === 'string' ? { [key]: fillRefs(record[key], refs, form) } : {});
  const each = (q) => (!q || typeof q !== 'object' ? q : {
    ...q, ...fill(q, 'question'), ...fill(q, 'context', refLink),
    ...(Array.isArray(q.options) ? { options: q.options.map((o) => (!o || typeof o !== 'object' ? o : { ...o, ...fill(o, 'label'), ...fill(o, 'detail', refLink) })) } : {}),
  });
  return Array.isArray(input) ? input.map(each) : each(input);
}
const readInput = (file) => fs.readFileSync(file === '-' ? 0 : file, 'utf8');
const renderCheck = () => (process.env.KICKFLIP_RENDER_CHECK === 'off' ? undefined : checkTakesRender);
const artifactCheck = () => (process.env.KICKFLIP_RENDER_CHECK === 'off' ? undefined : checkArtifactReads);

// docs/adr/2026-11-12-2330-a-reply-posts-its-questions-after-it-in-one-command.md: with --questions <json>, post()
// writes the message and the file's questions are added after it, so the thread reads message then questions. The
// file is checked before the message posts.
// A reply names its task, so its questions default to that task's topic and may sit on no other.
// [One outside-message shape for Slack, Linear and GitHub issue messages](../docs/adr/2026-12-09-0244-one-outside-message-shape.md):
// each outside source's queue of the replies the hub posts there, by source.
const QUEUE_REPLY = {
  // docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
  slack: (site, { key, name, thread }) => slackStore.queueSlackReply(site, key, name, thread),
  // docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
  linear: queueLinearReply,
  // docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md
  github: queueGithubIssueReply,
};
// A reply to an event, queued to post where its message came from when it came from outside the board.
async function replyToEvent(site, id, md, title, notes, allowRefs) {
  const { queued, ...written } = await store.writeReply(site, id, md, title, notes, allowRefs);
  if (queued) await QUEUE_REPLY[queued.source](site, queued);
  return written;
}
// input is the --questions file as read (questionsWithRefs), undefined with none.
async function withQuestions(site, f, input, post, task) {
  if (input === undefined) return post();
  if (f.implement || f.close) throw new store.BoardError('--questions asks open questions, so it takes no --implement or --close: the task is not waiting on that');
  if (task) {
    input = [input].flat().map((q) => (q?.topic === undefined ? { ...q, topic: `item:${task}` } : q));
    for (const q of input) {
      if (q?.topic === `item:${task}`) continue;
      const instead = typeof q?.topic === 'string' && q.topic.startsWith('item:')
        ? `for that task use: thread ${q.topic.slice(5)} --questions <file>`
        : 'for a declared topic use: question add --file <file>';
      throw new store.BoardError(`question ${q?.id ?? '?'}.topic ${JSON.stringify(q?.topic)}: reply ${task} --questions puts questions on item:${task} only; ${instead}`);
    }
  }
  await store.checkQuestions(site, input, renderCheck());
  const posted = await post();
  const added = await store.addQuestions(site, input, renderCheck());
  return { ...posted, lines: [...(posted?.lines || []), ...(added.lines || [])], asked: [input].flat(), staged: added.staged };
}
function readJSONInput(file) {
  if (!file) throw new UsageError('--file <path> is required');
  try { return JSON.parse(readInput(file)); } catch (e) { throw new store.BoardError(`${file}: ${e.message}`); }
}

// docs/adr/2026-11-09-1100-the-board-owns-a-cards-notes-file.md: the board names a card's notes file, so neither
// item add nor item set takes one.
function refuseNotesFile(f, instead) {
  const flag = ['notes-file', 'plan'].find((name) => f[name] !== undefined);
  if (flag) throw new UsageError(`--${flag} is gone: the board names a task's notes file, <id>-notes.md, and writes it itself; ${instead}`);
}

function noteOf(f) {
  if (f.note !== undefined && f.file !== undefined) throw new UsageError('pass --note or --file, not both');
  return f.file === undefined ? f.note : readInput(f.file);
}

// name: [positional args, allowed flags (...<flag> may repeat, and run gets its values as a list), run(site, args, flags) → message]
// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md: --body-file is the draft PR's body,
// kept for the finish that puts it on the card's PR.
async function keepBody(site, key, file, f) {
  if (!site || f.dir) throw new UsageError('--body-file goes on a board task: pass --site, not --dir');
  if ((f.agent ?? 'main') !== 'main') throw new UsageError("--body-file goes on the build's own done, not a helper's");
  const body = readInput(file);
  if (!body.trim()) throw new store.BoardError(`--body-file ${file} is empty: write the PR's body there`);
  await store.refuseCites(site, [body]);
  await store.keepPRBody(site, key, body);
}

async function builderDone(site, key, { 'owner-step': ownerStep, check, text, title, risk, summary, 'body-file': bodyFile, ...f }) {
  if (risk !== undefined && (!site || f.dir)) throw new UsageError('--risk goes on a board task: pass --site, not --dir');
  if (risk !== undefined) await store.setItem(site, key, { risk });
  if (ownerStep !== undefined && (!site || f.dir)) throw new UsageError('--owner-step goes on a board task: pass --site, not --dir');
  if (check !== undefined && ownerStep === undefined) throw new UsageError('--check goes with --owner-step: it is the code check that closes the task once the step is done');
  if (ownerStep !== undefined) await store.setItem(site, key, { ownerStep, check });
  const onBoard = site && !f.dir;
  if (onBoard && (f.agent ?? 'main') === 'main') await store.refuseNews(site, key);
  if (onBoard) await store.refuseDetached(site, key, f, detachedIn);
  if (summary !== undefined && !onBoard) throw new UsageError('--summary goes on a board task: pass --site, not --dir');
  if (onBoard) await store.recordSummary(site, key, summary, f);
  if (bodyFile !== undefined) await keepBody(site, key, bodyFile, f);
  const handed = onBoard && await store.handBackCalls(site, key, f);
  if (handed) return handed;
  if (onBoard && f.next === undefined && await store.finishesCard(site, key, f)) {
    if (text === undefined) throw new store.BoardError(`builder done finishes ${key}: pass --text "<what you checked>", or --next "<what happens next>" to stop without finishing`);
    return await store.handBackPage(site, key) ?? finishCard(site, key, { text, ownerStep, title });
  }
  return runs.finish(site, key, { ...f, text }, { usage: UsageError });
}

// The words each flag of item set adds to the line it prints; null for a flag that only shapes another (--text is the
// message of --from-ask). Every flag item set takes is named here, so none is accepted and left unreported.
export const ITEM_SET_SAYS = {
  status: null, 'clear-status': null,
  next: (f) => (f.next.trim() ? 'next line set' : 'next line cleared'),
  'clear-next': () => 'next line cleared',
  pr: (f) => `PR #${f.pr}`,
  pushed: (f) => `pushed ${f.pushed}`,
  base: (f) => (f.base ? `base ${f.base}` : "base cleared, the board's"),
  'gh-since': (f) => `GitHub read to ${f['gh-since']}`,
  'from-ask': (f) => `from task ${f['from-ask']}`,
  phase: (f) => f.phase,
  state: (f) => `state ${f.state}`,
  blocked: () => 'blocked',
  unblocked: () => 'unblocked',
  'pick-up-at': (f) => (f['pick-up-at'] ? `blocked until ${f['pick-up-at']}` : 'unblocked'),
  'notes-file': null, plan: null,
  'blocked-by': (f) => (f['blocked-by'] ? `blocked by ${f['blocked-by']}` : 'blocked by cleared'),
  'blocked-until': (f) => (f['blocked-until'] ? `blocked until ${f['blocked-until']}` : 'blocked until cleared'),
  'block-reason': (f) => (f['block-reason'] ? 'block reason set' : 'block reason cleared'),
  parent: (f) => (f.parent ? `parent ${f.parent}` : 'parent cleared'),
  related: (f) => (f.related ? `related to ${f.related.split(',').join(', ')}` : 'related cleared'),
  relate: (f) => `related to ${f.relate.split(',').join(', ')} added`,
  unrelate: (f) => `unrelated from ${f.unrelate.split(',').join(', ')}`,
  tag: (f) => `tagged ${f.tag.split(',').map((t) => t.trim()).join(', ')}`,
  untag: (f) => `untagged ${f.untag.split(',').map((t) => t.trim()).join(', ')}`,
  install: () => 'install published',
  'install-sha': null, 'install-label': null,
  'clear-install': () => 'install cleared',
  title: () => 'renamed',
  size: (f) => `size ${f.size}`,
  model: (f) => `model ${f.model}`,
  ticket: (f) => `ticket ${f.ticket}`,
  'new-ticket': () => 'ticket made',
  text: null,
  'owner-step': (f) => `owner step ${f['owner-step'].trim()}`,
  check: (f) => (f.check.trim() ? `check ${f.check.trim().split(/\s+/).join(' ')}` : 'check removed'),
  'reply-on': null,
  ref: null,
};
export const ITEM_SET_FLAGS = ['status', 'clear-status', 'next', 'clear-next', '...pr', 'pushed', 'base', 'gh-since', 'from-ask', 'phase', 'state', 'blocked', 'unblocked', 'pick-up-at', 'notes-file', 'plan', 'blocked-by', 'blocked-until', 'block-reason', 'parent', 'related', 'relate', 'unrelate', 'tag', 'untag', 'install', 'install-sha', 'install-label', 'clear-install', 'title', 'size', 'model', 'ticket', 'new-ticket', 'text', 'owner-step', 'check', 'reply-on', '...ref'];
const unsaid = ITEM_SET_FLAGS.map((flag) => flag.replace('...', '')).filter((flag) => !(flag in ITEM_SET_SAYS));
if (unsaid.length) throw new Error(`item set takes ${unsaid.map((flag) => `--${flag}`).join(', ')} but ITEM_SET_SAYS does not name it`);
// artifact add, and visual add, its old name.
const ARTIFACT_ADD = [['file/id'], ['file', 'title'], (site, [key], f) => store.addVisual(site, key, f, artifactCheck())];
export const COMMANDS = {
  pr: [['file/id'], [], async (site, [key]) => ({ lines: (await store.prReport(site, key)).map((r) => JSON.stringify(r)) })],
  'pr comment': [['pr'], ['body', 'answers'], (site, [pr], f) => {
    if (f.body === undefined) throw new UsageError('pr comment needs --body "<what Claude says>"');
    return store.postPR(site, pr, { body: f.body, answers: f.answers });
  }],
  'pr reply': [['pr', 'comment-id'], ['body'], (site, [pr, replyTo], f) => {
    if (f.body === undefined) throw new UsageError('pr reply needs --body "<what Claude says>"');
    return store.postPR(site, pr, { replyTo, body: f.body });
  }],
  'pr skip': [['file/id', 'comment-id'], ['why'], (site, [key, id], f) => {
    if (f.why === undefined) throw new UsageError('pr skip needs --why "<why the comment needs no answer>"');
    return store.skipPRComment(site, key, id, f.why);
  }],
  'pr fixed': [['file/id', 'comment-id'], ['verb', 'commit'], (site, [key, id], f) => {
    if (f.verb === undefined || f.commit === undefined) throw new UsageError('pr fixed needs --verb removed|fixed|added and --commit <sha>');
    return store.fixPRComment(site, key, id, { verb: f.verb, commit: f.commit });
  }],
  'pr rereview': [['file/id'], [], (site, [key]) => store.askRereview(site, key)],
  reply: [['eventId'], ['text', 'file', 'title', 'implement', 'close', 'questions', 'no-reply', '...note', '...allow-ref', '...ref'], async (site, [id], f) => {
    if (f['no-reply']) {
      if (id.includes('/') || [f.text, f.file, f.title, f.questions, f.note, f['allow-ref'], f.ref].some((v) => v !== undefined) || f.implement || f.close) throw new UsageError('reply <eventId> --no-reply marks a Slack message that needs no words and takes nothing else');
      return store.markNoReply(site, id);
    }
    // Notes' answers are words enough, so --note goes with neither.
    if ((f.text !== undefined && f.file !== undefined) || (f.text ?? f.file ?? f.note) === undefined) throw new UsageError('reply takes --text or --file');
    if ((f.implement || f.close) && !id.includes('/')) throw new UsageError('reply --implement and --close mark a task: name it <file>/<id>');
    if (f.note && id.includes('/')) throw new UsageError('reply --note answers a note in the owner\'s answers: name their event, as the answer wait does');
    if (f['allow-ref'] && id.includes('/')) throw new UsageError('reply --allow-ref goes on a reply that posts to a Slack thread: name the Slack message\'s event');
    const notes = (f.note || []).map((n) => {
      const [, question, answer] = /^\s*([^:\s]+)\s*:\s*(\S[\s\S]*)$/.exec(n) || [];
      if (!question) throw new UsageError(`--note takes "<question id>: <answer>", not "${n}"`);
      return { question, answer };
    });
    await store.refuseQuestionIds(site, notes.map((n) => n.answer));
    if (f.implement && f.close) throw new UsageError('reply takes --implement or --close, not both');
    const md = f.text ?? (f.file === undefined ? '' : readInput(f.file));
    if (f.file !== undefined) await store.refuseQuestionIds(site, [md]);
    const words = [md, ...notes.map((n) => n.answer)].join('\n\n');
    store.refuseUnflaggedTap(words, f);
    await store.refuseUnborn(site, words);
    await store.refuseUnreadEdit(site, id);
    const asked = f.questions === undefined ? undefined : readJSONInput(f.questions);
    const refs = refsWith(f, [md, f.title, ...notes.map((n) => n.answer), ...questionWords(asked)]);
    const title = titleWith(f.title, refs);
    // A reply to an event is a markdown file, which may post to Slack or Linear: its placeholders are written as links.
    const event = () => replyToEvent(site, id, fillRefs(md, refs, refLink), title, notes.map((n) => ({ ...n, answer: fillRefs(n.answer, refs, refLink) })), f['allow-ref']);
    return withQuestions(site, f, questionsWithRefs(asked, refs), () => (id.includes('/') ? store.answerCard(site, id, md, title, { waitsOn: f.implement ? 'implement' : f.close ? 'close' : undefined, refs }) : event()), id.includes('/') ? id : undefined);
  }],
  thread: [['file/id'], ['text', 'link', 'who', 'via', 'close', 'implement', 'questions', 'script', '...ref'], async (site, [key], f) => {
    const asked = f.questions === undefined ? undefined : readJSONInput(f.questions);
    let refs = [];
    if ((f.who ?? 'claude') === 'claude' && f.via === undefined) {
      store.refuseUnflaggedTap(f.text, f);
      await store.refuseUnborn(site, f.text);
      refs = refsWith(f, [f.text, ...questionWords(asked)]);
    } else if (f.ref !== undefined) throw new UsageError('--ref goes with your own words; a comment brought in with --via stays as its author wrote it');
    return withQuestions(site, f, questionsWithRefs(asked, refs), () => store.appendMessage(site, key, { ...f, refs }));
  }],
  'artifact add': ARTIFACT_ADD,
  'visual add': ARTIFACT_ADD,
  'reviewer post': [['file/id'], ['file'], (site, [key], f) => store.postFindings(site, key, f)],
  'item brief': [['file/id'], ['kind', 'file'], (site, [key], f) => store.writeBrief(site, key, f)],
  'topic add': [['id'], ['title', 'summary'], (site, [id], f) => store.addTopic(site, { id, ...f })],
  'question add': [[], ['file', '...ref'], async (site, _, f) => {
    const read = readJSONInput(f.file);
    const input = questionsWithRefs(read, refsWith(f, questionWords(read)));
    await store.refuseInIntake(site, itemTopics(input));
    return { ...(await store.addQuestions(site, input, renderCheck())), asked: [input].flat() };
  }],
  'question resolve': [['id'], ['note', 'close', 'implement'], (site, [id], f) => {
    if (f.implement && f.close) throw new UsageError('question resolve takes --implement or --close, not both');
    return store.resolveQuestion(site, id, f.note, { waitsOn: f.implement ? 'implement' : f.close ? 'close' : undefined });
  }],
  'question settle': [['id'], ['answered-by', 'note'], (site, [id], f) => store.settleQuestion(site, id, f.note, f['answered-by'])],
  'question publish': [['key'], [], (site, [key]) => store.publishScreened(site, key)],
  'question move': [['ids'], ['to', 'block'], (site, [ids], f) => store.moveQuestions(site, ids.split(',').filter(Boolean), f.to, (f.block || '').split(',').filter(Boolean))],
  'prototype add': [['topic'], ['title', '...take', 'card', 'served', '...state'], (site, [topic], f) => store.addPrototype(site, { topic, title: f.title, card: f.card, takes: f.take, served: f.served, states: f.state })],
  'prototype base': [[], [], (site) => prototypeBase(site)],
  'prototype list': [[], [], (site) => store.listPrototypes(site)],
  'prototype rm': [['topic'], [], (site, [topic]) => store.removePrototype(site, topic)],
  'item set': [['file/id'], ITEM_SET_FLAGS, async (site, [key], f, options) => {
    refuseNotesFile(f, `add to its notes with item notes ${key} --heading "<heading>" --file <draft.md>`);
    await store.refuseUnborn(site, f.text);
    const refs = refsWith(f, [f.text, f.title]);
    if (site && [f.phase, f.title, f.ticket, f['new-ticket']].some((v) => v !== undefined)) await store.refuseUnreadEdit(site, key);
    // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: --tag and --untag are the card's tags alone, set
    // before the rest of the call's changes.
    if (f.tag !== undefined || f.untag !== undefined) {
      const changed = await store.tagItem(site, key, { tag: f.tag, untag: f.untag });
      if (!changed) throw new store.BoardError(`${key} ${f.untag === undefined ? 'already carries every tag named' : f.tag === undefined ? 'carries none of the tags named' : 'keeps its tags as they are'}, so nothing changed`);
      if (Object.keys(f).every((flag) => ['tag', 'untag', 'reply-on'].includes(flag))) return changed;
    }
    return store.setItem(site, key, { status: f.status, clearStatus: f['clear-status'], next: f.next, clearNext: f['clear-next'], pr: f.pr, pushed: f.pushed, base: f.base, ghSince: f['gh-since'], fromAsk: f['from-ask'], phase: f.phase, state: f.state, block: f.blocked, unblock: f.unblocked, pickUpAt: f['pick-up-at'], deps: f['blocked-by'], blockedUntil: f['blocked-until'], blockReason: f['block-reason'], parent: f.parent, related: f.related, relate: f.relate, unrelate: f.unrelate,
      install: f.install, installSha: f['install-sha'], installLabel: f['install-label'], clearInstall: f['clear-install'], title: titleWith(f.title, refs), size: f.size, model: f.model, ticket: f.ticket, newTicket: f['new-ticket'], text: f.text, refs, ownerStep: f['owner-step'], check: f.check, replyOn: f['reply-on'] }, options);
  }],
  'item add': [['file[/id]'], ['title', 'notes', 'notes-from', 'blocks', 'blocked-by', 'notes-file', 'plan', 'ticket', 'new-ticket', 'pick-up-at', 'blocked', 'parent', 'split', 'size', 'model', 'phase', 'state', 'relate', 'from-ask', 'text', 'ask', 'request', 'by', 'reply-on', 'from', 'implement', '...tag', '...ref'], async (site, [key], f, options) => {
    refuseNotesFile(f, 'seed a new task\'s notes with item add --notes-from <draft.md>');
    await store.refuseUnborn(site, f.text);
    // docs/adr/2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md
    if (f.ask !== undefined) {
      const decided = ['title', 'notes', 'notes-from', 'phase', 'state', 'size', 'model', 'ticket', 'new-ticket', 'pick-up-at', 'blocked', 'from-ask', 'text', 'implement', 'tag'].find((k) => f[k] !== undefined);
      if (decided) throw new UsageError(`--ask files the orchestrator's request as an ask; triage titles, notes and sorts it, so drop --${decided}`);
      const refs = refsWith(f, [f.ask]);
      // An ask's words are an event's text, quoted into its task's notes: its placeholders are written as links, whose
      // /issues/ URLs the ask's placing of each issue it names reads (cards.mjs refuseUnplaced).
      return store.askItem(needSite(site, 'item add --ask'), key, { text: fillRefs(f.ask, refs, refLink), request: f.request, parent: f.parent, split: f.split, relate: f.relate, deps: f['blocked-by'], before: f.blocks, from: f.from, by: f.by, replyOn: f['reply-on'] }, options);
    }
    if (f.by !== undefined) throw new UsageError('--by names who asked, with --ask');
    if (f.request !== undefined) throw new UsageError('--request names the agent an ask is for, with --ask');
    if (f.implement && f.phase !== 'discussing') throw new UsageError('--implement goes with --phase discussing and --text: the first message is the Implement ask');
    store.refuseUnflaggedTap(f.text, f);
    if (f.phase === 'discussing' && f.text === undefined && f['from-ask'] === undefined) throw new UsageError('item add --phase discussing needs --text "<first message>": the task opens with it, after Created from, and reads the owner\'s turn');
    if (f.notes !== undefined && f['notes-from'] !== undefined) throw new UsageError('pass --notes or --notes-from, not both');
    return store.addItem(site, key, { title: f.title, notes: f.notes, notesFrom: f['notes-from'], before: f.blocks, deps: f['blocked-by'], ticket: f.ticket, newTicket: f['new-ticket'], pickUpAt: f['pick-up-at'], block: f.blocked, parent: f.parent, split: f.split, size: f.size, model: f.model, phase: f.phase, state: f.state, relate: f.relate, fromAsk: f['from-ask'], text: f.text, refs: refsGiven(f), implement: f.implement, intake: true, filed: Boolean(site), replyOn: f['reply-on'], tag: f.tag }, options);
  }],
  // docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md
  'item split': [['file/id'], ['...into', 'chain', '...ref'], (site, [key], f, options) => store.splitItem(needSite(site, 'item split'), key, { into: intoParts(f.into || []), chain: f.chain, refs: refsGiven(f) }, options)],
  // docs/adr/2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md
  'item notes': [['file/id'], ['heading', 'file', 'from', 'section', '...ref'], (site, [key], f) => {
    if (f.section !== undefined && !['triage', 'working'].includes(f.section)) throw new UsageError('--section takes triage or working; Original task is the board\'s');
    if (f.section === 'triage' && f.heading !== undefined) throw new UsageError('--section triage adds to Orchestrator triage, which takes no --heading');
    if (f.section === 'triage' && f.from !== undefined) throw new UsageError('--from folds a task\'s notes into Working notes; drop --section triage');
    if (f.section !== 'triage' && f.heading === undefined && f.from === undefined) throw new UsageError('item notes needs --heading "<the section\'s title>"');
    if ((f.file === undefined) === (f.from === undefined)) throw new UsageError('item notes takes --file <draft.md> or --from <file>/<id>');
    return store.addNotes(site, key, { ...f, refs: refsGiven(f) });
  }],
  // docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
  'item thread': [['file/id'], [], async (site, [key]) => ({ lines: await store.readThread(needSite(site, 'item thread'), key) })],
  // docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md
  'item triage': [['file/id'], ['title', 'phase', 'summary', 'relate', 'parent', 'split', 'blocked-by', 'ticket', '...tag', 'text', 'fold-into', 'reply-on', '...ref'], async (site, [key], f, options) => {
    await store.refuseUnreadEdit(needSite(site, 'item triage'), key);
    await store.refuseUnborn(site, f.text);
    const refs = refsWith(f, [f.text, f.summary, f.title]);
    return store.triageItem(site, key, { title: titleWith(f.title, refs), phase: f.phase, summary: f.summary, relate: f.relate, parent: f.parent, split: f.split, deps: f['blocked-by'], ticket: f.ticket, tag: f.tag, text: f.text, foldInto: f['fold-into'], replyOn: f['reply-on'], refs }, options);
  }],
  'item relate-ask': [['eventId', 'file/id'], ['summary'], async (site, [id, key], f) => {
    await store.refuseUnreadEdit(site, id);
    return store.relateAsk(site, id, key, f.summary);
  }],
  'ask unfold': [['eventId'], [], (site, [id]) => store.unfoldAsk(site, id)],
  // docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
  'ask move': [['eventId'], ['to', 'next'], (site, [id], f) => {
    if (f.next !== undefined && f.to !== undefined) throw new UsageError('ask move takes --to <route> or --next <why>, not both');
    return f.next !== undefined ? store.passAsk(site, id, f.next) : store.moveAsk(site, id, f.to);
  }],
  // docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md
  ask: [['route', '...question'], ['from'], (site, [route, ...words], f) => store.askBoard(needSite(site, 'ask'), route, words.join(' '), { from: f.from })],
  asks: [[], ['wait', 'timeout'], (site, _, f) => store.listBoardAsks(needSite(site, 'asks'), f)],
  // docs/adr/2026-11-18-2200-a-board-asks-a-board-on-another-of-your-hubs-while-its-online.md
  boards: [[], [], () => store.listAllBoards()],
  // docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md
  'inbox read': [['...file/id?'], [], (site, keys) => {
    if (keys.length > 1) throw new UsageError('inbox read takes one <file>/<id>, or none for every task');
    return readInbox(needSite(site, 'inbox read'), keys[0] ?? null);
  }],
  // docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md
  brief: [[], [], async (site) => {
    const dir = needSite(site, 'brief');
    const repo = boardAt(dir)?.owner?.repo;
    const file = repo ? memoryFile(repo) : null;
    return { lines: briefLines({
      route: path.basename(dir), cards: [...(await builtCards(dir)).values()], events: await readEvents(dir),
      memory: file ? { file, exists: fs.existsSync(file) } : { file: 'none, since the board session has no folder recorded', exists: true }, now: new Date(),
    }) };
  }],
  // docs/adr/2026-12-04-1409-a-waits-next-step-can-be-read-again.md
  waits: [['...file/id?'], [], (site, tasks) => waitsAgain(needSite(site, 'waits'), tasks)],
  // docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md
  'waits history': [[], ['since', 'kind'], async (site, _, f) => {
    // A bare date is the host's local midnight.
    const from = f.since === undefined ? null : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(f.since) ? `${f.since}T00:00` : f.since);
    if (Number.isNaN(from)) throw new UsageError(`waits history --since takes a date or an ISO time, not "${f.since}"`);
    const dir = needSite(site, 'waits history');
    const log = await readWaitsRecords(dir);
    const data = path.join(dir, 'data');
    const open = (await store.readJSON(path.join(data, 'orchestrator-waits.json'), {})).waits || [];
    return { lines: waitsHistoryLines(waitsHistory(log, { from, kind: f.kind ?? null, open, now: new Date() })) };
  }],
  // docs/adr/2026-11-17-0600-report-timing-splits-a-tasks-life-by-who-it-waited-on.md
  'report timing': [['...file/id?'], ['since'], async (site, keys, f) => {
    if (keys.length > 1) throw new UsageError('report timing takes one <file>/<id>, or none for the day summary');
    const from = f.since === undefined ? null : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(f.since) ? `${f.since}T00:00` : f.since);
    if (Number.isNaN(from)) throw new UsageError(`report timing --since takes a date or an ISO time, not "${f.since}"`);
    const dir = needSite(site, 'report timing');
    const data = path.join(dir, 'data');
    const archive = await store.readArchive(dir);
    const live = await Promise.all((await store.itemSources(dir)).map(async (s) => ((await store.readJSON(s.file, {})).items || []).map((item) => ({ key: `${s.slug}/${item.id}`, item }))));
    const cards = [...live.flat(), ...archive.map((a) => ({ key: a.key, item: { lane: 'done', ...a.item, closed_at: a.item.closed_at || a.closed_at } }))]
      .filter((c) => !keys.length || c.key === keys[0]);
    if (keys.length && !cards.length) throw new store.BoardError(`report timing: this board has no task ${keys[0]}`);
    const questions = [...((await store.readJSON(path.join(data, 'owner.json'), {})).items || []), ...archive.flatMap((a) => a.questions || [])];
    const events = [...await readEvents(dir), ...await readWaitsRecords(dir)];
    const now = new Date();
    const refs = await store.refsOf(dir, cards.map((c) => c.key));
    const timings = await Promise.all(cards.map(async ({ key, item }) => cardTiming({
      key, ref: keyRef(key, refs), item, lines: await store.readThreadLog(store.threadFile(dir, key)), events, now,
      questions: new Set(questions.filter((q) => q.topic === `item:${key}`).map((q) => q.id)),
    })));
    return { lines: keys.length ? cardTimingLines(timings[0]) : timingDaysLines(timingDays(timings, { from })) };
  }],
  answer: [['askId'], ['text'], (site, [id], f) => store.answerBoardAsk(needSite(site, 'answer'), id, f.text)],
  handoff: [['file/id|eventId'], ['to', 'note'], (site, [ref], f) => store.handoff(site, ref, { to: f.to, note: f.note })],
  'ticket file': [['file/id'], ['to', 'title', 'text', 'file'], (site, [key], f, options) => {
    if (f.title === undefined) throw new UsageError('ticket file needs --title <t>');
    if (f.text !== undefined && f.file !== undefined) throw new UsageError('ticket file takes --text or --file, not both');
    return store.fileTicketFor(site, key, { to: f.to, title: f.title, body: f.file === undefined ? f.text : readInput(f.file) }, options);
  }],
  slack: [[], [], () => ({ lines: [JSON.stringify(readSlack())] })],
  'slack signature': [[], [], () => ({ lines: [signOffLine()] })],
  'slack set': [[], ['self-dm', 'user', 'domain', 'timezone'], async (site, _, f) => {
    const fields = { 'self-dm': 'self_dm', user: 'owner_slack_user', domain: 'slack_domain', timezone: 'timezone' };
    try { return { lines: [JSON.stringify(await setSlack(Object.fromEntries(Object.entries(f).map(([k, v]) => [fields[k], v]))))] }; }
    catch (e) { throw new store.BoardError(e.message); }
  }],
  'slack thread': [['eventId'], [], (site, [id]) => slackStore.slackThread(needSite(site, 'slack thread'), id)],
  'slack answer': [['eventId'], ['text'], (site, [id], f) => slackStore.slackAnswer(needSite(site, 'slack answer'), id, f.text)],
  'slack skip': [['eventId'], [], (site, [id]) => slackStore.slackSkip(needSite(site, 'slack skip'), id)],
  'slack say': [['reviewer'], ['text'], (site, [name], f) => slackStore.slackSay(needSite(site, 'slack say'), name, f.text)],
  'slack link': [['pr'], ['to'], (site, [pr], f) => {
    if (f.to === undefined) throw new UsageError('slack link needs --to <reviewer>');
    return slackStore.slackLink(needSite(site, 'slack link'), pr, f.to);
  }],
  'slack owed': [[], [], async () => {
    const { slackOwed, sendShape } = await import('../../hub/slack-out.mjs');
    const { sends, failed } = await slackOwed();
    return { lines: [...sends.map((x) => JSON.stringify(sendShape(x))), ...failed.map((why) => `failed: ${why}`)] };
  }],
  'slack sent': [['id'], ['channel', 'ts', 'thread-ts'], async (site, [id], f) => {
    if (!f.channel || !f.ts) throw new UsageError('slack sent needs --channel <id> --ts <ts>');
    const { recordSent } = await import('../../hub/slack-out.mjs');
    try { return { lines: [`recorded ${await recordSent(id, { channel: f.channel, ts: f.ts, ...(f['thread-ts'] ? { thread_ts: f['thread-ts'] } : {}) })}`] }; }
    catch (e) { throw new store.BoardError(e.message); }
  }],
  'slack task': [['eventId', 'file'], ['title', 'notes', 'notes-from', '...ref'], (site, [id, file], f) => {
    if (f.notes !== undefined && f['notes-from'] !== undefined) throw new UsageError('pass --notes or --notes-from, not both');
    return slackStore.slackTask(needSite(site, 'slack task'), id, file, { title: f.title, notes: f.notes, notesFrom: f['notes-from'], refs: refsGiven(f) });
  }],
  integrations: [[], [], async () => ({ lines: [JSON.stringify(await readiness.rows())] })],
  'review record': [['pr'], ['state', 'text', 'file'], (site, [pr], f) => {
    if ((f.text === undefined) === (f.file === undefined)) throw new UsageError('review record takes --text or --file');
    return store.recordReview(site, pr, { state: f.state, text: f.text ?? readInput(f.file) });
  }],
  'review overlap': [['pr'], [], (site, [pr]) => reviewOverlap(needSite(site, 'review overlap'), pr)],
  'review post': [['pr'], ['file', 'read-at', 'task'], async (site, [pr], f) => {
    if (f.file === undefined) throw new UsageError('review post needs --file <review.md>');
    if (f['read-at'] === undefined) throw new UsageError('review post needs --read-at <time>, when you read the PR, so a review that landed since is caught');
    const words = readInput(f.file);
    await store.refuseCites(site, [words]);
    return store.postIncomingReview(site, pr, { words, readAt: f['read-at'], task: f.task });
  }],
  'review digest': [[], [], async (site, _, f, options) => ({ lines: [JSON.stringify(await slackStore.reviewDigest(site, options))] })],
  'review due': [[], [], async (site, _, f, options) => ({ lines: [JSON.stringify(await slackStore.reviewDue(site, options))] })],
  'reviewers set': [[], ['file'], (site, _, f) => store.setReviewers(site, readJSONInput(f.file))],
  'reviewers add': [[], ['file'], (site, _, f) => store.addReviewers(site, readJSONInput(f.file))],
  'reviewers remove': [['...name'], [], (site, names) => store.removeReviewers(site, names)],
  'rules list': [[], [], (site) => store.listRules(site)],
  'rules add': [[], ['text', 'hub', 'by'], (site, _, f) => store.addRuleTo(site, f)],
  'rules edit': [['id'], ['text', 'hub'], (site, [id], f) => store.editRuleIn(site, id, f)],
  'rules remove': [['id'], ['hub'], (site, [id], f) => store.removeRuleFrom(site, id, f)],
  'schedule list': [[], [], (site) => schedules.listSchedules(needSite(site, 'schedule list'))],
  'schedule add': [['id'], ['text', 'cadence'], (site, [id], f) => schedules.addSchedule(needSite(site, 'schedule add'), id, f)],
  'schedule set': [['id'], ['text', 'cadence'], (site, [id], f) => schedules.setSchedule(needSite(site, 'schedule set'), id, f)],
  'schedule rm': [['id'], [], (site, [id]) => schedules.removeSchedule(needSite(site, 'schedule rm'), id)],
  settings: [[], [], async (site) => ({ lines: [JSON.stringify(await store.readBoardSettings(site))] })],
  description: [[], [], async (site) => ({ lines: [JSON.stringify(await store.describeBoard(needSite(site, 'description')))] })],
  'description checked': [[], [], async (site) => ({ lines: [JSON.stringify(await store.checkedDescription(needSite(site, 'description checked')))] })],
  'description set': [['text'], [], async (site, [text]) => ({ lines: [JSON.stringify(await store.saveBoardDescription(needSite(site, 'description set'), text, 'triage'))] })],
  build: [['file/id'], ['asked'], async (site, [key], f) => {
    if (!site) throw new store.BoardError('build needs --site <route>');
    store.parseKey(key);
    const line = await store.askedGate(site, key, f.asked);
    try {
      const r = await fetch(`http://127.0.0.1:${process.env.KICKFLIP_HUB_PORT || 4500}/_hub/build`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ route: path.basename(site), key }), signal: AbortSignal.timeout(10_000),
      });
      const out = await r.json();
      if (!r.ok) throw new store.BoardError(out.error || 'The hub refused the build.');
      return { lines: ['started', ...(await store.appendMessage(site, key, { text: line })).lines] };
    } catch (e) {
      if (e instanceof store.BoardError) throw e;
      throw new store.BoardError(`Could not start the build: ${e.message}`);
    }
  }],
  'main set': [[], ['install', 'install-sha'], (site, _, f) => store.setMainInstall(site, { install: f.install, installSha: f['install-sha'] })],
  'settings set': [['name', 'value'], [], (site, [name, value]) => store.setBoardSetting(site, name, value)],
  // docs/adr/2026-11-17-1451-a-boards-scripts-live-in-its-repo-or-in-kickflip.md,
  // docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md: a save overrides the repo's.
  'script show': [['name'], [], (site, [name]) => ({ lines: [readScript(needSite(site, 'script show'), name).replace(/\n$/, '')] })],
  'script set': [['name'], ['file'], async (site, [name], f) => {
    if (f.file === undefined) throw new UsageError('script set needs --file <script>, or --file - for stdin');
    const dir = needSite(site, 'script set');
    const from = scriptHomeOf(dir, 'release');
    const file = writeScript(dir, name, readInput(f.file));
    await followReleaseHome(boardAt(dir)?.owner?.repo, dir, from);
    return { lines: [`saved ${file}`, `this board runs it over the repo’s .kickflip/${name}`] };
  }],
  'builder start': [['file/id'], ['label', 'phase', 'progress', 'dir', 'agent', 'kind', 'model', 'eta', 'worktree', 'repo', 'dispatch'], (site, [key], { worktree, repo, dispatch, ...f }) => {
    if (repo !== undefined && !worktree) throw new UsageError('--repo goes with --worktree');
    const make = (opts) => boardWorktree(site, key.split('/')[1], { repo, ...opts });
    // A build on a board works in its own worktree even when the start doesn't ask for one (board/runs.mjs startBuilder).
    const onBoard = site && f.dir === undefined && boardAt(site);
    return store.startBuilder(site, key, { ...f, dispatch: dispatch ? 'session' : undefined, worktree: worktree ? make : undefined, ownWorktree: onBoard ? make : undefined });
  }],
  'builder progress': [['file/id', '...text?'], ['phase', 'text', 'dir', 'agent', 'eta', 'clear-eta'], (site, [key, ...words], f) => {
    if (words.length && f.text !== undefined) throw new UsageError('builder progress takes its text once: as words or as --text');
    if (!words.length && f.text === undefined) throw new UsageError('builder progress needs its text, as words or as --text');
    return store.builderProgress(site, key, f.text ?? words.join(' '), { ...f, clearEta: f['clear-eta'] });
  }],
  'builder done': [['file/id'], ['dir', 'agent', 'next', 'owner-step', 'check', 'text', 'title', 'risk', 'summary', 'body-file'], (site, [key], f) => builderDone(site, key, f)],
  'builder pick': [['file/id'], [], (site, [key]) => store.pickBuilder(site, key)],
  'agent launch': [['file/id'], ['name', 'task', 'writes', 'model'], (site, [key], f) => store.requestHelper(site, key, f)],
  'agent wait': [['file/id'], ['name', 'agent', 'timeout'], (site, [key], f) => store.waitHelper(site, key, { ...f, alive: pidAlive })],
  'agent merge': [['file/id'], ['name'], async (site, [key], f) => {
    const { record, card: tree } = await store.helperOf(site, key, f.name);
    if (!record.done) throw new store.BoardError(`helper ${f.name} is still open; run agent wait ${key} --name ${f.name} first`);
    if (!record.writes || !record.worktree) throw new store.BoardError(`helper ${f.name} writes no code, so there is nothing to merge`);
    if (!tree) throw new store.BoardError(`${key} has no worktree to merge helper ${f.name} into`);
    return mergeHelper(tree, record.worktree, await store.cardName(site, key));
  }],
  audit: [['...file/id?'], [], (site, [key, ...more]) => {
    if (more.length) throw new UsageError('audit takes one <file/id> at most');
    return store.auditLog(site, key);
  }],
  'builder notes': [['file/id'], ['file', 'agent'], (site, [key], f) => {
    if (f.file === undefined) throw new UsageError('builder notes needs --file <notes.md>, or --file - for stdin');
    return store.builderNotes(site, key, readInput(f.file), f);
  }],
  'builder call': [['file/id', '...text'], ['dir', 'agent'], (site, [key, ...words], f) => store.recordCall(site, key, words.join(' '), f)],
  'builder calls': [['file/id'], ['dir', 'agent'], (site, [key], f) => store.listCalls(site, key, f)],
  'builder ask': [['file/id', '...text'], ['agent'], (site, [key, ...words], f) => store.askOrchestrator(site, key, words.join(' '), f)],
  'builder answer': [['file/id', 'ask'], ['text'], (site, [key, id], f) => store.answerBuilder(site, key, id, f.text)],
  'builder defer': [['file/id', 'ask'], ['text'], (site, [key, id], f) => store.answerBuilder(site, key, id, f.text, { deferred: true })],
  'builder asks': [['file/id'], ['wait', 'timeout'], (site, [key], f) => store.listAsks(site, key, f)],
  // The words reach the builder as news, so their placeholders are written out.
  'builder resume': [['file/id'], ['text', 'quote', '...ref'], (site, [key], f) => {
    const refs = refsWith(f, [f.text]);
    return store.builderResume(site, key, f.text === undefined ? undefined : fillRefs(f.text, refs), f.quote);
  }],
  'builder verified': [['file/id'], ['dir', 'agent', 'note', 'title', 'body-file'], async (site, [key], f) => {
    await store.verifyCalls(site, key, f);
    if (f['body-file'] !== undefined) await keepBody(site, key, f['body-file'], f);
    const next = site && !f.dir ? await store.verifiedFinish(site, key) : null;
    if (!next) return {};
    if (next.held) return { said: `${await store.cardName(site, key)} didn't land: ${next.held}` };
    if (next.waits.length) return { lines: [`${await store.cardName(site, key)} finishes once the owner answers ${next.waits.join(', ')}`] };
    // docs/adr/2026-12-04-0900-a-failed-land-resumes-its-builder.md: a refusal resumes the build's own builder with it.
    try { return await finishCard(site, key, { text: f.note ?? 'Judgment calls verified.', title: f.title, resume: true }); } catch (e) {
      if (!(e instanceof store.BoardError)) throw e;
      throw Object.assign(new store.BoardError(`judgment calls verified, but ${await store.cardName(site, key)} didn't finish: ${e.message}${e.resumes ? '\nThe board resumes its builder with that; builder resume adds your words to it.' : ''}`), { exitCode: e.exitCode });
    }
  }],
  land: [['file/id'], ['repo', 'dir', 'text', 'owner-step', 'check'], async (site, [key], f) => {
    const id = key.split('/')[1];
    if (site && f.text === undefined) throw new UsageError(`land needs --text "<what was checked>", which closes ${key} as done once it lands`);
    if (!site && f.text !== undefined) throw new UsageError('--text closes the task, which needs --site');
    if (!site && f['owner-step'] !== undefined) throw new UsageError('--owner-step keeps a board task open, which needs --site');
    if (f.check !== undefined && f['owner-step'] === undefined) throw new UsageError('--check goes with --owner-step: it is the code check that closes the task once the step is done');
    if (site && f.dir === undefined) return finishCard(site, key, { text: f.text, ownerStep: f['owner-step'], check: f.check, repo: f.repo });
    const ref = site ? await store.cardName(site, key) : undefined;
    const ran = await joiningLand(ref ?? key, async () => {
      if (site) await store.checkClose(site, key, f.text, f['owner-step'], f.check);
      await store.checkCallsVerified(site, key, { dir: f.dir });
      const recorded = await store.recordedWorktree(site, key, { dir: f.dir });
      const { repo, base } = builderRepo(site, { repo: f.repo ?? recorded?.repo });
      const report = site ? await store.testReport(site, key, { phase: 'landing' }) : undefined;
      const tree = { path: recorded?.path ?? worktreePath(site, id), branch: recorded?.branch ?? id, repo: path.resolve(repo), base };
      await landInTurn({ ...tree, ref, site, commit: site ? { ...await store.commitRefs(site, key), body: await store.keptPRBody(site, key) } : undefined }, { report });
      if (site) await store.dropPRBody(site, key);
      const { lines } = site ? await store.setItem(site, key, { done: true, text: f.text, ownerStep: f['owner-step'], check: f.check }) : { lines: [] };
      const kept = await removeClosedWorktree(tree, tree);
      return { lines: [...lines, ...(kept ? [`kept its worktree ${tree.path}: ${kept}`] : [`worktree removed: ${tree.path}`, `branch deleted: ${tree.branch}`])] };
    });
    return ran.joined ? { lines: [`joined the land already running for ${ref ?? key}`] } : ran;
  }],
  'builder stop': [['file/id'], [], (site, [key], f, { ps, grace }) => runs.stop(needSite(site, 'builder stop'), key, { kill: true, ps, grace })],
  // docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
  'item recommend': [['file/id', 'message-id'], ['text', 'file', '...ref'], (site, [key, id], f) => {
    if ((f.text === undefined) === (f.file === undefined)) throw new UsageError('item recommend takes --text or --file: the reply you recommend to the owner');
    const md = f.text ?? readInput(f.file);
    return recommendReply(needSite(site, 'item recommend'), key, id, fillRefs(md, refsWith(f, [md]), refLink));
  }],
  'item stall': [['file/id'], ['reason'], (site, [key], f, { ps, grace }) => stallCard(needSite(site, 'item stall'), key, f.reason, { ps, grace })],
  'land stop': [['file/id'], [], (site, [key], f, { ps, grace }) => stopLand(needSite(site, 'land stop'), key, { ps, grace })],
  'land queue': [[], [], () => queueLines()],
  // docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md: a builder runs only
  // its own tests; the land runs the tests the change affects, once, after its rebase. A repo with a test script runs it
  // whole here too, handed the base, so its failures show in the build
  // (docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md). A bumped card's run doesn't wait for a busy
  // host (docs/adr/2026-12-02-2210-a-bump-passes-only-a-busy-host-on-every-start.md).
  test: [[], ['dir', 'base'], async (site, args, f) => {
    const say = (line) => console.log(line);
    const dir = path.resolve(f.dir ?? '.');
    const base = f.base ?? 'main';
    const scripted = fs.existsSync(scriptFileOf(site, 'test', dir));
    const files = scripted ? [] : ownTests(dir, base);
    if (!scripted && !files.length) return say('the change adds or edits no test file; the land runs the tests it affects');
    if (!scripted) say(`testing the ${files.length} test file${files.length === 1 ? '' : 's'} the change adds or edits; the land runs the tests it affects`);
    const card = site ? await store.cardOfWorktree(site, dir) : null;
    const report = card ? await store.testReport(site, card, { phase: 'building' }) : undefined;
    const runTests = scripted ? repoRun({ site, base, say }) : (at, opts) => nodeTests(at, { ...opts, files });
    const bumped = card ? Boolean(await runs.landFirst(site, card)) : false;
    await passTests(dir, { say, runTests, outcome: 'fix them and run board.mjs test again', report, bumped });
  }],
  'item bump': [['file/id'], [], (site, [key]) => bump(needSite(site, 'item bump'), key, true)],
  'item unbump': [['file/id'], [], (site, [key]) => bump(needSite(site, 'item unbump'), key, false)],
  lander: [['file/id'], [], async (site, [key]) => {
    if (!site) throw new UsageError('lander needs --site <route>');
    await runs.restartLander(site, key);
    return { lines: [`${await store.cardName(site, key)} is handed back again; the server launches a lander for it within a minute, unless a hold stands`] };
  }],
  merge: [['file/id'], ['after-approval', 'confirmed'], async (site, [key], f) => (site && await store.heldMerge(site, key) ? landHeld(site, key)
    : store.mergeCard(site, key, { afterApproval: f['after-approval'], confirmed: f.confirmed }))],
  'arch file': [['file/id'], [], (site, [key]) => (site ? fileFindings(site, key) : Promise.reject(new store.BoardError('arch file needs --site <route>')))],
  remind: [['file/id'], ['when', 'cancel'], (site, [key], f) => store.remindItem(needSite(site, 'remind'), key, { when: f.when, cancel: f.cancel })],
  push: [[], ['kind', 'title', 'body', 'url', 'tag', 'urgent', 'now'], (site, _, f) => {
    if (f.kind !== 'fault' && f.kind !== 'reminder') throw new UsageError(`a session pushes only --kind fault or reminder${f.kind === undefined || f.kind === true ? '' : `, not "${f.kind}"`}: the board server pushes Action needed, and news goes on the board`);
    if (f.title === undefined) throw new UsageError('push needs --title');
    return store.sendPush(site, f);
  }],
};

COMMANDS.install = COMMANDS.build;

function needSite(site, name) {
  if (!site) throw new UsageError(`${name} needs --site <route>`);
  return site;
}

const card = (site, key) => store.cardName(site, key);
const plural = (list, word) => `${word}${list.length === 1 ? '' : 's'} ${list.join(', ')}`;
const askedAfter = (asked) => `${plural(asked.map((q) => q.id), 'question')} asked after it`;
const builderOf = (f) => (f.agent === undefined || f.agent === 'main' ? 'builder' : `builder ${f.agent}`);

function itemChanges(f) {
  return Object.entries(ITEM_SET_SAYS).filter(([flag, says]) => says && f[flag] !== undefined && f[flag] !== false).map(([, says]) => says(f)).filter(Boolean).join(', ');
}

/*
 * The one line a command prints before its own lines, naming the card and what it did. A board's session adds no
 * text of its own outside a typed prompt, so these lines are what its terminal shows (bin/wait-events.mjs QUIET).
 * A command left out, such as a read, prints only its own lines.
 * name: (site, args, flags, result) → line
 */
const SAID = {
  reply: async (site, [id], f, { asked, key }) => (f['no-reply'] ? `marked ${id} needing no reply on ${await card(site, key)}` : id.includes('/') ? `answered ${await card(site, id)}: it reads discussing, the owner's turn; ${asked ? askedAfter(asked) : 'ask any open point with reply --questions <json>, not in prose'}` : `reply written to ${await store.eventCard(site, id)}${asked ? `; ${askedAfter(asked)}` : ''}`),
  thread: async (site, [key], f, { asked }) => `thread line on ${await card(site, key)}${asked ? `; ${askedAfter(asked)}` : ''}`,
  'topic add': (site, [id]) => `topic ${id} added`,
  'question add': async (site, _, f, { asked, staged }) => {
    const topics = [...new Set(asked.map((q) => q.topic))];
    const on = topics.length !== 1 ? '' : topics[0].startsWith('item:') ? ` on ${await card(site, topics[0].slice(5))}` : ` on topic ${topics[0]}`;
    return `${plural(asked.map((q) => q.id), 'question')} ${staged === asked.length ? 'staged' : 'added'}${on}`;
  },
  'question resolve': (site, [id]) => `question ${id} resolved`,
  'question settle': (site, [id]) => `question ${id} settled`,
  'question publish': async (site, [key], f, { ids, held }) => {
    const questions = `${plural(ids, 'question')} on ${await card(site, key)}`;
    if (!held) return `${questions} passed to the owner`;
    // A grill's own end leaves the card's staged questions to screen; any other planner's publishes them.
    const then = held === 'grill' ? 'they then wait on you to screen again, with its own' : 'they publish then';
    return `${questions} held until its ${held} planner ends; ${then}`;
  },
  'question move': (site, [ids], f) => `questions ${ids} merged onto ${f.to}`,
  'prototype add': async (site, [topic], f) => `prototype ${topic} recorded${f.card ? ` for ${await card(site, f.card)}` : ''}`,
  'prototype rm': (site, [topic]) => `prototype ${topic} removed`,
  'item set': async (site, [key], f) => `${await card(site, key)}: ${itemChanges(f)}`,
  remind: async (site, [key], f, r) => `${await card(site, key)}: ${r.cancelled ? 'reminder cancelled' : `reminder set for when ${r.when === 'done' ? "it's done" : 'it needs you'}`}`,
  'item add': async (site, _, f, { key }) => `${await card(site, key)} added as ${key}${f.ask !== undefined ? ': an ask in New; triage it as you do the owner\'s' : ''}`,
  'item split': async (site, [key], f, { keys }) => `${key} split into ${keys.join(', ')}`,
  'item notes': async (site, [key], f, { file, heading }) => (f.section === 'triage' ? `${await card(site, key)}: added to its notes' Orchestrator triage in ${file}` : `${await card(site, key)}: notes section "${heading}" added to ${file}`),
  'item triage': async (site, [key], f) => (f['fold-into'] !== undefined ? `${key} folded into ${await card(site, f['fold-into'])}` : `${await card(site, key)}: triaged ${f.phase ?? 'staging'}`),
  'item relate-ask': async (site, [id, key]) => `ask ${id} folded into ${await card(site, key)}`,
  'ask unfold': (site, [id]) => `ask ${id} back on a task of its own`,
  'ask move': (site, [id], f) => (f.next !== undefined ? `task ${id} passed on` : `task ${id} moved to /${f.to}`),
  ask: (site, [route], f, { id }) => `asked ${route.includes('/') ? route : `/${route}`}: ${id}`,
  answer: (site, [id], f, { route }) => `answered ${route.includes('/') ? route : `/${route}`}'s question ${id}`,
  'review record': (site, [pr], f) => `review of PR #${pr} recorded: ${f.state === 'needs' ? 'needs you' : 'posted'}`,
  'reviewers set': () => 'reviewers replaced',
  'reviewers add': () => 'reviewers added',
  'reviewers remove': (site, names) => `${plural(names, 'reviewer')} removed`,
  'rules add': (site, _, f) => `${f.hub ? 'hub' : 'board'} rule added`,
  'rules edit': (site, [id], f) => `${f.hub ? 'hub' : 'board'} rule ${id} reworded`,
  'rules remove': (site, [id], f) => `${f.hub ? 'hub' : 'board'} rule ${id} removed`,
  'schedule add': (site, [id], f, { schedules: list }) => `schedule ${id} added: ${f.cadence}, first fire ${list.find((s) => s.id === id).due_at}`,
  'schedule set': (site, [id], f, { schedules: list }) => `schedule ${id} changed: ${list.find((s) => s.id === id).cadence}, next fire ${list.find((s) => s.id === id).due_at}`,
  'schedule rm': (site, [id]) => `schedule ${id} removed`,
  'builder start': async (site, [key], f, result) => `${await card(site, key)}: ${result.alreadyOpen ? 'already open: the Implement tap opened its record; launch the agent, whose own builder start takes it up' : `${builderOf(f)} started`}`,
  'builder progress': async (site, [key]) => `progress line on ${await card(site, key)}`,
  'builder done': async (site, [key], f, result) => `${await card(site, key)}: ${result?.said ?? `${builderOf(f)} done${f['owner-step'] === undefined ? '' : `; owner step "${f['owner-step'].trim()}"`}`}`,
  'builder notes': async (site, [key]) => `notes log kept on ${await card(site, key)}`,
  'builder call': async (site, [key]) => `judgment call recorded on ${await card(site, key)}`,
  'builder ask': async (site, [key], f, { id }) => `${await card(site, key)}: asked the orchestrator, ${id}`,
  'builder resume': async (site, [key], f, { running }) => `${await card(site, key)}: ${running ? 'passed to its running builder, which reads it at its next command' : 'the board resumes its builder in its own session'}`,
  'builder answer': async (site, [key, id]) => `${await card(site, key)}: ${id} answered`,
  'builder defer': async (site, [key, id]) => `${await card(site, key)}: ${id} deferred to the owner`,
  'builder verified': async (site, [key], f, result) => `${await card(site, key)}: judgment calls verified${result?.said ? `; ${result.said}` : ''}`,
  land: async (site, [key], f, result) => (!site ? null : result?.said ? `${await card(site, key)}: ${result.said}`
    : f['owner-step'] === undefined ? `${await card(site, key)}: landed and done`
    : `${await card(site, key)}: landed; waits on the owner step "${f['owner-step'].trim()}"`),
  merge: async (site, [key], f, result) => `${await card(site, key)}: ${result?.said ?? 'merged'}`,
  'arch file': async (site, [key]) => `findings of ${await card(site, key)} filed`,
};

// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md
// The orchestrator's commands on a card, each naming the cards it acted on: once one succeeds, those cards' working
// marks end (board/cards.mjs markActedOn). A builder's own commands aren't here.
// name: (site, args, flags, result) → [card key]
const onCard = (site, [key]) => [key];
const ACTS = {
  'item set': onCard, 'item notes': onCard, 'item recommend': onCard, remind: onCard, 'item brief': onCard, 'item stall': onCard, 'item bump': onCard, 'item unbump': onCard,
  'item relate-ask': (site, [, key]) => [key],
  'item triage': (site, [key], f) => (f['fold-into'] !== undefined ? [f['fold-into']] : [key]),
  reply: (site, [id]) => (id.includes('/') ? [id] : []),
  thread: (site, [key], f) => ((f.who ?? 'claude') === 'claude' ? [key] : []),
  'question add': (site, _, f, { asked }) => asked.map((q) => String(q.topic || '')).filter((t) => t.startsWith('item:') && !t.startsWith('item:ask:')).map((t) => t.slice(5)),
  'question resolve': (site, [id]) => store.questionCards(site, [id]),
  'question settle': (site, [id]) => store.questionCards(site, [id]),
  'question publish': onCard,
  'builder verified': onCard, 'builder answer': onCard, 'builder defer': onCard,
};

// docs/adr/2026-11-16-0900-a-card-in-new-takes-no-writes-until-it-is-triaged.md
// The cards a command writes to, which must be sorted: a card still in New takes nothing until item triage sorts it.
// A comment brought in (thread --who <name> --via) is its author's, which a New card may hold. The Quick pair also
// sorts a New card: item notes, then item set --phase ready --from-ask <id>.
const itemTopics = (questions) => [...new Set([questions].flat().map((q) => String(q.topic || '')).filter((t) => t.startsWith('item:') && !t.startsWith('item:ask:')).map((t) => t.slice(5)))];
const WRITES = {
  'item set': (site, [key], f) => (f.phase === 'ready' && f['from-ask'] !== undefined ? [] : [key]),
  'item brief': onCard,
  reply: (site, [id]) => [id],
  thread: (site, [key], f) => ((f.who ?? 'claude') === 'claude' ? [key] : []),
};

// item split's --into values, each "<title>|<notes file>": the notes file follows the last bar, since a title may hold
// one. → [{title, notesFrom}]
export function intoParts(values) {
  return values.map((value) => {
    const bar = value.lastIndexOf('|');
    if (bar < 0) throw new UsageError(`--into takes "<title>|<notes file>", not "${value}"`);
    return { title: value.slice(0, bar).trim(), notesFrom: value.slice(bar + 1).trim() };
  });
}

// The command a call's leading words name: the longest of up to three that is one.
export const commandOf = (words) => [3, 2, 1].map((n) => words.slice(0, n).join(' ')).find((key) => routeRecord(COMMANDS, key));

// Runs the command name with its positional args and flags ({<name>: [value, …] | true}, as argv's --<name> gives
// them) on the board at route (none: the waves), or on the board in the folder site, as its own server calls it.
// Refuses bad arguments with UsageError and what the board won't take with store.BoardError. options are the run's own
// (a test's clock or runner). → the lines it prints: the one naming the card and what it did (SAID), then the command's own
// docs/adr/2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md: the commands that build, land or call the
// hub, which a board copied under another HOME refuses (settings.mjs copyLine).
const COPY_REFUSES = new Set(['build', 'install', 'builder start', 'builder done', 'builder verified', 'land', 'lander', 'merge']);
export async function runCommand(name, args, flags, { route, site: dir, options = {} } = {}) {
  const command = routeRecord(COMMANDS, name);
  if (!command) throw new UsageError(`unknown command "${name}"`);
  const [params, allowed, run] = command;
  const variadic = params.at(-1)?.startsWith('...');
  const least = params.at(-1)?.endsWith('?') ? params.length - 1 : params.length;
  if (variadic ? args.length < least : args.length !== params.length) throw new UsageError(`${name} takes ${params.map((p) => `<${p.replace(/^\.\.\.|\?$/g, '')}>`).join(' ') || 'no arguments'}`);
  const opts = flagsOf(name, allowed, flags);
  checkInputs(allowed, opts);
  const site = dir ?? (route === undefined ? null : await store.siteDir(route));
  if (site && COPY_REFUSES.has(name)) await store.refuseCopy(site);
  if (site && TO_OWNER[name] && (name !== 'thread' || (opts.who ?? 'claude') === 'claude')) await store.refuseQuestionIds(site, TO_OWNER[name].map((flag) => opts[flag]));
  if (name === 'thread' && (opts.who ?? 'claude') === 'claude') store.refuseLocalPaths([opts.text], args[0]);
  if (site && OUTSIDE[name]) await store.refuseCites(site, OUTSIDE[name].map((flag) => opts[flag]));
  const writes = routeRecord(WRITES, name);
  if (site && writes) await store.refuseInIntake(site, await writes(site, args, opts));
  const result = await run(site, args, opts, options);
  const acts = routeRecord(ACTS, name);
  if (site && acts) await store.markActedOn(site, await acts(site, args, opts, result));
  const said = routeRecord(SAID, name);
  const line = said && await said(site, args, opts, result);
  return [line, ...((typeof result === 'object' && result?.lines) || [])].filter(Boolean);
}
