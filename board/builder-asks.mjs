// docs/adr/2026-11-04-0247-a-builder-asks-the-orchestrator-mid-build.md
// A builder asks the orchestrator mid-build and carries on: the ask is a thread line {kind: builder-ask, ask: ask<n>,
// agent} written as "<model> builder", and a builder-ask {key, ask, agent, text, at: its ts} event wakes the session. Its
// answer or deferral is a line {kind: builder-answer, ask, deferred?} written as claude, which the thread names
// Orchestrator; neither line is unread, pushed or answers the owner, so the card stays quiet. A deferral is also a
// "Question: …" call on the asking agent's record, so the build hands back and the review puts it to
// the owner as a question naming the ask ("ask": "ask<n>") before `builder verified`.
// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
// Each line's text is the whole message, and summary, when its writer gave one, what the thread shows of it. The asking
// agent's notes keep both messages whole, each as it is sent.
import { appendEvent } from '../hub/boards.mjs';
import { modelName } from './agent-names.mjs';
import { appendThreadLine, readThreadLog, threadFile } from './cards.mjs';
import { fail, needSite, optional, text } from './checks.mjs';
import { BUILDER_ASK } from './domain.mjs';
import { addCall } from './judgment-calls.mjs';
import { CALL } from './land-records.mjs';
import { editRecord } from './edit-item.mjs';
import { tell } from './run-notes.mjs';
import { builderFile, builderReply, readRecord } from './runs.mjs';
import { boardTarget } from './settings.mjs';
import { pollPause } from './stop-scope.mjs';

const summaryOf = (v) => optional(v, (s) => text(s, '--summary'));

// → [{id, agent, text, summary?, at, answer: {text, at} | null, deferred}], oldest first.
export async function builderAsks(site, key) {
  const thread = await readThreadLog(threadFile(site, key));
  const replies = new Map(thread.filter((m) => m.kind === BUILDER_ASK.answer).map((m) => [m.ask, m]));
  return thread.filter((m) => m.kind === BUILDER_ASK.ask).map((m) => {
    const reply = replies.get(m.ask);
    return { id: m.ask, agent: m.agent || 'main', text: m.text, summary: m.summary, at: m.ts, answer: reply ? { text: reply.text, at: reply.ts } : null, deferred: Boolean(reply?.deferred) };
  });
}

/** @param {any} site @param {string} key @param {string} question @param {{agent?: string, summary?: string}} f */
export async function askOrchestrator(site, key, question, { agent = 'main', summary: given }) {
  needSite(site);
  const words = text(question, 'builder ask');
  if (/\n/.test(words)) fail('builder ask takes one line; ask each question on its own');
  const summary = summaryOf(given);
  const file = await builderFile(site, key, undefined, agent);
  const record = await readRecord(file);
  if (!record?.started || record.done) fail(`builder ask needs an open builder record on ${key}; run builder start first`);
  const id = `ask${(await builderAsks(site, key)).length + 1}`;
  const at = new Date().toISOString();
  await appendThreadLine(site, key, { ts: at, who: `${modelName(/** @type {any} */ (record)) || record.kind || 'Claude'} builder`, kind: BUILDER_ASK.ask, ask: id, agent, ...(summary ? { summary } : {}), text: words });
  await editRecord(file, (current) => tell(site, key, current, { from: 'ask', text: words, at, read: at }));
  await appendEvent(boardTarget(site), 'builder-ask', { key, ask: id, agent, text: words, at });
  return { id, lines: await builderReply(site, key, { agent }) };
}

// The session's reply to a builder's ask: an answer, or with deferred its deferral to the owner.
/** @param {any} site @param {string} key @param {string} id @param {string} reply @param {{deferred?: boolean, summary?: string}} [f] */
export async function answerBuilder(site, key, id, reply, { deferred = false, summary: given } = {}) {
  needSite(site);
  const said = text(reply, '--text');
  const summary = summaryOf(given);
  const ask = (await builderAsks(site, key)).find((a) => a.id === id) || fail(`no ask "${id}" on ${key}; builder asks ${key} lists them`);
  if (ask.answer) fail(`${id} on ${key} is already ${ask.deferred ? 'deferred' : 'answered'}`);
  const now = new Date().toISOString();
  await appendThreadLine(site, key, { ts: now, who: 'claude', kind: BUILDER_ASK.answer, ask: id, ...(deferred ? { deferred: true } : {}), ...(summary ? { summary } : {}), text: said });
  const file = await builderFile(site, key, undefined, ask.agent);
  // builder asks prints it, so it is never news.
  await editRecord(file, (record) => (record.started ? tell(site, key, record, { from: 'orchestrator', text: `Your question: ${ask.summary ?? ask.text}\n\n${deferred ? 'Deferred to the owner: ' : ''}${said}`, at: now, read: now }) : null));
  if (deferred) {
    if (await readRecord(file)) await addCall(file, { at: now, kind: CALL.question, text: `Question: ${ask.text} (deferred to the owner)` });
  }
  return { lines: [] };
}

// → {lines}: each ask, then its answer, deferral or "waiting on the orchestrator". With wait it blocks until no ask is
// waiting on the orchestrator, giving up after timeout minutes (9, under a Bash tool call's 10) so the builder runs it again.
// It polls every ms, its deadline read off now(). A builder waiting is at a stopping point, so news for it or a pause
// asked meanwhile ends the wait with its reply (builderReply). A wait that gives up on an ask GIVE_UP old has the builder
// hand back with it instead.
const GIVE_UP = 30 * 60_000;
export async function listAsks(site, key, { wait = false, timeout = 9, every = 2000, now = Date.now } = {}) {
  needSite(site);
  const minutes = Number(timeout);
  if (!(minutes > 0)) fail('--timeout takes minutes, a number above 0');
  const deadline = now() + minutes * 60_000;
  for (;;) {
    const asks = await builderAsks(site, key);
    if (!asks.length) return { lines: ['no asks yet'] };
    const waiting = asks.filter((a) => !a.answer);
    const lines = asks.flatMap((a) => [`${a.id}. ${a.text}`, `  ${!a.answer ? 'waiting on the orchestrator' : `${a.deferred ? 'deferred' : 'answered'}: ${a.answer.text}`}`]);
    if (!wait || !waiting.length) return { lines };
    const reply = await builderReply(site, key, {});
    if (reply.length) return { lines: [...lines, ...reply] };
    if (now() >= deadline && waiting.some((a) => now() - Date.parse(a.at) >= GIVE_UP)) fail(`${waiting.map((a) => a.id).join(', ')} still waiting on the orchestrator after half an hour: record each as a builder call of kind question, and hand back`);
    if (now() >= deadline) fail(`${waiting.map((a) => a.id).join(', ')} still waiting on the orchestrator after ${minutes} minutes; run builder asks ${key} --wait again`);
    // poll: builder-asks-wait
    await pollPause(every);
  }
}

// A question naming a builder's ask ("ask": "ask<n>") is that deferred ask put to the owner.
export async function checkAskQuestion(site, q, name) {
  const key = q.topic.startsWith('item:') && !q.topic.startsWith('item:ask:') ? q.topic.slice(5) : fail(`${name}.ask goes on a task's question, topic item:<file>/<id>`);
  const ask = (await builderAsks(site, key)).find((a) => a.id === q.ask) || fail(`${name}.ask names no ask "${q.ask}" on ${key}; builder asks ${key} lists them`);
  if (!ask.deferred) fail(`${name}.ask names ${ask.id}, which the orchestrator ${ask.answer ? 'answered' : 'has not deferred'}; only a deferred ask goes to the owner`);
}
