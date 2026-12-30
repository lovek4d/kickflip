// A board's builds as the hub keeps them in the board's data/try.json, taken up by a new hub (try.mjs).
import path from 'node:path';
import { readJSON } from './boards.mjs';
import { sureRead } from '../shared/sure-read.mjs';

export const TRY_PORTS = { first: 8500, last: 8599 };
export const isTryPort = (port) => /^\d+$/.test(String(port)) && Number(port) >= TRY_PORTS.first && Number(port) <= TRY_PORTS.last;

// → {state, file, written} for the board in dir: written is the file as read, state what this hub goes on from. Throws
// while the file is there and can't be read, since an empty state would be saved over it.
export function readTryState(dir) {
  const file = path.join(dir, 'data', 'try.json');
  const saved = sureRead('this board’s builds aren’t known', () => readJSON(file, { kind: null, main: null, cards: {} }));
  const state = { ...(Array.isArray(saved.groups) && saved.groups.length ? { groups: saved.groups } : {}), ...(isTryPort(saved.main_port) ? { main_port: saved.main_port } : {}), kind: saved.kind || null, main: saved.main || null, cards: { ...saved.cards },
    ...(saved.pull ? { pull: { ...saved.pull, running: undefined } } : {}) };
  const written = JSON.stringify(saved);
  // A web card's serve that was up when the hub stopped serves again, as a build the stop interrupted
  // (docs/adr/2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md).
  if (state.kind === 'web') for (const card of Object.values(state.cards)) {
    if (card.state !== 'ready') continue;
    card.state = 'running';
    delete card.port;
    delete card.https;
  }
  // The owner's tap on Main lasts as long as the run it started: one the stop interrupted keeps it for the next.
  if (state.main && state.main.state !== 'running') delete state.main.tap;
  if (state.kind === 'web') {
    // A failed build stays, and only a new build or its task's Done drops it.
    state.cards = Object.fromEntries(Object.entries(state.cards).filter(([, card]) => ['running', 'failed'].includes(card.state)));
    if (state.main && state.main.state !== 'failed') { delete state.main.state; delete state.main.port; delete state.main.https; }
  } else if (state.main?.state === 'running') { delete state.main.state; delete state.main.sha; }
  // A hub stops every server it started, so no old Main server outlives it.
  if (state.main) delete state.main.serving;
  return { state, file, written };
}
