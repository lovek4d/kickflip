// A board's builds as the hub keeps them in the board's data/try.json: taken up by a new hub, held in memory and saved
// as they change (try.mjs).
// [A build whose state can't be saved fails alone](../docs/adr/2026-12-31-1550-a-build-whose-state-cant-be-saved-fails-alone.md)
import path from 'node:path';
import { readJSON, saveJSON } from './boards.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';

export const TRY_PORTS = { first: 8500, last: 8599 };
export const isTryPort = (port) => /^\d+$/.test(String(port)) && Number(port) >= TRY_PORTS.first && Number(port) <= TRY_PORTS.last;

// Main is no card: it keeps its own entry in try.json and posts no thread line.
export const isCard = (key) => key !== 'main';
export const entryOf = (state, key) => isCard(key) ? state.cards[key] : state.main;
export const setEntry = (state, key, entry) => { if (isCard(key)) state.cards[key] = entry; else state.main = entry; };
export const dropEntry = (state, key) => { if (isCard(key)) delete state.cards[key]; else state.main = null; };

// Each board's try.json as this hub goes on from it. stamp(): the time now, as an entry holds it. read(board, state): a
// board's was just read. changed(board): its state was saved, or a save of it failed. No save throws.
export function tryStates({ log, stamp, read, changed }) {
  // board.dir → {state, file, written: the file as it stands, unsaved: whether the last save failed}
  const boards = new Map();
  const unread = new Map();
  // Saves the board's state if it has changed. hub.log says once that it can't be, until a save works, and the next save
  // tries again. → the error of a save that failed
  function persist(board) {
    const record = boards.get(board.dir);
    const value = JSON.stringify(record.state);
    if (value === record.written) return;
    let error;
    try {
      saveJSON(record.file, record.state);
      record.written = value;
    } catch (e) {
      error = e;
      if (!record.unsaved) log(`try /${board.route}: its builds’ state can’t be saved: ${e.message}`);
    }
    record.unsaved = Boolean(error);
    changed(board);
    return error;
  }
  function stateOf(board) {
    if (boards.has(board.dir)) return boards.get(board.dir);
    const record = readTryState(board.dir);
    boards.set(board.dir, record);
    read(board, record.state);
    persist(board);
    return record;
  }
  // Whether the board's try.json has been read, reading it now if not. One that can't be is tried again on each call, and
  // logged once.
  function readable(board) {
    try { stateOf(board); }
    catch (e) {
      if (!isFailedRead(e)) throw e;
      if (unread.get(board.dir) !== e.message) log(`try /${board.route}: ${e.message}`);
      unread.set(board.dir, e.message);
      return false;
    }
    unread.delete(board.dir);
    return true;
  }
  // Applies change to key's entry, if it has one. → persist's answer
  function update(board, key, change) {
    const { state } = stateOf(board);
    const entry = entryOf(state, key);
    if (!entry) return;
    const changedState = Object.hasOwn(change, 'state') && change.state !== entry.state;
    // The owner's tap on Main is on the one run.
    Object.assign(entry, change, changedState ? isCard(key) ? { at: stamp() } : { tap: undefined } : {});
    return persist(board);
  }
  return { boards, stateOf, readable, persist, update };
}

// → {state, file, written} for the board in dir: written is the file as read, state what this hub goes on from. Throws
// while the file is there and can't be read, since an empty state would be saved over it.
function readTryState(dir) {
  const file = path.join(dir, 'data', 'try.json');
  const saved = sureRead('this board’s builds aren’t known', () => readJSON(file, { kind: null, main: null, cards: {} }));
  const state = { ...(Array.isArray(saved.groups) && saved.groups.length ? { groups: saved.groups } : {}), ...(isTryPort(saved.main_port) ? { main_port: saved.main_port } : {}), kind: saved.kind || null, main: saved.main || null, cards: { ...saved.cards },
    ...(saved.pull ? { pull: { ...saved.pull, running: undefined } } : {}) };
  const written = JSON.stringify(saved);
  // A web card's serve that was up when the hub stopped serves again, as a build the stop interrupted
  // (docs/adr/2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md).
  if (state.kind === 'web') for (const card of Object.values(state.cards)) {
    // One stopped for a busy Mac stays stopped (try-idle.mjs).
    if (card.state !== 'ready' || card.asleep) continue;
    card.state = 'running';
    delete card.port;
    delete card.https;
  }
  // The owner's tap on Main lasts as long as the run it started: one the stop interrupted keeps it for the next.
  if (state.main && state.main.state !== 'running') delete state.main.tap;
  if (state.kind === 'web') {
    // A failed build stays, and only a new build or its task's Done drops it.
    state.cards = Object.fromEntries(Object.entries(state.cards).filter(([, card]) => ['running', 'failed'].includes(card.state) || card.asleep));
    if (state.main && state.main.state !== 'failed' && !state.main.asleep) { delete state.main.state; delete state.main.port; delete state.main.https; }
  } else if (state.main?.state === 'running') { delete state.main.state; delete state.main.sha; }
  // A hub stops every server it started, so no old Main server outlives it.
  if (state.main) delete state.main.serving;
  return { state, file, written };
}
