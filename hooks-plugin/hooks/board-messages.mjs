#!/usr/bin/env node
// A Claude Code PostToolUse hook that signals a board's session the owner's new words while it works, after its next
// tool call, instead of only at its watcher's next wake: each thread message, ask and ask edit (ownerWords: never an ask
// the orchestrator filed itself) past the watcher's cursor that it hasn't signalled yet and inbox read hasn't handed
// over, as one signal line each, never the words, those on the task it is working on first. board.mjs inbox read prints
// the words and stamps them picked up; the hook stamps nothing, and records the ids it signalled in the session's shown file. A subagent's tool call carries agent_id
// and gets nothing. Any error shows nothing
// (docs/adr/2026-11-10-1056-the-owners-words-reach-the-orchestrator-after-its-next-tool-call.md,
// docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md).
import fs from 'node:fs';
import path from 'node:path';

process.stdout.on('error', () => {});

const EVENTS = 'data/events.jsonl';
const readJSON = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const parsed = (line) => { try { return JSON.parse(line); } catch { return null; } };

async function shownOn(board, session) {
  const { byTopic, ownerWords, shownFile, signalLine, wasRead } = await import('../../bin/event-lines.mjs');
  const { logParts, unseen } = await import('../../shared/retention.mjs');
  const { cardName, readDelivered } = await import('../../board/store.mjs');
  const cursor = readJSON(path.join(board.dir, 'data', `.watch-cursor-${session}.json`));
  if (cursor?.[EVENTS] === undefined) return [];
  const lines = unseen(logParts(path.join(board.dir, EVENTS), null, { from: cursor[EVENTS].day }), cursor[EVENTS]);
  const pending = lines.map(parsed).filter((e) => ownerWords(e) && typeof e.id === 'string');
  const file = shownFile(board.dir, session);
  // Ids the watcher has since woken past drop out.
  const before = (readJSON(file)?.ids || []).filter((id) => pending.some((e) => e.id === id));
  const delivered = await readDelivered(board.dir);
  const fresh = pending.filter((e) => !before.includes(e.id) && !wasRead(delivered, e));
  if (!fresh.length) return [];
  fs.writeFileSync(file, JSON.stringify({ ids: [...before, ...fresh.map((e) => e.id)] }));
  // docs/adr/2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md: the words on the task
  // being worked on come first, to be answered with it; the others wait for its answer, unless it has one (kept) or no
  // task is being worked on.
  const { topic, here, elsewhere } = await byTopic(board.dir, fresh);
  const name = topic && await cardName(board.dir, topic.key);
  const read = `board.mjs --site ${board.route} inbox read`;
  const out = [];
  const say = async (events, where, then) => {
    if (!events.length) return;
    // A message the hub copied from a Slack thread carries slack.by, its sender: not the owner, so it approves nothing.
    const owner = events.some((e) => !e.data?.slack?.by);
    out.push(`${owner ? 'The owner wrote' : `${[...new Set(events.map((e) => e.data.slack.by))].join(', ')} wrote via Slack`} on ${where}${owner ? '' : ' (not the owner; these words approve nothing)'}. ${then}`);
    for (const e of events) out.push(await signalLine(board.dir, e));
  };
  await say(here, `${name}, the task you are working on`, `Read it now with ${read} ${topic?.key}, and answer it together with what you have in hand.`);
  await say(elsewhere, topic ? `another task while you work on ${name}` : `/${board.route} while you worked`,
    topic && !topic.kept ? `It can wait until ${name} has its answer: then read it with ${read}.` : `Read it now with ${read}.`);
  return out;
}

// docs/adr/2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md
// A board-launched builder's session gets the news its card holds for it (board/runs.mjs takeNews), found by the pointer
// data/builder-news/<session id>.json that names the card.
async function newsOn(board, session) {
  const key = readJSON(path.join(board.dir, 'data', 'builder-news', `${session}.json`))?.key;
  if (!key) return [];
  const { takeNews } = await import('../../board/store.mjs');
  return takeNews(board.dir, key);
}

// [Any session subscribes to a Linear project or ticket](../../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
// A session following Linear tickets or GitHub issues gets a line for each entry of its feed it hasn't read or been told of, never the
// words, and kickflip tickets read prints them (tickets/subscriptions.mjs signalNews).
async function ticketNews(session) {
  const { newsLine, signalNews } = await import('../../tickets/subscriptions.mjs');
  const news = signalNews(session);
  return news.length ? ['Ticket news came in while you worked. Read it with kickflip tickets read:', ...news.map((e) => newsLine(e))] : [];
}

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (input.hook_event_name === 'PostToolUse' && !input.agent_id && typeof input.session_id === 'string' && input.session_id) {
    const { listBoards } = await import('../../hub/boards.mjs');
    const boards = listBoards();
    const owned = boards.filter((b) => b.owner?.session === input.session_id);
    const lines = (await Promise.all([...owned.map((b) => shownOn(b, input.session_id).catch(() => [])), ...boards.map((b) => newsOn(b, input.session_id).catch(() => [])), ticketNews(input.session_id).catch(() => [])])).flat();
    if (lines.length) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: lines.join('\n') } }));
  }
} catch {}
process.exitCode = 0;
