// The page's taps the server applies at once and records no event for (server.mjs), by the tap's kind, each
// (site, key, id, {sendId}): the thread line they write says what they did. The session is told of neither
// (bin/event-lines.mjs EVENT_KINDS, wakes false). One that answers a function has the server answer the page, then run it.
import { RECOMMEND_TAPS } from './recommend.mjs';
import { BY_OWNER } from './stop-words.mjs';
import { stopTests } from './test-watch.mjs';

/** @type {Map<string, (site: string, key: string, id: string, opts: {sendId?: string}) => Promise<any>>} */
export const UNLOGGED_TAPS = new Map();
for (const [kind, tap] of RECOMMEND_TAPS) UNLOGGED_TAPS.set(kind, tap);
UNLOGGED_TAPS.set('tests-stop', stopTests);
UNLOGGED_TAPS.set('card-ready', async (site, key, id, opts) => (await import('./ready-tap.mjs')).tapReady(site, key, opts));
// The stop on a running agent's row, id its record's start; reader-stop is what a page kept open from before every agent had
// one sends. Loaded when tapped, as stop.mjs takes in every module that launches an agent.
for (const kind of ['agent-stop', 'reader-stop']) UNLOGGED_TAPS.set(kind, async (site, key, id) => (await import('./stop.mjs')).stopAgent(site, key, { started: id, by: BY_OWNER }));
