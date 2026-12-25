// The board steps of a join, which `kickflip board` (bin/kickflip.mjs join) runs for the session that calls it and the
// hub runs for an orchestrator it starts (sessions.mjs startOrchestrator), so that session's one step is its watcher
// (docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md).
import fs from 'node:fs';
import path from 'node:path';
import { boardFiles } from './board-site.mjs';
import { handshake, readManifest } from './boards.mjs';

// The board's files in site.dir for its title, items and repo, on the board's branch (board-site.mjs boardFiles).
// → the board server's cmd
export const setUpBoard = (site, { title, items, repo }) => boardFiles(site.dir, { title, items, repo, ref: site.branch || 'HEAD', github: site.github, remote: site.remote, base: site.base });

// The join handshake (boards.mjs handshake) for session, unless it already answered the board's ping, which proved its
// links. → 'answered before' | {route, ping}
export async function joinHandshake(route, site, session, { manifest = readManifest() } = {}) {
  let h = null;
  try { h = JSON.parse(fs.readFileSync(path.join(site.dir, 'data', 'handshake.json'), 'utf8')); } catch {}
  return h?.ack && (h.ping || h.hello)?.session === session ? 'answered before' : handshake(route, manifest);
}
