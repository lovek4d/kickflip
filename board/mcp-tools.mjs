// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
// The board's MCP tools, one per command, each made from the command's record (mcp-schema.mjs toolOf) and named by its
// words joined with "_". ROLES lists each role's tools: a headless agent's are the commands its brief names, the
// reader's the reads an attached session gets, and the orchestrator's every tool.
import path from 'node:path';
import { UsageError, declared } from './commands.mjs';
import { toolOf } from './mcp-schema.mjs';

export const TOOLS = Object.fromEntries(declared().filter(([, command]) => command.tool !== false).map(([name, command]) => [name.replace(/[ -]/g, '_'), toolOf(name, command)]));

// The tools of a headless agent, by the brief it runs: the ones its brief names (brief-commands.mjs refuses any other).
const CHECK_IN = ['builder_start', 'builder_progress', 'builder_notes', 'builder_done', 'builder_call', 'item_thread', 'ask', 'asks', 'boards'];
export const ROLES = {
  builder: [...CHECK_IN, 'builder_calls', 'builder_ask', 'builder_asks', 'agent_launch', 'agent_wait', 'agent_merge', 'test', 'turn', 'visual_add'],
  planner: [...CHECK_IN, 'turn', 'question_add', 'item_notes', 'item_set', 'prototype_add', 'prototype_show', 'prototype_list', 'visual_add', 'report_post'],
  // A past visual agent's, still open when its board updated.
  visual: [...CHECK_IN, 'visual_add'],
  // The board's own reader agent (agent-kinds.mjs READER); reader below is a session's.
  reading: [...CHECK_IN, 'turn', 'visual_add', 'report_post'],
  // A reader running the owner's skill (skill-brief.mjs), which may ask the owner. answer_post is for one still open from
  // before a skill posted a report.
  skill: [...CHECK_IN, 'turn', 'visual_add', 'report_post', 'question_add', 'answer_post'],
  // A session the board never launched, through the hub's endpoint (hub/mcp-hub.mjs): reads alone.
  reader: ['item_thread', 'waits'],
  get orchestrator() { return Object.keys(TOOLS); },
};

// A tool call as the command runCommand runs: {name, args, flags}, flags as argv gives them ({<flag>: [value, …] | true}).
// A false or absent input is no flag. Refuses an input the tool has no field for, and a relative path, since the
// server's folder is no agent's.
export function callOf(name, input = {}) {
  const t = TOOLS[name];
  input = { ...t.defaults, ...input };
  const unknown = Object.keys(input).filter((k) => !Object.hasOwn(t.input.properties, k));
  if (unknown.length) throw new UsageError(`${name} takes no ${unknown.join(', ')}`);
  const args = t.args.flatMap((a) => (input[a] === undefined ? [] : [input[a]].flat().map(String)));
  const flags = {};
  for (const [k, v] of Object.entries(input)) {
    if (t.args.includes(k) || v === undefined || v === false) continue;
    if (t.paths.includes(k) && ![v].flat().every((one) => path.isAbsolute(String(one)))) throw new UsageError(`--${k} takes an absolute path, not ${JSON.stringify(v)}: the board server runs the command, not your folder`);
    flags[k] = v === true ? true : [v].flat().map(String);
  }
  return { name: t.command, args, flags };
}
