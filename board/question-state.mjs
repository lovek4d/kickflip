// The state of an owner question from its answers and requests, which the board's cards (domain.mjs), a thread
// (thread.mjs) and the question commands read alike.
import { actorWord } from './actor.mjs';
import { madeOf } from './made.mjs';

// A resolved question's resolved_as: by the owner's Send (questions.mjs resolveSentAnswers) or their Start tap.
export const RESOLVED_AS = { sent: 'sent', implement: 'implement' };

// docs/adr/2026-11-03-1313-an-answer-stops-waiting-once-its-acted-on.md
// Whether an owner answer at ts is acted on by its question's resolution: resolved, at or after ts when it records when.
const resolvedSince = (q, ts) => Boolean(q.resolved) && (!q.resolved_at || String(q.resolved_at) >= String(ts));
// Whether the orchestrator acted on an owner answer at ts by resolving its question. Send's resolution is not its act: the
// answer waits until its next thread line (docs/adr/2026-11-15-1200-an-answered-question-folds-on-send.md).
export const actedBy = (q, ts) => resolvedSince(q, ts) && q.resolved_as !== RESOLVED_AS.sent;
// A question's state: open (no answer yet), answered (waiting for Claude), replied (Claude answered), requested (a
// prototype was asked for it), resolved (owner.json sets `resolved` and `resolved_at`). An answer newer than
// `resolved_at` reopens it; without `resolved_at` it stays resolved. Each answer is acted on once the question's
// resolution covers it. request is the owner's newest prototype-request or grill-more for it after its last answer: the
// question reads requested until what its agent hands back resolves it (hand-back.mjs), or the orchestrator does
// (docs/adr/2026-12-26-1030-whatever-an-agent-hands-back-ends-the-request-it-answers.md). answerEvents and requestEvents (those two
// kinds) come oldest first. A request whose event q.withdrawn names asks nothing (dropped-requests.mjs).
// reask is the owner's newest reask-request for a resolved question while it is newer than `resolved_at`: question add
// with reask_of resolves the question again once the session asks it again.
export function ownerQuestion(q, answerEvents, requestEvents = [], reaskEvents = []) {
  const answers = answerEvents.filter((e) => e.data?.id === q.id);
  const last = answers[answers.length - 1] || null;
  const after = (e, ...times) => Boolean(e) && times.every((t) => String(e.ts) > String(t || ''));
  const answeredAgain = Boolean(q.resolved && q.resolved_at && last && String(last.ts) > q.resolved_at);
  const req = requestEvents.filter((e) => e.data?.question === q.id && !q.withdrawn?.includes(e.id) && after(e, last?.ts)).at(-1);
  const resolved = q.resolved && !answeredAgain;
  const reask = resolved ? reaskEvents.filter((e) => e.data?.question === q.id && String(e.ts) > String(q.resolved_at || '')).at(-1) : null;
  const state = resolved ? 'resolved' : req ? 'requested' : !last ? 'open' : last.reply ? 'replied' : 'answered';
  const key = q.topic?.startsWith('item:') ? q.topic.slice(5) : undefined;
  const by = (actor) => (actor ? actorWord(actor, key) : undefined);
  return { ...q, askedBy: by(q.asked_by), resolvedBy: by(q.resolved_by), state, request: req ? { id: req.id, kind: req.kind, ts: req.ts, ...madeOf(req), note: req.data.note || '', choice: req.data.choice || null } : null, reask: reask ? { id: reask.id, ts: reask.ts } : null,
    answers: answers.map((e) => ({ ts: e.ts, ...madeOf(e), choice: e.data.choice || null, note: e.data.note || '', files: e.data.files || [], reply: e.reply, replies: e.replies, acted: resolvedSince(q, e.ts) })) };
}
