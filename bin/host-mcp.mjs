// `kickflip mcp add` and `kickflip mcp remove`: the hub's MCP endpoint and the kickflip-tickets skill for every new Claude
// session on this host
// ([Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HUB_MCP_NAME } from '../hub/mcp-hub.mjs';
import { claudeBin } from '../hub/sessions.mjs';

const claude = (...argv) => spawnSync(claudeBin(), argv, { encoding: 'utf8' });
// None registered is the usual refusal here, so the answer is not read.
const unregister = () => { claude('mcp', 'remove', '--scope', 'user', HUB_MCP_NAME); };
const skillsDir = () => path.join(os.homedir(), '.claude', 'skills');

// Registers the hub at port at user scope, in place of an earlier registration, and links the skill. Throws with claude's
// refusal, or when the skill's path holds something else. → the line that says so
export function addMcp(port) {
  unregister();
  const url = `http://127.0.0.1:${port}/_hub/mcp`;
  const added = claude('mcp', 'add', '--scope', 'user', '--transport', 'http', HUB_MCP_NAME, url);
  if (added.status !== 0) throw new Error(`claude mcp add refused: ${(added.stderr || added.stdout || added.error?.message || '').trim()}`);
  // Linked through the kickflip skill's link as kickflip-hooks is, so it follows the clone.
  const link = path.join(skillsDir(), 'kickflip-tickets');
  const target = path.join(skillsDir(), 'kickflip', 'tickets', 'kickflip-tickets');
  const existing = fs.lstatSync(link, { throwIfNoEntry: false });
  if (existing && !(existing.isSymbolicLink() && fs.readlinkSync(link) === target)) throw new Error(`refusing to replace ${link}: move it aside, then run kickflip mcp add again`);
  if (!existing) { fs.mkdirSync(skillsDir(), { recursive: true }); fs.symlinkSync(target, link, 'dir'); }
  return `added: every new Claude session on this host has the ${HUB_MCP_NAME} MCP server (${url}), which reads the boards, files new tasks through the hub's router and follows Linear tickets and GitHub issues, and the kickflip-tickets skill`;
}

// Takes away what addMcp added: the server, and the skill link when it points into kickflip. → the line that says so
export function removeMcp() {
  unregister();
  const link = path.join(skillsDir(), 'kickflip-tickets');
  if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const into = path.relative(path.join(skillsDir(), 'kickflip'), path.resolve(skillsDir(), fs.readlinkSync(link)));
    if (!into.startsWith('..') && !path.isAbsolute(into)) fs.unlinkSync(link);
  }
  return `removed: new Claude sessions on this host no longer have the ${HUB_MCP_NAME} MCP server or the kickflip-tickets skill`;
}
