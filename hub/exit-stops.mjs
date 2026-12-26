// What a board's Exit would stop, which its confirm card lists as it opens: the orchestrator's session's turn, the
// task that turn is on, and each Agent helper still running in it. Builders, planners, reviews, tests, lands and the
// helpers a builder launched are processes of their own, which carry on.
// [The restart card lists what a restart stops](../docs/adr/2026-12-24-0400-the-restart-card-lists-what-a-restart-stops.md)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listBoards, readManifest } from './boards.mjs';
import { sessionOf } from './sessions.mjs';
import { liveSessions } from './live.mjs';
import { transcriptFile } from './session-activity.mjs';
import { cardName, parseKey } from '../board/cards.mjs';
import { itemSources, readJSON } from '../board/files.mjs';
import { heldTopic } from '../board/topic.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// How long a helper with no recorded end may write nothing before it counts as gone: a session stopped under one never
// records its end.
export const HELPER_QUIET = 60 * 60_000;

const refuse = (message, status) => { throw Object.assign(new Error(message), { status }); };

// The topic's card as the list names it, or null with no card held.
async function taskOf(site) {
  const topic = await heldTopic(site);
  if (!topic) return null;
  const { file, id } = parseKey(topic.key);
  const source = (await itemSources(site)).find((s) => s.slug === file);
  const item = source && (await readJSON(source.file, null))?.items?.find((it) => it.id === id);
  return item ? { key: topic.key, ref: await cardName(site, topic.key), lane: item.lane, title: item.title } : null;
}

// The session's helpers still running, by what each was asked to do. Claude Code keeps agent-<id>.meta.json and
// agent-<id>.jsonl per helper beside the session's transcript, and marks the meta finished when it ends. One that last
// wrote before this process of the session began, or HELPER_QUIET ago, was cut off.
function helpersOf(transcript, { since, now }) {
  const dir = path.join(transcript.slice(0, -'.jsonl'.length), 'subagents');
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.filter((name) => name.endsWith('.meta.json')).sort().flatMap((name) => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    if (meta.finished) return [];
    const wrote = fs.statSync(path.join(dir, name.replace(/\.meta\.json$/, '.jsonl')), { throwIfNoEntry: false })?.mtimeMs
      ?? fs.statSync(path.join(dir, name)).mtimeMs;
    return wrote >= since && now - wrote <= HELPER_QUIET ? [meta.description || meta.agentType] : [];
  });
}

// The hub's GET /_hub/exit-orchestrator/<route>: → [status, body], the body exitStops' answer or {error}.
export async function answerStops(route) {
  try { return [200, await exitStops(route)]; } catch (e) { return [e.status || 500, { error: e.message }]; }
}

// → {busy: whether the session's turn is under way, task: {key, ref, lane, title} it is on or null, helpers: [what each
// running helper was asked to do]}. Throws when any of it can't be read.
/** @param {string} route @param {{live?: import('./live.mjs').Live, now?: number, home?: string}} [options] */
export async function exitStops(route, { live = liveSessions, now = Date.now(), home = os.homedir() } = {}) {
  return sureRead("what an exit stops isn't known", async () => {
    const manifest = readManifest();
    const board = listBoards(manifest).find((b) => b.route === route);
    if (!board) refuse('That board is not open.', 404);
    const owner = sessionOf(manifest, route);
    const none = { busy: false, task: null, helpers: [] };
    if (!owner) return none;
    const running = await live();
    if (!running) refuse('ps gave no answer, so what is running isn’t known.', 503);
    const record = running.get(owner.session);
    if (!record) return none;
    const busy = record.status === 'busy';
    const transcript = transcriptFile(owner.repo, owner.session, home);
    return { busy, task: busy ? await taskOf(board.dir) : null, helpers: transcript ? helpersOf(transcript, { since: record.startedAt ?? 0, now }) : [] };
  });
}
