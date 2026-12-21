#!/usr/bin/env node
// A Claude Code SubagentStop hook: closes the builder records a subagent started and left open.
// Claude Code passes {agent_transcript_path, background_tasks, …} on stdin. It also fires when the agent ends a
// turn to wait on background work it started, and the agent resumes when that work ends; then the records stay
// open. It may run more than once for one agent, and a non-zero exit or stdout output would reach the session,
// so it is quiet and always exits 0.
//
// A subagent's shell carries nothing that tells it from its parent's, so the board can't record which agent ran a
// builder start. The record holds a start_id instead, which that start printed (runs.mjs startBuilder): a record is
// the agent's own when a command it had running as the record started printed that id
// ([A task's state is stored where its sentence is written](../../docs/adr/2026-12-20-1636-a-tasks-state-is-stored-where-its-sentence-is-written.md)).
import fs from 'node:fs';

const CLOCK_SKEW_MS = 5 * 1000;

const entriesOf = (text) => text.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });

// The agent's tool calls that returned → [{at: when it was made, in ms, output: its result as JSON}]
function callsIn(entries) {
  const made = new Map();
  const calls = [];
  for (const { type, timestamp, message } of entries) {
    for (const c of Array.isArray(message?.content) ? message.content : []) {
      if (type === 'assistant' && c.type === 'tool_use') made.set(c.id, Date.parse(timestamp));
      else if (type === 'user' && c.type === 'tool_result' && made.has(c.tool_use_id)) calls.push({ at: made.get(c.tool_use_id), output: JSON.stringify(c.content ?? '') });
    }
  }
  return calls;
}

// The ids of the background tasks the agent started: a backgrounded shell command, a Monitor, a background agent.
// background_tasks lists the in-flight tasks of the whole session, the parent's own included, by these ids.
const backgroundIdsIn = (entries) => new Set(entries.map(({ toolUseResult: r }) => r?.backgroundTaskId ?? r?.taskId ?? (r?.status === 'async_launched' ? r.agentId : undefined)).filter((id) => typeof id === 'string'));

async function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const transcript = input?.agent_transcript_path;
  if (typeof transcript !== 'string' || !transcript) throw new Error('no agent_transcript_path on stdin');
  const entries = entriesOf(fs.readFileSync(transcript, 'utf8'));
  const own = backgroundIdsIn(entries);
  if ((input.background_tasks ?? []).some((t) => own.has(t.id))) return;
  const calls = callsIn(entries);
  const { openBoardBuilders, stop } = await import('../runs.mjs');
  const { listBoards } = await import('../../hub/boards.mjs');
  for (const { dir } of listBoards()) {
    for (const { key, agent, startId, started } of await openBoardBuilders(dir)) {
      if (!startId || !calls.some((c) => c.at <= Date.parse(started) + CLOCK_SKEW_MS && c.output.includes(startId))) continue;
      try { await stop(dir, key, { agent, startId }); } catch (e) { process.stderr.write(`builder-stop-hook: ${key}${agent === 'main' ? '' : ` --agent ${agent}`}: ${e.message}\n`); }
    }
  }
}

try { await main(); } catch (e) { process.stderr.write(`builder-stop-hook: ${e.message}\n`); }
process.exitCode = 0;
