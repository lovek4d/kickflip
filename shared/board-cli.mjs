// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: every agent calls the board CLI one way,
// `kickflip board --site <route> <command>`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloneRoot } from './repos.mjs';

export const boardCli = (route) => `kickflip board --site ${route}`;

// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md: the claude flags that give a
// session its board's MCP tools for its role (board/mcp-tools.mjs ROLES), from the board's endpoint through the hub on
// this host, and the line that tells it the tools are the commands its brief names. --mcp-config takes values until
// the next flag, so --append-system-prompt, which takes one, comes after it and a positional prompt may follow both.
// MCP_TOOLS is the prefix of every tool's name. run, for an agent the board launched, is its run {key, agent, label},
// which the URL carries so each call acts as that run (board/actor.mjs mcpActor). system is more words for the session's
// system prompt, after that line, as claude takes one --append-system-prompt.
const MCP_TOOLS = 'mcp__kickflip';
const MCP_LINE = `Your board's commands are MCP tools here, ${MCP_TOOLS}__<the command's words joined by _> (builder progress is ${MCP_TOOLS}__builder_progress), each flag a field of the same name and the task the field key. Call the tool wherever your instructions name a \`kickflip board --site <route> <command>\`; the command stays the fallback when the tool is missing or can't connect.`;
export const mcpArgs = (route, role, port = Number(process.env.KICKFLIP_HUB_PORT || 4500), run = null, system = '') => [
  '--mcp-config', JSON.stringify({ mcpServers: { kickflip: { type: 'http', url: `http://127.0.0.1:${port}/${route}/mcp/${role}${run ? `?run=${encodeURIComponent(JSON.stringify(run))}` : ''}` } } }),
  '--append-system-prompt', [MCP_LINE, system].filter(Boolean).join('\n\n'),
];

// A folder holding `kickflip`, a link to this install's bin/kickflip.mjs, which every session and builder the hub or a
// board launches gets first on its PATH: a clone install puts no kickflip on the PATH. The link is made again whenever
// it names another install. → the folder
export function kickflipBinDir(home = os.homedir(), root = cloneRoot()) {
  const dir = path.join(home, '.claude', 'kickflip', 'bin');
  const link = path.join(dir, 'kickflip');
  const target = path.join(root, 'bin', 'kickflip.mjs');
  fs.mkdirSync(dir, { recursive: true });
  let current = null;
  try { current = fs.readlinkSync(link); } catch {}
  if (current !== target) {
    const temp = `${link}.${process.pid}`;
    fs.rmSync(temp, { force: true });
    fs.symlinkSync(target, temp);
    fs.renameSync(temp, link);
  }
  return dir;
}
export const withKickflip = (PATH) => `${kickflipBinDir()}:${PATH || ''}`;
